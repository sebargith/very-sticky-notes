//! Pestaña en el borde de la pantalla: ventana propia, siempre encima y sin barra de tareas.
//!
//! Plegada es una lengüeta horizontal sobre la barra de tareas; desplegada, un panel de notas.
//! Se oculta mientras otra aplicación está en pantalla completa en el mismo monitor.

use std::sync::atomic::{AtomicBool, AtomicIsize, Ordering};

use tauri::{AppHandle, Emitter, Manager, PhysicalPosition, PhysicalSize};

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

fn anchored_geometry(
    origin: PhysicalPosition<i32>,
    area: PhysicalSize<u32>,
    scale: f64,
    expanded: bool,
) -> (PhysicalPosition<i32>, PhysicalSize<u32>) {
    let (width, height) = if expanded { EXPANDED } else { COLLAPSED };
    let size = PhysicalSize::new((width * scale).round() as u32, (height * scale).round() as u32);
    let right_margin = (RIGHT_MARGIN * scale).round() as i32;
    let position = PhysicalPosition::new(
        (origin.x + area.width as i32 - size.width as i32 - right_margin).max(origin.x),
        (origin.y + area.height as i32 - size.height as i32).max(origin.y),
    );
    (position, size)
}

/// Coloca la ventana junto a la esquina inferior derecha del área de trabajo del monitor actual.
pub fn place(app: &AppHandle, expanded: bool) -> tauri::Result<()> {
    let Some(w) = app.get_webview_window(LABEL) else {
        return Ok(());
    };
    let Some(m) = w.current_monitor()?.or(w.primary_monitor()?) else {
        return Ok(());
    };
    let area = m.work_area();
    // El origen del escritorio es físico: no depende del DPI que conserve la ventana
    // después de desconectar un monitor. Solo los tamaños y márgenes se escalan.
    let (position, size) = anchored_geometry(area.position, area.size, m.scale_factor(), expanded);
    let move_needed = w.outer_position()? != position;
    let resize_needed = w.inner_size()? != size;
    // Al crecer, primero se mueve y luego se agranda; al encoger, al revés: así no asoma fuera de la pantalla.
    if expanded {
        if move_needed {
            w.set_position(position)?;
        }
        if resize_needed {
            w.set_size(size)?;
        }
    } else {
        if resize_needed {
            w.set_size(size)?;
        }
        if move_needed {
            w.set_position(position)?;
        }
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

#[derive(serde::Deserialize)]
pub struct PanelBounds {
    x: f64,
    y: f64,
    width: f64,
    height: f64,
}

#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct EdgeActivity {
    pointer_near: bool,
    focused: bool,
    outside_click: bool,
}

fn pointer_in_panel(
    cursor: PhysicalPosition<f64>,
    origin: PhysicalPosition<i32>,
    scale: f64,
    bounds: &PanelBounds,
    margin: f64,
) -> bool {
    let left = origin.x as f64 + (bounds.x - margin) * scale;
    let top = origin.y as f64 + (bounds.y - margin) * scale;
    cursor.x >= left && cursor.x < left + (bounds.width + margin * 2.0) * scale &&
        cursor.y >= top && cursor.y < top + (bounds.height + margin * 2.0) * scale
}

/// Solo consulta geometría, foco y botones del mouse; nunca el texto de las notas.
#[tauri::command]
pub fn edge_activity(app: AppHandle, bounds: PanelBounds) -> Result<EdgeActivity, String> {
    if ![bounds.x, bounds.y, bounds.width, bounds.height].iter().all(|v| v.is_finite()) ||
        bounds.width <= 0.0 || bounds.height <= 0.0
    {
        return Err("Límites del panel inválidos".into());
    }
    let w = app.get_webview_window(LABEL).ok_or("Panel no disponible")?;
    let cursor = w.cursor_position().map_err(|e| e.to_string())?;
    let origin = w.outer_position().map_err(|e| e.to_string())?;
    let scale = w.scale_factor().map_err(|e| e.to_string())?;
    let focused = w.is_focused().map_err(|e| e.to_string())?;
    // Consulta todos los botones en cada muestra, también si están dentro, para
    // que una pulsación anterior no se interprete como un clic fuera después.
    let clicked = win::mouse_clicked();
    Ok(EdgeActivity {
        pointer_near: pointer_in_panel(cursor, origin, scale, &bounds, 24.0),
        focused,
        // Si la ventana tomó el foco, la pulsación pudo ser dentro y el mouse
        // haberse alejado después. El clic realmente fuera deja la ventana sin foco.
        outside_click: clicked && !focused && !pointer_in_panel(cursor, origin, scale, &bounds, 0.0),
    })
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
    // Reancla al cambiar las pantallas, su escala o el área de trabajo, y recupera
    // una pestaña que Windows haya dejado fuera de pantalla. Sin cambios no mueve nada.
    let handle = app.clone();
    let _ = app.run_on_main_thread(move || {
        // Lee el estado al ejecutar el reanclaje, no antes de encolarlo, para no
        // deshacer una orden de despliegue recibida mientras tanto.
        let expanded = handle.state::<EdgeState>().expanded.load(Ordering::Relaxed);
        let _ = place(&handle, expanded);
    });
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

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn laptop_with_scaled_display_stays_above_taskbar() {
        let (position, size) = anchored_geometry(
            PhysicalPosition::new(0, 0),
            PhysicalSize::new(2560, 1540),
            1.25,
            false,
        );
        assert_eq!(size, PhysicalSize::new(105, 30));
        assert_eq!(position, PhysicalPosition::new(2420, 1510));
        assert_eq!(position.y + size.height as i32, 1540);
    }

    #[test]
    fn negative_monitor_origin_is_not_scaled() {
        let (position, size) = anchored_geometry(
            PhysicalPosition::new(-1920, -200),
            PhysicalSize::new(1920, 1080),
            1.5,
            false,
        );
        assert_eq!(size, PhysicalSize::new(126, 36));
        assert_eq!(position, PhysicalPosition::new(-168, 844));
    }

    #[test]
    fn expanding_preserves_bottom_and_right_clearance() {
        let origin = PhysicalPosition::new(0, 0);
        let area = PhysicalSize::new(2560, 1540);
        let (tab_position, tab_size) = anchored_geometry(origin, area, 1.25, false);
        let (panel_position, panel_size) = anchored_geometry(origin, area, 1.25, true);
        assert_eq!(tab_position.x + tab_size.width as i32, panel_position.x + panel_size.width as i32);
        assert_eq!(tab_position.y + tab_size.height as i32, panel_position.y + panel_size.height as i32);
    }

    #[test]
    fn near_panel_is_not_the_same_as_inside_at_scaled_dpi() {
        let origin = PhysicalPosition::new(100, 200);
        let bounds = PanelBounds { x: 12.0, y: 0.0, width: 360.0, height: 524.0 };
        let inside = PhysicalPosition::new(120.0, 300.0);
        let near = PhysicalPosition::new(585.0, 300.0);
        let far = PhysicalPosition::new(610.0, 300.0);
        assert!(pointer_in_panel(inside, origin, 1.25, &bounds, 0.0));
        assert!(!pointer_in_panel(near, origin, 1.25, &bounds, 0.0));
        assert!(pointer_in_panel(near, origin, 1.25, &bounds, 24.0));
        assert!(!pointer_in_panel(far, origin, 1.25, &bounds, 24.0));
    }

    #[test]
    fn transparent_window_margin_is_outside_the_visible_panel() {
        let origin = PhysicalPosition::new(-1920, 0);
        let bounds = PanelBounds { x: 12.0, y: 9.0, width: 360.0, height: 524.0 };
        let shadow = PhysicalPosition::new(-1910.0, 100.0);
        assert!(!pointer_in_panel(shadow, origin, 1.5, &bounds, 0.0));
        assert!(pointer_in_panel(shadow, origin, 1.5, &bounds, 24.0));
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
    use windows::Win32::UI::Input::KeyboardAndMouse::{GetAsyncKeyState, VK_LBUTTON, VK_MBUTTON, VK_RBUTTON};
    use windows::Win32::UI::WindowsAndMessaging::{
        GetClassNameW, GetForegroundWindow, GetShellWindow, GetWindowRect, GetWindowThreadProcessId,
        SetForegroundWindow,
    };

    pub fn mouse_clicked() -> bool {
        let states = [VK_LBUTTON, VK_RBUTTON, VK_MBUTTON]
            .map(|button| unsafe { GetAsyncKeyState(button.0 as i32) });
        states.into_iter().any(|state| state != 0)
    }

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

    pub fn mouse_clicked() -> bool {
        false
    }

    pub fn foreground_is_fullscreen(_: Option<(i32, i32)>, _: &AtomicIsize) -> bool {
        false
    }

    pub fn focus(_: isize) {}
}
