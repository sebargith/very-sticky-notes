//! La sincronización funcionando dentro de la app: el PC escucha y el celular se conecta.
//!
//! - PC: crea su bóveda la primera vez, atiende conexiones en el puerto 47822 y muestra un
//!   código para vincular el celular.
//! - Celular: con la bóveda recibida, busca el PC en la WiFi y sincroniza cada pocos segundos
//!   mientras la app está abierta, y enseguida después de cada cambio local.
//!
//! Tras cada sincronización con cambios se avisa a las ventanas (`notes-changed`) para que
//! recarguen, y el estado se publica en `sync-status`.

use std::path::PathBuf;
use std::sync::{Arc, Mutex};

use serde::Serialize;
use tauri::{AppHandle, Emitter, Manager};

use crate::sync::{self, PairCode, Vault};
use crate::AppState;

#[derive(Serialize, Clone, Default)]
#[serde(rename_all = "camelCase")]
pub struct Status {
    /// "pc" o "phone".
    pub role: &'static str,
    pub paired: bool,
    pub peer_name: Option<String>,
    pub last_sync_ms: Option<i64>,
    /// "idle", "syncing", "ok", "offline" o "error".
    pub state: &'static str,
    pub error: Option<String>,
    pub pairing_available: bool,
}

pub struct SyncState {
    vault_path: PathBuf,
    vault: Mutex<Option<Vault>>,
    vault_load_failed: bool,
    pair: Arc<Mutex<Option<PairCode>>>,
    status: Mutex<Status>,
    #[cfg_attr(desktop, allow(dead_code))]
    poke: Mutex<Option<std::sync::mpsc::Sender<bool>>>,
}

impl SyncState {
    pub(crate) fn vault(&self) -> Option<Vault> {
        self.vault.lock().unwrap_or_else(|e| e.into_inner()).clone()
    }

    fn set_vault(&self, v: Vault) -> sync::Result<()> {
        if self.vault_load_failed {
            return Err(sync::SyncError::VaultConfig);
        }
        v.save(&self.vault_path)?;
        *self.vault.lock().unwrap_or_else(|e| e.into_inner()) = Some(v);
        Ok(())
    }

    fn update(&self, app: &AppHandle, f: impl FnOnce(&mut Status)) {
        let snapshot = {
            let mut s = self.status.lock().unwrap_or_else(|e| e.into_inner());
            f(&mut s);
            s.clone()
        };
        let _ = app.emit("sync-status", snapshot);
    }
}

fn notes_changed(app: &AppHandle) {
    let _ = app.emit("notes-changed", serde_json::json!({ "from": "sync" }));
}

