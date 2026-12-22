//! Notas sueltas en el escritorio: una ventana pequeña por nota, siempre visible.
//!
//! Qué notas están fuera y dónde se recuerda en `flotantes.json` (solo identificadores y
//! posiciones, nunca contenido), para volver a ponerlas en su sitio al abrir la app.

use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::sync::atomic::{AtomicBool, Ordering};

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Manager, PhysicalPosition, PhysicalSize, WebviewUrl, WebviewWindow, WebviewWindowBuilder, Window};

const FILE: &str = "flotantes.json";
const PREFIX: &str = "nota-";
const SIZE: (f64, f64) = (290.0, 310.0);
const MIN_SIZE: (f64, f64) = (210.0, 150.0);
/// Separación entre las que se sacan seguidas, para que no se tapen.
const CASCADE: i32 = 32;

/// Posición y tamaño en píxeles físicos.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
struct Float {
    id: String,
    x: i32,
    y: i32,
    width: u32,
    height: u32,
}

pub struct Floats {
    path: PathBuf,
    list: Mutex<Vec<Float>>,
    /// Hay cambios sin guardar (al mover una ventana llegan muchos seguidos).
    dirty: AtomicBool,
}

impl Floats {
    pub fn load(dir: &Path) -> Self {
        let path = dir.join(FILE);
        let list = std::fs::read(&path).ok().and_then(|b| serde_json::from_slice(&b).ok()).unwrap_or_default();
        Self { path, list: Mutex::new(list), dirty: AtomicBool::new(false) }
    }

    fn change(&self, f: impl FnOnce(&mut Vec<Float>)) {
        f(&mut self.list.lock().unwrap_or_else(|e| e.into_inner()));
        self.dirty.store(true, Ordering::Relaxed);
    }

    fn snapshot(&self) -> Vec<Float> {
        self.list.lock().unwrap_or_else(|e| e.into_inner()).clone()
    }

    pub fn flush(&self) {
        if !self.dirty.swap(false, Ordering::Relaxed) {
            return;
        }
        let temp = self.path.with_extension("tmp");
        let saved = serde_json::to_vec(&self.snapshot())
            .map_err(std::io::Error::from)
            .and_then(|b| std::fs::write(&temp, b))
            .and_then(|_| std::fs::rename(&temp, &self.path));
        if saved.is_err() {
            self.dirty.store(true, Ordering::Relaxed);
        }
    }
}

/// El identificador va en el nombre y en la dirección de la ventana: solo se acepta un UUID.
fn is_note_id(id: &str) -> bool {
    id.len() == 36 && id.bytes().all(|b| b.is_ascii_hexdigit() || b == b'-')
}

fn windows(app: &AppHandle) -> Vec<WebviewWindow> {
    app.webview_windows().into_iter().filter(|(l, _)| l.starts_with(PREFIX)).map(|(_, w)| w).collect()
}

/// ¿Se alcanza la barra de la nota en alguna pantalla? (si no, quedó en un monitor desconectado)
fn reachable(f: &Float, areas: &[(PhysicalPosition<i32>, PhysicalSize<u32>)]) -> bool {
    let (x, y) = (f.x + f.width as i32 / 2, f.y + 12);
    areas.iter().any(|(p, s)| x >= p.x && x < p.x + s.width as i32 && y >= p.y && y < p.y + s.height as i32)
}

fn create(app: &AppHandle, id: &str, focus: bool) -> tauri::Result<()> {
    let floats = app.state::<Floats>();
    let monitors = app.available_monitors()?;
    let areas: Vec<_> = monitors.iter().map(|m| (m.work_area().position, m.work_area().size)).collect();
    let known = floats.snapshot().into_iter().find(|f| f.id == id).filter(|f| reachable(f, &areas));
    let place = match known {
        Some(f) => f,
        None => {
            let main = app.primary_monitor()?.or(monitors.into_iter().next());
            let (scale, origin, area) = main.map_or(
                (1.0, PhysicalPosition::new(0, 0), PhysicalSize::new(1280, 720)),
                |m| (m.scale_factor(), m.work_area().position, m.work_area().size),
            );
            let step = (windows(app).len() % 8) as i32 * (CASCADE as f64 * scale) as i32;
            let (width, height) = ((SIZE.0 * scale) as u32, (SIZE.1 * scale) as u32);
            let margin = (48.0 * scale) as i32;
            Float {
                id: id.to_owned(),
                x: (origin.x + area.width as i32 - width as i32 - margin - step).max(origin.x),
                y: origin.y + margin + step,
                width,
                height,
            }
        }
    };
    let w = WebviewWindowBuilder::new(app, format!("{PREFIX}{id}"), WebviewUrl::App(format!("index.html#nota={id}").into()))
        .title("Very Sticky Notes — nota")
        .inner_size(SIZE.0, SIZE.1)
        .min_inner_size(MIN_SIZE.0, MIN_SIZE.1)
        .decorations(false)
        .shadow(true)
        .always_on_top(true)
        .skip_taskbar(true)
        .maximizable(false)
        .focused(focus)
        .visible(false)
        .disable_drag_drop_handler()
        .build()?;
    w.set_position(PhysicalPosition::new(place.x, place.y))?;
    w.set_size(PhysicalSize::new(place.width, place.height))?;
    w.show()?;
    if focus {
        w.set_focus()?;
    }
    floats.change(|l| {
        l.retain(|f| f.id != id);
        l.push(place);
    });
    Ok(())
}

