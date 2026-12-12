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
    let files = if firefox {
        package!(
            "extension-firefox",
            "manifest.json",
            "media.js",
            "invite.js",
            "player.js",
            "worker.js",
            "popup.html",
            "popup.js",
            "popup.css"
        )
    } else {
        package!(
            "extension-online",
            "manifest.json",
            "media.js",
            "invite.js",
            "player.js",
            "worker.js",
            "popup.html",
            "popup.js",
            "popup.css"
        )
    };
    let directory = root
        .join(if firefox { "Firefox" } else { "Chromium" })
        .join(env!("CARGO_PKG_VERSION"))
        .join("shared-controls");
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
pub fn prepare(app: tauri::AppHandle, name: String) -> Result<String, ()> {
    let browser = lookup(&name)?;
    let root = app
        .path()
        .app_local_data_dir()
        .map_err(|_| ())?
        .join("Extensions");
    let target = extract(&root, browser.name == "Firefox").map_err(|_| ())?;
    Ok(target.to_string_lossy().into_owned())
}

#[tauri::command]
pub fn profiles(name: String) -> Vec<(String, String)> {
    if !cfg!(windows) {
        return Vec::new();
    }
    let relative = match name.as_str() {
        "Brave" => "BraveSoftware/Brave-Browser",
        "Chrome" => "Google/Chrome",
        "Edge" => "Microsoft/Edge",
        "Chromium" => "Chromium",
        "Vivaldi" => "Vivaldi",
        _ => return Vec::new(),
    };
    let Some(local) = std::env::var_os("LOCALAPPDATA") else {
        return Vec::new();
    };
    let root = PathBuf::from(local).join(relative).join("User Data");
    let Some(state) = fs::read(root.join("Local State"))
        .ok()
        .and_then(|data| serde_json::from_slice::<serde_json::Value>(&data).ok())
    else {
        return Vec::new();
    };
    let Some(cache) = state["profile"]["info_cache"].as_object() else {
        return Vec::new();
    };
    cache
        .iter()
        .filter(|(id, _)| {
            let safe = id.as_str() == "Default"
                || id
                    .strip_prefix("Profile ")
                    .is_some_and(|s| !s.is_empty() && s.bytes().all(|n| n.is_ascii_digit()));
            safe && root.join(id).join("Preferences").is_file()
        })
        .map(|(id, info)| (id.clone(), info["name"].as_str().unwrap_or(id).to_string()))
        .collect()
}

#[tauri::command]
pub async fn install(app: tauri::AppHandle, name: String, profile: String) -> Result<String, ()> {
    if !profiles(name.clone()).iter().any(|(id, _)| id == &profile) {
        return Err(());
    }
    let folder = prepare(app, name.clone())?;
    tauri::async_runtime::spawn_blocking(move || {
        let browser = lookup(&name)?;
        let program = executable(browser).ok_or(())?;
        let marker = format!(
            "127.0.0.1:0/daleplay-{:x}",
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .map_err(|_| ())?
                .as_nanos()
        );
        Command::new(&program)
            .arg(format!("--profile-directory={profile}"))
            .arg("--force-renderer-accessibility")
            .arg("--new-window")
            .arg(format!("http://{marker}"))
            .spawn()
            .map_err(|_| ())?;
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
            assert!(manifest.contains("https://daleplay-ny15.onrender.com/"));
        }
        fs::remove_dir_all(root).unwrap();
    }
}
