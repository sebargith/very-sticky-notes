//! El publicador pide el cierre solo a la instancia que encontró.
//! Cada ventana informa de cambios pendientes antes de quedar en segundo plano.
use std::{
    collections::HashMap,
    sync::{
        Mutex,
        atomic::{AtomicBool, Ordering},
    },
    time::{Duration, Instant},
};
use tauri::{AppHandle, Manager, State, WebviewWindow};

#[derive(Default)]
pub struct UpdateGate {
    active: AtomicBool,
    windows: Mutex<HashMap<String, (u64, bool)>>,
}

impl UpdateGate {
    fn report(&self, label: &str, seq: u64, busy: bool) {
        let mut states = self.windows.lock().unwrap_or_else(|e| e.into_inner());
        if states.get(label).is_none_or(|(old, _)| seq > *old) {
            states.insert(label.to_owned(), (seq, busy));
        }
    }

    pub fn forget(&self, label: &str) {
        self.windows
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .remove(label);
    }

    fn ready(&self, label: &str) -> bool {
        matches!(
            self.windows
                .lock()
                .unwrap_or_else(|e| e.into_inner())
                .get(label),
            Some((_, false))
        )
    }
}

#[tauri::command]
pub fn update_state(window: WebviewWindow, state: State<UpdateGate>, seq: u64, busy: bool) {
    state.report(window.label(), seq, busy);
}

fn idle(app: &AppHandle) -> bool {
    let gate = app.state::<UpdateGate>();
    let windows = app.webview_windows();
    windows.contains_key("main")
        && windows.iter().all(|(label, window)| {
            gate.ready(label)
                && !(window.is_visible().unwrap_or(true) && window.is_focused().unwrap_or(true))
        })
        && app.state::<crate::sync::files::Queue>().is_idle()
}

pub fn request(app: &AppHandle, args: &[String]) -> bool {
    if args.get(1).map(String::as_str) != Some("--prepare-update") {
        return false;
    }
    if args.get(2).and_then(|s| s.parse().ok()) != Some(std::process::id())
        || app
            .state::<UpdateGate>()
            .active
            .swap(true, Ordering::AcqRel)
    {
        return true;
    }
    let app = app.clone();
    std::thread::spawn(move || {
        let deadline = Instant::now() + Duration::from_secs(120);
        let mut quiet = 0;
        while Instant::now() < deadline {
            std::thread::sleep(Duration::from_millis(500));
            quiet = if idle(&app) { quiet + 1 } else { 0 };
            if quiet >= 5 {
                app.state::<crate::float::Floats>().flush();
                app.exit(0);
                return;
            }
        }
        app.state::<UpdateGate>()
            .active
            .store(false, Ordering::Release);
    });
    true
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn espera_las_escrituras_y_descarta_respuestas_atrasadas() {
        let gate = UpdateGate::default();
        assert!(!gate.ready("main"));
        gate.report("main", 1, false);
        gate.report("edge", 3, true);
        gate.report("edge", 2, false);
        assert!(gate.ready("main"));
        assert!(!gate.ready("edge"));
        gate.report("edge", 4, false);
        assert!(gate.ready("edge"));
        gate.forget("edge");
        assert!(!gate.ready("edge"));
    }
}