/// Vuelve a sacar las notas que estaban en el escritorio al cerrar la app. Fuera del hilo
/// principal, como `float_open`: creadas durante el arranque, Windows ignora su posición.
pub fn restore(app: &AppHandle) {
    let app = app.clone();
    tauri::async_runtime::spawn(async move {
        for f in app.state::<Floats>().snapshot() {
            if is_note_id(&f.id) {
                let _ = create(&app, &f.id, false);
            }
        }
    });
}

// Asíncrona: crear una ventana desde un comando síncrono bloquea WebView2 en Windows.
#[tauri::command]
pub async fn float_open(app: AppHandle, id: String) -> Result<(), String> {
    if !is_note_id(&id) {
        return Err("nota no válida".into());
    }
    if let Some(w) = app.get_webview_window(&format!("{PREFIX}{id}")) {
        let _ = w.show();
        return w.set_focus().map_err(|e| e.to_string());
    }
    create(&app, &id, true).map_err(|e| e.to_string())
}

/// Guarda de vuelta la nota de esa ventana (la nota no se borra).
#[tauri::command]
pub async fn float_close(app: AppHandle, window: Window) -> Result<(), String> {
    forget(&app, &window);
    window.destroy().map_err(|e| e.to_string())
}

pub fn is_float(window: &Window) -> bool {
    window.label().starts_with(PREFIX)
}

pub fn forget(app: &AppHandle, window: &Window) {
    if let Some(id) = window.label().strip_prefix(PREFIX) {
        app.state::<Floats>().change(|l| l.retain(|f| f.id != id));
    }
}

/// Anota dónde quedó una nota al moverla o cambiarle el tamaño.
pub fn track(window: &Window) {
    let (Some(floats), Some(id)) = (window.try_state::<Floats>(), window.label().strip_prefix(PREFIX)) else {
        return;
    };
    // Mientras se crea (oculta) o con la pantalla completa, la posición no es la que eligió el usuario.
    if !window.is_visible().unwrap_or(false) || window.is_minimized().unwrap_or(true) {
        return;
    }
    let (Ok(p), Ok(s)) = (window.outer_position(), window.inner_size()) else { return };
    floats.change(|l| {
        if let Some(f) = l.iter_mut().find(|f| f.id == id) {
            (f.x, f.y, f.width, f.height) = (p.x, p.y, s.width, s.height);
        }
    });
}

/// Esconde o devuelve las notas del monitor donde hay algo en pantalla completa.
pub fn set_hidden(app: &AppHandle, hidden: bool, monitor: Option<(i32, i32)>) {
    for w in windows(app) {
        if !hidden {
            let _ = w.show();
            continue;
        }
        let at = w.current_monitor().ok().flatten().map(|m| (m.position().x, m.position().y));
        if monitor.is_none() || at == monitor {
            let _ = w.hide();
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn float(x: i32, y: i32) -> Float {
        Float { id: "0198c0de-0000-7000-8000-000000000001".into(), x, y, width: 300, height: 300 }
    }

    #[test]
    fn recuerda_y_olvida() {
        let dir = std::env::temp_dir().join(format!("vsn-flotantes-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let floats = Floats::load(&dir);
        assert!(floats.snapshot().is_empty());
        floats.change(|l| l.push(float(10, 20)));
        floats.flush();
        assert_eq!(Floats::load(&dir).snapshot(), vec![float(10, 20)]);
        floats.change(|l| l.clear());
        floats.flush();
        assert!(Floats::load(&dir).snapshot().is_empty());
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn detecta_un_monitor_desconectado() {
        let one = [(PhysicalPosition::new(0, 0), PhysicalSize::new(1920, 1040))];
        assert!(reachable(&float(1700, 100), &one));
        assert!(!reachable(&float(2500, 100), &one));
        assert!(!reachable(&float(100, -400), &one));
    }

    #[test]
    fn solo_acepta_identificadores_de_nota() {
        assert!(is_note_id(&crate::model::new_id()));
        assert!(!is_note_id("../../otra"));
        assert!(!is_note_id(""));
    }
}
