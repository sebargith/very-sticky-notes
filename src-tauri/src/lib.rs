mod edge;
mod model;
mod store;

use std::sync::Mutex;

use tauri::menu::{Menu, MenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{AppHandle, Manager, State, WindowEvent};

use model::{Note, NoteInput, Scope, Section};
use store::{Result, Store};

struct AppState(Mutex<Store>);

impl AppState {
    fn with<T>(&self, f: impl FnOnce(&Store) -> Result<T>) -> Result<T> {
        // Si otro hilo entró en pánico con el candado tomado, la conexión sigue siendo válida.
        let store = self.0.lock().unwrap_or_else(|e| e.into_inner());
        f(&store)
    }
}

#[tauri::command]
fn list_sections(state: State<AppState>) -> Result<Vec<Section>> {
    state.with(|s| s.list_sections())
}

#[tauri::command]
fn create_section(state: State<AppState>, name: String) -> Result<Section> {
    state.with(|s| s.create_section(&name))
}

#[tauri::command]
fn rename_section(state: State<AppState>, id: String, name: String) -> Result<Section> {
    state.with(|s| s.rename_section(&id, &name))
}

#[tauri::command]
fn delete_section(state: State<AppState>, id: String) -> Result<()> {
    state.with(|s| s.delete_section(&id))
}

#[tauri::command]
fn list_notes(state: State<AppState>, scope: Scope, query: Option<String>) -> Result<Vec<Note>> {
    state.with(|s| s.list_notes(&scope, query.as_deref().unwrap_or("")))
}

#[tauri::command]
fn create_note(
    state: State<AppState>,
    section_id: Option<String>,
    color: Option<String>,
) -> Result<Note> {
    state.with(|s| s.create_note(section_id.as_deref(), color.as_deref()))
}

#[tauri::command]
fn save_note(state: State<AppState>, note: NoteInput) -> Result<Note> {
    state.with(|s| s.save_note(&note))
}

#[tauri::command]
fn trash_note(state: State<AppState>, id: String) -> Result<()> {
    state.with(|s| s.trash_note(&id))
}

#[tauri::command]
fn restore_note(state: State<AppState>, id: String) -> Result<()> {
    state.with(|s| s.restore_note(&id))
}

#[tauri::command]
fn delete_note_forever(state: State<AppState>, id: String) -> Result<()> {
    state.with(|s| s.delete_note_forever(&id))
}

/// Ícono en la bandeja: clic abre las notas; el menú permite ocultar la pestaña o salir.
fn build_tray(app: &AppHandle) -> tauri::Result<()> {
    let open = MenuItem::with_id(app, "open", "Abrir notas", true, None::<&str>)?;
    let edge = MenuItem::with_id(app, "edge", "Mostrar u ocultar la pestaña del borde", true, None::<&str>)?;
    let quit = MenuItem::with_id(app, "quit", "Salir", true, None::<&str>)?;
    let menu = Menu::with_items(app, &[&open, &edge, &quit])?;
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
#[cfg(desktop)]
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

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .manage(edge::EdgeState::default())
        .on_window_event(|w, e| {
            // Cerrar la ventana principal la esconde: la app sigue en la bandeja y en el borde.
            if let WindowEvent::CloseRequested { api, .. } = e
                && w.label() == "main"
            {
                api.prevent_close();
                let _ = w.hide();
            }
        })
        .setup(|app| {
            // Las compilaciones de depuración (npm run tauri dev) usan una base aparte, para que
            // las pruebas nunca toquen las notas reales.
            let dir = app.path().app_data_dir()?;
            #[cfg(debug_assertions)]
            let dir = dir.join("dev");
            std::fs::create_dir_all(&dir)?;
            let store = Store::open(&dir.join("notes.db"))?;
            store.purge_trash(model::now_ms())?;
            app.manage(AppState(Mutex::new(store)));

            let handle = app.handle();
            build_tray(handle)?;
            #[cfg(desktop)]
            register_shortcut(handle);
            edge::init(handle)?;
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            edge::edge_set_expanded,
            edge::show_main,
            list_sections,
            create_section,
            rename_section,
            delete_section,
            list_notes,
            create_note,
            save_note,
            trash_note,
            restore_note,
            delete_note_forever,
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
