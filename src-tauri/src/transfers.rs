#[cfg(desktop)]
pub use pc::*;
#[cfg(desktop)]
mod pc {
    use crate::{sync::files::Queue, sync_service::SyncState};
    use std::{
        fs,
        io::Write,
        path::{Path, PathBuf},
    };
    use tauri::{AppHandle, Emitter, Manager, State};
    use tauri_plugin_notification::NotificationExt;

    pub(crate) fn notify(app: &AppHandle, msg: &str) {
        if let Some(tray) = app.tray_by_id("main") {
            let _ = tray.set_tooltip(Some(format!("Very Sticky Notes · {msg}")));
        }
        let _ = app.emit("file-progress", msg);
        if !msg.contains("MB/s") {
            let _ = app
                .notification()
                .builder()
                .id(47823)
                .title("Very Sticky Notes")
                .body(msg)
                .show();
        }
    }

    pub fn init(app: &AppHandle, dir: &Path) {
        let root = dir.join("transfers");
        let dest = fs::read_to_string(root.join("folder"))
            .map(PathBuf::from)
            .unwrap_or_else(|_| {
                app.path()
                    .download_dir()
                    .unwrap_or_else(|_| dir.into())
                    .join("Very Sticky Notes")
            });
        let handle = app.clone();
        let queue = Queue::new(root, dest, move |s| notify(&handle, s));
        #[cfg(windows)]
        let queue = queue.with_media_opener(|url| {
            tauri_plugin_opener::open_url(url.as_str(), None::<&str>).is_ok()
        });
        app.manage(queue);
        #[cfg(all(windows, not(dev)))]
        std::thread::spawn(move || {
            use std::os::windows::process::CommandExt;
            let Ok(exe) = std::env::current_exe() else {
                return;
            };
            let command = format!("\"{}\" --send-phone \"%1\"", exe.display());
            for class in ["*", "Directory"] {
                let key = format!(r"HKCU\Software\Classes\{class}\shell\VeryStickyNotesSend");
                for (sub, name, value) in [
                    ("", "/ve", "Enviar a mi celular"),
                    ("", "MultiSelectModel", "Document"),
                    ("", "Icon", exe.to_str().unwrap_or("")),
                    (r"\command", "/ve", &command),
                ] {
                    let mut reg = std::process::Command::new("reg.exe");
                    reg.creation_flags(0x08000000)
                        .args(["add", &format!("{key}{sub}")]);
                    if name == "/ve" {
                        reg.arg("/ve");
                    } else {
                        reg.args(["/v", name]);
                    }
                    let _ = reg.args(["/d", value, "/f"]).output();
                }
            }
        });
    }
    fn paired(app: &AppHandle) -> Result<crate::sync::Vault, String> {
        app.try_state::<SyncState>()
            .and_then(|s| s.vault())
            .filter(|v| v.peer_name.is_some())
            .ok_or_else(|| "Vincula el celular antes de enviar archivos".into())
    }
    pub fn dispatch(app: &AppHandle, args: Vec<String>) -> bool {
        if args.get(1).map(String::as_str) == Some("--inbox-queued") {
            notify(app, "Texto en cola para el celular");
            return true;
        }
        if args.get(1).map(String::as_str) != Some("--send-phone") {
            return false;
        }
        let app = app.clone();
        std::thread::spawn(move || {
            let Ok(v) = paired(&app) else {
                notify(&app, "Vincula el celular antes de enviar archivos");
                return;
            };
            let q = app.state::<Queue>();
            for arg in args.into_iter().skip(2) {
                let path = PathBuf::from(arg);
                let Some(name) = path.file_name().and_then(|x| x.to_str()) else {
                    continue;
                };
                if !path.is_absolute() || q.enqueue(&path, name.into(), false, &v).is_err() {
                    notify(&app, "No se pudieron preparar todos los archivos");
                } else {
                    notify(&app, "En cola · esperando al celular")
                }
            }
        });
        true
    }

    #[tauri::command]
    pub fn transfer_folder(q: State<Queue>) -> String {
        q.destination.lock().unwrap().display().to_string()
    }

    #[tauri::command]
    pub fn set_transfer_folder(q: State<Queue>, folder: String) -> Result<(), String> {
        let p = PathBuf::from(&folder);
        if !p.is_absolute() || !p.is_dir() {
            return Err("Elige una carpeta existente".into());
        }
        fs::create_dir_all(&q.root)
            .and_then(|_| fs::write(q.root.join("folder"), folder))
            .map_err(|_| "No se pudo guardar la ruta")?;
        *q.destination.lock().unwrap() = p;
        Ok(())
    }

    fn drop_file(q: &Queue, id: &str) -> Result<PathBuf, String> {
        let uuid = uuid::Uuid::parse_str(id).map_err(|_| "Identificador inválido")?;
        let dir = q.root.join("drops");
        fs::create_dir_all(&dir).map_err(|_| "No se pudo crear la carpeta")?;
        Ok(dir.join(uuid.to_string()))
    }
    #[tauri::command]
    pub fn drop_chunk(q: State<Queue>, request: tauri::ipc::Request<'_>) -> Result<(), String> {
        let id = request
            .headers()
            .get("x-drop-id")
            .and_then(|x| x.to_str().ok())
            .ok_or("Falta identificador")?;
        let tauri::ipc::InvokeBody::Raw(bytes) = request.body() else {
            return Err("Bloque inválido".into());
        };
        fs::OpenOptions::new()
            .create(true)
            .append(true)
            .open(drop_file(&q, id)?)
            .and_then(|mut f| f.write_all(bytes))
            .map_err(|_| "Error al guardar archivo".into())
    }
    #[tauri::command]
    pub fn finish_drop(
        app: AppHandle,
        q: State<Queue>,
        id: String,
        name: String,
        send: bool,
    ) -> Result<String, String> {
        let path = drop_file(&q, &id)?;
        if !crate::sync::files::valid(&name) {
            return Err("Nombre incompatible con Windows".into());
        }
        if send {
            q.enqueue(&path, name, true, &paired(&app)?)
                .map_err(|_| "No se pudo enviar")?;
            Ok("En cola".into())
        } else {
            let base = q.destination.lock().unwrap().join("Adjuntos").join(&id);
            fs::create_dir_all(&base).map_err(|_| "No se pudo crear la carpeta")?;
            let target = base.join(name);
            if let Some(parent) = target.parent() {
                fs::create_dir_all(parent).map_err(|_| "No se pudo crear la subcarpeta")?;
            }
            if fs::rename(&path, &target).is_err() {
                fs::copy(&path, &target).map_err(|_| "No se pudo guardar el adjunto")?;
            }
            let _ = fs::remove_file(path);
            Ok(target.display().to_string())
        }
    }
}

#[cfg(target_os = "android")]
pub mod android;
