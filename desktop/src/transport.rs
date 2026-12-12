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
        let url = if online {
            "wss://daleplay-ny15.onrender.com/room"
        } else {
            "ws://127.0.0.1:3190/room"
        };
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
