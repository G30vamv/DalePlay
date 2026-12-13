// Native Messaging host. Only explicitly configured extension identities are accepted.
#[path = "../src/preview_pipe.rs"]
mod preview_pipe;

fn main() -> std::io::Result<()> {
    use std::{
        env,
        io::{self, Read, Write},
        process::{Command, Stdio},
        thread,
        time::{Duration, Instant},
    };
    let preview = cfg!(debug_assertions) && env::var_os("DALEPLAY_PREVIEW_TOKEN").is_some();
    let first = env::args().nth(1).ok_or(io::ErrorKind::PermissionDenied)?;
    let firefox = env::args().nth(2).as_deref() == Some(preview_pipe::FIREFOX)
        && std::path::Path::new(&first).is_absolute();
    let allowed = if preview {
        env::var("DALEPLAY_PREVIEW_ORIGIN").is_ok_and(|id| {
            (id == first && first.starts_with("chrome-extension://"))
                || (id == preview_pipe::FIREFOX && firefox)
        })
    } else {
        preview_pipe::origins().contains(&first) || firefox
    };
    if !allowed {
        return Err(io::ErrorKind::PermissionDenied.into());
    }
    let pipe = preview_pipe::name().ok_or(io::ErrorKind::PermissionDenied)?;
    #[cfg(windows)]
    let connect = || {
        std::fs::OpenOptions::new()
            .read(true)
            .write(true)
            .open(&pipe)
    };
    #[cfg(unix)]
    let connect = || std::os::unix::net::UnixStream::connect(&pipe);
    let mut stream = match connect() {
        Ok(stream) => stream,
        Err(e)
            if matches!(
                e.kind(),
                io::ErrorKind::NotFound | io::ErrorKind::ConnectionRefused
            ) =>
        {
            if preview && env::var("DALEPLAY_PREVIEW_TEST").as_deref() == Ok("warm") {
                return Err(e);
            }
            let exe = if preview {
                env::current_exe()?
                    .parent()
                    .and_then(|p| p.parent())
                    .ok_or(io::ErrorKind::NotFound)?
                    .join("daleplay-desktop.exe")
            } else {
                preview_pipe::folder()
                    .ok_or(io::ErrorKind::NotFound)?
                    .join("DalePlay.exe")
            };
            let mut app = Command::new(exe);
            if preview && env::var_os("DALEPLAY_PREVIEW_TEST").is_some() {
                app.args(["--seconds", "10", "--check-connector"]);
            }
            #[cfg(windows)]
            std::os::windows::process::CommandExt::creation_flags(&mut app, 0x08000000);
            let mut child = app
                .stdin(Stdio::null())
                .stdout(Stdio::null())
                .stderr(Stdio::null())
                .spawn()?;
            let start = Instant::now();
            loop {
                match connect() {
                    Ok(s) => break s,
                    Err(e)
                        if matches!(
                            e.kind(),
                            io::ErrorKind::NotFound | io::ErrorKind::ConnectionRefused
                        ) && start.elapsed() < Duration::from_secs(7)
                            && child.try_wait()?.is_none() =>
                    {
                        thread::sleep(Duration::from_millis(50))
                    }
                    Err(e) => return Err(e),
                }
            }
        }
        Err(e) => return Err(e),
    };
    fn relay(mut reader: impl Read, mut writer: impl Write) -> io::Result<()> {
        let mut buf = [0; 4096];
        {
            let mut size = [0; 4];
            reader.read_exact(&mut size)?;
            let n = u32::from_le_bytes(size) as usize;
            if n == 0 || n > buf.len() {
                return Err(io::ErrorKind::InvalidData.into());
            }
            reader.read_exact(&mut buf[..n])?;
            writer.write_all(&size)?;
            writer.write_all(&buf[..n])?;
            writer.flush()
        }
    }
    loop {
        relay(io::stdin().lock(), &mut stream)?;
        relay(&mut stream, io::stdout().lock())?;
    }
}
