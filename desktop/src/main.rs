#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]
use tauri::Manager;
mod browsers;
mod connector;
mod transport;
#[path = "../../src/report.rs"]
mod report;

#[tauri::command]
fn connector_checked(result: String) {
    #[cfg(not(debug_assertions))]
    let _ = result;
    #[cfg(debug_assertions)]
    if std::env::args().any(|arg| arg == "--check-connector-room")
        && std::env::args().any(|arg| arg == "--seconds")
        && result.len() <= 80
        && result
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
    {
        println!("CHECK {result}");
    }
}

#[tauri::command]
fn room_checked(app: tauri::AppHandle) {
    if std::env::args().any(|arg| arg == "--check-room") {
        println!("PASS WebView y sala");
        app.exit(0);
    }
}

fn main() {
    #[cfg(all(windows, debug_assertions))]
    if std::env::args().any(|arg| arg == "--check-install-connector") {
        browsers::check_registration();
        return;
    }
    tauri::Builder::default()
        .manage(transport::Connection::default())
        .manage(connector::Connector::default())
        .invoke_handler(tauri::generate_handler![
            connector::connector_control,
            connector_checked,
            browsers::detected,
            browsers::automatic_supported,
            browsers::install,
            browsers::prepare,
            browsers::register_store,
            browsers::store_available,
            browsers::open_browser,
            room_checked,
            transport::send_report,
            transport::open_room,
            transport::lookup_invitation,
            transport::room_message
        ])
        .on_page_load(|window, payload| {
            if payload.event() == tauri::webview::PageLoadEvent::Finished
            {
                let _ = window.eval(format!("(() => {{ const demo='http://127.0.0.1:3190/'; const roomPattern=/^[a-f0-9-]{{36}}$/i; {} window.inviteTools={{sealInvite,resolveInvite,wireIdentity,publicPage,episodePage,encode,decode}}; }})();", include_str!(concat!(env!("OUT_DIR"), "/connector/media.js"))));
                let _ = window.eval(include_str!("connector.js"));
                #[cfg(debug_assertions)]
                if std::env::args().any(|arg| arg == "--check-connector-room")
                    && std::env::args().any(|arg| arg == "--seconds")
                {
                    let code = std::env::var("DALEPLAY_TEST_ROOM").unwrap_or_default();
                    let _ = window.eval(format!(
                        "({})({})",
                        include_str!("check-connector-room.js"),
                        serde_json::json!(code)
                    ));
                }
                #[cfg(debug_assertions)]
                if std::env::args().any(|arg| arg == "--check-connector")
                    && std::env::args().any(|arg| arg == "--seconds")
                {
                    let _ = window.eval(include_str!("check-connector.js"));
                }
            }
            if payload.event() == tauri::webview::PageLoadEvent::Finished
                && std::env::args().any(|arg| arg == "--check-room")
                && std::env::args().any(|arg| arg == "--seconds")
            {
                let _ = window.eval(include_str!("check.js"));
            }
        })
        .setup(|app| {
            #[cfg(windows)]
            if !std::env::args().any(|arg| arg == "--seconds") {
                let _ = browsers::repair_brave();
            }
            connector::listen(app.handle().clone());
            let window = app.get_webview_window("main").unwrap();
            let mut args = std::env::args();
            #[cfg(all(windows,debug_assertions))]
            let test_copy = connector::preview_pipe::folder().is_some_and(|dir|
                dir.join("test-only").is_file() && std::env::current_exe().ok() == Some(dir.join("DalePlay.exe")));
            #[cfg(not(all(windows,debug_assertions)))]
            let test_copy = false;
            if args.any(|arg| arg == "--seconds") || test_copy {
                let seconds = args
                    .next()
                    .and_then(|s| s.parse::<u64>().ok())
                    .unwrap_or(3)
                    .clamp(1, if cfg!(debug_assertions) && std::env::args().any(|v| v == "--check-connector-room") { 18 } else { 10 });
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
