use serde_json::{json, Value};
use std::sync::Mutex;
use tauri::State;

#[derive(Default)]
pub struct Link {
    unavailable: bool,
    ready: bool,
    snapshot: Option<Value>,
    pending: Option<Value>,
    generation: u64,
}

fn seconds(value: &Value) -> bool {
    value
        .as_f64()
        .is_some_and(|s| (0.0..=604800.0).contains(&s))
}

fn valid_media(value: &Value) -> bool {
    let Some(media) = value.as_str() else {
        return false;
    };
    matches!(
        media,
        "http://127.0.0.1:3190/" | "https://daleplay-ny15.onrender.com/"
    ) || media
        .strip_prefix("sha256:")
        .is_some_and(|s| s.len() == 64 && s.bytes().all(|c| c.is_ascii_hexdigit()))
        || media
            .strip_prefix("https://www.youtube.com/watch?v=")
            .is_some_and(|s| {
                s.len() == 11
                    && s.bytes()
                        .all(|c| c.is_ascii_alphanumeric() || c == b'-' || c == b'_')
            })
}

impl Link {
    fn exchange(&mut self, packet: Value) -> Result<Value, ()> {
        if packet["v"] != 1
            || !packet["paused"].is_boolean()
            || !seconds(&packet["position"])
            || !valid_media(&packet["media"])
            || (!packet["site"].is_null() && !valid_media(&packet["site"]))
            || (!packet["page"].is_null()
                && !packet["page"].as_str().is_some_and(|s| {
                    s.len() <= 2600 && (s.starts_with("https://") || s.starts_with("http://"))
                }))
            || (!packet["code"].is_null()
                && !packet["code"].as_str().is_some_and(|s| {
                    s.len() == 36 && s.bytes().all(|c| c.is_ascii_hexdigit() || c == b'-')
                }))
            || (!packet["duration"].is_null() && !seconds(&packet["duration"]))
            || ["sample", "ack", "localSeek", "localToggle"]
                .iter()
                .any(|k| packet[*k].as_u64().is_none())
            || self.snapshot.as_ref().is_some_and(|prev| {
                prev["site"] != packet["site"]
                    || (prev["site"].is_null() && prev["media"] != packet["media"])
                    || prev["sample"].as_u64() >= packet["sample"].as_u64()
            })
        {
            return Err(());
        }
        self.snapshot = Some(json!({"session":self.generation, "paused":packet["paused"],
            "position":packet["position"], "blocked":packet["blocked"]==true,"ad":packet["ad"]==true,
            "nextPage":packet["nextPage"].as_str().filter(|s| s.len() <= 2450),
            "browser":packet["browser"],"site":packet["site"],"loading":packet["loading"]==true,"epoch":packet["epoch"],
            "media":packet["media"],"page":packet["page"],"code":packet["code"], "duration":packet["duration"], "seeking":packet["seeking"]==true,
            "sample":packet["sample"], "ack":packet["ack"], "localSeek":packet["localSeek"],
            "localToggle":packet["localToggle"]}));
        let mut reply = self
            .pending
            .take()
            .unwrap_or_else(|| json!({"v":1,"action":"idle"}));
        reply["connected"] = self.ready.into();
        Ok(reply)
    }

