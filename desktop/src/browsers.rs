use std::{
    fs, io,
    path::{Path, PathBuf},
    process::Command,
};
use tauri::Manager;

struct Browser {
    name: &'static str,
    windows: &'static str,
    mac: &'static str,
    linux: &'static str,
    page: &'static str,
}

macro_rules! browser {
    ($name:literal, $win:literal, $mac:literal, $linux:literal, $page:literal) => {
        Browser {
            name: $name,
            windows: $win,
            mac: $mac,
            linux: $linux,
            page: $page,
        }
    };
}

const BROWSERS: &[Browser] = &[
    browser!(
        "Chrome",
        "Google/Chrome/Application/chrome.exe",
        "Google Chrome",
        "google-chrome",
        "chrome://extensions/"
    ),
    browser!(
        "Edge",
        "Microsoft/Edge/Application/msedge.exe",
        "Microsoft Edge",
        "microsoft-edge",
        "edge://extensions/"
    ),
    browser!(
        "Brave",
        "BraveSoftware/Brave-Browser/Application/brave.exe",
        "Brave Browser",
        "brave-browser",
        "brave://extensions/"
    ),
    browser!(
        "Firefox",
        "Mozilla Firefox/firefox.exe",
        "Firefox",
        "firefox",
        "about:debugging#/runtime/this-firefox"
    ),
    browser!(
        "Chromium",
        "Chromium/Application/chrome.exe",
        "Chromium",
        "chromium",
        "chrome://extensions/"
    ),
    browser!(
        "Opera",
        "Programs/Opera/launcher.exe",
        "Opera",
        "opera",
        "opera://extensions/"
    ),
    browser!(
        "Opera GX",
        "Programs/Opera GX/launcher.exe",
        "Opera GX",
        "",
        "opera://extensions/"
    ),
    browser!(
        "Vivaldi",
        "Vivaldi/Application/vivaldi.exe",
        "Vivaldi",
        "vivaldi",
        "vivaldi://extensions/"
    ),
];

fn executable(browser: &Browser) -> Option<PathBuf> {
    let candidates: Vec<PathBuf> = if cfg!(windows) {
        ["ProgramFiles", "ProgramFiles(x86)", "LOCALAPPDATA"]
            .into_iter()
            .filter_map(std::env::var_os)
            .flat_map(|base| {
                let root = PathBuf::from(base);
                let relative = browser.windows.trim_start_matches("Programs/");
                let mut paths = vec![root.join(browser.windows)];
                if browser.name.starts_with("Opera") {
                    paths.push(root.join(relative));
                    paths.push(root.join(relative).with_file_name("opera.exe"));
                    paths.push(root.join(browser.windows).with_file_name("opera.exe"));
                }
                paths
            })
            .collect()
    } else if cfg!(target_os = "macos") {
        let mut roots = vec![PathBuf::from("/Applications")];
        if let Some(home) = std::env::var_os("HOME") {
            roots.push(PathBuf::from(home).join("Applications"));
        }
        roots
            .into_iter()
            .map(|root| root.join(format!("{}.app", browser.mac)))
            .collect()
    } else {
        if browser.linux.is_empty() {
            return None;
        }
        ["/usr/bin", "/usr/local/bin", "/snap/bin"]
            .into_iter()
            .flat_map(|root| {
                let bin = Path::new(root);
                [
                    bin.join(browser.linux),
                    bin.join(format!("{}-stable", browser.linux)),
                    bin.join(format!("{}-browser", browser.linux)),
                ]
            })
            .collect()
    };
    candidates.into_iter().find(|path| {
        if cfg!(target_os = "macos") {
            path.is_dir()
        } else {
            path.is_file()
        }
    })
}

#[tauri::command]
pub fn detected() -> Vec<&'static str> {
    BROWSERS
        .iter()
        .filter(|b| executable(b).is_some())
        .map(|b| b.name)
        .collect()
}

fn lookup(name: &str) -> Result<&'static Browser, ()> {
    BROWSERS.iter().find(|b| b.name == name).ok_or(())
}

#[tauri::command]
pub fn open_browser(name: String) -> Result<&'static str, ()> {
    let browser = lookup(&name)?;
    let program = executable(browser).ok_or(())?;
    let mut command = if cfg!(target_os = "macos") {
        let mut open = Command::new("/usr/bin/open");
        open.arg("-a").arg(program);
        open
    } else {
        Command::new(program)
    };
    command.arg(browser.page).spawn().map_err(|_| ())?;
    Ok(browser.page)
}

macro_rules! package {
    ($dir:literal, $($file:literal),*) => {
        &[$(($file, include_bytes!(concat!(env!("OUT_DIR"), "/", $dir, "/", $file)).as_slice())),*]
    };
}

