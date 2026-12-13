use super::*;
use std::sync::LazyLock;

#[derive(Default)]
struct Recent(HashMap<String, Instant>);

impl Recent {
    fn accept(&mut self, id: &str) -> Option<bool> {
        self.0
            .retain(|_, at| at.elapsed() < Duration::from_secs(86400));
        if self.0.contains_key(id) {
            return Some(false);
        }
        if self.0.len() >= 2048
            || self
                .0
                .values()
                .filter(|at| at.elapsed() < Duration::from_secs(60))
                .count()
                >= 60
        {
            return None;
        }
        self.0.insert(id.to_owned(), Instant::now());
        Some(true)
    }
}

pub async fn upgrade(headers: HeaderMap, ws: WebSocketUpgrade) -> impl IntoResponse {
    if headers.contains_key(header::ORIGIN) {
        return axum::http::StatusCode::FORBIDDEN.into_response();
    }
    ws.max_message_size(512)
        .max_frame_size(512)
        .on_upgrade(|mut socket| async move {
            static RECENT: LazyLock<Mutex<Recent>> = LazyLock::new(Mutex::default);
            let Ok(Some(Ok(Message::Text(text)))) =
                time::timeout(Duration::from_secs(5), socket.recv()).await
            else {
                return;
            };
            let Ok(mut data) = serde_json::from_str::<serde_json::Value>(&text) else {
                return;
            };
            if !report::valid(&data) {
                return;
            }
            let accepted = RECENT.lock().await.accept(data["id"].as_str().unwrap());
            let Some(fresh) = accepted else { return };
            if fresh {
                data.as_object_mut().unwrap().remove("id");
                println!("daleplay_sync_error {data}");
            }
            let _ = time::timeout(
                Duration::from_secs(2),
                socket.send(Message::Text("ok".into())),
            )
            .await;
        })
}

#[test]
fn repeat_is_acknowledged_once_and_rate_is_bounded() {
    let mut seen = Recent::default();
    for n in 0..60 {
        assert_eq!(seen.accept(&n.to_string()), Some(true));
    }
    assert_eq!(seen.accept("0"), Some(false));
    assert_eq!(seen.accept("extra"), None);
}
