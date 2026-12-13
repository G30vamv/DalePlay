use std::{fs, path::PathBuf};

pub const ORIGIN: &str = "chrome-extension://bohoekagghnhfppfkiffjnehlogbdjek/";

pub const FIREFOX: &str = "connector@daleplay.app";
pub const CHROME_STORE: Option<&str> = option_env!("DALEPLAY_CHROME_ID");
pub const EDGE_STORE: Option<&str> = option_env!("DALEPLAY_EDGE_ID");

pub fn origins() -> Vec<String> {
    let mut list = vec![ORIGIN.to_owned()];
    for id in [CHROME_STORE, EDGE_STORE].into_iter().flatten() {
        assert!(id.len() == 32 && id.bytes().all(|b| (b'a'..=b'p').contains(&b)));
        list.push(format!("chrome-extension://{id}/"));
    }
    list
}

#[cfg(unix)]
pub fn name() -> Option<PathBuf> {
    use std::os::unix::fs::{DirBuilderExt, MetadataExt};
    let root = folder()?;
    if !root.exists() {
        fs::DirBuilder::new().mode(0o700).create(&root).ok()?;
    }
    let meta = root.symlink_metadata().ok()?;
    (meta.is_dir() && meta.mode() & 0o077 == 0).then(|| root.join("connector.sock"))
}

pub fn folder() -> Option<PathBuf> {
    #[cfg(unix)]
    return Some(PathBuf::from(std::env::var_os("HOME")?).join(".daleplay"));
    #[cfg(windows)]
    Some(
        PathBuf::from(std::env::var_os("LOCALAPPDATA")?)
            .join("DalePlay")
            .join("Connector"),
    )
}

#[cfg(windows)]
fn capability() -> Option<String> {
    #[cfg(debug_assertions)]
    if let Ok(token) = std::env::var("DALEPLAY_PREVIEW_TOKEN") {
        return Some(token);
    }
    let root = folder()?;
    fs::create_dir_all(&root).ok()?;
    let path = root.join("channel");
    if !path.exists() {
        use std::io::Write;
        #[link(name = "bcrypt")]
        extern "system" {
            fn BCryptGenRandom(handle: usize, data: *mut u8, size: u32, flags: u32) -> i32;
        }
        let mut random = [0u8; 32];
        if unsafe { BCryptGenRandom(0, random.as_mut_ptr(), 32, 2) } != 0 {
            return None;
        }
        let token: String = random.iter().map(|b| format!("{b:02x}")).collect();
        if let Ok(mut file) = fs::OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(&path)
        {
            file.write_all(token.as_bytes()).ok()?;
        }
    }
    fs::read_to_string(path).ok()
}
#[cfg(windows)]
pub fn name() -> Option<String> {
    let token = capability()?;
    (token.len() == 64 && token.bytes().all(|b| b.is_ascii_hexdigit()))
        .then(|| format!(r"\\.\pipe\daleplay-preview-{token}"))
}