fn extract(root: &Path, firefox: bool) -> io::Result<PathBuf> {
    let files: &[(&str, &[u8])] = if firefox {
        package!(
            "connector-firefox",
            "manifest.json",
            "media.js",
            "probe.js",
            "player.js",
            "worker.js",
            "popup.html",
            "popup.js",
            "16.png",
            "32.png",
            "48.png",
            "128.png"
        )
    } else {
        package!(
            "connector",
            "manifest.json",
            "media.js",
            "probe.js",
            "player.js",
            "worker.js",
            "popup.html",
            "popup.js",
            "16.png",
            "32.png",
            "48.png",
            "128.png"
        )
    };
    let directory = root
        .join(if firefox { "Firefox" } else { "Connector" })
        .join(env!("CARGO_PKG_VERSION"))
        .join("native-v3");
    fs::create_dir_all(&directory)?;
    for (name, content) in files {
        let file = directory.join(name);
        match fs::OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(&file)
        {
            Ok(mut output) => std::io::Write::write_all(&mut output, content)?,
            Err(error)
                if error.kind() == io::ErrorKind::AlreadyExists && fs::read(file)? == *content => {}
            Err(error) => return Err(error),
        }
    }
    Ok(if firefox {
        directory.join("manifest.json")
    } else {
        directory
    })
}

#[tauri::command]
pub fn store_available(name: String) -> bool {
    use crate::connector::preview_pipe::{CHROME_STORE, EDGE_STORE};
    name == "Firefox" || CHROME_STORE.is_some() || (name == "Edge" && EDGE_STORE.is_some())
}

#[tauri::command]
pub fn register_store(name: String) -> Result<(), ()> {
    let browser = lookup(&name)?;
    if !store_available(name) {
        return Err(());
    }
    register_connector(browser.name).map_err(|_| ())
}

fn register_connector(browser: &str) -> io::Result<()> {
    use crate::connector::preview_pipe::{folder, origins, FIREFOX};
    let root = folder().ok_or(io::ErrorKind::NotFound)?;
    #[cfg(unix)]
    crate::connector::preview_pipe::name().ok_or(io::ErrorKind::PermissionDenied)?;
    fs::create_dir_all(&root)?;
    let program = std::env::current_exe()?;
    let app = root.join("DalePlay.exe");
    if program != app {
        #[cfg(all(windows, not(target_env = "msvc")))]
        if program.with_file_name("WebView2Loader.dll").is_file() {
            fs::copy(
                program.with_file_name("WebView2Loader.dll"),
                root.join("WebView2Loader.dll"),
            )?;
        }
        fs::copy(&program, &app)?;
    }
    let host = root.join("DalePlayHost.exe");
    let binary = include_bytes!(concat!(env!("OUT_DIR"), "/DalePlayHost.exe"));
    if fs::read(&host).ok().as_deref() != Some(binary.as_slice()) {
        fs::write(&host, binary)?;
    }
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        fs::set_permissions(&host, fs::Permissions::from_mode(0o700))?;
    }
    let mut data = serde_json::json!({
        "name":"app.daleplay.connector","description":"DalePlay Connector","type":"stdio","path":host
    });
    if browser == "Firefox" {
        data["allowed_extensions"] = serde_json::json!([FIREFOX]);
    } else {
        data["allowed_origins"] = serde_json::json!(origins());
    }
    #[cfg(windows)]
    let manifest = root.join(if browser == "Firefox" {
        "firefox.json"
    } else {
        "native.json"
    });
    #[cfg(unix)]
    let manifest = {
        let home = PathBuf::from(std::env::var_os("HOME").ok_or(io::ErrorKind::NotFound)?);
        let base = if cfg!(target_os = "macos") {
            home.join("Library/Application Support")
                .join(match browser {
                    "Firefox" => "Mozilla",
                    "Chrome" => "Google/Chrome",
                    "Edge" => "Microsoft Edge",
                    "Brave" => "BraveSoftware/Brave-Browser",
                    "Chromium" => "Chromium",
                    "Vivaldi" => "Vivaldi",
                    _ => return Err(io::ErrorKind::Unsupported.into()),
                })
                .join("NativeMessagingHosts")
        } else if browser == "Firefox" {
            home.join(".mozilla/native-messaging-hosts")
        } else {
            std::env::var_os("XDG_CONFIG_HOME")
                .map(PathBuf::from)
                .filter(|p| p.is_absolute())
                .unwrap_or_else(|| home.join(".config"))
                .join(match browser {
                    "Chrome" => "google-chrome",
                    "Edge" => "microsoft-edge",
                    "Brave" => "BraveSoftware/Brave-Browser",
                    "Chromium" => "chromium",
                    "Vivaldi" => "vivaldi",
                    _ => return Err(io::ErrorKind::Unsupported.into()),
                })
                .join("NativeMessagingHosts")
        };
        fs::create_dir_all(&base)?;
        base.join("app.daleplay.connector.json")
    };
    fs::write(&manifest, serde_json::to_vec(&data)?)?;
    #[cfg(windows)]
    register_manifest(browser, &manifest)?;
    Ok(())
}

