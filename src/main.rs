mod diagnostics;
mod report;
use axum::{
    Router,
    extract::{
        State, WebSocketUpgrade,
        ws::{Message, WebSocket},
    },
    http::{HeaderMap, header},
    response::{Html, IntoResponse},
    routing::get,
};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::{
    collections::HashMap,
    sync::Arc,
    time::{Duration, Instant},
};
use tokio::{
    net::TcpListener,
    sync::{Mutex, watch},
    time,
};
use uuid::Uuid;

#[derive(Clone, Copy, Deserialize, Serialize)]
struct Playback {
    position: f64,
    paused: bool,
}

#[derive(Clone, Copy)]
struct Timeline {
    playback: Playback,
    updated_at: Instant,
}

impl Timeline {
    fn new(playback: Playback) -> Self {
        Self {
            playback,
            updated_at: Instant::now(),
        }
    }

    fn snapshot(self) -> Playback {
        let elapsed = if self.playback.paused {
            0.0
        } else {
            self.updated_at.elapsed().as_secs_f64()
        };
        Playback {
            position: self.playback.position + elapsed,
            ..self.playback
        }
    }
}

#[derive(Clone)]
struct RoomState {
    episode: Option<String>,
    timeline: Timeline,
    participants: u32,
    host_online: bool,
    shared_controls: bool,
}

struct Room {
    media: String,
    host_key: Uuid,
    state: watch::Sender<RoomState>,
    controls: watch::Sender<bool>,
    seeks: watch::Sender<f64>,
    suggestions: watch::Sender<String>,
    invitation: Option<(String, String)>,
    empty_since: Option<Instant>,
}

const RETENTION: Duration = Duration::from_secs(24 * 60 * 60);

// Tras reiniciar, la clave privada permite demostrar la propiedad del mismo código.
fn room_code(key: Uuid, media: &str) -> Uuid {
    let digest = Sha256::new()
        .chain_update(key.as_bytes())
        .chain_update(media)
        .finalize();
    Uuid::from_bytes(digest[..16].try_into().unwrap())
}

fn prune(rooms: &mut HashMap<Uuid, Room>) {
    rooms.retain(|_, room| {
        room.empty_since
            .is_none_or(|since| since.elapsed() < RETENTION)
    });
}

type Rooms = Arc<Mutex<HashMap<Uuid, Room>>>;

fn valid_episode(data: &str) -> bool {
    (40..=3800).contains(&data.len())
        && data
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'_' | b'-'))
}

fn valid_invite_id(id: &str) -> bool {
    id.len() == 64
        && id
            .bytes()
            .all(|c| c.is_ascii_hexdigit() && !c.is_ascii_uppercase())
}

fn save_invite(rooms: &mut HashMap<Uuid, Room>, code: Uuid, id: &str, data: &str) -> bool {
    if !valid_invite_id(id)
        || !(40..=3900).contains(&data.len())
        || !data
            .bytes()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, b'-' | b'_'))
        || rooms.iter().any(|(other, room)| {
            *other != code
                && room
                    .invitation
                    .as_ref()
                    .is_some_and(|(token, _)| token == id)
        })
    {
        return false;
    }
    let Some(room) = rooms.get_mut(&code) else {
        return false;
    };
    room.invitation = Some((id.to_owned(), data.to_owned()));
    true
}

#[derive(Deserialize)]
#[serde(tag = "type", rename_all = "snake_case")]
enum Request {
    SaveInvite {
        id: String,
        data: String,
    },
    ResolveInvite {
        id: String,
    },
    Create {
        media: String,
        playback: Playback,
    },
    Join {
        code: Uuid,
        media: String,
    },
    Resume {
        code: Uuid,
        key: Uuid,
        media: String,
        playback: Playback,
    },
    Playback {
        playback: Playback,
    },
    Suggest {
        data: String,
        current: String,
    },
    Episode {
        data: String,
        playback: Playback,
    },
    SetControls {
        shared: bool,
    },
    Seek {
        position: f64,
    },
    SetPaused {
        paused: bool,
    },
    Ping,
    Probe {
        nonce: u32,
    },
}

