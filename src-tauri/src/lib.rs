mod model;
mod store;

use std::sync::Mutex;

use tauri::{Manager, State};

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

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .setup(|app| {
            // Las compilaciones de depuración (npm run tauri dev) usan una base aparte, para que
            // las pruebas —propias o de agentes— nunca toquen las notas reales (ver AGENTS.md).
            let dir = app.path().app_data_dir()?;
            #[cfg(debug_assertions)]
            let dir = dir.join("dev");
            std::fs::create_dir_all(&dir)?;
            let store = Store::open(&dir.join("notes.db"))?;
            store.purge_trash(model::now_ms())?;
            app.manage(AppState(Mutex::new(store)));
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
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