    fn control(&mut self, input: Value) -> Result<Value, &'static str> {
        if self.unavailable {
            return Err("Conector no disponible.");
        }
        if !input.is_null() {
            if input["action"] == "ready" && self.snapshot.is_some() && input["session"] == self.generation {
                self.ready = true;
                return Ok(Value::Null);
            }
            if self.snapshot.is_none()
                || input["session"] != self.generation
                || self.pending.is_some()
            {
                return Err("Espera a que el reproductor esté listo.");
            }
            self.pending = Some(match input["action"].as_str() {
                Some("navigate")
                    if input["page"].as_str().is_some_and(|s| {
                        (s.starts_with("https://") || s.starts_with("http://")) && s.len() <= 2600
                    }) =>
                {
                    json!({"v":1,"action":"navigate","page":input["page"]})
                }
                Some("detach") => json!({"v":1,"action":"detach"}),
                Some("sync")
                    if input["id"].as_u64().is_some_and(|id| id > 0)
                        && (input["paused"].is_boolean() || input["paused"].is_null())
                        && (seconds(&input["position"]) || input["position"].is_null())
                        && (!input["paused"].is_null() || !input["position"].is_null()) =>
                {
                    json!({"v":1,"action":"sync","id":input["id"],"position":input["position"],"paused":input["paused"]})
                }
                Some("play" | "pause") => json!({"v":1,"action":input["action"]}),
                Some("seek") if seconds(&input["position"]) => {
                    json!({"v":1,"action":"seek","position":input["position"]})
                }
                _ => return Err("Acción inválida."),
            });
        }
        Ok(self.snapshot.clone().unwrap_or(Value::Null))
    }
}

#[derive(Default)]
pub struct Connector(Mutex<Link>);

