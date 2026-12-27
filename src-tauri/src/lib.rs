#[cfg(desktop)]
mod desktop;
#[cfg(desktop)]
mod desktop_update;
#[cfg(desktop)]
mod edge;
#[cfg(desktop)]
mod float;
mod model;
mod reminders;
mod replica;
mod settings;
mod store;
mod sync;
mod sync_service;
mod update;
mod transfers;
mod shared;
#[cfg(windows)]
#[path = "../../windows-text/host.rs"]
mod browser_text;

use std::sync::Mutex;

use tauri::{Manager, State};
#[cfg(desktop)]
use tauri::WindowEvent;

use model::{DayMark, Note, NoteInput, Scope, Section};
use store::{Result, Store};

pub(crate) struct AppState(pub(crate) Mutex<Store>);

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

#[tauri::command]
fn list_day_marks(state: State<AppState>) -> Result<Vec<DayMark>> {
    state.with(|s| s.list_day_marks())
}

#[tauri::command]
fn set_day_mark(state: State<AppState>, date: String, color: String, label: String) -> Result<DayMark> {
    state.with(|s| s.set_day_mark(&date, &color, &label))
}

#[tauri::command]
fn clear_day_mark(state: State<AppState>, date: String) -> Result<()> {
    state.with(|s| s.clear_day_mark(&date))
}

/// Guarda una imagen (en base64, porque Android no admite cuerpos binarios) y devuelve su identificador.
#[tauri::command(async)]
fn add_image(state: State<AppState>, data: String) -> std::result::Result<String, String> {
    use base64::Engine;
    let bytes = base64::engine::general_purpose::STANDARD.decode(data).map_err(|_| "imagen no válida")?;
    state.with(|s| s.put_image(&bytes)).map_err(|e| e.to_string())
}

/// Contenido de una imagen. Vacío si todavía no llega del otro dispositivo.
#[tauri::command(async)]
fn read_image(state: State<AppState>, id: String) -> Result<tauri::ipc::Response> {
    Ok(tauri::ipc::Response::new(state.with(|s| s.image(&id))?.unwrap_or_default()))
}

/// Guarda el calendario exportado (.ics) en Descargas y lo muestra en el explorador.
#[cfg(desktop)]
#[tauri::command]
fn export_calendar(app: tauri::AppHandle, content: String) -> std::result::Result<String, String> {
    let dir = app.path().download_dir().map_err(|e| e.to_string())?;
    let mut path = dir.join("Very Sticky Notes - calendario.ics");
    for n in 2.. {
        if !path.exists() {
            break;
        }
        path = dir.join(format!("Very Sticky Notes - calendario ({n}).ics"));
    }
    std::fs::write(&path, content).map_err(|e| e.to_string())?;
    let _ = tauri_plugin_opener::reveal_item_in_dir(&path);
    Ok(path.display().to_string())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    #[cfg(windows)]
    if browser_text::host_mode() { return; }
    #[cfg(mobile)]
    let builder = tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_notification::init());

    // Una sola instancia: abrir la app de nuevo (o desde el menú Inicio mientras está en la
    // bandeja) muestra la ventana que ya existe en vez de lanzar otra que choque con la primera.
    #[cfg(desktop)]
    let builder = tauri::Builder::default()
        .manage(desktop_update::UpdateGate::default())
        .plugin(tauri_plugin_single_instance::init(|app, args, _cwd| {
            if desktop_update::request(app, &args) { return; }
            if !transfers::dispatch(app, args) { edge::open_main(app) }
        }))
        .plugin(tauri_plugin_autostart::init(
            tauri_plugin_autostart::MacosLauncher::LaunchAgent,
            Some(vec![desktop::AUTOSTART_ARG]),
        ))
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_notification::init());

    #[cfg(desktop)]
    let builder = builder.manage(edge::EdgeState::default()).on_window_event(|w, e| {
        // Cerrar la ventana principal la esconde: la app sigue en la bandeja y en el borde.
        if let WindowEvent::CloseRequested { api, .. } = e
            && w.label() == "main"
        {
            api.prevent_close();
            let _ = w.hide();
        }
        if matches!(e, WindowEvent::Destroyed) {
            w.state::<desktop_update::UpdateGate>().forget(w.label());
        }
        if float::is_float(w) {
            match e {
                WindowEvent::Moved(_) | WindowEvent::Resized(_) => float::track(w),
                WindowEvent::CloseRequested { .. } => float::forget(w.app_handle(), w),
                _ => {}
            }
        }
    });

    #[cfg(target_os = "android")]
    let builder = builder.plugin(update::installer_plugin());

    let builder = builder.setup(|app| {
        // Las compilaciones de depuración (npm run tauri dev) usan una base aparte, para que
        // las pruebas nunca toquen las notas reales.
        let dir = app.path().app_data_dir()?;
        #[cfg(debug_assertions)]
        let dir = dir.join("dev");
        std::fs::create_dir_all(&dir)?;
        let store = Store::open(&dir.join("notes.db"))?;
        store.purge_trash(model::now_ms())?;
        store.purge_images(model::now_ms())?;
        app.manage(AppState(Mutex::new(store)));
        #[cfg(desktop)]
        transfers::init(app.handle(), &dir);
        #[cfg(target_os = "android")]
        app.manage(sync::files::Queue::new(dir.join("transfers"), dir.join("transfers/in"), |_| {}));
        sync_service::init(app.handle(), &dir);
        reminders::init(app.handle());
        app.manage(settings::SettingsState::load(&dir));

        #[cfg(desktop)]
        {
            app.manage(float::Floats::load(&dir));
            desktop::setup(app.handle(), &dir)?;
            float::restore(app.handle());
            update::serve(app.handle());
        }
        Ok(())
    });

    #[cfg(desktop)]
    let builder = builder.invoke_handler(tauri::generate_handler![
        desktop_update::update_state,
        shared::shared_list,
        shared::shared_chunk,
        shared::shared_cancel,
        shared::shared_send,
        shared::shared_preview,
        shared::shared_save,
        shared::shared_delete,
        transfers::transfer_folder,
        transfers::set_transfer_folder,
        transfers::drop_chunk,
        transfers::finish_drop,
        edge::edge_set_expanded,
        edge::edge_activity,
        edge::show_main,
        float::float_open,
        float::float_close,
        export_calendar,
        desktop::set_autostart,
        settings::get_settings,
        settings::set_settings,
        reminders::set_reminders,
        sync_service::sync_status,
        sync_service::desktop::pair_start,
        sync_service::desktop::pair_cancel,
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
        add_image,
        read_image,
        list_day_marks,
        set_day_mark,
        clear_day_mark,
    ]);

    #[cfg(target_os = "android")]
    let builder = builder.invoke_handler(tauri::generate_handler![
        update::android::transfer_settings,
        shared::shared_list,
        shared::shared_chunk,
        shared::shared_cancel,
        shared::shared_send,
        shared::shared_preview,
        shared::shared_save,
        shared::shared_delete,
        update::android::update_check,
        update::android::update_install,
        settings::get_settings,
        settings::set_settings,
        reminders::set_reminders,
        sync_service::sync_status,
        sync_service::phone::sync_now,
        sync_service::phone::pair_join,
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
        add_image,
        read_image,
        list_day_marks,
        set_day_mark,
        clear_day_mark,
    ]);

    builder
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}

