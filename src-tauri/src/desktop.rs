//! Lo que solo existe en el PC: bandeja del sistema, atajo global y la ventana de la pestaña del borde.

use std::path::Path;

use tauri::menu::{CheckMenuItem, Menu, MenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{AppHandle, Emitter, Manager, WebviewUrl, WebviewWindowBuilder};
use tauri_plugin_autostart::ManagerExt;

use crate::edge;
use crate::settings::{self, Settings, SettingsState};

#[cfg(windows)]
mod selection;

/// Argumento con el que Windows abre la app al iniciar sesión.
pub const AUTOSTART_ARG: &str = "--autostart";

pub fn setup(app: &AppHandle, data_dir: &Path) -> tauri::Result<()> {
    enable_autostart_once(app, data_dir);
    build_tray(app)?;
    register_shortcut(app);
    create_edge_window(app)?;
    edge::init(app)?;
    // Al iniciar con Windows la app arranca discreta: solo la bandeja y la pestaña del borde.
    // Abierta a mano, muestra la ventana principal (que nace oculta para no parpadear), salvo
    // que el usuario prefiera abrir siempre solo la pestaña.
    let only_tab = app.state::<SettingsState>().get().start_in_tab;
    if !crate::transfers::dispatch(app, std::env::args().collect()) && !only_tab && !std::env::args().any(|a| a == AUTOSTART_ARG) {
        edge::open_main(app);
    }
    Ok(())
}

/// La versión instalada se registra para iniciar con Windows la primera vez que se abre.
/// Si después el usuario lo desactiva desde la bandeja, se respeta: no se vuelve a activar.
/// Las compilaciones de depuración no se activan solas; el usuario puede hacerlo en los ajustes.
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

/// Casilla de la bandeja, para mantenerla al día cuando se cambia desde los ajustes.
struct AutostartItem(CheckMenuItem<tauri::Wry>);

/// `None` con `tauri dev`: ese ejecutable no funciona sin el servidor de desarrollo, así que
/// no debe quedar registrado en el inicio de Windows.
pub fn autostart_enabled(app: &AppHandle) -> Option<bool> {
    if cfg!(dev) { None } else { Some(app.autolaunch().is_enabled().unwrap_or(false)) }
}

/// Activa o quita el inicio con Windows (siempre abre solo la pestaña del borde).
#[tauri::command]
pub fn set_autostart(app: AppHandle, enabled: bool) -> Result<(), String> {
    if cfg!(dev) {
        return Err("No disponible en desarrollo".into());
    }
    let auto = app.autolaunch();
    let result = if enabled { auto.enable() } else { auto.disable() };
    if let Some(item) = app.try_state::<AutostartItem>() {
        let _ = item.0.set_checked(auto.is_enabled().unwrap_or(false));
    }
    settings::announce(&app);
    result.map_err(|_| "Windows no permitió cambiar el inicio automático".into())
}

/// Aplica en el momento los ajustes que dependen de las ventanas o del sistema.
pub fn apply_settings(app: &AppHandle, before: &Settings, now: &Settings) {
    if before.edge_position != now.edge_position || before.edge_size != now.edge_size {
        edge::replace(app);
    }
    if before.shortcut != now.shortcut {
        set_shortcut(app, now.shortcut);
    }
}

/// Ventana propia para la pestaña: sin bordes, transparente, siempre encima y fuera de la barra de tareas.
fn create_edge_window(app: &AppHandle) -> tauri::Result<()> {
    WebviewWindowBuilder::new(app, edge::LABEL, WebviewUrl::App("index.html#edge".into()))
        .title("Very Sticky Notes — borde")
        .inner_size(92.0, 28.0)
        .decorations(false)
        .transparent(true)
        .shadow(false)
        .always_on_top(true)
        .skip_taskbar(true)
        .resizable(false)
        // Sin esto, Windows no deja arrastrar notas ni imágenes dentro de la página.
        .disable_drag_drop_handler()
        .focused(false)
        .visible(false)
        .build()?;
    Ok(())
}

/// Ícono en la bandeja: clic abre las notas; el menú permite ocultar la pestaña o salir.
fn build_tray(app: &AppHandle) -> tauri::Result<()> {
    let open = MenuItem::with_id(app, "open", "Abrir notas", true, None::<&str>)?;
    let inbox = MenuItem::with_id(app, "inbox", "Envíos", true, None::<&str>)?;
    let edge_item = MenuItem::with_id(app, "edge", "Mostrar u ocultar la pestaña del borde", true, None::<&str>)?;
    let settings_item = MenuItem::with_id(app, "settings", "Ajustes…", true, None::<&str>)?;
    let on = autostart_enabled(app);
    let auto_item =
        CheckMenuItem::with_id(app, "autostart", "Iniciar con Windows", on.is_some(), on.unwrap_or(false), None::<&str>)?;
    app.manage(AutostartItem(auto_item.clone()));
    let quit = MenuItem::with_id(app, "quit", "Salir", true, None::<&str>)?;
    let menu = Menu::with_items(app, &[&open, &inbox, &edge_item, &settings_item, &auto_item, &quit])?;
    let mut tray = TrayIconBuilder::with_id("main")
        .tooltip("Very Sticky Notes")
        .menu(&menu)
        .show_menu_on_left_click(false)
        .on_menu_event(|app, e| match e.id.as_ref() {
            "open" => edge::open_main(app),
            "inbox" => {
                edge::open_main(app);
                let _ = app.emit_to("main", "open-inbox", ());
            }
            "edge" => edge::toggle_user_hidden(app),
            "settings" => {
                edge::open_main(app);
                let _ = app.emit_to("main", "open-settings", ());
            }
            "autostart" => {
                let on = autostart_enabled(app).unwrap_or(false);
                let _ = set_autostart(app.clone(), !on);
            }
            "quit" => {
                app.state::<crate::float::Floats>().flush();
                app.exit(0)
            }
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

fn capture_shortcut() -> tauri_plugin_global_shortcut::Shortcut {
    use tauri_plugin_global_shortcut::{Code, Modifiers, Shortcut};
    Shortcut::new(Some(Modifiers::CONTROL | Modifiers::SHIFT), Code::Space)
}

#[cfg(windows)]
fn send_shortcut() -> tauri_plugin_global_shortcut::Shortcut {
    use tauri_plugin_global_shortcut::{Code, Modifiers, Shortcut};
    Shortcut::new(Some(Modifiers::CONTROL | Modifiers::ALT), Code::Enter)
}

/// Cada atajo se registra por separado para tolerar conflictos con otras apps.
fn register_shortcut(app: &AppHandle) {
    use tauri_plugin_global_shortcut::ShortcutState;
    let plugin = tauri_plugin_global_shortcut::Builder::new()
        .with_handler(move |app, sc, ev| {
            if ev.state() != ShortcutState::Pressed || !app.state::<SettingsState>().get().shortcut {
                return;
            }
            if *sc == capture_shortcut() {
                edge::capture(app);
            }
            #[cfg(windows)]
            if *sc == send_shortcut() {
                selection::send(app);
            }
        })
        .build();
    if app.plugin(plugin).is_ok() && app.state::<SettingsState>().get().shortcut {
        set_shortcut(app, true);
    }
}

fn set_shortcut(app: &AppHandle, on: bool) {
    use tauri_plugin_global_shortcut::GlobalShortcutExt;
    let shortcuts = app.global_shortcut();
    let _ = if on { shortcuts.register(capture_shortcut()) } else { shortcuts.unregister(capture_shortcut()) };
    #[cfg(windows)]
    let _ = if on { shortcuts.register(send_shortcut()) } else { shortcuts.unregister(send_shortcut()) };
}