#[derive(Serialize)]
#[serde(tag = "type", rename_all = "snake_case")]
enum Reply {
    Suggest {
        data: String,
    },
    InviteSaved {
        id: String,
    },
    Invitation {
        data: Option<String>,
    },
    Seek {
        position: f64,
    },
    SetPaused {
        paused: bool,
    },
    Pong {
        nonce: u32,
    },
    Joined {
        code: Uuid,
        key: Option<Uuid>,
    },
    State {
        episode: Option<String>,
        playback: Playback,
        participants: u32,
        host_online: bool,
        shared_controls: bool,
    },
    Error {
        message: &'static str,
    },
}

#[tokio::main]
async fn main() -> std::io::Result<()> {
    let address = std::env::var("DALEPLAY_BIND").unwrap_or_else(|_| {
        std::env::var("PORT")
            .map(|port| format!("0.0.0.0:{port}"))
            .unwrap_or_else(|_| "127.0.0.1:3190".into())
    });
    let listener = TcpListener::bind(address).await?;
    let app = Router::new()
        .route("/health", get(|| async { "ok" }))
        .route("/", get(|| async { Html(include_str!("demo.html")) }))
        .route("/demo.wav", get(demo_audio))
        .route("/room", get(upgrade))
        .route("/diagnostics", get(diagnostics::upgrade))
        .with_state({
            let rooms = Rooms::default();
            let cleanup = rooms.clone();
            tokio::spawn(async move {
                loop {
                    time::sleep(Duration::from_secs(60)).await;
                    prune(&mut *cleanup.lock().await);
                }
            });
            rooms
        });
    println!("DalePlay · http://{}", listener.local_addr()?);
    axum::serve(listener, app).await
}

async fn upgrade(
    State(rooms): State<Rooms>,
    headers: HeaderMap,
    ws: WebSocketUpgrade,
) -> impl IntoResponse {
    let origin = headers
        .get(header::ORIGIN)
        .and_then(|value| value.to_str().ok());
    if origin.is_some_and(|value| {
        !value.starts_with("chrome-extension://") && !value.starts_with("moz-extension://")
    }) {
        return axum::http::StatusCode::FORBIDDEN.into_response();
    }
    ws.max_message_size(4096)
        .max_frame_size(4096)
        .on_upgrade(move |socket| session(socket, rooms))
}

async fn send(socket: &mut WebSocket, reply: Reply) -> bool {
    let Ok(text) = serde_json::to_string(&reply) else {
        return false;
    };
    matches!(
        time::timeout(
            Duration::from_secs(5),
            socket.send(Message::Text(text.into()))
        )
        .await,
        Ok(Ok(()))
    )
}

fn valid(playback: Playback) -> bool {
    playback.position.is_finite() && (0.0..=604_800.0).contains(&playback.position)
}

async fn admit(
    rooms: &Rooms,
    request: Request,
) -> Result<(Uuid, Option<Uuid>, watch::Receiver<RoomState>), &'static str> {
    let mut rooms = rooms.lock().await;
    prune(&mut rooms);
    match request {
        Request::Create { media, playback } if !media.is_empty() && valid(playback) => {
            create_room(&mut rooms, media, playback, Uuid::new_v4())
        }
        Request::Resume {
            code,
            key,
            media,
            playback,
        } if !rooms.contains_key(&code) => {
            if media.is_empty() || !valid(playback) || room_code(key, &media) != code {
                return Err("Invitación de anfitrión inválida.");
            }
            create_room(&mut rooms, media, playback, key)
        }
        Request::Join { code, ref media }
        | Request::Resume {
            code, ref media, ..
        } => {
            let room = rooms.get_mut(&code).ok_or("No se encontró la sala.")?;
            if &room.media != media {
                return Err("Abre el mismo video que el anfitrión.");
            }
            let state = room.state.borrow().clone();
            if state.participants >= 32
                || (!state.host_online
                    && state.participants == 31
                    && matches!(request, Request::Join { .. }))
            {
                return Err("La sala está llena.");
            }
            let key = match request {
                Request::Resume { key, playback, .. } => {
                    if room.host_key != key || !valid(playback) {
                        return Err("Invitación de anfitrión inválida.");
                    }
                    if room.state.borrow().host_online {
                        return Err("El anfitrión sigue conectado.");
                    }
                    room.state.send_modify(|state| {
                        state.timeline = Timeline::new(playback);
                        state.host_online = true;
                    });
                    Some(key)
                }
                _ => None,
            };
            room.empty_since = None;
            room.state.send_modify(|state| state.participants += 1);
            Ok((code, key, room.state.subscribe()))
        }
        _ => Err("Solicitud de sala inválida."),
    }
}

