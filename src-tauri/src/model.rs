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

/// Imagen de una nota. El contenido vive aparte (tabla `images`), identificado por su SHA-256.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct ImageRef {
    pub id: String,
    /// Tamaño en píxeles, para reservar su lugar antes de cargarla.
    pub w: u32,
    pub h: u32,
}

/// Imágenes por nota y tamaño máximo de cada una.
pub const IMAGES_PER_NOTE: usize = 40;
pub const IMAGE_MAX_BYTES: usize = 12 * 1024 * 1024;

pub fn is_image_id(s: &str) -> bool {
    s.len() == 64 && s.bytes().all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
}

/// Tipo de imagen según sus primeros bytes. Solo formatos de mapa de bits.
pub fn image_mime(b: &[u8]) -> Option<&'static str> {
    if b.starts_with(b"\x89PNG\r\n\x1a\n") {
        Some("image/png")
    } else if b.starts_with(&[0xff, 0xd8, 0xff]) {
        Some("image/jpeg")
    } else if b.starts_with(b"GIF8") {
        Some("image/gif")
    } else if b.len() > 12 && b.starts_with(b"RIFF") && &b[8..12] == b"WEBP" {
        Some("image/webp")
    } else {
        None
    }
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
    /// Día en el calendario, `AAAA-MM-DD` (fecha local, sin zona horaria).
    pub date: Option<String>,
    /// Hora del día, `HH:MM`. Solo si hay fecha.
    pub time: Option<String>,
    /// Repetición a partir de la fecha: `weekly`, `monthly` o `yearly`. Solo si hay fecha.
    pub repeat: Option<String>,
    pub images: Vec<ImageRef>,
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
    #[serde(default)]
    pub date: Option<String>,
    #[serde(default)]
    pub time: Option<String>,
    #[serde(default)]
    pub repeat: Option<String>,
    /// Sin este campo, las imágenes de la nota no se tocan.
    #[serde(default)]
    pub images: Option<Vec<ImageRef>>,
}

/// Repeticiones permitidas para una nota con fecha.
pub const REPEATS: &[&str] = &["weekly", "monthly", "yearly"];

/// Marca de un día del calendario: un color y, si se quiere, una etiqueta corta.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DayMark {
    /// `AAAA-MM-DD`.
    pub date: String,
    pub color: String,
    pub label: String,
    pub updated_at: i64,
}

/// `AAAA-MM-DD` con mes y día que existen (incluye el 29 de febrero de los años bisiestos).
pub fn is_valid_date(s: &str) -> bool {
    let b = s.as_bytes();
    if b.len() != 10 || b[4] != b'-' || b[7] != b'-' {
        return false;
    }
    let num = |r: std::ops::Range<usize>| -> Option<u32> {
        let part = &s[r];
        part.bytes().all(|c| c.is_ascii_digit()).then(|| part.parse().ok()).flatten()
    };
    let (Some(y), Some(m), Some(d)) = (num(0..4), num(5..7), num(8..10)) else {
        return false;
    };
    let leap = (y % 4 == 0 && y % 100 != 0) || y % 400 == 0;
    let days = match m {
        1 | 3 | 5 | 7 | 8 | 10 | 12 => 31,
        4 | 6 | 9 | 11 => 30,
        2 if leap => 29,
        2 => 28,
        _ => return false,
    };
    y >= 1 && (1..=days).contains(&d)
}

/// `HH:MM` de 00:00 a 23:59.
pub fn is_valid_time(s: &str) -> bool {
    let b = s.as_bytes();
    if b.len() != 5 || b[2] != b':' || !s[0..2].bytes().chain(s[3..5].bytes()).all(|c| c.is_ascii_digit()) {
        return false;
    }
    let h: u32 = s[0..2].parse().unwrap_or(99);
    let m: u32 = s[3..5].parse().unwrap_or(99);
    h < 24 && m < 60
}

pub fn is_valid_repeat(s: &str) -> bool {
    REPEATS.contains(&s)
}

/// Deja fecha, hora y repetición coherentes: sin fecha válida no hay hora ni repetición,
/// y los valores no válidos se descartan. Se usa con lo que llega de otro dispositivo.
pub fn normalize_when(
    date: Option<String>,
    time: Option<String>,
    repeat: Option<String>,
) -> (Option<String>, Option<String>, Option<String>) {
    match date.filter(|d| is_valid_date(d)) {
        None => (None, None, None),
        Some(d) => (
            Some(d),
            time.filter(|t| is_valid_time(t)),
            repeat.filter(|r| is_valid_repeat(r)),
        ),
    }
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
