//! Lo que solo existe en el PC: bandeja del sistema, atajo global y la ventana de la pestaña del borde.

use tauri::menu::{Menu, MenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{AppHandle, WebviewUrl, WebviewWindowBuilder};

use crate::edge;

pub fn setup(app: &AppHandle) -> tauri::Result<()> {
    build_tray(app)?;
    register_shortcut(app);
    create_edge_window(app)?;
    edge::init(app)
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
    let quit = MenuItem::with_id(app, "quit", "Salir", true, None::<&str>)?;
    let menu = Menu::with_items(app, &[&open, &edge_item, &quit])?;
    let mut tray = TrayIconBuilder::with_id("main")
        .tooltip("Very Sticky Notes")
        .menu(&menu)
        .show_menu_on_left_click(false)
        .on_menu_event(|app, e| match e.id.as_ref() {
            "open" => edge::open_main(app),
            "edge" => edge::toggle_user_hidden(app),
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
