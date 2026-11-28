//! Persistencia local en SQLite.
//!
//! MVP: base sin cifrar. SQLCipher y los documentos CRDT llegan en fases posteriores
//! (ver `docs/DISENO.md`); esta capa es la única que habrá que cambiar.

use std::path::Path;

use rusqlite::{Connection, OptionalExtension, Row, params};

use crate::model::{
    DEFAULT_COLOR, Note, NoteInput, Scope, Section, TRASH_RETENTION_DAYS, is_valid_color, new_id,
    now_ms,
};

#[derive(Debug, thiserror::Error)]
pub enum Error {
    #[error("error de base de datos: {0}")]
    Db(#[from] rusqlite::Error),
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
"#];

const NOTE_COLUMNS: &str =
    "id, section_id, text, color, pinned, checklist, created_at, updated_at, deleted_at";

pub struct Store {
    conn: Connection,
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
        Ok(Self { conn })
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
        self.conn
            .query_row(
                "SELECT id, name, position, created_at, updated_at FROM sections WHERE id = ?1",
                [id],
                section_from_row,
            )
            .map_err(Into::into)
    }

    /// Borra la sección. Sus notas quedan sin sección (no se pierden).
    pub fn delete_section(&self, id: &str) -> Result<()> {
        self.conn.execute("DELETE FROM sections WHERE id = ?1", [id])?;
        Ok(())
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
        Ok(note)
    }

    pub fn save_note(&self, input: &NoteInput) -> Result<Note> {
        check_color(&input.color)?;
        let changed = self.conn.execute(
            "UPDATE notes SET section_id = ?2, text = ?3, color = ?4, pinned = ?5, checklist = ?6, updated_at = ?7
             WHERE id = ?1",
            params![
                input.id,
                input.section_id,
                input.text,
                input.color,
                input.pinned,
                serde_json::to_string(&input.checklist)?,
                now_ms()
            ],
        )?;
        if changed == 0 {
            return Err(Error::NotFound(format!("nota {}", input.id)));
        }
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
        Ok(())
    }

    /// Elimina las notas que llevan más de 30 días en la papelera. Devuelve cuántas borró.
    pub fn purge_trash(&self, now: i64) -> Result<usize> {
        let limit = now - TRASH_RETENTION_DAYS * 24 * 60 * 60 * 1000;
        Ok(self.conn.execute(
            "DELETE FROM notes WHERE deleted_at IS NOT NULL AND deleted_at < ?1",
            [limit],
        )?)
    }

    fn set_deleted(&self, id: &str, deleted_at: Option<i64>) -> Result<()> {
        let changed = self.conn.execute(
            "UPDATE notes SET deleted_at = ?2, updated_at = ?3 WHERE id = ?1",
            params![id, deleted_at, now_ms()],
        )?;
        if changed == 0 {
            return Err(Error::NotFound(format!("nota {id}")));
        }
        Ok(())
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

fn note_from_row(r: &Row) -> rusqlite::Result<Result<Note>> {
    let checklist: String = r.get(5)?;
    let checklist = match serde_json::from_str(&checklist) {
        Ok(c) => c,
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
        }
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
}