#[cfg(windows)]
fn manifest_key(browser: &str) -> io::Result<String> {
    let vendor = match browser {
        "Firefox" => "Mozilla",
        "Edge" => r"Microsoft\Edge",
        // Brave reads the Chrome and Chromium host registries on Windows.
        "Brave" | "Chromium" | "Chrome" | "Opera" | "Opera GX" => r"Google\Chrome",
        "Vivaldi" => "Vivaldi",
        _ => return Err(io::ErrorKind::InvalidInput.into()),
    };
    Ok(format!(
        r"Software\{vendor}\NativeMessagingHosts\app.daleplay.connector"
    ))
}

#[cfg(windows)]
fn register_manifest(browser: &str, manifest: &Path) -> io::Result<()> {
    let user = winreg::RegKey::predef(winreg::enums::HKEY_CURRENT_USER);
    let (key, _) = user.create_subkey(manifest_key(browser)?)?;
    key.set_value("", &manifest.as_os_str().to_owned())
}

#[cfg(windows)]
const LEGACY_BRAVE: &str =
    r"Software\BraveSoftware\Brave-Browser\NativeMessagingHosts\app.daleplay.connector";

#[cfg(windows)]
fn migrate_brave(user: &winreg::RegKey, root: &Path) -> io::Result<bool> {
    use std::ffi::OsString;
    let manifest = root.join("native.json");
    let old = match user.open_subkey(LEGACY_BRAVE) {
        Ok(old) => old,
        Err(e) if e.kind() == io::ErrorKind::NotFound => return Ok(false),
        Err(e) => return Err(e),
    };
    if old.get_value::<OsString, _>("")? != manifest.as_os_str() || !manifest.is_file() {
        return Ok(false);
    }
    let dest = manifest_key("Brave")?;
    match user.open_subkey(&dest) {
        Ok(key) => match key.get_value::<OsString, _>("") {
            Ok(_) => return Ok(false), // Never overwrite an existing registration at startup.
            Err(e) if e.kind() == io::ErrorKind::NotFound => (),
            Err(e) => return Err(e),
        },
        Err(e) if e.kind() == io::ErrorKind::NotFound => (),
        Err(e) => return Err(e),
    }
    let host = root.join("DalePlayHost.exe");
    let data: serde_json::Value = serde_json::from_slice(&fs::read(&manifest)?)?;
    if !host.is_file()
        || data["path"].as_str().map(Path::new) != Some(host.as_path())
        || data["name"] != "app.daleplay.connector"
        || data["type"] != "stdio"
        || data["allowed_origins"] != serde_json::json!(crate::connector::preview_pipe::origins())
    {
        return Ok(false);
    }
    user.create_subkey(dest)?
        .0
        .set_value("", &manifest.into_os_string())?;
    Ok(true)
}

#[cfg(windows)]
pub fn repair_brave() -> io::Result<bool> {
    let user = winreg::RegKey::predef(winreg::enums::HKEY_CURRENT_USER);
    let root = crate::connector::preview_pipe::folder().ok_or(io::ErrorKind::NotFound)?;
    migrate_brave(&user, &root)
}

#[cfg(all(windows, debug_assertions))]
pub fn check_registration() {
    let root = crate::connector::preview_pipe::folder().unwrap();
    assert!(root.join("test-only").is_file());
    register_connector("Chrome").unwrap();
    let path = extract(&root, false).unwrap();
    assert!(path.join("probe.js").is_file());
    println!("PASS registro local");
}

#[tauri::command]
pub fn prepare(app: tauri::AppHandle, name: String) -> Result<String, ()> {
    let browser = lookup(&name)?;
    let root = app
        .path()
        .app_local_data_dir()
        .map_err(|_| ())?
        .join("Extensions");
    let target = extract(&root, browser.name == "Firefox").map_err(|_| ())?;
    register_connector(browser.name).map_err(|_| ())?;
    Ok(target.to_string_lossy().into_owned())
}

#[tauri::command]
pub fn automatic_supported(name: String) -> bool {
    cfg!(windows)
        && matches!(
            name.as_str(),
            "Chrome" | "Chromium" | "Brave" | "Edge" | "Vivaldi"
        )
}

