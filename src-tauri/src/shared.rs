//! Entrada común para la selección, el compositor y el servicio nativo.
//! El WebView solo maneja identificadores y posiciones de adjuntos, nunca rutas locales.
use crate::sync::{
    Vault,
    files::{
        Queue,
        inbox::{self, Bundle, Source},
    },
};
use crate::sync_service::SyncState;
use base64::Engine;
use serde::Deserialize;
use std::{fs, io::Write, path::PathBuf};
#[cfg(windows)]
use tauri::Manager;
use tauri::State;

const UNPAIRED: &str = "Vincula los dos dispositivos en Ajustes para usar Envíos.";
const PREPARE: &str =
    "No se pudo preparar el envío. Revisa el nombre de los adjuntos y el espacio libre.";
const MISSING: &str = "Este envío ya no está disponible.";

fn paired(state: &SyncState) -> Result<Vault, String> {
    state
        .vault()
        .filter(|v| v.peer_name.is_some())
        .ok_or_else(|| UNPAIRED.into())
}

#[cfg(windows)]
pub fn send_from_host(base: &std::path::Path, text: String) -> Result<(), String> {
    let v = Vault::load(&crate::sync::vault_path(base))
        .map_err(|_| UNPAIRED)?
        .filter(|v| v.peer_name.is_some())
        .ok_or(UNPAIRED)?;
    let q = Queue::new(base.join("transfers"), PathBuf::new(), |_| {});
    inbox::send(&q, &v, text, &[]).map_err(|_| PREPARE.into())
}

#[cfg(windows)]
pub fn send_selected(app: &tauri::AppHandle, text: String) -> Result<(), String> {
    let v = paired(&app.state::<SyncState>())?;
    inbox::send(&app.state::<Queue>(), &v, text, &[]).map_err(|_| PREPARE.into())
}

#[cfg(any(target_os = "android", test))]
pub fn android_send(q: &Queue, v: &Vault, text: String, json: &str) -> crate::sync::Result<()> {
    use crate::sync::SyncError;
    let sources: Vec<Source> = serde_json::from_str(json).map_err(|_| SyncError::Protocol)?;
    let dir = q.root.join("stage");
    for s in &sources {
        if s.path.parent() != Some(dir.as_path()) {
            return Err(SyncError::Protocol);
        }
        inbox::check_id(
            s.path
                .file_name()
                .and_then(|n| n.to_str())
                .ok_or(SyncError::Protocol)?,
        )?;
    }
    inbox::send(q, v, text, &sources)?;
    for s in sources {
        let _ = fs::remove_file(s.path);
    }
    Ok(())
}

#[tauri::command(async)]
pub fn shared_list(q: State<Queue>, state: State<SyncState>) -> Result<Vec<inbox::Entry>, String> {
    inbox::list(&q.root, &paired(&state)?).map_err(|_| "No se pudo abrir Envíos.".into())
}

fn stage(q: &Queue, id: &str) -> Result<PathBuf, String> {
    inbox::check_id(id).map_err(|_| PREPARE)?;
    Ok(q.root.join("compose").join(id))
}

#[tauri::command(async)]
pub fn shared_chunk(
    q: State<Queue>,
    state: State<SyncState>,
    id: String,
    data: String,
) -> Result<(), String> {
    paired(&state)?;
    let path = stage(&q, &id)?;
    let bytes = base64::engine::general_purpose::STANDARD
        .decode(data)
        .map_err(|_| PREPARE)?;
    fs::create_dir_all(q.root.join("compose")).map_err(|_| PREPARE)?;
    fs::OpenOptions::new()
        .create(true)
        .append(true)
        .open(path)
        .and_then(|mut f| f.write_all(&bytes))
        .map_err(|_| PREPARE.into())
}

#[tauri::command(async)]
pub fn shared_cancel(q: State<Queue>, ids: Vec<String>) -> Result<(), String> {
    for id in ids {
        let _ = fs::remove_file(stage(&q, &id)?);
    }
    Ok(())
}

#[derive(Deserialize)]
pub struct Staged {
    id: String,
    name: String,
}

#[tauri::command(async)]
pub fn shared_send(
    q: State<Queue>,
    state: State<SyncState>,
    text: String,
    files: Vec<Staged>,
) -> Result<(), String> {
    let v = paired(&state)?;
    let mut sources = Vec::new();
    for f in files {
        sources.push(Source {
            path: stage(&q, &f.id)?,
            name: f.name,
        });
    }
    let result = inbox::send(&q, &v, text, &sources);
    for s in sources {
        let _ = fs::remove_file(s.path);
    }
    result.map_err(|_| PREPARE.into())
}

#[tauri::command(async)]
pub fn shared_preview(
    q: State<Queue>,
    state: State<SyncState>,
    id: String,
    index: usize,
) -> Result<tauri::ipc::Response, String> {
    let mut b = Bundle::open(&q.root, &id, &paired(&state)?).map_err(|_| MISSING)?;
    let mut bytes = Vec::new();
    if b.message
        .files
        .get(index)
        .is_some_and(|a| a.size <= 16 * 1024 * 1024)
    {
        b.extract(index, &mut bytes).map_err(|_| MISSING)?;
        if crate::model::image_mime(&bytes).is_none() {
            bytes.clear();
        }
    }
    Ok(tauri::ipc::Response::new(bytes))
}

#[tauri::command(async)]
pub fn shared_save(
    q: State<Queue>,
    state: State<SyncState>,
    id: String,
    index: usize,
) -> Result<(), String> {
    let mut b = Bundle::open(&q.root, &id, &paired(&state)?).map_err(|_| MISSING)?;
    let _saved = b
        .save(&q, index)
        .map_err(|_| "No se pudo guardar el adjunto en la carpeta de transferencias.")?;
    #[cfg(desktop)]
    let _ = tauri_plugin_opener::reveal_item_in_dir(_saved);
    Ok(())
}

#[tauri::command(async)]
pub fn shared_delete(q: State<Queue>, state: State<SyncState>, id: String) -> Result<(), String> {
    inbox::delete(&q.root, &id, &paired(&state)?)
        .map_err(|_| "No se pudo eliminar el envío local.".into())
}
