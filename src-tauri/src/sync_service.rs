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
}

pub struct SyncState {
    vault_path: PathBuf,
    vault: Mutex<Option<Vault>>,
    pair: Arc<Mutex<Option<PairCode>>>,
    status: Mutex<Status>,
    #[cfg_attr(desktop, allow(dead_code))]
    poke: Mutex<Option<std::sync::mpsc::Sender<()>>>,
}

impl SyncState {
    fn vault(&self) -> Option<Vault> {
        self.vault.lock().unwrap_or_else(|e| e.into_inner()).clone()
    }

    fn set_vault(&self, v: Vault) -> sync::Result<()> {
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

/// Prepara el estado y arranca el servicio según la plataforma.
pub fn init(app: &AppHandle, data_dir: &std::path::Path) {
    let vault_path = sync::vault_path(data_dir);
    let vault = Vault::load(&vault_path);
    let state = SyncState {
        vault_path,
        status: Mutex::new(Status {
            role: if cfg!(desktop) { "pc" } else { "phone" },
            paired: vault.as_ref().is_some_and(|v| v.peer_name.is_some()),
            peer_name: vault.as_ref().and_then(|v| v.peer_name.clone()),
            state: "idle",
            ..Default::default()
        }),
        vault: Mutex::new(vault),
        pair: Arc::new(Mutex::new(None)),
        poke: Mutex::new(None),
    };
    app.manage(state);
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
        if st.vault().is_none() {
            let name = std::env::var("COMPUTERNAME").unwrap_or_else(|_| "PC".into());
            let _ = st.set_vault(Vault::new(&name));
        }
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
        match sync::serve_connection(stream, &vault, docs, &st.pair) {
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
    pub fn pair_start(state: tauri::State<SyncState>) -> PairInfo {
        let code = sync::new_pair_code();
        let expires_ms = crate::model::now_ms() + 3 * 60 * 1000;
        *state.pair.lock().unwrap_or_else(|e| e.into_inner()) = Some(PairCode { code: code.clone(), expires_ms });
        PairInfo { code, expires_ms }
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
        let (tx, rx) = mpsc::channel::<()>();
        *app.state::<SyncState>().poke.lock().unwrap_or_else(|e| e.into_inner()) = Some(tx);
        let handle = app.clone();
        std::thread::spawn(move || {
            let mut pc: Option<SocketAddr> = None;
            loop {
                match rx.recv_timeout(INTERVAL) {
                    Ok(()) => {
                        std::thread::sleep(DEBOUNCE);
                        while rx.try_recv().is_ok() {}
                    }
                    Err(mpsc::RecvTimeoutError::Timeout) => {}
                    Err(mpsc::RecvTimeoutError::Disconnected) => return,
                }
                run_once(&handle, &mut pc);
            }
        });
        poke(app);
    }

    fn run_once(app: &AppHandle, pc: &mut Option<SocketAddr>) {
        let st = app.state::<SyncState>();
        let Some(vault) = st.vault() else { return };
        st.update(app, |s| s.state = "syncing");
        let docs = &app.state::<AppState>().0;
        let mut result = pc.ok_or(()).and_then(|a| sync::sync_as_client(a, &vault, docs).map_err(|_| ()));
        if result.is_err() {
            // Quizá el PC cambió de dirección: se busca de nuevo.
            *pc = sync::discover();
            result = pc.ok_or(()).and_then(|a| sync::sync_as_client(a, &vault, docs).map_err(|_| ()));
        }
        match result {
            Ok(changed) => {
                st.update(app, |s| {
                    s.state = "ok";
                    s.error = None;
                    s.last_sync_ms = Some(crate::model::now_ms());
                });
                if changed {
                    notes_changed(app);
                }
            }
            Err(()) => st.update(app, |s| s.state = "offline"),
        }
    }

    pub fn poke(app: &AppHandle) {
        if let Some(tx) = app.state::<SyncState>().poke.lock().unwrap_or_else(|e| e.into_inner()).as_ref() {
            let _ = tx.send(());
        }
    }

    /// Pide sincronizar pronto (la interfaz lo llama tras cada cambio local).
    #[tauri::command]
    pub fn sync_now(app: AppHandle) {
        poke(&app);
    }

    /// Vincula este celular con el PC usando el código que el PC muestra.
    #[tauri::command]
    pub async fn pair_join(app: AppHandle, code: String) -> Result<(), String> {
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
            });
            Ok::<(), String>(())
        })
        .await
        .map_err(|e| e.to_string())??;
        poke(&app);
        Ok(())
    }
}