#[tauri::command]
pub async fn install(app: tauri::AppHandle, name: String) -> Result<String, ()> {
    let browser = lookup(&name)?;
    let program = executable(browser).ok_or(())?;
    if !automatic_supported(name.clone()) {
        return Err(());
    }
    let folder = prepare(app, name)?;
    tauri::async_runtime::spawn_blocking(move || {
        let marker = format!(
            "127.0.0.1:0/daleplay-{:x}",
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .map_err(|_| ())?
                .as_nanos()
        );
        run_install(&program, browser.page, &marker, &folder)
    })
    .await
    .map_err(|_| ())?
}

#[cfg(not(windows))]
fn run_install(_: &Path, _: &str, _: &str, _: &str) -> Result<String, ()> {
    Err(())
}

#[cfg(windows)]
fn run_install(program: &Path, page: &str, marker: &str, folder: &str) -> Result<String, ()> {
    use std::os::windows::process::CommandExt;
    let shell = PathBuf::from(std::env::var_os("SystemRoot").ok_or(())?)
        .join("System32/WindowsPowerShell/v1.0/powershell.exe");
    let result = Command::new(shell)
        .args([
            "-NoProfile",
            "-NonInteractive",
            "-Command",
            include_str!("install.ps1"),
        ])
        .env("DALEPLAY_EXE", program)
        .env("DALEPLAY_PAGE", page)
        .env("DALEPLAY_MARK", marker)
        .env("DALEPLAY_DIR", folder)
        .creation_flags(0x08000000)
        .output()
        .map_err(|_| ())?;
    let status = String::from_utf8_lossy(&result.stdout).trim().to_string();
    if result.status.success() && matches!(status.as_str(), "installed" | "existing") {
        Ok(status)
    } else {
        Err(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[cfg(windows)]
    #[test]
    fn brave_registration_and_upgrade() {
        let dest = manifest_key("Brave").unwrap();
        assert_eq!(
            dest,
            r"Software\Google\Chrome\NativeMessagingHosts\app.daleplay.connector"
        );
        let id = format!(
            "DalePlayTest-{}-{}",
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        );
        let root = std::env::temp_dir().join(&id);
        fs::create_dir(&root).unwrap();
        let user = winreg::RegKey::predef(winreg::enums::HKEY_CURRENT_USER);
        let path = format!(r"Software\{id}");
        let (test, _) = user.create_subkey(&path).unwrap();
        assert!(!migrate_brave(&test, &root).unwrap());
        let file = root.join("native.json");
        let host = root.join("DalePlayHost.exe");
        let legacy = test.create_subkey(LEGACY_BRAVE).unwrap().0;
        legacy
            .set_value("", &file.clone().into_os_string())
            .unwrap();
        assert!(!migrate_brave(&test, &root).unwrap());
        fs::write(&host, []).unwrap();
        fs::write(
            &file,
            serde_json::json!({"path":host,"name":"app.daleplay.connector",
            "type":"stdio","allowed_origins":crate::connector::preview_pipe::origins()})
            .to_string(),
        )
        .unwrap();
        assert!(migrate_brave(&test, &root).unwrap());
        assert!(!migrate_brave(&test, &root).unwrap());
        let key = test.create_subkey(dest).unwrap().0;
        assert_eq!(
            key.get_value::<std::ffi::OsString, _>("").unwrap(),
            file.as_os_str()
        );
        key.set_value("", &"other").unwrap();
        assert!(!migrate_brave(&test, &root).unwrap());
        assert_eq!(key.get_value::<String, _>("").unwrap(), "other");
        drop((key, legacy, test));
        user.delete_subkey_all(path).unwrap();
        fs::remove_dir_all(root).unwrap();
    }
    #[cfg(windows)]
    #[test]
    fn automatic_installation_only_for_supported_browsers() {
        for name in ["Chrome", "Chromium", "Brave", "Vivaldi", "Edge"] {
            assert!(automatic_supported(name.into()));
        }
        for name in ["Firefox", "Opera", "../Chrome"] {
            assert!(!automatic_supported(name.into()));
        }
    }
    #[test]
    fn packages_are_separate_and_repeatable() {
        let root = std::env::temp_dir().join(format!(
            "daleplay-{}-{}",
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        fs::create_dir(&root).unwrap();
        assert!(lookup("../example").is_err());
        for browser in BROWSERS {
            let firefox = browser.name == "Firefox";
            let path = extract(&root, firefox).unwrap();
            assert_eq!(path, extract(&root, firefox).unwrap());
            let file = if firefox {
                path
            } else {
                path.join("manifest.json")
            };
            let manifest = fs::read_to_string(file).unwrap();
            assert_eq!(manifest.contains("service_worker"), !firefox);
            assert!(manifest.contains("nativeMessaging"));
            assert_eq!(manifest.contains("connector@daleplay.app"), firefox);
        }
        fs::remove_dir_all(root).unwrap();
    }
}