fn create_room(
    rooms: &mut HashMap<Uuid, Room>,
    media: String,
    playback: Playback,
    key: Uuid,
) -> Result<(Uuid, Option<Uuid>, watch::Receiver<RoomState>), &'static str> {
    if rooms.len() >= 500 {
        let oldest = rooms
            .iter()
            .filter_map(|(code, room)| room.empty_since.map(|time| (*code, time)))
            .min_by_key(|(_, time)| *time);
        if let Some((code, _)) = oldest {
            rooms.remove(&code);
        } else {
            return Err("El servidor alcanzó su límite de salas.");
        }
    }
    let code = room_code(key, &media);
    let (state, receiver) = watch::channel(RoomState {
        episode: None,
        timeline: Timeline::new(playback),
        participants: 1,
        host_online: true,
        shared_controls: false,
    });
    rooms.insert(
        code,
        Room {
            media,
            host_key: key,
            state,
            controls: watch::channel(playback.paused).0,
            seeks: watch::channel(playback.position).0,
            suggestions: watch::channel(String::new()).0,
            invitation: None,
            empty_since: None,
        },
    );
    Ok((code, Some(key), receiver))
}

async fn session(mut socket: WebSocket, rooms: Rooms) {
    let Ok(Some(Ok(Message::Text(first)))) =
        time::timeout(Duration::from_secs(10), socket.recv()).await
    else {
        return;
    };
    let Ok(request) = serde_json::from_str(&first) else {
        return;
    };
    if let Request::ResolveInvite { id } = request {
        if !valid_invite_id(&id) {
            send(&mut socket, Reply::Invitation { data: None }).await;
            return;
        }
        let data = {
            let mut rooms = rooms.lock().await;
            prune(&mut rooms);
            rooms
                .values()
                .filter_map(|r| r.invitation.as_ref())
                .find(|(token, _)| *token == id)
                .map(|(_, data)| data.clone())
        };
        send(&mut socket, Reply::Invitation { data }).await;
        return;
    }
    let (code, key, mut receiver) = match admit(&rooms, request).await {
        Ok(session) => session,
        Err(message) => {
            send(&mut socket, Reply::Error { message }).await;
            return;
        }
    };

    // Solo el anfitrión recibe solicitudes. Su reproductor confirma el cambio
    // y conserva la autoridad sobre la posición, incluso durante una búsqueda.
    let (mut controls, mut seeks, mut suggestions) = {
        let rooms = rooms.lock().await;
        let room = &rooms[&code];
        (
            room.controls.subscribe(),
            room.seeks.subscribe(),
            room.suggestions.subscribe(),
        )
    };
    if send(&mut socket, Reply::Joined { code, key }).await {
        let mut heartbeat = time::interval(Duration::from_secs(2));
        let mut last_seen = Instant::now();
        loop {
            tokio::select! {
                message = socket.recv() => match message {
                    Some(Ok(Message::Text(text))) => {
                        last_seen = Instant::now();
                        let request = serde_json::from_str(&text);
                        if let Ok(Request::Probe { nonce }) = request {
                            if !send(&mut socket, Reply::Pong { nonce }).await { break; }
                        } else if let Ok(Request::SaveInvite { id, data }) = &request
                            && key.is_some()
                        {
                            let saved = save_invite(&mut *rooms.lock().await, code, id, data);
                            if saved && !send(&mut socket, Reply::InviteSaved { id: id.clone() }).await {
                                break;
                            }
                        } else if let Ok(Request::SetControls { shared }) = request
                            && key.is_some() && let Some(room) = rooms.lock().await.get(&code)
                        {
                            room.state.send_if_modified(|state| {
                                let changed = state.shared_controls != shared;
                                state.shared_controls = shared;
                                changed
                            });
                            if !shared {
                                controls.borrow_and_update();
                                seeks.borrow_and_update();
                                suggestions.borrow_and_update();
                            }
                        } else if let Ok(Request::Seek { position }) = request
                            && key.is_none() && (0.0..=604_800.0).contains(&position)
                            && let Some(room) = rooms.lock().await.get(&code)
                            && room.state.borrow().shared_controls
                        {
                            room.seeks.send_replace(position);
                        } else if let Ok(Request::SetPaused { paused }) = request
                            && key.is_none() && let Some(room) = rooms.lock().await.get(&code)
                            && room.state.borrow().shared_controls
                        {
                            room.controls.send_replace(paused);
                        } else if let Ok(Request::Suggest { ref data, ref current }) = request
                            && key.is_none() && valid_episode(data) && current.len()==16
                            && let Some(room) = rooms.lock().await.get(&code)
                            && room.state.borrow().shared_controls
                            && room.state.borrow().episode.as_ref().is_some_and(|s|s.starts_with(current))
                        {
                            room.suggestions.send_replace(data.clone());
                        } else if let Ok(Request::Episode { ref data, playback }) = request
                            && key.is_some() && valid(playback)
                            && valid_episode(data)
                            && let Some(room) = rooms.lock().await.get(&code)
                            && room.media.starts_with("site:")
                        {
                            controls.borrow_and_update();
                            seeks.borrow_and_update();
                            suggestions.borrow_and_update();
                            room.state.send_modify(|state| {
                                state.episode = Some(data.clone());
                                state.timeline = Timeline::new(playback);
                            });
                        } else if let Ok(Request::Playback { playback }) = request
                            && key.is_some() && valid(playback)
                            && let Some(room) = rooms.lock().await.get(&code)
                        {
                            room.state.send_modify(|state| state.timeline = Timeline::new(playback));
                        }
                    }
                    Some(Ok(Message::Ping(_) | Message::Pong(_))) => {}
                    _ => break,
                },
                _ = suggestions.changed(), if key.is_some() => {
                    let data = suggestions.borrow_and_update().clone();
                    if !send(&mut socket,Reply::Suggest {data}).await {break;}
                },
                _ = seeks.changed(), if key.is_some() => {
                    let position = *seeks.borrow_and_update();
                    if !send(&mut socket, Reply::Seek { position }).await { break; }
                },
                _ = controls.changed(), if key.is_some() => {
                    let paused = *controls.borrow_and_update();
                    if !send(&mut socket, Reply::SetPaused { paused }).await { break; }
                },
                _ = receiver.changed() => {
                    let state = receiver.borrow_and_update().clone();
                    if !send_state(&mut socket, state).await { break; }
                },
                _ = heartbeat.tick() => {
                    if last_seen.elapsed() > Duration::from_secs(35) { break; }
                    let state = receiver.borrow().clone();
                    if !send_state(&mut socket, state).await { break; }
                }
            }
        }
    }
    let mut guard = rooms.lock().await;
    if let Some(room) = guard.get_mut(&code) {
        room.state.send_modify(|state| {
            state.participants -= 1;
            if key.is_some() {
                state.host_online = false;
                state.shared_controls = false;
                state.timeline = Timeline::new(Playback {
                    paused: true,
                    ..state.timeline.snapshot()
                });
            }
        });
        if room.state.borrow().participants == 0 {
            room.empty_since = Some(Instant::now());
        }
    }
}