#[tauri::command]
pub fn connector_control(input: Value, state: State<'_, Connector>) -> Result<Value, &'static str> {
    state.0.lock().unwrap().control(input)
}

#[path = "preview_pipe.rs"]
pub mod preview_pipe;

#[cfg(windows)]
fn create_pipe(name: String) -> std::io::Result<tokio::net::windows::named_pipe::NamedPipeServer> {
    use std::ffi::c_void;
    use tokio::net::windows::named_pipe::ServerOptions;
    #[repr(C)]
    struct Attributes {
        size: u32,
        descriptor: *mut c_void,
        inherit: i32,
    }
    #[link(name = "advapi32")]
    extern "system" {
        fn ConvertStringSecurityDescriptorToSecurityDescriptorW(
            text: *const u16,
            revision: u32,
            descriptor: *mut *mut c_void,
            size: *mut u32,
        ) -> i32;
    }
    #[link(name = "kernel32")]
    extern "system" {
        fn LocalFree(ptr: *mut c_void) -> *mut c_void;
    }
    let acl: Vec<u16> = "D:P(A;;GA;;;OW)\0".encode_utf16().collect();
    let mut attrs = Attributes {
        size: std::mem::size_of::<Attributes>() as u32,
        descriptor: std::ptr::null_mut(),
        inherit: 0,
    };
    // Only the owner may open this pipe. Windows copies the descriptor during creation.
    unsafe {
        if ConvertStringSecurityDescriptorToSecurityDescriptorW(
            acl.as_ptr(),
            1,
            &mut attrs.descriptor,
            std::ptr::null_mut(),
        ) == 0
        {
            return Err(std::io::Error::last_os_error());
        }
        let result = ServerOptions::new()
            .first_pipe_instance(true)
            .reject_remote_clients(true)
            .max_instances(1)
            .create_with_security_attributes_raw(name, (&mut attrs as *mut Attributes).cast());
        LocalFree(attrs.descriptor);
        result
    }
}

pub fn listen(app: tauri::AppHandle) -> bool {
    use tauri::Manager;
    use tokio::{
        io::{AsyncReadExt, AsyncWriteExt},
        time::{timeout, Duration},
    };
    async fn exchange(
        pipe: &mut (impl tokio::io::AsyncRead + tokio::io::AsyncWrite + Unpin),
        state: &Connector,
    ) -> std::io::Result<()> {
        use std::io::ErrorKind::InvalidData;
        let len = pipe.read_u32_le().await? as usize;
        if !(1..=4096).contains(&len) {
            return Err(InvalidData.into());
        }
        let mut data = vec![0; len];
        pipe.read_exact(&mut data).await?;
        let packet: Value = serde_json::from_slice(&data).map_err(|_| InvalidData)?;
        let reply = if let Some(id) = packet["lookup"].as_str() {
            let data = crate::transport::lookup_invitation(true, id.to_owned())
                .await
                .ok();
            json!({"data":data})
        } else {
            state
                .0
                .lock()
                .unwrap()
                .exchange(packet)
                .map_err(|_| InvalidData)?
        };
        let data = serde_json::to_vec(&reply)?;
        pipe.write_u32_le(data.len() as u32).await?;
        pipe.write_all(&data).await
    }
    let Some(name) = preview_pipe::name() else {
        app.state::<Connector>().0.lock().unwrap().unavailable = true;
        return false;
    };
    tauri::async_runtime::spawn(async move {
        let state = app.state::<Connector>();
        #[cfg(windows)]
        let Ok(mut pipe) = create_pipe(name) else {
            state.0.lock().unwrap().unavailable = true;
            return;
        };
        #[cfg(unix)]
        let Some((_lock, listener)) = (|| {
            let lock = std::fs::File::create(name.with_extension("lock")).ok()?;
            lock.try_lock().ok()?;
            if name.exists() {
                std::fs::remove_file(&name).ok()?;
            }
            Some((lock, tokio::net::UnixListener::bind(name).ok()?))
        })() else {
            state.0.lock().unwrap().unavailable = true;
            return;
        };
        loop {
            #[cfg(windows)]
            if pipe.connect().await.is_err() {
                break;
            }
            #[cfg(unix)]
            let Ok((mut pipe, _)) = listener.accept().await
            else {
                break;
            };
            state.0.lock().unwrap().generation += 1;
            while let Ok(Ok(())) =
                timeout(Duration::from_secs(40), exchange(&mut pipe, &state)).await
            {}
            {
                let mut link = state.0.lock().unwrap();
                link.snapshot = None;
                link.ready = false;
                link.pending = None;
            }
            #[cfg(windows)]
            if pipe.disconnect().is_err() {
                break;
            }
        }
        state.0.lock().unwrap().unavailable = true;
    });
    true
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn rejects_invalid_or_stale_data_and_consumes_commands_once() {
        let mut link = Link::default();
        let mut sample = json!({"v":1,"position":12,"paused":true,"media":"http://127.0.0.1:3190/",
            "sample":1,"localSeek":0,"localToggle":0,"ack":0});
        assert!(link
            .exchange(json!({"v":2,"position":12,"paused":true}))
            .is_err());
        assert!(link
            .exchange(json!({"v":1,"position":-1,"paused":true}))
            .is_err());
        assert!(link.control(json!({"session":0,"action":"play"})).is_err());
        let first = link.exchange(sample.clone()).unwrap();
        assert_eq!(first["action"], "idle");
        assert_eq!(first["connected"], false);
        assert!(link.control(json!({"session":5,"action":"ready"})).is_err());
        link.control(json!({"session":0,"action":"ready"})).unwrap();
        for request in [
            json!({"session":5,"action":"pause"}),
            json!({"session":0,"action":"script"}),
            json!({"session":0,"action":"seek","position":-5}),
        ] {
            assert!(link.control(request).is_err());
        }
        link.control(json!({"session":0,"action":"seek","position":37}))
            .unwrap();
        assert!(link.exchange(sample.clone()).is_err());
        sample["sample"] = json!(2);
        let second = link.exchange(sample.clone()).unwrap();
        assert_eq!(second["position"], 37);
        assert_eq!(second["connected"], true);
        sample["sample"] = json!(3);
        assert_eq!(link.exchange(sample.clone()).unwrap()["action"], "idle");
        link.control(json!({"session":0,"action":"sync","id":1,"position":10,"paused":false}))
            .unwrap();
        sample["sample"] = json!(4);
        assert_eq!(link.exchange(sample.clone()).unwrap()["id"], 1);
        sample["sample"] = json!(5);
        sample["media"] = json!("https://example.test/?token=secret");
        assert!(link.exchange(sample).is_err());
    }
}
