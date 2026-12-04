//! Pestaña en el borde de la pantalla: ventana propia, siempre encima y sin barra de tareas.
//!
//! Plegada es una lengüeta horizontal sobre la barra de tareas; desplegada, un panel de notas.
//! Se oculta mientras otra aplicación está en pantalla completa en el mismo monitor.

use std::sync::atomic::{AtomicBool, AtomicIsize, Ordering};

use tauri::{AppHandle, Emitter, LogicalPosition, LogicalSize, Manager};

pub const LABEL: &str = "edge";

/// Tamaños lógicos (incluyen el margen para la sombra dura).
const COLLAPSED: (f64, f64) = (84.0, 24.0);
const EXPANDED: (f64, f64) = (372.0, 540.0);
/// Deja libre el lateral donde suele estar la barra de desplazamiento de otras ventanas.
const RIGHT_MARGIN: f64 = 28.0;

#[derive(Default)]
pub struct EdgeState {
    /// El usuario la ocultó desde la bandeja.
    user_hidden: AtomicBool,
    /// Hay otra aplicación en pantalla completa.
    fullscreen_hidden: AtomicBool,
    expanded: AtomicBool,
    /// Última ventana en primer plano que no es nuestra (para devolverle el foco al plegar).
    last_foreground: AtomicIsize,
}

/// Coloca la ventana junto a la esquina inferior derecha del área de trabajo del monitor actual.
pub fn place(app: &AppHandle, expanded: bool) -> tauri::Result<()> {
    let Some(w) = app.get_webview_window(LABEL) else {
        return Ok(());
    };
    let Some(m) = w.current_monitor()?.or(w.primary_monitor()?) else {
        return Ok(());
    };
    let scale = m.scale_factor();
    let area = m.work_area();
    let (ax, ay) = (area.position.x as f64 / scale, area.position.y as f64 / scale);
    let (aw, ah) = (area.size.width as f64 / scale, area.size.height as f64 / scale);
    let (wd, ht) = if expanded { EXPANDED } else { COLLAPSED };
    let x = (ax + aw - wd - RIGHT_MARGIN).max(ax);
    // Apoya la ventana directamente sobre la barra de tareas, sin separación inferior.
    let y = (ay + ah - ht).max(ay);
    // Al crecer, primero se mueve y luego se agranda; al encoger, al revés: así no asoma fuera de la pantalla.
    if expanded {
        w.set_position(LogicalPosition::new(x, y))?;
        w.set_size(LogicalSize::new(wd, ht))?;
    } else {
        w.set_size(LogicalSize::new(wd, ht))?;
        w.set_position(LogicalPosition::new(x, y))?;
    }
    app.state::<EdgeState>().expanded.store(expanded, Ordering::Relaxed);
    Ok(())
}

#[tauri::command]
pub fn edge_set_expanded(app: AppHandle, expanded: bool) -> Result<(), String> {
    place(&app, expanded).map_err(|e| e.to_string())?;
    if !expanded {
        return_focus(&app);
    }
    Ok(())
}

/// Muestra la ventana principal y le pide que abra una nota.
#[tauri::command]
pub fn show_main(app: AppHandle, note_id: Option<String>) {
    open_main(&app);
    if let Some(id) = note_id {
        let _ = app.emit_to("main", "open-note", id);
    }
}

pub fn open_main(app: &AppHandle) {
    if let Some(w) = app.get_webview_window("main") {
        let _ = w.show();
        let _ = w.unminimize();
        let _ = w.set_focus();
    }
}

/// Captura rápida (atajo global): despliega la pestaña y pone el cursor en el campo de anotar.
pub fn capture(app: &AppHandle) {
    let st = app.state::<EdgeState>();
    st.user_hidden.store(false, Ordering::Relaxed);
    if let Some(w) = app.get_webview_window(LABEL) {
        let _ = place(app, true);
        let _ = w.show();
        let _ = w.set_focus();
        let _ = app.emit_to(LABEL, "edge-capture", ());
    }
}

pub fn toggle_user_hidden(app: &AppHandle) {
    let st = app.state::<EdgeState>();
    let hidden = !st.user_hidden.load(Ordering::Relaxed);
    st.user_hidden.store(hidden, Ordering::Relaxed);
    apply_visibility(app);
}

fn apply_visibility(app: &AppHandle) {
    let st = app.state::<EdgeState>();
    let hide = st.user_hidden.load(Ordering::Relaxed) || st.fullscreen_hidden.load(Ordering::Relaxed);
    if let Some(w) = app.get_webview_window(LABEL) {
        let visible = w.is_visible().unwrap_or(false);
        if hide && visible {
            let _ = w.hide();
        } else if !hide && !visible {
            let _ = w.show();
        }
    }
}

