//! Ajustes de la app en este dispositivo: un archivo aparte que no se sincroniza
//! y que nunca lleva contenido de las notas.

use std::path::{Path, PathBuf};
use std::sync::{Mutex, MutexGuard};

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter, Manager};

const FILE: &str = "ajustes.json";

#[derive(Debug, Clone, Copy, PartialEq, Default, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Theme {
    #[default]
    Light,
    Dark,
    System,
}

#[derive(Debug, Clone, Copy, PartialEq, Default, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum EdgePosition {
    Left,
    Center,
    #[default]
    Right,
}

#[derive(Debug, Clone, Copy, PartialEq, Default, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum EdgeSize {
    #[default]
    Normal,
    Large,
}

#[derive(Debug, Clone, Copy, PartialEq, Default, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum EdgeOpen {
    #[default]
    Hover,
    Click,
}

/// Lo que muestra la pestaña al desplegarse.
#[derive(Debug, Clone, Copy, PartialEq, Default, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum EdgeStart {
    #[default]
    Recent,
    Agenda,
    Pinned,
    Last,
}

/// Número que muestra la pestaña plegada.
#[derive(Debug, Clone, Copy, PartialEq, Default, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum EdgeBadge {
    #[default]
    Pinned,
    Today,
    None,
}

/// Ciudad elegida a mano para el clima, con coordenadas aproximadas.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Place {
    pub name: String,
    pub lat: f64,
    pub lon: f64,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Settings {
    pub theme: Theme,
    /// Al abrir la app a mano, mostrar solo la pestaña (con Windows siempre es así).
    pub start_in_tab: bool,
    pub edge_position: EdgePosition,
    pub edge_size: EdgeSize,
    pub edge_open: EdgeOpen,
    pub edge_start: EdgeStart,
    pub edge_badge: EdgeBadge,
    pub hide_fullscreen: bool,
    pub reminders: bool,
    /// Atajos globales de captura rápida y envío de texto seleccionado.
    pub shortcut: bool,
    /// Apagado de fábrica: es lo único que consulta un servicio de internet.
    pub weather: bool,
    pub weather_place: Option<Place>,
}

impl Default for Settings {
    fn default() -> Self {
        Self {
            theme: Theme::default(),
            start_in_tab: false,
            edge_position: EdgePosition::default(),
            edge_size: EdgeSize::default(),
            edge_open: EdgeOpen::default(),
            edge_start: EdgeStart::default(),
            edge_badge: EdgeBadge::default(),
            hide_fullscreen: true,
            reminders: true,
            shortcut: true,
            weather: false,
            weather_place: None,
        }
    }
}

pub struct SettingsState {
    path: PathBuf,
    current: Mutex<Settings>,
}

impl SettingsState {
    /// Sin archivo, o si no se entiende, se usan los valores de fábrica.
    pub fn load(dir: &Path) -> Self {
        let path = dir.join(FILE);
        let current = std::fs::read(&path).ok().and_then(|b| serde_json::from_slice(&b).ok()).unwrap_or_default();
        Self { path, current: Mutex::new(current) }
    }

    fn lock(&self) -> MutexGuard<'_, Settings> {
        self.current.lock().unwrap_or_else(|e| e.into_inner())
    }

    pub fn get(&self) -> Settings {
        self.lock().clone()
    }

    /// Guarda en un temporal y reemplaza: un corte a medias no deja el archivo roto.
    fn save(&self, next: Settings) -> std::io::Result<()> {
        let mut current = self.lock();
        let temp = self.path.with_extension("tmp");
        std::fs::write(&temp, serde_json::to_vec_pretty(&next)?)?;
        std::fs::rename(&temp, &self.path)?;
        *current = next;
        Ok(())
    }
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct SettingsView {
    settings: Settings,
    /// `null` cuando este dispositivo o esta compilación no pueden iniciar con el sistema.
    autostart: Option<bool>,
}

fn view(app: &AppHandle) -> SettingsView {
    #[cfg(desktop)]
    let autostart = crate::desktop::autostart_enabled(app);
    #[cfg(mobile)]
    let autostart = None;
    SettingsView { settings: app.state::<SettingsState>().get(), autostart }
}

/// Avisa a las dos ventanas del estado actual.
pub fn announce(app: &AppHandle) {
    let _ = app.emit("settings-changed", view(app));
}

#[tauri::command]
pub fn get_settings(app: AppHandle) -> SettingsView {
    view(&app)
}

#[tauri::command]
pub fn set_settings(app: AppHandle, settings: Settings) -> Result<(), String> {
    let state = app.state::<SettingsState>();
    let before = state.get();
    state.save(settings).map_err(|_| "No se pudieron guardar los ajustes".to_string())?;
    #[cfg(desktop)]
    crate::desktop::apply_settings(&app, &before, &state.get());
    #[cfg(mobile)]
    let _ = before;
    announce(&app);
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp_dir(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("vsn-ajustes-{name}-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn guarda_y_recupera() {
        let dir = temp_dir("guarda");
        let next = Settings { theme: Theme::Dark, edge_position: EdgePosition::Left, reminders: false, weather: true, weather_place: Some(Place { name: "Ciudad".into(), lat: 1.25, lon: -2.5 }), ..Default::default() };
        SettingsState::load(&dir).save(next.clone()).unwrap();
        assert_eq!(SettingsState::load(&dir).get(), next);
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn archivo_ausente_roto_o_de_otra_version() {
        let dir = temp_dir("roto");
        assert_eq!(SettingsState::load(&dir).get(), Settings::default());
        std::fs::write(dir.join(FILE), b"{ no es json").unwrap();
        assert_eq!(SettingsState::load(&dir).get(), Settings::default());
        std::fs::write(dir.join(FILE), br#"{"theme":"dark","ajusteFuturo":1}"#).unwrap();
        assert_eq!(SettingsState::load(&dir).get(), Settings { theme: Theme::Dark, ..Default::default() });
        std::fs::remove_dir_all(dir).unwrap();
    }
}
