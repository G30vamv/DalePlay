use futures_util::{SinkExt, StreamExt};
use std::sync::Mutex;
use tauri::{ipc::Channel, State};
use tokio::{
    sync::mpsc,
    time::{timeout, Duration},
};
use tokio_tungstenite::{connect_async, tungstenite::Message};

#[derive(Default)]
pub struct Connection(Mutex<Option<(u32, mpsc::Sender<String>)>>);

const ONLINE: &str = "wss://daleplay-ny15.onrender.com/room";
const LOCAL: &str = "ws://127.0.0.1:3190/room";

#[tauri::command]
pub async fn lookup_invitation(online: bool, id: String) -> Result<String, ()> {
    if id.len() != 64 || !id.bytes().all(|c| c.is_ascii_hexdigit()) {
        return Err(());
    }
    timeout(Duration::from_secs(35), async {
        let (mut socket, _) = connect_async(if online { ONLINE } else { LOCAL })
            .await
            .map_err(|_| ())?;
        let request = serde_json::json!({"type":"resolve_invite","id":id});
        socket
            .send(Message::Text(request.to_string().into()))
            .await
            .map_err(|_| ())?;
        while let Some(Ok(message)) = socket.next().await {
            if let Message::Text(text) = message {
                let reply: serde_json::Value = serde_json::from_str(&text).map_err(|_| ())?;
                return reply["data"]
                    .as_str()
                    .filter(|s| s.len() <= 3900)
                    .map(str::to_owned)
                    .ok_or(());
            }
        }
        Err(())
    })
    .await
    .map_err(|_| ())?
}

#[tauri::command]
pub fn open_room(
    online: bool,
    id: u32,
    events: Channel<String>,
    connection: State<'_, Connection>,
) {
    let (tx, mut rx) = mpsc::channel::<String>(32);
    *connection.0.lock().unwrap() = Some((id, tx));
    tauri::async_runtime::spawn(async move {
        let url = if online { ONLINE } else { LOCAL };
        if let Ok(Ok((mut socket, _))) = timeout(Duration::from_secs(60), connect_async(url)).await
        {
            let _ = events.send("open".into());
            let mut last_reply = tokio::time::Instant::now();
            loop {
                tokio::select! {
                    request = rx.recv() => {
                        let Some(text) = request else { break };
                        if !matches!(timeout(Duration::from_secs(5), socket.send(Message::Text(text.into()))).await, Ok(Ok(()))) { break; }
                    }
                    reply = socket.next() => match reply {
                        Some(Ok(Message::Text(data))) => {
                            last_reply = tokio::time::Instant::now();
                            if events.send(data.to_string()).is_err() { break; }
                        },
                        Some(Ok(Message::Ping(_) | Message::Pong(_))) => {},
                        _ => break,
                    },
                    _ = tokio::time::sleep_until(last_reply + Duration::from_secs(40)) => break,
                }
            }
        }
        let _ = events.send("close".into());
    });
}

#[tauri::command]
pub async fn room_message(
    id: u32,
    text: Option<String>,
    connection: State<'_, Connection>,
) -> Result<(), ()> {
    let sender = {
        let mut guard = connection.0.lock().unwrap();
        let (current, tx) = guard.as_ref().ok_or(())?;
        if *current != id {
            return Err(());
        }
        if text.is_none() {
            guard.take();
            return Ok(());
        }
        tx.clone()
    };
    sender.send(text.unwrap()).await.map_err(|_| ())
}

#[tauri::command]
pub async fn send_report(report: serde_json::Value) -> Result<(), ()> {
    if !crate::report::valid(&report) {
        return Err(());
    }
    timeout(Duration::from_secs(15), async {
        let (mut socket, _) = connect_async("wss://daleplay-ny15.onrender.com/diagnostics")
            .await
            .map_err(|_| ())?;
        socket
            .send(Message::Text(report.to_string().into()))
            .await
            .map_err(|_| ())?;
        match socket.next().await {
            Some(Ok(Message::Text(reply))) if reply == "ok" => Ok(()),
            _ => Err(()),
        }
    })
    .await
    .map_err(|_| ())?
}
