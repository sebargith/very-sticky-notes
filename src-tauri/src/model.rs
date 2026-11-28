//! Modelo de dominio: notas, secciones y checklists.

use serde::{Deserialize, Serialize};

/// Colores permitidos para una nota. La interfaz los traduce a tonos concretos.
pub const COLORS: &[&str] = &["yellow", "pink", "blue", "green", "orange", "purple"];
pub const DEFAULT_COLOR: &str = "yellow";

/// Días que una nota pasa en la papelera antes de borrarse para siempre.
pub const TRASH_RETENTION_DAYS: i64 = 30;

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Section {
    pub id: String,
    pub name: String,
    pub position: i64,
    pub created_at: i64,
    pub updated_at: i64,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ChecklistItem {
    pub id: String,
    pub text: String,
    pub done: bool,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Note {
    pub id: String,
    pub section_id: Option<String>,
    pub text: String,
    pub color: String,
    pub pinned: bool,
    pub checklist: Vec<ChecklistItem>,
    pub created_at: i64,
    pub updated_at: i64,
    /// Momento en que se mandó a la papelera (`None` si está activa).
    pub deleted_at: Option<i64>,
}

/// Campos editables de una nota, tal como los envía la interfaz.
#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NoteInput {
    pub id: String,
    pub section_id: Option<String>,
    pub text: String,
    pub color: String,
    pub pinned: bool,
    pub checklist: Vec<ChecklistItem>,
}

/// Qué notas mostrar.
#[derive(Debug, Clone, PartialEq, Deserialize)]
#[serde(tag = "kind", content = "id", rename_all = "camelCase")]
pub enum Scope {
    /// Todas las notas activas.
    All,
    /// Notas activas sin sección.
    Unsectioned,
    /// Notas activas de una sección.
    Section(String),
    /// Notas en la papelera.
    Trash,
}

impl Note {
    /// Indica si la nota contiene el texto buscado (sin distinguir mayúsculas).
    pub fn matches(&self, needle_lower: &str) -> bool {
        self.text.to_lowercase().contains(needle_lower)
            || self
                .checklist
                .iter()
                .any(|i| i.text.to_lowercase().contains(needle_lower))
    }
}

pub fn is_valid_color(color: &str) -> bool {
    COLORS.contains(&color)
}

pub fn new_id() -> String {
    uuid::Uuid::now_v7().to_string()
}

pub fn now_ms() -> i64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis() as i64)
        .unwrap_or(0)
}
