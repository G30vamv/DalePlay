#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]
use tauri::Manager;
mod browsers;
mod transport;

#[tauri::command]
fn room_checked(app: tauri::AppHandle) {
    if std::env::args().any(|arg| arg == "--check-room") {
        println!("PASS WebView y sala");
        app.exit(0);
    }
}

fn main() {
    tauri::Builder::default()
        .manage(transport::Connection::default())
        .invoke_handler(tauri::generate_handler![
            browsers::detected,
            browsers::profiles,
            browsers::install,
            browsers::prepare,
            browsers::open_browser,
            room_checked,
            transport::open_room,
            transport::room_message
        ])
        .on_page_load(|window, payload| {
            if payload.event() == tauri::webview::PageLoadEvent::Finished
                && std::env::args().any(|arg| arg == "--check-room")
                && std::env::args().any(|arg| arg == "--seconds")
            {
                let _ = window.eval(include_str!("check.js"));
            }
        })
        .setup(|app| {
            let window = app.get_webview_window("main").unwrap();
            let mut args = std::env::args();
            if args.any(|arg| arg == "--seconds") {
                let seconds = args
                    .next()
                    .and_then(|s| s.parse::<u64>().ok())
                    .unwrap_or(3)
                    .clamp(1, 10);
                let primary = window.primary_monitor()?.ok_or("Sin monitor principal")?;
                let other = window
                    .available_monitors()?
                    .into_iter()
                    .find(|m| m.position() != primary.position())
                    .ok_or("Sin monitor secundario")?;
                window.set_position(*other.position())?;
                window.set_size(tauri::PhysicalSize::new(
                    other.size().width.min(860),
                    other.size().height.min(640),
                ))?;
                let handle = app.handle().clone();
                std::thread::spawn(move || {
                    std::thread::sleep(std::time::Duration::from_secs(seconds));
                    handle.exit(if std::env::args().any(|arg| arg == "--check-room") {
                        1
                    } else {
                        0
                    });
                });
            }
            window.show()?;
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("Error al abrir DalePlay");
}