/// Pone la pestaña en su sitio, la muestra y arranca la vigilancia de pantalla completa.
pub fn init(app: &AppHandle) -> tauri::Result<()> {
    place(app, false)?;
    if let Some(w) = app.get_webview_window(LABEL) {
        w.show()?;
    }
    let handle = app.clone();
    std::thread::spawn(move || loop {
        std::thread::sleep(std::time::Duration::from_millis(700));
        watch(&handle);
    });
    Ok(())
}

fn watch(app: &AppHandle) {
    let st = app.state::<EdgeState>();
    let monitor = app
        .get_webview_window(LABEL)
        .and_then(|w| w.current_monitor().ok().flatten())
        .map(|m| (m.position().x, m.position().y));
    let fullscreen = win::foreground_is_fullscreen(monitor, &st.last_foreground);
    // Con la pestaña desplegada y en uso no se oculta de golpe.
    if fullscreen != st.fullscreen_hidden.load(Ordering::Relaxed) && !st.expanded.load(Ordering::Relaxed) {
        st.fullscreen_hidden.store(fullscreen, Ordering::Relaxed);
        apply_visibility(app);
    }
}

fn return_focus(app: &AppHandle) {
    let Some(w) = app.get_webview_window(LABEL) else {
        return;
    };
    if w.is_focused().unwrap_or(false) {
        win::focus(app.state::<EdgeState>().last_foreground.load(Ordering::Relaxed));
    }
}

#[cfg(windows)]
mod win {
    use std::sync::atomic::{AtomicIsize, Ordering};

    use windows::Win32::Foundation::{HWND, RECT};
    use windows::Win32::Graphics::Gdi::{GetMonitorInfoW, MONITOR_DEFAULTTONEAREST, MONITORINFO, MonitorFromWindow};
    use windows::Win32::UI::Shell::{QUNS_PRESENTATION_MODE, QUNS_RUNNING_D3D_FULL_SCREEN, SHQueryUserNotificationState};
    use windows::Win32::UI::WindowsAndMessaging::{
        GetClassNameW, GetForegroundWindow, GetShellWindow, GetWindowRect, GetWindowThreadProcessId,
        SetForegroundWindow,
    };

    /// ¿La ventana en primer plano ocupa todo el monitor donde está la pestaña?
    /// De paso recuerda la última ventana ajena en primer plano.
    pub fn foreground_is_fullscreen(edge_monitor: Option<(i32, i32)>, last: &AtomicIsize) -> bool {
        unsafe {
            let fg = GetForegroundWindow();
            if fg.0.is_null() {
                return false;
            }
            let mut pid = 0u32;
            GetWindowThreadProcessId(fg, Some(&mut pid));
            if pid == std::process::id() {
                return false;
            }
            last.store(fg.0 as isize, Ordering::Relaxed);

            if fg == GetShellWindow() || is_desktop(fg) {
                return false;
            }
            if let Ok(state) = SHQueryUserNotificationState()
                && (state == QUNS_RUNNING_D3D_FULL_SCREEN || state == QUNS_PRESENTATION_MODE)
            {
                return true;
            }
            let mut r = RECT::default();
            if GetWindowRect(fg, &mut r).is_err() {
                return false;
            }
            let mon = MonitorFromWindow(fg, MONITOR_DEFAULTTONEAREST);
            let mut info = MONITORINFO { cbSize: size_of::<MONITORINFO>() as u32, ..Default::default() };
            if !GetMonitorInfoW(mon, &mut info).as_bool() {
                return false;
            }
            let m = info.rcMonitor;
            let covers = r.left <= m.left && r.top <= m.top && r.right >= m.right && r.bottom >= m.bottom;
            let same_monitor = edge_monitor.is_none_or(|(x, y)| x == m.left && y == m.top);
            covers && same_monitor
        }
    }

    unsafe fn is_desktop(h: HWND) -> bool {
        let mut buf = [0u16; 32];
        let n = unsafe { GetClassNameW(h, &mut buf) } as usize;
        let class = String::from_utf16_lossy(&buf[..n.min(buf.len())]);
        class == "Progman" || class == "WorkerW"
    }

    pub fn focus(hwnd: isize) {
        if hwnd != 0 {
            unsafe {
                let _ = SetForegroundWindow(HWND(hwnd as *mut _));
            }
        }
    }
}

#[cfg(not(windows))]
mod win {
    use std::sync::atomic::AtomicIsize;

    pub fn foreground_is_fullscreen(_: Option<(i32, i32)>, _: &AtomicIsize) -> bool {
        false
    }

    pub fn focus(_: isize) {}
}
