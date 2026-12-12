//! Lo que solo existe en el PC: bandeja del sistema, atajo global y la ventana de la pestaña del borde.

use std::path::Path;

use tauri::menu::{CheckMenuItem, Menu, MenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{AppHandle, WebviewUrl, WebviewWindowBuilder};
use tauri_plugin_autostart::ManagerExt;

use crate::edge;

/// Argumento con el que Windows abre la app al iniciar sesión.
pub const AUTOSTART_ARG: &str = "--autostart";

pub fn setup(app: &AppHandle, data_dir: &Path) -> tauri::Result<()> {
    enable_autostart_once(app, data_dir);
    build_tray(app)?;
    register_shortcut(app);
    create_edge_window(app)?;
    edge::init(app)?;
    // Al iniciar con Windows la app arranca discreta: solo la bandeja y la pestaña del borde.
    // Abierta a mano, muestra la ventana principal (que nace oculta para no parpadear).
    if !std::env::args().any(|a| a == AUTOSTART_ARG) {
        edge::open_main(app);
    }
    Ok(())
}

/// La versión instalada se registra para iniciar con Windows la primera vez que se abre.
/// Si después el usuario lo desactiva desde la bandeja, se respeta: no se vuelve a activar.
/// La versión de desarrollo nunca toca el registro (apuntaría al ejecutable de depuración).
fn enable_autostart_once(app: &AppHandle, data_dir: &Path) {
    if cfg!(debug_assertions) {
        return;
    }
    let marker = data_dir.join("autostart-configurado");
    if marker.exists() {
        return;
    }
    if app.autolaunch().enable().is_ok() {
        let _ = std::fs::write(&marker, b"");
    }
}

/// Elemento de la bandeja para activar o quitar el inicio con Windows.
fn autostart_item(app: &AppHandle) -> tauri::Result<CheckMenuItem<tauri::Wry>> {
    let on = app.autolaunch().is_enabled().unwrap_or(false);
    if cfg!(debug_assertions) {
        return CheckMenuItem::with_id(app, "autostart", "Iniciar con Windows (solo en la versión instalada)", false, on, None::<&str>);
    }
    CheckMenuItem::with_id(app, "autostart", "Iniciar con Windows", true, on, None::<&str>)
}

fn toggle_autostart(app: &AppHandle, item: &CheckMenuItem<tauri::Wry>) {
    let auto = app.autolaunch();
    let want = !auto.is_enabled().unwrap_or(false);
    let _ = if want { auto.enable() } else { auto.disable() };
    let _ = item.set_checked(auto.is_enabled().unwrap_or(false));
}

/// Ventana propia para la pestaña: sin bordes, transparente, siempre encima y fuera de la barra de tareas.
fn create_edge_window(app: &AppHandle) -> tauri::Result<()> {
    WebviewWindowBuilder::new(app, edge::LABEL, WebviewUrl::App("index.html#edge".into()))
        .title("Very Sticky Notes — borde")
        .inner_size(84.0, 24.0)
        .decorations(false)
        .transparent(true)
        .shadow(false)
        .always_on_top(true)
        .skip_taskbar(true)
        .resizable(false)
        .focused(false)
        .visible(false)
        .build()?;
    Ok(())
}

/// Ícono en la bandeja: clic abre las notas; el menú permite ocultar la pestaña o salir.
fn build_tray(app: &AppHandle) -> tauri::Result<()> {
    let open = MenuItem::with_id(app, "open", "Abrir notas", true, None::<&str>)?;
    let edge_item = MenuItem::with_id(app, "edge", "Mostrar u ocultar la pestaña del borde", true, None::<&str>)?;
    let auto_item = autostart_item(app)?;
    let quit = MenuItem::with_id(app, "quit", "Salir", true, None::<&str>)?;
    let menu = Menu::with_items(app, &[&open, &edge_item, &auto_item, &quit])?;
    let mut tray = TrayIconBuilder::with_id("main")
        .tooltip("Very Sticky Notes")
        .menu(&menu)
        .show_menu_on_left_click(false)
        .on_menu_event(move |app, e| match e.id.as_ref() {
            "open" => edge::open_main(app),
            "edge" => edge::toggle_user_hidden(app),
            "autostart" => toggle_autostart(app, &auto_item),
            "quit" => app.exit(0),
            _ => {}
        })
        .on_tray_icon_event(|tray, e| {
            if let TrayIconEvent::Click { button: MouseButton::Left, button_state: MouseButtonState::Up, .. } = e {
                edge::open_main(tray.app_handle());
            }
        });
    if let Some(icon) = app.default_window_icon() {
        tray = tray.icon(icon.clone());
    }
    tray.build(app)?;
    Ok(())
}

/// Atajo global de captura rápida. Si otro programa ya lo usa, la app sigue funcionando sin él.
fn register_shortcut(app: &AppHandle) {
    use tauri_plugin_global_shortcut::{Code, GlobalShortcutExt, Modifiers, Shortcut, ShortcutState};
    let shortcut = Shortcut::new(Some(Modifiers::CONTROL | Modifiers::SHIFT), Code::Space);
    let plugin = tauri_plugin_global_shortcut::Builder::new()
        .with_handler(move |app, sc, ev| {
            if *sc == shortcut && ev.state() == ShortcutState::Pressed {
                edge::capture(app);
            }
        })
        .build();
    if app.plugin(plugin).is_ok() {
        let _ = app.global_shortcut().register(shortcut);
    }
}
