//! Persistencia local en SQLite, con una réplica CRDT para la sincronización.
//!
//! Las tablas `notes` y `sections` son lo que lee la interfaz. Cada cambio local se escribe
//! también en la réplica (`replica.rs`); los cambios que llegan de otro dispositivo se fusionan
//! en la réplica y luego se vuelcan a las tablas. La base aún no está cifrada (SQLCipher después).

use std::collections::HashSet;
use std::path::Path;

use rusqlite::{Connection, OptionalExtension, Row, params};
use sha2::{Digest, Sha256};

use crate::model::{
    DEFAULT_COLOR, DayMark, IMAGE_MAX_BYTES, IMAGES_PER_NOTE, ImageRef, Note, NoteInput, Scope, Section,
    TRASH_RETENTION_DAYS, image_mime, is_image_id, is_valid_color, is_valid_date, is_valid_repeat, is_valid_time, new_id, normalize_when, now_ms,
};
use crate::replica::{Replica, ReplicaError};

#[derive(Debug, thiserror::Error)]
pub enum Error {
    #[error("error de base de datos: {0}")]
    Db(#[from] rusqlite::Error),
    #[error("{0}")]
    Replica(#[from] ReplicaError),
    #[error("datos inválidos: {0}")]
    Json(#[from] serde_json::Error),
    #[error("no existe: {0}")]
    NotFound(String),
    #[error("valor no válido: {0}")]
    Invalid(String),
}

impl serde::Serialize for Error {
    fn serialize<S: serde::Serializer>(&self, s: S) -> std::result::Result<S::Ok, S::Error> {
        s.serialize_str(&self.to_string())
    }
}

pub type Result<T> = std::result::Result<T, Error>;

/// Migraciones en orden; `PRAGMA user_version` guarda cuántas se aplicaron.
const MIGRATIONS: &[&str] = &[r#"
CREATE TABLE sections (
    id          TEXT PRIMARY KEY,
    name        TEXT NOT NULL,
    position    INTEGER NOT NULL,
    created_at  INTEGER NOT NULL,
    updated_at  INTEGER NOT NULL
);
CREATE TABLE notes (
    id          TEXT PRIMARY KEY,
    section_id  TEXT REFERENCES sections(id) ON DELETE SET NULL,
    text        TEXT NOT NULL DEFAULT '',
    color       TEXT NOT NULL,
    pinned      INTEGER NOT NULL DEFAULT 0,
    checklist   TEXT NOT NULL DEFAULT '[]',
    created_at  INTEGER NOT NULL,
    updated_at  INTEGER NOT NULL,
    deleted_at  INTEGER
);
CREATE INDEX notes_by_section ON notes(section_id, deleted_at);
"#, r#"
CREATE TABLE replica (
    id    INTEGER PRIMARY KEY CHECK (id = 1),
    peer  INTEGER NOT NULL,
    doc   BLOB NOT NULL
);
"#, r#"
ALTER TABLE notes ADD COLUMN date TEXT;
ALTER TABLE notes ADD COLUMN time TEXT;
ALTER TABLE notes ADD COLUMN repeat TEXT;
CREATE INDEX notes_by_date ON notes(date);
CREATE TABLE day_marks (
    date        TEXT PRIMARY KEY,
    color       TEXT NOT NULL,
    label       TEXT NOT NULL DEFAULT '',
    updated_at  INTEGER NOT NULL
);
"#, r#"
ALTER TABLE notes ADD COLUMN images TEXT NOT NULL DEFAULT '[]';
CREATE TABLE images (
    id        TEXT PRIMARY KEY,
    bytes     BLOB NOT NULL,
    added_at  INTEGER NOT NULL
);
"#];

const NOTE_COLUMNS: &str =
    "id, section_id, text, color, pinned, checklist, created_at, updated_at, deleted_at, date, time, repeat, images";

/// Una imagen que ya no usa ninguna nota se conserva este tiempo, por si se deshace el cambio.
const UNUSED_IMAGE_MS: i64 = 24 * 60 * 60 * 1000;

/// Largo máximo de la etiqueta de un día marcado.
const DAY_LABEL_MAX: usize = 60;

pub struct Store {
    conn: Connection,
    replica: Replica,
}

impl Store {
    pub fn open(path: &Path) -> Result<Self> {
        let conn = Connection::open(path)?;
        conn.query_row("PRAGMA journal_mode = WAL", [], |_| Ok(()))?;
        Self::init(conn)
    }

    #[cfg(test)]
    pub fn open_in_memory() -> Result<Self> {
        Self::init(Connection::open_in_memory()?)
    }

    fn init(mut conn: Connection) -> Result<Self> {
        conn.execute_batch("PRAGMA foreign_keys = ON;")?;
        let version: i64 = conn.query_row("PRAGMA user_version", [], |r| r.get(0))?;
        for (i, sql) in MIGRATIONS.iter().enumerate().skip(version.max(0) as usize) {
            let tx = conn.transaction()?;
            tx.execute_batch(sql)?;
            tx.execute_batch(&format!("PRAGMA user_version = {};", i + 1))?;
            tx.commit()?;
        }
        let replica = Self::load_replica(&conn)?;
        Ok(Self { conn, replica })
    }

    /// Carga la réplica guardada. La primera vez la crea con un peer al azar y copia en ella
    /// todo lo que ya había en la base, para que también viaje a los otros dispositivos.
    fn load_replica(conn: &Connection) -> Result<Replica> {
        let saved: Option<(i64, Vec<u8>)> = conn
            .query_row("SELECT peer, doc FROM replica WHERE id = 1", [], |r| Ok((r.get(0)?, r.get(1)?)))
            .optional()?;
        if let Some((peer, doc)) = saved {
            return Ok(Replica::from_snapshot(peer as u64, &doc)?);
        }
        // Peer en 63 bits para guardarlo como INTEGER de SQLite sin signo negativo.
        let peer = rand::random::<u64>() >> 1;
        let replica = Replica::new(peer)?;
        let mut stmt = conn.prepare("SELECT id, name, position, created_at, updated_at FROM sections")?;
        for s in stmt.query_map([], section_from_row)? {
            replica.put_section(&s?)?;
        }
        let mut stmt = conn.prepare(&format!("SELECT {NOTE_COLUMNS} FROM notes"))?;
        for n in stmt.query_map([], note_from_row)? {
            replica.put_note(&n??)?;
        }
        let mut stmt = conn.prepare("SELECT date, color, label, updated_at FROM day_marks")?;
        for d in stmt.query_map([], day_from_row)? {
            replica.put_day(&d?)?;
        }
        conn.execute(
            "INSERT INTO replica (id, peer, doc) VALUES (1, ?1, ?2)",
            params![peer as i64, replica.snapshot()?],
        )?;
        Ok(replica)
    }

    fn persist_replica(&self) -> Result<()> {
        self.conn.execute("UPDATE replica SET doc = ?1 WHERE id = 1", [self.replica.snapshot()?])?;
        Ok(())
    }

    // ---------- Sincronización ----------

    /// Lo que esta réplica ya tiene, para que el otro dispositivo envíe solo lo que falta.
    pub fn sync_version(&self) -> Vec<u8> {
        self.replica.version()
    }

    pub fn sync_updates_since(&self, their_version: &[u8]) -> Result<Vec<u8>> {
        Ok(self.replica.updates_since(their_version)?)
    }

    /// Fusiona cambios de otro dispositivo y reconstruye las tablas. Devuelve si cambió algo.
    pub fn apply_remote(&mut self, updates: &[u8]) -> Result<bool> {
        if !self.replica.import(updates)? {
            return Ok(false);
        }
        let sections = self.replica.sections()?;
        let notes = self.replica.notes()?;
        let days = self.replica.days()?;
        let tx = self.conn.transaction()?;
        let section_ids: HashSet<&str> = sections.iter().map(|s| s.id.as_str()).collect();
        for s in &sections {
            tx.execute(
                "INSERT INTO sections (id, name, position, created_at, updated_at) VALUES (?1, ?2, ?3, ?4, ?5)
                 ON CONFLICT(id) DO UPDATE SET name = ?2, position = ?3, created_at = ?4, updated_at = ?5",
                params![s.id, s.name, s.position, s.created_at, s.updated_at],
            )?;
        }
        let note_ids: HashSet<&str> = notes.iter().map(|n| n.id.as_str()).collect();
        for n in &notes {
            // Una sección borrada en otro dispositivo deja la nota sin sección.
            let section = n.section_id.as_deref().filter(|id| section_ids.contains(id));
            let color = if is_valid_color(&n.color) { n.color.as_str() } else { DEFAULT_COLOR };
            let (date, time, repeat) = normalize_when(n.date.clone(), n.time.clone(), n.repeat.clone());
            tx.execute(
                &format!(
                    "INSERT INTO notes ({NOTE_COLUMNS}) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13)
                     ON CONFLICT(id) DO UPDATE SET section_id = ?2, text = ?3, color = ?4, pinned = ?5,
                       checklist = ?6, created_at = ?7, updated_at = ?8, deleted_at = ?9,
                       date = ?10, time = ?11, repeat = ?12, images = ?13"
                ),
                params![
                    n.id,
                    section,
                    n.text,
                    color,
                    n.pinned,
                    serde_json::to_string(&n.checklist)?,
                    n.created_at,
                    n.updated_at,
                    n.deleted_at,
                    date,
                    time,
                    repeat,
                    serde_json::to_string(&n.images)?
                ],
            )?;
        }
        tx.execute("DELETE FROM day_marks", [])?;
        for d in days.iter().filter(|d| is_valid_date(&d.date)) {
            let color = if is_valid_color(&d.color) { d.color.as_str() } else { DEFAULT_COLOR };
            tx.execute(
                "INSERT INTO day_marks (date, color, label, updated_at) VALUES (?1, ?2, ?3, ?4)",
                params![d.date, color, d.label, d.updated_at],
            )?;
        }
        for (table, keep) in [("notes", &note_ids), ("sections", &section_ids)] {
            let existing: Vec<String> = tx
                .prepare(&format!("SELECT id FROM {table}"))?
                .query_map([], |r| r.get(0))?
                .collect::<rusqlite::Result<_>>()?;
            for id in existing.iter().filter(|id| !keep.contains(id.as_str())) {
                tx.execute(&format!("DELETE FROM {table} WHERE id = ?1"), [id])?;
            }
        }
        tx.commit()?;
        self.persist_replica()?;
        Ok(true)
    }

    /// Pasa a la réplica el estado actual de una nota.
    fn record_note(&self, id: &str) -> Result<()> {
        self.replica.put_note(&self.get_note(id)?)?;
        self.persist_replica()
    }

    // ---------- Secciones ----------

    pub fn list_sections(&self) -> Result<Vec<Section>> {
        let mut stmt = self.conn.prepare(
            "SELECT id, name, position, created_at, updated_at FROM sections ORDER BY position, created_at",
        )?;
        let rows = stmt.query_map([], section_from_row)?;
        Ok(rows.collect::<rusqlite::Result<_>>()?)
    }

    pub fn create_section(&self, name: &str) -> Result<Section> {
        let name = clean_name(name)?;
        let now = now_ms();
        let position: i64 = self.conn.query_row(
            "SELECT COALESCE(MAX(position), -1) + 1 FROM sections",
            [],
            |r| r.get(0),
        )?;
        let section = Section {
            id: new_id(),
            name,
            position,
            created_at: now,
            updated_at: now,
        };
        self.conn.execute(
            "INSERT INTO sections (id, name, position, created_at, updated_at) VALUES (?1, ?2, ?3, ?4, ?5)",
            params![section.id, section.name, section.position, section.created_at, section.updated_at],
        )?;
        self.replica.put_section(&section)?;
        self.persist_replica()?;
        Ok(section)
    }

    pub fn rename_section(&self, id: &str, name: &str) -> Result<Section> {
        let name = clean_name(name)?;
        let changed = self.conn.execute(
            "UPDATE sections SET name = ?2, updated_at = ?3 WHERE id = ?1",
            params![id, name, now_ms()],
        )?;
        if changed == 0 {
            return Err(Error::NotFound(format!("sección {id}")));
        }
        let section = self.conn.query_row(
            "SELECT id, name, position, created_at, updated_at FROM sections WHERE id = ?1",
            [id],
            section_from_row,
        )?;
        self.replica.put_section(&section)?;
        self.persist_replica()?;
        Ok(section)
    }

    /// Borra la sección. Sus notas quedan sin sección (no se pierden).
    pub fn delete_section(&self, id: &str) -> Result<()> {
        let affected: Vec<String> = self
            .conn
            .prepare("SELECT id FROM notes WHERE section_id = ?1")?
            .query_map([id], |r| r.get(0))?
            .collect::<rusqlite::Result<_>>()?;
        self.conn.execute("DELETE FROM sections WHERE id = ?1", [id])?;
        self.replica.remove_section(id)?;
        for note_id in &affected {
            self.replica.put_note(&self.get_note(note_id)?)?;
        }
        self.persist_replica()
    }

    // ---------- Notas ----------

    pub fn get_note(&self, id: &str) -> Result<Note> {
        self.conn
            .query_row(
                &format!("SELECT {NOTE_COLUMNS} FROM notes WHERE id = ?1"),
                [id],
                note_from_row,
            )
            .optional()?
            .ok_or_else(|| Error::NotFound(format!("nota {id}")))?
    }

    /// Notas del ámbito pedido, filtradas por texto si `query` no está vacío.
    /// Orden: fijadas primero y, dentro de cada grupo, las más nuevas primero.
    /// (Se ordena por creación y no por edición para que las tarjetas no salten al escribir.)
    pub fn list_notes(&self, scope: &Scope, query: &str) -> Result<Vec<Note>> {
        let (filter, arg): (&str, Option<&str>) = match scope {
            Scope::All => ("deleted_at IS NULL", None),
            Scope::Unsectioned => ("deleted_at IS NULL AND section_id IS NULL", None),
            Scope::Section(id) => ("deleted_at IS NULL AND section_id = ?1", Some(id.as_str())),
            Scope::Trash => ("deleted_at IS NOT NULL", None),
        };
        let order = if *scope == Scope::Trash {
            "deleted_at DESC"
        } else {
            "pinned DESC, created_at DESC"
        };
        let sql = format!("SELECT {NOTE_COLUMNS} FROM notes WHERE {filter} ORDER BY {order}");
        let mut stmt = self.conn.prepare(&sql)?;
        let rows = match arg {
            Some(a) => stmt.query_map([a], note_from_row)?.collect::<Vec<_>>(),
            None => stmt.query_map([], note_from_row)?.collect::<Vec<_>>(),
        };
        let needle = query.trim().to_lowercase();
        let mut notes = Vec::with_capacity(rows.len());
        for row in rows {
            let note = row??;
            if needle.is_empty() || note.matches(&needle) {
                notes.push(note);
            }
        }
        Ok(notes)
    }

    pub fn create_note(&self, section_id: Option<&str>, color: Option<&str>) -> Result<Note> {
        let color = color.unwrap_or(DEFAULT_COLOR);
        check_color(color)?;
        let now = now_ms();
        let note = Note {
            id: new_id(),
            section_id: section_id.map(str::to_owned),
            text: String::new(),
            color: color.to_owned(),
            pinned: false,
            checklist: Vec::new(),
            created_at: now,
            updated_at: now,
            deleted_at: None,
            date: None,
            time: None,
            repeat: None,
            images: Vec::new(),
        };
        self.conn.execute(
            "INSERT INTO notes (id, section_id, text, color, pinned, checklist, created_at, updated_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)",
            params![
                note.id,
                note.section_id,
                note.text,
                note.color,
                note.pinned,
                serde_json::to_string(&note.checklist)?,
                note.created_at,
                note.updated_at
            ],
        )?;
        self.replica.put_note(&note)?;
        self.persist_replica()?;
        Ok(note)
    }

    pub fn save_note(&self, input: &NoteInput) -> Result<Note> {
        check_color(&input.color)?;
        if let Some(d) = input.date.as_deref().filter(|d| !is_valid_date(d)) {
            return Err(Error::Invalid(format!("fecha {d}")));
        }
        if let Some(t) = input.time.as_deref().filter(|t| !is_valid_time(t)) {
            return Err(Error::Invalid(format!("hora {t}")));
        }
        if let Some(r) = input.repeat.as_deref().filter(|r| !is_valid_repeat(r)) {
            return Err(Error::Invalid(format!("repetición {r}")));
        }
        let images = match &input.images {
            None => None,
            Some(list) if list.len() > IMAGES_PER_NOTE => {
                return Err(Error::Invalid(format!("más de {IMAGES_PER_NOTE} imágenes en una nota")));
            }
            Some(list) if list.iter().any(|i| !is_image_id(&i.id)) => {
                return Err(Error::Invalid("imagen".into()));
            }
            Some(list) => Some(serde_json::to_string(list)?),
        };
        let (date, time, repeat) = normalize_when(input.date.clone(), input.time.clone(), input.repeat.clone());
        let changed = self.conn.execute(
            "UPDATE notes SET section_id = ?2, text = ?3, color = ?4, pinned = ?5, checklist = ?6, updated_at = ?7,
               date = ?8, time = ?9, repeat = ?10, images = COALESCE(?11, images)
             WHERE id = ?1",
            params![
                input.id,
                input.section_id,
                input.text,
                input.color,
                input.pinned,
                serde_json::to_string(&input.checklist)?,
                now_ms(),
                date,
                time,
                repeat,
                images
            ],
        )?;
        if changed == 0 {
            return Err(Error::NotFound(format!("nota {}", input.id)));
        }
        self.record_note(&input.id)?;
        self.get_note(&input.id)
    }

    pub fn trash_note(&self, id: &str) -> Result<()> {
        self.set_deleted(id, Some(now_ms()))
    }

    pub fn restore_note(&self, id: &str) -> Result<()> {
        self.set_deleted(id, None)
    }

    /// Borra una nota para siempre. Solo se permite desde la papelera.
    pub fn delete_note_forever(&self, id: &str) -> Result<()> {
        let changed = self.conn.execute(
            "DELETE FROM notes WHERE id = ?1 AND deleted_at IS NOT NULL",
            [id],
        )?;
        if changed == 0 {
            return Err(Error::NotFound(format!("nota {id} en la papelera")));
        }
        self.replica.remove_note(id)?;
        self.persist_replica()
    }

    /// Elimina las notas que llevan más de 30 días en la papelera. Devuelve cuántas borró.
    pub fn purge_trash(&self, now: i64) -> Result<usize> {
        let limit = now - TRASH_RETENTION_DAYS * 24 * 60 * 60 * 1000;
        let old: Vec<String> = self
            .conn
            .prepare("SELECT id FROM notes WHERE deleted_at IS NOT NULL AND deleted_at < ?1")?
            .query_map([limit], |r| r.get(0))?
            .collect::<rusqlite::Result<_>>()?;
        for id in &old {
            self.conn.execute("DELETE FROM notes WHERE id = ?1", [id])?;
            self.replica.remove_note(id)?;
        }
        if !old.is_empty() {
            self.persist_replica()?;
        }
        Ok(old.len())
    }

    // ---------- Imágenes ----------

    /// Guarda una imagen y devuelve su identificador (el SHA-256 del contenido: repetirla no ocupa más).
    pub fn put_image(&self, bytes: &[u8]) -> Result<String> {
        if bytes.len() > IMAGE_MAX_BYTES {
            return Err(Error::Invalid("la imagen pesa demasiado".into()));
        }
        if image_mime(bytes).is_none() {
            return Err(Error::Invalid("el archivo no es una imagen compatible".into()));
        }
        let id: String = Sha256::digest(bytes).iter().map(|b| format!("{b:02x}")).collect();
        self.conn.execute(
            "INSERT INTO images (id, bytes, added_at) VALUES (?1, ?2, ?3) ON CONFLICT(id) DO UPDATE SET added_at = ?3",
            params![id, bytes, now_ms()],
        )?;
        Ok(id)
    }

    pub fn image(&self, id: &str) -> Result<Option<Vec<u8>>> {
        Ok(self.conn.query_row("SELECT bytes FROM images WHERE id = ?1", [id], |r| r.get(0)).optional()?)
    }

    /// Imágenes que usan las notas (también las de la papelera): las que están aquí y las que faltan.
    pub fn images_in_use(&self) -> Result<(Vec<String>, Vec<String>)> {
        let mut used = std::collections::BTreeSet::new();
        let mut stmt = self.conn.prepare("SELECT images FROM notes WHERE images <> '[]'")?;
        for row in stmt.query_map([], |r| r.get::<_, String>(0))? {
            used.extend(serde_json::from_str::<Vec<ImageRef>>(&row?)?.into_iter().map(|i| i.id));
        }
        let stored: HashSet<String> = self
            .conn
            .prepare("SELECT id FROM images")?
            .query_map([], |r| r.get(0))?
            .collect::<rusqlite::Result<_>>()?;
        Ok(used.into_iter().partition(|id| stored.contains(id)))
    }

    /// Borra las imágenes que ya no usa ninguna nota desde hace un día. Devuelve cuántas.
    pub fn purge_images(&self, now: i64) -> Result<usize> {
        let used: HashSet<String> = self.images_in_use()?.0.into_iter().collect();
        let old: Vec<String> = self
            .conn
            .prepare("SELECT id FROM images WHERE added_at < ?1")?
            .query_map([now - UNUSED_IMAGE_MS], |r| r.get(0))?
            .collect::<rusqlite::Result<_>>()?;
        let mut removed = 0;
        for id in old.iter().filter(|id| !used.contains(*id)) {
            removed += self.conn.execute("DELETE FROM images WHERE id = ?1", [id])?;
        }
        Ok(removed)
    }

    // ---------- Días marcados ----------

    pub fn list_day_marks(&self) -> Result<Vec<DayMark>> {
        let mut stmt = self.conn.prepare("SELECT date, color, label, updated_at FROM day_marks ORDER BY date")?;
        let rows = stmt.query_map([], day_from_row)?;
        Ok(rows.collect::<rusqlite::Result<_>>()?)
    }

    /// Marca un día con un color y una etiqueta (o cambia la marca que tenía).
    pub fn set_day_mark(&self, date: &str, color: &str, label: &str) -> Result<DayMark> {
        if !is_valid_date(date) {
            return Err(Error::Invalid(format!("fecha {date}")));
        }
        check_color(color)?;
        let mark = DayMark {
            date: date.to_owned(),
            color: color.to_owned(),
            label: label.trim().chars().take(DAY_LABEL_MAX).collect(),
            updated_at: now_ms(),
        };
        self.conn.execute(
            "INSERT INTO day_marks (date, color, label, updated_at) VALUES (?1, ?2, ?3, ?4)
             ON CONFLICT(date) DO UPDATE SET color = ?2, label = ?3, updated_at = ?4",
            params![mark.date, mark.color, mark.label, mark.updated_at],
        )?;
        self.replica.put_day(&mark)?;
        self.persist_replica()?;
        Ok(mark)
    }

    pub fn clear_day_mark(&self, date: &str) -> Result<()> {
        self.conn.execute("DELETE FROM day_marks WHERE date = ?1", [date])?;
        self.replica.remove_day(date)?;
        self.persist_replica()
    }

    fn set_deleted(&self, id: &str, deleted_at: Option<i64>) -> Result<()> {
        let changed = self.conn.execute(
            "UPDATE notes SET deleted_at = ?2, updated_at = ?3 WHERE id = ?1",
            params![id, deleted_at, now_ms()],
        )?;
        if changed == 0 {
            return Err(Error::NotFound(format!("nota {id}")));
        }
        self.record_note(id)
    }
}

fn clean_name(name: &str) -> Result<String> {
    let name = name.trim();
    if name.is_empty() {
        return Err(Error::Invalid("el nombre no puede estar vacío".into()));
    }
    Ok(name.chars().take(80).collect())
}

fn check_color(color: &str) -> Result<()> {
    if is_valid_color(color) {
        Ok(())
    } else {
        Err(Error::Invalid(format!("color {color}")))
    }
}

fn section_from_row(r: &Row) -> rusqlite::Result<Section> {
    Ok(Section {
        id: r.get(0)?,
        name: r.get(1)?,
        position: r.get(2)?,
        created_at: r.get(3)?,
        updated_at: r.get(4)?,
    })
}

fn day_from_row(r: &Row) -> rusqlite::Result<DayMark> {
    Ok(DayMark {
        date: r.get(0)?,
        color: r.get(1)?,
        label: r.get(2)?,
        updated_at: r.get(3)?,
    })
}

fn note_from_row(r: &Row) -> rusqlite::Result<Result<Note>> {
    let checklist: String = r.get(5)?;
    let checklist = match serde_json::from_str(&checklist) {
        Ok(c) => c,
        Err(e) => return Ok(Err(e.into())),
    };
    let images: String = r.get(12)?;
    let images = match serde_json::from_str(&images) {
        Ok(i) => i,
        Err(e) => return Ok(Err(e.into())),
    };
    Ok(Ok(Note {
        id: r.get(0)?,
        section_id: r.get(1)?,
        text: r.get(2)?,
        color: r.get(3)?,
        pinned: r.get(4)?,
        checklist,
        created_at: r.get(6)?,
        updated_at: r.get(7)?,
        deleted_at: r.get(8)?,
        date: r.get(9)?,
        time: r.get(10)?,
        repeat: r.get(11)?,
        images,
    }))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::model::ChecklistItem;

    fn input_from(note: &Note) -> NoteInput {
        NoteInput {
            id: note.id.clone(),
            section_id: note.section_id.clone(),
            text: note.text.clone(),
            color: note.color.clone(),
            pinned: note.pinned,
            checklist: note.checklist.clone(),
            date: note.date.clone(),
            time: note.time.clone(),
            repeat: note.repeat.clone(),
            images: Some(note.images.clone()),
        }
    }

    #[test]
    fn imagenes_se_guardan_una_vez_y_se_limpian_sin_uso() {
        let s = Store::open_in_memory().unwrap();
        let png = b"\x89PNG\r\n\x1a\ninventada".to_vec();
        let id = s.put_image(&png).unwrap();
        assert_eq!(s.put_image(&png).unwrap(), id);
        assert_eq!(s.image(&id).unwrap().unwrap(), png);
        assert!(s.put_image(b"<svg/>").is_err());

        let mut input = input_from(&s.create_note(None, None).unwrap());
        input.images = Some(vec![ImageRef { id: id.clone(), w: 4, h: 3 }]);
        assert_eq!(s.save_note(&input).unwrap().images.len(), 1);
        // Un cambio que no habla de imágenes las conserva.
        input.images = None;
        assert_eq!(s.save_note(&input).unwrap().images.len(), 1);
        input.images = Some(vec![ImageRef { id: "../x".into(), w: 1, h: 1 }]);
        assert!(s.save_note(&input).is_err());

        let later = now_ms() + 2 * UNUSED_IMAGE_MS;
        assert_eq!(s.purge_images(later).unwrap(), 0);
        s.trash_note(&input.id).unwrap();
        assert_eq!(s.purge_images(later).unwrap(), 0, "desde la papelera se puede restaurar");
        s.delete_note_forever(&input.id).unwrap();
        assert_eq!(s.purge_images(now_ms()).unwrap(), 0, "recién quitada todavía se conserva");
        assert_eq!(s.purge_images(later).unwrap(), 1);
    }

    #[test]
    fn fecha_hora_y_repeticion() {
        let s = Store::open_in_memory().unwrap();
        let n = s.create_note(None, None).unwrap();
        assert_eq!(n.date, None);

        let mut inp = input_from(&n);
        inp.date = Some("2026-12-24".into());
        inp.time = Some("20:00".into());
        inp.repeat = Some("yearly".into());
        let saved = s.save_note(&inp).unwrap();
        assert_eq!(saved.date.as_deref(), Some("2026-12-24"));
        assert_eq!(saved.time.as_deref(), Some("20:00"));
        assert_eq!(saved.repeat.as_deref(), Some("yearly"));

        // Sin fecha no quedan ni hora ni repetición.
        inp.date = None;
        let saved = s.save_note(&inp).unwrap();
        assert_eq!((saved.time, saved.repeat), (None, None));

        for (d, t, r) in [("2026-02-29", None, None), ("2026-13-01", None, None), ("2026-12-01", Some("24:00"), None), ("2026-12-01", None, Some("daily"))] {
            let mut bad = input_from(&n);
            bad.date = Some(d.into());
            bad.time = t.map(Into::into);
            bad.repeat = r.map(Into::into);
            assert!(s.save_note(&bad).is_err(), "{d} {t:?} {r:?}");
        }
        let mut leap = input_from(&n);
        leap.date = Some("2028-02-29".into());
        assert!(s.save_note(&leap).is_ok());
    }

    #[test]
    fn marcas_de_dia() {
        let mut s = Store::open_in_memory().unwrap();
        let m = s.set_day_mark("2026-12-25", "green", "  Feriado  ").unwrap();
        assert_eq!(m.label, "Feriado");
        s.set_day_mark("2026-12-25", "pink", "Navidad").unwrap();
        s.set_day_mark("2026-12-31", "blue", "").unwrap();
        let all = s.list_day_marks().unwrap();
        assert_eq!(all.len(), 2);
        assert_eq!((all[0].color.as_str(), all[0].label.as_str()), ("pink", "Navidad"));
        assert!(s.set_day_mark("2026-12-32", "pink", "").is_err());
        assert!(s.set_day_mark("2026-12-30", "negro", "").is_err());

        let mut otro = Store::open_in_memory().unwrap();
        sync(&mut s, &mut otro);
        assert_eq!(otro.list_day_marks().unwrap(), all);
        otro.clear_day_mark("2026-12-31").unwrap();
        sync(&mut s, &mut otro);
        assert_eq!(s.list_day_marks().unwrap().len(), 1);
    }

    #[test]
    fn la_fecha_viaja_entre_dispositivos() {
        let mut pc = Store::open_in_memory().unwrap();
        let mut cel = Store::open_in_memory().unwrap();
        let n = pc.create_note(None, None).unwrap();
        let mut inp = input_from(&n);
        inp.date = Some("2027-03-15".into());
        inp.time = Some("08:15".into());
        pc.save_note(&inp).unwrap();
        sync(&mut pc, &mut cel);
        let r = cel.get_note(&n.id).unwrap();
        assert_eq!(r.date.as_deref(), Some("2027-03-15"));
        assert_eq!(r.time.as_deref(), Some("08:15"));
    }

    #[test]
    fn base_anterior_al_calendario_se_migra() {
        let dir = std::env::temp_dir().join(format!("vsn-cal-{}", new_id()));
        std::fs::create_dir_all(&dir).unwrap();
        let path = dir.join("notes.db");
        let id = {
            let conn = Connection::open(&path).unwrap();
            conn.execute_batch(MIGRATIONS[0]).unwrap();
            conn.execute_batch(MIGRATIONS[1]).unwrap();
            conn.execute_batch("PRAGMA user_version = 2;").unwrap();
            drop(conn);
            // Primera apertura con la versión nueva: crea la réplica y aplica la migración 3.
            Store::open(&path).unwrap().create_note(None, None).unwrap().id
        };
        let s = Store::open(&path).unwrap();
        assert_eq!(s.get_note(&id).unwrap().date, None);
        drop(s);
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn crea_edita_y_lista_notas() {
        let s = Store::open_in_memory().unwrap();
        let n = s.create_note(None, None).unwrap();
        assert_eq!(n.color, DEFAULT_COLOR);

        let mut inp = input_from(&n);
        inp.text = "Comprar pan".into();
        inp.pinned = true;
        inp.checklist = vec![ChecklistItem {
            id: "1".into(),
            text: "integral".into(),
            done: false,
        }];
        let saved = s.save_note(&inp).unwrap();
        assert_eq!(saved.text, "Comprar pan");
        assert!(saved.pinned);
        assert_eq!(saved.checklist.len(), 1);

        assert_eq!(s.list_notes(&Scope::All, "").unwrap().len(), 1);
    }

    #[test]
    fn fijadas_primero() {
        let s = Store::open_in_memory().unwrap();
        let a = s.create_note(None, None).unwrap();
        let _b = s.create_note(None, None).unwrap();
        let mut inp = input_from(&a);
        inp.pinned = true;
        s.save_note(&inp).unwrap();
        let list = s.list_notes(&Scope::All, "").unwrap();
        assert_eq!(list[0].id, a.id);
    }

    #[test]
    fn busqueda_ignora_mayusculas_y_acentos_en_mayuscula() {
        let s = Store::open_in_memory().unwrap();
        let n = s.create_note(None, None).unwrap();
        let mut inp = input_from(&n);
        inp.text = "Reunión con ÑANDÚ".into();
        s.save_note(&inp).unwrap();
        assert_eq!(s.list_notes(&Scope::All, "ñandú").unwrap().len(), 1);
        assert_eq!(s.list_notes(&Scope::All, "REUNIÓN").unwrap().len(), 1);
        assert_eq!(s.list_notes(&Scope::All, "otra cosa").unwrap().len(), 0);
    }

    #[test]
    fn papelera_restaurar_y_purgar() {
        let s = Store::open_in_memory().unwrap();
        let n = s.create_note(None, None).unwrap();

        // No se puede borrar para siempre una nota activa.
        assert!(s.delete_note_forever(&n.id).is_err());

        s.trash_note(&n.id).unwrap();
        assert!(s.list_notes(&Scope::All, "").unwrap().is_empty());
        assert_eq!(s.list_notes(&Scope::Trash, "").unwrap().len(), 1);

        s.restore_note(&n.id).unwrap();
        assert_eq!(s.list_notes(&Scope::All, "").unwrap().len(), 1);

        s.trash_note(&n.id).unwrap();
        assert_eq!(s.purge_trash(now_ms()).unwrap(), 0);
        let in_31_days = now_ms() + 31 * 24 * 60 * 60 * 1000;
        assert_eq!(s.purge_trash(in_31_days).unwrap(), 1);
        assert!(s.get_note(&n.id).is_err());
    }

    #[test]
    fn borrar_seccion_deja_notas_sin_seccion() {
        let s = Store::open_in_memory().unwrap();
        let sec = s.create_section("  Trabajo  ").unwrap();
        assert_eq!(sec.name, "Trabajo");
        let n = s.create_note(Some(&sec.id), None).unwrap();
        assert_eq!(
            s.list_notes(&Scope::Section(sec.id.clone()), "").unwrap().len(),
            1
        );

        s.delete_section(&sec.id).unwrap();
        assert!(s.list_sections().unwrap().is_empty());
        assert_eq!(s.get_note(&n.id).unwrap().section_id, None);
        assert_eq!(s.list_notes(&Scope::Unsectioned, "").unwrap().len(), 1);
    }

    #[test]
    fn secciones_en_orden_y_renombrar() {
        let s = Store::open_in_memory().unwrap();
        let a = s.create_section("A").unwrap();
        let b = s.create_section("B").unwrap();
        assert_eq!(b.position, a.position + 1);
        s.rename_section(&a.id, "Casa").unwrap();
        let names: Vec<_> = s.list_sections().unwrap().into_iter().map(|x| x.name).collect();
        assert_eq!(names, ["Casa", "B"]);
        assert!(s.create_section("   ").is_err());
    }

    #[test]
    fn rechaza_colores_invalidos() {
        let s = Store::open_in_memory().unwrap();
        assert!(s.create_note(None, Some("negro")).is_err());
    }

    #[test]
    fn datos_persisten_al_reabrir() {
        let dir = std::env::temp_dir().join(format!("vsn-test-{}", new_id()));
        std::fs::create_dir_all(&dir).unwrap();
        let path = dir.join("notes.db");
        let id = {
            let s = Store::open(&path).unwrap();
            s.create_note(None, Some("blue")).unwrap().id
        };
        let s = Store::open(&path).unwrap();
        assert_eq!(s.get_note(&id).unwrap().color, "blue");
        drop(s);
        let _ = std::fs::remove_dir_all(&dir);
    }

    /// Intercambio completo en los dos sentidos, como hará la sincronización real.
    fn sync(a: &mut Store, b: &mut Store) {
        let to_b = a.sync_updates_since(&b.sync_version()).unwrap();
        let to_a = b.sync_updates_since(&a.sync_version()).unwrap();
        b.apply_remote(&to_b).unwrap();
        a.apply_remote(&to_a).unwrap();
    }

    #[test]
    fn dos_dispositivos_quedan_iguales() {
        let mut pc = Store::open_in_memory().unwrap();
        let mut cel = Store::open_in_memory().unwrap();

        let sec = pc.create_section("Trabajo").unwrap();
        let n = pc.create_note(Some(&sec.id), None).unwrap();
        let mut inp = input_from(&n);
        inp.text = "Informe".into();
        pc.save_note(&inp).unwrap();
        let c = cel.create_note(None, Some("pink")).unwrap();
        sync(&mut pc, &mut cel);

        assert_eq!(cel.list_sections().unwrap()[0].name, "Trabajo");
        assert_eq!(cel.get_note(&n.id).unwrap().text, "Informe");
        assert_eq!(cel.get_note(&n.id).unwrap().section_id, Some(sec.id.clone()));
        assert_eq!(pc.get_note(&c.id).unwrap().color, "pink");

        // Ediciones sin conexión en ambos lados, luego se encuentran.
        let mut on_pc = input_from(&pc.get_note(&n.id).unwrap());
        on_pc.text = "Informe trimestral".into();
        pc.save_note(&on_pc).unwrap();
        let mut on_cel = input_from(&cel.get_note(&n.id).unwrap());
        on_cel.text = "Entregar Informe".into();
        on_cel.pinned = true;
        cel.save_note(&on_cel).unwrap();
        sync(&mut pc, &mut cel);

        let a = pc.get_note(&n.id).unwrap();
        let b = cel.get_note(&n.id).unwrap();
        assert_eq!(a.text, "Entregar Informe trimestral");
        assert!(a.pinned);
        assert_eq!(a.text, b.text);
        assert_eq!(a.pinned, b.pinned);
    }

    #[test]
    fn borrados_y_secciones_viajan() {
        let mut pc = Store::open_in_memory().unwrap();
        let mut cel = Store::open_in_memory().unwrap();
        let sec = pc.create_section("Casa").unwrap();
        let n = pc.create_note(Some(&sec.id), None).unwrap();
        let gone = pc.create_note(None, None).unwrap();
        sync(&mut pc, &mut cel);

        // El celular borra la sección: la nota queda sin sección en ambos.
        cel.delete_section(&sec.id).unwrap();
        // El PC manda una nota a la papelera y la borra para siempre.
        pc.trash_note(&gone.id).unwrap();
        pc.delete_note_forever(&gone.id).unwrap();
        sync(&mut pc, &mut cel);

        assert!(pc.list_sections().unwrap().is_empty());
        assert_eq!(pc.get_note(&n.id).unwrap().section_id, None);
        assert!(cel.get_note(&gone.id).is_err());
    }

    #[test]
    fn notas_previas_entran_en_la_replica() {
        let dir = std::env::temp_dir().join(format!("vsn-seed-{}", new_id()));
        std::fs::create_dir_all(&dir).unwrap();
        let path = dir.join("notes.db");
        {
            // Simula una base creada antes de la sincronización: sin tabla replica.
            let conn = Connection::open(&path).unwrap();
            conn.execute_batch(MIGRATIONS[0]).unwrap();
            conn.execute_batch("PRAGMA user_version = 1;").unwrap();
            conn.execute(
                "INSERT INTO notes (id, text, color, pinned, checklist, created_at, updated_at) VALUES ('viejo', 'Hola', 'yellow', 0, '[]', 1, 1)",
                [],
            )
            .unwrap();
        }
        let mut old = Store::open(&path).unwrap();
        let mut fresh = Store::open_in_memory().unwrap();
        sync(&mut old, &mut fresh);
        assert_eq!(fresh.get_note("viejo").unwrap().text, "Hola");
        drop(old);
        let _ = std::fs::remove_dir_all(&dir);
    }
}