/// Mensajes fijos: no exponen errores internos, contenido de notas ni material de la bóveda.
#[cfg_attr(desktop, allow(dead_code))]
fn failure_status(error: Option<&sync::SyncError>) -> (&'static str, &'static str) {
    match error {
        None => ("offline", "No encontré el PC. Comprueba que la app esté abierta y ambos estén en la misma WiFi."),
        Some(sync::SyncError::Crypto | sync::SyncError::BadCode) =>
            ("error", "No se pudo verificar la vinculación. Usa «Volver a vincular». Las notas se conservarán."),
        Some(sync::SyncError::Io(error)) if matches!(error.kind(),
            std::io::ErrorKind::UnexpectedEof | std::io::ErrorKind::ConnectionReset | std::io::ErrorKind::BrokenPipe) =>
            ("error", "La conexión con el PC se interrumpió. Si se repite, usa «Volver a vincular»."),
        Some(sync::SyncError::Io(_)) =>
            ("offline", "Encontré el PC, pero no pude conectarme. Comprueba la WiFi y que la app del PC siga abierta."),
        Some(sync::SyncError::Protocol) =>
            ("error", "Los dispositivos no completaron el intercambio. Comprueba que ambos estén actualizados."),
        Some(sync::SyncError::Store(_)) =>
            ("error", "No se pudieron aplicar los cambios recibidos. Intenta sincronizar de nuevo."),
        Some(sync::SyncError::VaultConfig) => ("error", sync::VAULT_UNAVAILABLE),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn discovery_and_failed_exchange_have_different_status() {
        assert_eq!(failure_status(None).0, "offline");
        let interrupted = sync::SyncError::Io(std::io::ErrorKind::UnexpectedEof.into());
        assert_eq!(failure_status(Some(&interrupted)).0, "error");
        assert!(failure_status(Some(&interrupted)).1.contains("vincular"));
    }

    #[test]
    fn internal_error_details_never_reach_the_status_message() {
        let first = sync::SyncError::Store("internal diagnostic A".into());
        let second = sync::SyncError::Store("internal diagnostic B".into());
        assert_eq!(failure_status(Some(&first)), failure_status(Some(&second)));
        assert!(!failure_status(Some(&first)).1.contains("internal"));
        assert_eq!(failure_status(Some(&sync::SyncError::Crypto)).0, "error");
    }
}

/// Prepara el estado y arranca el servicio según la plataforma.
pub fn init(app: &AppHandle, data_dir: &std::path::Path) {
    let vault_path = sync::vault_path(data_dir);
    #[cfg(desktop)]
    let loaded = {
        let name = std::env::var("COMPUTERNAME").unwrap_or_else(|_| "PC".into());
        Vault::load_or_create(&vault_path, &name).map(Some)
    };
    #[cfg(mobile)]
    let loaded = Vault::load(&vault_path);
    let (vault, vault_load_failed) = match loaded {
        Ok(vault) => (vault, false),
        Err(_) => (None, true),
    };
    let state = SyncState {
        vault_path,
        status: Mutex::new(Status {
            role: if cfg!(desktop) { "pc" } else { "phone" },
            paired: vault.as_ref().is_some_and(|v| v.peer_name.is_some()),
            peer_name: vault.as_ref().and_then(|v| v.peer_name.clone()),
            state: if vault_load_failed { "error" } else { "idle" },
            error: vault_load_failed.then(|| sync::VAULT_UNAVAILABLE.into()),
            pairing_available: !vault_load_failed,
            ..Default::default()
        }),
        vault: Mutex::new(vault),
        vault_load_failed,
        pair: Arc::new(Mutex::new(None)),
        poke: Mutex::new(None),
    };
    app.manage(state);
    if vault_load_failed {
        // Las notas locales siguen disponibles. No inicia conexiones ni permite
        // sobrescribir la configuración que no se ha podido cargar.
        return;
    }
    #[cfg(desktop)]
    desktop::start(app);
    #[cfg(mobile)]
    phone::start(app);
}

#[tauri::command]
pub fn sync_status(state: tauri::State<SyncState>) -> Status {
    state.status.lock().unwrap_or_else(|e| e.into_inner()).clone()
}

// =====================================================================
// PC
// =====================================================================

#[cfg(desktop)]
pub mod desktop {
    use std::net::TcpListener;

    use super::*;
    use crate::sync::Served;

    pub fn start(app: &AppHandle) {
        let st = app.state::<SyncState>();
        if st.vault().is_none() { return; }
        let app = app.clone();
        std::thread::spawn(move || {
            let Ok(listener) = TcpListener::bind(("0.0.0.0", sync::SYNC_PORT)) else {
                return;
            };
            for stream in listener.incoming().flatten() {
                let app = app.clone();
                std::thread::spawn(move || handle(&app, stream));
            }
        });
    }

    fn handle(app: &AppHandle, stream: std::net::TcpStream) {
        let st = app.state::<SyncState>();
        let Some(vault) = st.vault() else { return };
        let docs = &app.state::<AppState>().0;
        match sync::serve_connection(stream, &vault, docs, &st.pair, Some(&app.state::<sync::files::Queue>())) {
            Ok(Served::Files) => {}
            Ok(Served::Synced { changed }) => {
                st.update(app, |s| {
                    s.state = "ok";
                    s.error = None;
                    s.last_sync_ms = Some(crate::model::now_ms());
                });
                if changed {
                    notes_changed(app);
                }
            }
            Ok(Served::Paired { name }) => {
                let mut v = vault.clone();
                v.peer_name = Some(name.clone());
                let _ = st.set_vault(v);
                st.update(app, |s| {
                    s.paired = true;
                    s.peer_name = Some(name);
                    s.state = "ok";
                    s.error = None;
                });
                let _ = app.emit("pair-done", ());
            }
            Err(_) => {}
        }
    }

    #[derive(Serialize)]
    #[serde(rename_all = "camelCase")]
    pub struct PairInfo {
        code: String,
        expires_ms: i64,
    }

    /// Muestra un código nuevo para vincular un celular (válido 3 minutos, un solo intento).
    #[tauri::command]
    pub fn pair_start(state: tauri::State<SyncState>) -> Result<PairInfo, String> {
        if state.vault_load_failed || state.vault().is_none() {
            return Err(sync::VAULT_UNAVAILABLE.into());
        }
        let code = sync::new_pair_code();
        let expires_ms = crate::model::now_ms() + 3 * 60 * 1000;
        *state.pair.lock().unwrap_or_else(|e| e.into_inner()) = Some(PairCode { code: code.clone(), expires_ms });
        Ok(PairInfo { code, expires_ms })
    }

    #[tauri::command]
    pub fn pair_cancel(state: tauri::State<SyncState>) {
        *state.pair.lock().unwrap_or_else(|e| e.into_inner()) = None;
    }
}

// =====================================================================
// Celular
// =====================================================================

#[cfg(mobile)]
pub mod phone {
    use std::net::SocketAddr;
    use std::sync::mpsc;
    use std::time::Duration;

    use super::*;

    const INTERVAL: Duration = Duration::from_secs(8);
    /// Tras un cambio local espera un poco, para agrupar varias pulsaciones en una sincronización.
    const DEBOUNCE: Duration = Duration::from_millis(1500);

    pub fn start(app: &AppHandle) {
        let (tx, rx) = mpsc::channel::<bool>();
        *app.state::<SyncState>().poke.lock().unwrap_or_else(|e| e.into_inner()) = Some(tx);
        let handle = app.clone();
        std::thread::spawn(move || {
            let mut pc: Option<SocketAddr> = None;
            let mut sent = Vec::new();
            loop {
                match rx.recv_timeout(INTERVAL) {
                    Ok(immediate) => {
                        // Solo se agrupan escrituras. Un toque, el inicio y la vinculación
                        // interrumpen la espera para no hacer esperar al usuario.
                        if !immediate {
                            let until = std::time::Instant::now() + DEBOUNCE;
                            while let Ok(false) = rx.recv_timeout(until.saturating_duration_since(std::time::Instant::now())) {
                                if std::time::Instant::now() >= until { break; }
                            }
                        }
                        while rx.try_recv().is_ok() {}
                    }
                    Err(mpsc::RecvTimeoutError::Timeout) => {}
                    Err(mpsc::RecvTimeoutError::Disconnected) => return,
                }
                run_once(&handle, &mut pc, &mut sent);
            }
        });
        poke(app, true);
    }

    /// Imágenes, si falta alguna aquí o hay nuevas que el PC quizá no tiene (`sent` recuerda las
    /// que ya se ofrecieron). Un fallo no afecta a las notas: se reintenta en la próxima vuelta.
    fn sync_images(address: SocketAddr, vault: &Vault, docs: &impl sync::Docs, sent: &mut Vec<String>) -> bool {
        let mut changed = false;
        loop {
            let Ok((have, missing)) = docs.images() else { break };
            if missing.is_empty() && have == *sent {
                break;
            }
            match sync::sync_images_as_client(address, vault, docs) {
                Ok(r) => {
                    changed |= r.changed;
                    if !r.more {
                        *sent = docs.images().map(|(have, _)| have).unwrap_or_default();
                        break;
                    }
                }
                Err(_) => break,
            }
        }
        changed
    }

    fn run_once(app: &AppHandle, pc: &mut Option<SocketAddr>, sent: &mut Vec<String>) {
        let st = app.state::<SyncState>();
        let Some(vault) = st.vault() else { return };
        st.update(app, |s| s.state = "syncing");
        let docs = &app.state::<AppState>().0;
        let mut result = pc.map(|address| sync::sync_as_client(address, &vault, docs));
        if result.as_ref().is_none_or(|result| result.is_err()) {
            // Quizá el PC cambió de dirección: se busca de nuevo.
            *pc = sync::discover();
            result = pc.map(|address| sync::sync_as_client(address, &vault, docs));
        }
        match result {
            Some(Ok(changed)) => {
                if changed {
                    notes_changed(app);
                }
                if let Some(address) = *pc
                    && sync_images(address, &vault, docs, sent)
                {
                    notes_changed(app);
                }
                st.update(app, |s| {
                    s.state = "ok";
                    s.error = None;
                    s.last_sync_ms = Some(crate::model::now_ms());
                });
            }
            failed => {
                let (state, message) = failure_status(failed.as_ref().and_then(|result| result.as_ref().err()));
                st.update(app, |s| {
                    s.state = state;
                    s.error = Some(message.into());
                });
            }
        }
    }

    fn poke(app: &AppHandle, immediate: bool) {
        if let Some(tx) = app.state::<SyncState>().poke.lock().unwrap_or_else(|e| e.into_inner()).as_ref() {
            let _ = tx.send(immediate);
        }
    }

    /// Las escrituras se agrupan; las demás solicitudes se atienden enseguida.
    #[tauri::command]
    pub fn sync_now(app: AppHandle, after_edit: Option<bool>) {
        poke(&app, !after_edit.unwrap_or(false));
    }

    /// Vincula este celular con el PC usando el código que el PC muestra.
    #[tauri::command]
    pub async fn pair_join(app: AppHandle, code: String) -> Result<(), String> {
        if app.state::<SyncState>().vault_load_failed {
            return Err(sync::VAULT_UNAVAILABLE.into());
        }
        let code: String = code.chars().filter(|c| c.is_ascii_digit()).collect();
        if code.len() != 6 {
            return Err("El código tiene 6 dígitos.".into());
        }
        let app2 = app.clone();
        tauri::async_runtime::spawn_blocking(move || {
            let pc = sync::discover().ok_or("No encontré tu PC. ¿Está la app abierta y en la misma WiFi?")?;
            let vault = sync::pair_as_client(pc, &code, "Celular").map_err(|e| e.to_string())?;
            let st = app2.state::<SyncState>();
            let peer = vault.peer_name.clone();
            st.set_vault(vault).map_err(|e| e.to_string())?;
            st.update(&app2, |s| {
                s.paired = true;
                s.peer_name = peer;
                s.state = "syncing";
                s.error = None;
            });
            Ok::<(), String>(())
        })
        .await
        .map_err(|e| e.to_string())??;
        poke(&app, true);
        // El vínculo ya está guardado. Si Android no admite el inicio ahora,
        // la Activity lo reintentará sin obligar a repetir la vinculación.
        #[cfg(target_os = "android")]
        let _ = crate::update::android::transfer_settings(app, "paired".into()).await;
        Ok(())
    }
}