async fn send_state(socket: &mut WebSocket, state: RoomState) -> bool {
    send(
        socket,
        Reply::State {
            episode: state.episode,
            playback: state.timeline.snapshot(),
            participants: state.participants,
            host_online: state.host_online,
            shared_controls: state.shared_controls,
        },
    )
    .await
}

async fn demo_audio() -> impl IntoResponse {
    const RATE: u32 = 8_000;
    const SIZE: u32 = RATE * 90;
    let mut wave = Vec::with_capacity(SIZE as usize + 44);
    wave.extend_from_slice(b"RIFF");
    wave.extend_from_slice(&(SIZE + 36).to_le_bytes());
    wave.extend_from_slice(b"WAVEfmt ");
    wave.extend_from_slice(&16u32.to_le_bytes());
    wave.extend_from_slice(&1u16.to_le_bytes());
    wave.extend_from_slice(&1u16.to_le_bytes());
    wave.extend_from_slice(&RATE.to_le_bytes());
    wave.extend_from_slice(&RATE.to_le_bytes());
    wave.extend_from_slice(&1u16.to_le_bytes());
    wave.extend_from_slice(&8u16.to_le_bytes());
    wave.extend_from_slice(b"data");
    wave.extend_from_slice(&SIZE.to_le_bytes());
    for i in 0..SIZE {
        let tick = i % RATE;
        wave.push(if tick < 240 && tick % 20 < 10 {
            143
        } else {
            128
        });
    }
    ([(header::CONTENT_TYPE, "audio/wav")], wave)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn invitations_are_bounded_and_unique_per_room() {
        let mut rooms = HashMap::new();
        let playback = Playback {
            position: 0.0,
            paused: true,
        };
        let (one, _, _) =
            create_room(&mut rooms, "first".into(), playback, Uuid::new_v4()).unwrap();
        let (two, _, _) =
            create_room(&mut rooms, "second".into(), playback, Uuid::new_v4()).unwrap();
        let id = "a".repeat(64);
        let data = "aB-_".repeat(20);
        assert!(!save_invite(&mut rooms, one, "bad", &data));
        assert!(!save_invite(&mut rooms, one, &id, &"x".repeat(3901)));
        assert!(!save_invite(&mut rooms, one, &id, &" ".repeat(80)));
        assert!(save_invite(&mut rooms, one, &id, &data));
        assert!(!save_invite(&mut rooms, two, &id, &data));
        assert!(save_invite(&mut rooms, one, &"b".repeat(64), &data));
        assert!(save_invite(&mut rooms, two, &id, &data));
    }

    #[tokio::test]
    async fn returning_host_has_a_reserved_seat() {
        let rooms = Rooms::default();
        let playback = Playback {
            position: 12.0,
            paused: true,
        };
        let media = String::from("sample");
        let (code, key, _) = admit(
            &rooms,
            Request::Create {
                media: media.clone(),
                playback,
            },
        )
        .await
        .unwrap();
        {
            let guard = rooms.lock().await;
            guard[&code].state.send_modify(|state| {
                state.participants = 31;
                state.host_online = false;
            });
        }
        assert!(matches!(
            admit(
                &rooms,
                Request::Join {
                    code,
                    media: media.clone()
                }
            )
            .await,
            Err("La sala está llena.")
        ));
        let (_, _, state) = admit(
            &rooms,
            Request::Resume {
                code,
                key: key.unwrap(),
                media,
                playback,
            },
        )
        .await
        .unwrap();
        assert!(state.borrow().host_online);
        assert_eq!(state.borrow().participants, 32);
    }

    #[test]
    fn retention_and_capacity() {
        let mut rooms = HashMap::new();
        let paused = Playback {
            position: 37.0,
            paused: true,
        };
        for _ in 0..500 {
            let _ = create_room(&mut rooms, "test".into(), paused, Uuid::new_v4()).unwrap();
        }
        assert!(create_room(&mut rooms, "test".into(), paused, Uuid::new_v4()).is_err());
        let first = *rooms.keys().next().unwrap();
        rooms.get_mut(&first).unwrap().empty_since = Some(Instant::now());
        let (new, _, _) = create_room(&mut rooms, "test".into(), paused, Uuid::new_v4()).unwrap();
        assert!(!rooms.contains_key(&first));
        rooms.get_mut(&new).unwrap().empty_since = Some(Instant::now() - RETENTION);
        prune(&mut rooms);
        assert_eq!(rooms.len(), 499);
        assert!(!rooms.contains_key(&new));
        let mut timeline = Timeline::new(paused);
        timeline.updated_at -= Duration::from_secs(901);
        assert_eq!(timeline.snapshot().position, 37.0);
    }
}
