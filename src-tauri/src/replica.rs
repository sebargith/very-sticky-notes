//! Réplica sincronizable de las notas, sobre un documento CRDT de Loro.
//!
//! SQLite sigue siendo lo que lee la interfaz; la réplica es la copia que viaja entre
//! dispositivos y fusiona los cambios sin conflictos:
//! - texto de la nota: fusión letra a letra (`LoroText`);
//! - color, fijada, sección, papelera: el último cambio gana, propiedad por propiedad;
//! - checklist: un mapa de ítems por id (agregar, marcar y quitar en ambos lados).
//!
//! Estructura del documento:
//! `notes` → `{id}` → { text, color, pinned, sectionId, createdAt, updatedAt, deletedAt, items → `{itemId}` → { text, done, order } }
//! `sections` → `{id}` → { name, position, createdAt, updatedAt }
//! `days` → `{AAAA-MM-DD}` → { color, label, updatedAt }
//!
//! Las notas también guardan `date`, `time` y `repeat` (calendario) e `images` →
//! `{sha256}` → { w, h, order }; el contenido de las imágenes viaja aparte. Una versión anterior de la
//! app no conoce esos campos y no los toca, así que sobreviven aunque edite la nota.

use std::collections::HashMap;

use loro::{ExportMode, LoroDoc, LoroMap, LoroValue, UpdateOptions, VersionVector};
use serde::Deserialize;

use crate::model::{ChecklistItem, DayMark, ImageRef, Note, Section};

pub struct Replica {
    doc: LoroDoc,
}

#[derive(Debug, thiserror::Error)]
pub enum ReplicaError {
    #[error("réplica: {0}")]
    Loro(String),
}

pub type Result<T> = std::result::Result<T, ReplicaError>;

fn err(e: impl std::fmt::Display) -> ReplicaError {
    ReplicaError::Loro(e.to_string())
}

impl Replica {
    /// Réplica nueva con un identificador de dispositivo (peer) propio.
    pub fn new(peer: u64) -> Result<Self> {
        let doc = LoroDoc::new();
        doc.set_peer_id(peer).map_err(err)?;
        Ok(Self { doc })
    }

    /// Carga una réplica guardada y le asigna el peer de este dispositivo.
    pub fn from_snapshot(peer: u64, bytes: &[u8]) -> Result<Self> {
        let r = Self::new(peer)?;
        r.doc.import(bytes).map_err(err)?;
        Ok(r)
    }

    pub fn snapshot(&self) -> Result<Vec<u8>> {
        self.doc.commit();
        self.doc.export(ExportMode::Snapshot).map_err(err)
    }

    /// Versión actual (lo que esta réplica ya tiene), para pedir solo lo que falta.
    pub fn version(&self) -> Vec<u8> {
        self.doc.oplog_vv().encode()
    }

    /// Cambios que la otra réplica no tiene, según su versión.
    pub fn updates_since(&self, their_version: &[u8]) -> Result<Vec<u8>> {
        self.doc.commit();
        let vv = VersionVector::decode(their_version).map_err(err)?;
        self.doc.export(ExportMode::updates(&vv)).map_err(err)
    }

    /// Incorpora cambios de otro dispositivo. Devuelve si cambió algo.
    pub fn import(&self, bytes: &[u8]) -> Result<bool> {
        let before = self.doc.oplog_vv();
        self.doc.import(bytes).map_err(err)?;
        Ok(self.doc.oplog_vv() != before)
    }

    // ---------- Escritura local ----------

    pub fn put_section(&self, s: &Section) -> Result<()> {
        let m = self.child_map("sections", &s.id)?;
        m.insert("name", s.name.as_str()).map_err(err)?;
        m.insert("position", s.position).map_err(err)?;
        m.insert("createdAt", s.created_at).map_err(err)?;
        m.insert("updatedAt", s.updated_at).map_err(err)?;
        self.doc.commit();
        Ok(())
    }

    pub fn remove_section(&self, id: &str) -> Result<()> {
        self.doc.get_map("sections").delete(id).map_err(err)?;
        self.doc.commit();
        Ok(())
    }

    pub fn put_note(&self, n: &Note) -> Result<()> {
        let m = self.child_map("notes", &n.id)?;
        let text = m.ensure_mergeable_text("text").map_err(err)?;
        if text.to_string() != n.text {
            // Calcula la diferencia y solo registra lo que cambió, para fusionar letra a letra.
            text.update(&n.text, UpdateOptions::default()).map_err(err)?;
        }
        set_if_changed(&m, "color", LoroValue::from(n.color.as_str()))?;
        set_if_changed(&m, "pinned", LoroValue::from(n.pinned))?;
        set_if_changed(
            &m,
            "sectionId",
            n.section_id.as_deref().map(LoroValue::from).unwrap_or(LoroValue::Null),
        )?;
        set_if_changed(&m, "createdAt", LoroValue::from(n.created_at))?;
        set_if_changed(&m, "updatedAt", LoroValue::from(n.updated_at))?;
        set_if_changed(&m, "deletedAt", n.deleted_at.map(LoroValue::from).unwrap_or(LoroValue::Null))?;
        for (key, value) in [("date", &n.date), ("time", &n.time), ("repeat", &n.repeat)] {
            set_if_changed(&m, key, value.as_deref().map(LoroValue::from).unwrap_or(LoroValue::Null))?;
        }

        let items = m.ensure_mergeable_map("items").map_err(err)?;
        let wanted: HashMap<&str, (usize, &ChecklistItem)> =
            n.checklist.iter().enumerate().map(|(i, it)| (it.id.as_str(), (i, it))).collect();
        for key in items.keys().map(|k| k.to_string()).collect::<Vec<_>>() {
            if !wanted.contains_key(key.as_str()) {
                items.delete(&key).map_err(err)?;
            }
        }
        for (id, (order, it)) in wanted {
            let im = items.ensure_mergeable_map(id).map_err(err)?;
            set_if_changed(&im, "text", LoroValue::from(it.text.as_str()))?;
            set_if_changed(&im, "done", LoroValue::from(it.done))?;
            set_if_changed(&im, "order", LoroValue::from(order as i64))?;
        }

        // Una nota sin imágenes no agrega nada al documento.
        if !n.images.is_empty() || m.get("images").is_some() {
            let images = m.ensure_mergeable_map("images").map_err(err)?;
            for key in images.keys().map(|k| k.to_string()).collect::<Vec<_>>() {
                if !n.images.iter().any(|i| i.id == key) {
                    images.delete(&key).map_err(err)?;
                }
            }
            for (order, i) in n.images.iter().enumerate() {
                let im = images.ensure_mergeable_map(&i.id).map_err(err)?;
                set_if_changed(&im, "w", LoroValue::from(i.w as i64))?;
                set_if_changed(&im, "h", LoroValue::from(i.h as i64))?;
                set_if_changed(&im, "order", LoroValue::from(order as i64))?;
            }
        }
        self.doc.commit();
        Ok(())
    }

    pub fn remove_note(&self, id: &str) -> Result<()> {
        self.doc.get_map("notes").delete(id).map_err(err)?;
        self.doc.commit();
        Ok(())
    }

    pub fn put_day(&self, d: &DayMark) -> Result<()> {
        let m = self.child_map("days", &d.date)?;
        set_if_changed(&m, "color", LoroValue::from(d.color.as_str()))?;
        set_if_changed(&m, "label", LoroValue::from(d.label.as_str()))?;
        set_if_changed(&m, "updatedAt", LoroValue::from(d.updated_at))?;
        self.doc.commit();
        Ok(())
    }

    pub fn remove_day(&self, date: &str) -> Result<()> {
        self.doc.get_map("days").delete(date).map_err(err)?;
        self.doc.commit();
        Ok(())
    }

    // ---------- Lectura (para reconstruir SQLite) ----------

    pub fn sections(&self) -> Result<Vec<Section>> {
        #[derive(Deserialize)]
        #[serde(rename_all = "camelCase")]
        struct S {
            name: Option<String>,
            position: Option<i64>,
            created_at: Option<i64>,
            updated_at: Option<i64>,
        }
        let all: HashMap<String, S> = self.read("sections")?;
        let mut out: Vec<Section> = all
            .into_iter()
            .map(|(id, s)| Section {
                id,
                name: s.name.unwrap_or_default(),
                position: s.position.unwrap_or(0),
                created_at: s.created_at.unwrap_or(0),
                updated_at: s.updated_at.unwrap_or(0),
            })
            .collect();
        out.sort_by(|a, b| (a.position, a.created_at).cmp(&(b.position, b.created_at)));
        Ok(out)
    }

    pub fn notes(&self) -> Result<Vec<Note>> {
        #[derive(Deserialize)]
        struct Item {
            text: Option<String>,
            done: Option<bool>,
            order: Option<i64>,
        }
        #[derive(Deserialize)]
        struct Img {
            w: Option<u32>,
            h: Option<u32>,
            order: Option<i64>,
        }
        #[derive(Deserialize)]
        #[serde(rename_all = "camelCase")]
        struct N {
            text: Option<String>,
            color: Option<String>,
            pinned: Option<bool>,
            section_id: Option<String>,
            created_at: Option<i64>,
            updated_at: Option<i64>,
            deleted_at: Option<i64>,
            items: Option<HashMap<String, Item>>,
            date: Option<String>,
            time: Option<String>,
            repeat: Option<String>,
            images: Option<HashMap<String, Img>>,
        }
        let all: HashMap<String, N> = self.read("notes")?;
        Ok(all
            .into_iter()
            .map(|(id, n)| {
                let mut items: Vec<(i64, ChecklistItem)> = n
                    .items
                    .unwrap_or_default()
                    .into_iter()
                    .map(|(iid, it)| {
                        (
                            it.order.unwrap_or(i64::MAX),
                            ChecklistItem { id: iid, text: it.text.unwrap_or_default(), done: it.done.unwrap_or(false) },
                        )
                    })
                    .collect();
                items.sort_by(|a, b| (a.0, &a.1.id).cmp(&(b.0, &b.1.id)));
                let mut images: Vec<(i64, ImageRef)> = n
                    .images
                    .unwrap_or_default()
                    .into_iter()
                    .filter(|(id, _)| crate::model::is_image_id(id))
                    .map(|(id, i)| {
                        (i.order.unwrap_or(i64::MAX), ImageRef { id, w: i.w.unwrap_or(0), h: i.h.unwrap_or(0) })
                    })
                    .collect();
                images.sort_by(|a, b| (a.0, &a.1.id).cmp(&(b.0, &b.1.id)));
                Note {
                    id,
                    section_id: n.section_id,
                    text: n.text.unwrap_or_default(),
                    color: n.color.unwrap_or_else(|| crate::model::DEFAULT_COLOR.to_owned()),
                    pinned: n.pinned.unwrap_or(false),
                    checklist: items.into_iter().map(|(_, it)| it).collect(),
                    created_at: n.created_at.unwrap_or(0),
                    updated_at: n.updated_at.unwrap_or(0),
                    deleted_at: n.deleted_at,
                    date: n.date,
                    time: n.time,
                    repeat: n.repeat,
                    images: images.into_iter().map(|(_, i)| i).collect(),
                }
            })
            .collect())
    }

    pub fn days(&self) -> Result<Vec<DayMark>> {
        #[derive(Deserialize)]
        #[serde(rename_all = "camelCase")]
        struct D {
            color: Option<String>,
            label: Option<String>,
            updated_at: Option<i64>,
        }
        let all: HashMap<String, D> = self.read("days")?;
        let mut out: Vec<DayMark> = all
            .into_iter()
            .map(|(date, d)| DayMark {
                date,
                color: d.color.unwrap_or_else(|| crate::model::DEFAULT_COLOR.to_owned()),
                label: d.label.unwrap_or_default(),
                updated_at: d.updated_at.unwrap_or(0),
            })
            .collect();
        out.sort_by(|a, b| a.date.cmp(&b.date));
        Ok(out)
    }

    fn child_map(&self, root: &str, id: &str) -> Result<LoroMap> {
        self.doc.get_map(root).ensure_mergeable_map(id).map_err(err)
    }

    fn read<T: for<'de> Deserialize<'de>>(&self, root: &str) -> Result<HashMap<String, T>> {
        let v = serde_json::to_value(self.doc.get_map(root).get_deep_value()).map_err(err)?;
        serde_json::from_value(v).map_err(err)
    }
}

/// Escribe solo si el valor cambió, para no generar operaciones (ni conflictos) de más.
fn set_if_changed(m: &LoroMap, key: &str, value: LoroValue) -> Result<()> {
    let current = m.get(key).and_then(|v| v.into_value().ok());
    if current.as_ref() != Some(&value) {
        m.insert(key, value).map_err(err)?;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn note(id: &str, text: &str) -> Note {
        Note {
            id: id.into(),
            section_id: None,
            text: text.into(),
            color: "yellow".into(),
            pinned: false,
            checklist: vec![],
            created_at: 1,
            updated_at: 1,
            deleted_at: None,
            date: None,
            time: None,
            repeat: None,
            images: vec![],
        }
    }

    fn sync(a: &Replica, b: &Replica) {
        b.import(&a.updates_since(&b.version()).unwrap()).unwrap();
        a.import(&b.updates_since(&a.version()).unwrap()).unwrap();
    }

    #[test]
    fn ediciones_concurrentes_del_texto_se_fusionan() {
        let pc = Replica::new(1).unwrap();
        let cel = Replica::new(2).unwrap();
        pc.put_note(&note("n1", "Comprar pan")).unwrap();
        sync(&pc, &cel);

        // Sin conexión, cada uno edita una parte distinta.
        pc.put_note(&note("n1", "Comprar pan integral")).unwrap();
        cel.put_note(&note("n1", "Hoy: Comprar pan")).unwrap();
        sync(&pc, &cel);

        let a = pc.notes().unwrap();
        let b = cel.notes().unwrap();
        assert_eq!(a[0].text, "Hoy: Comprar pan integral");
        assert_eq!(a[0].text, b[0].text);
    }

    #[test]
    fn propiedades_y_checklist_se_fusionan_por_separado() {
        let pc = Replica::new(1).unwrap();
        let cel = Replica::new(2).unwrap();
        let mut n = note("n1", "Lista");
        n.checklist = vec![ChecklistItem { id: "a".into(), text: "Pan".into(), done: false }];
        pc.put_note(&n).unwrap();
        sync(&pc, &cel);

        let mut on_pc = n.clone();
        on_pc.color = "blue".into();
        on_pc.checklist.push(ChecklistItem { id: "b".into(), text: "Café".into(), done: false });
        pc.put_note(&on_pc).unwrap();

        let mut on_cel = n.clone();
        on_cel.pinned = true;
        on_cel.checklist[0].done = true;
        cel.put_note(&on_cel).unwrap();
        sync(&pc, &cel);

        let r = &cel.notes().unwrap()[0];
        assert_eq!(r.color, "blue");
        assert!(r.pinned);
        assert_eq!(r.checklist.len(), 2);
        assert!(r.checklist.iter().any(|i| i.id == "a" && i.done));
        assert_eq!(pc.notes().unwrap()[0], *r);
    }

    #[test]
    fn la_instantanea_conserva_todo() {
        let r = Replica::new(7).unwrap();
        r.put_section(&Section { id: "s".into(), name: "Casa".into(), position: 0, created_at: 1, updated_at: 1 })
            .unwrap();
        r.put_note(&note("n", "Hola")).unwrap();
        let back = Replica::from_snapshot(7, &r.snapshot().unwrap()).unwrap();
        assert_eq!(back.sections().unwrap()[0].name, "Casa");
        assert_eq!(back.notes().unwrap()[0].text, "Hola");
    }

    #[test]
    fn fechas_y_marcas_de_dia_viajan() {
        let pc = Replica::new(1).unwrap();
        let cel = Replica::new(2).unwrap();
        let mut n = note("n", "Dentista");
        n.date = Some("2026-12-24".into());
        n.time = Some("09:30".into());
        n.repeat = Some("yearly".into());
        pc.put_note(&n).unwrap();
        pc.put_day(&DayMark { date: "2026-12-25".into(), color: "green".into(), label: "Feriado".into(), updated_at: 5 })
            .unwrap();
        sync(&pc, &cel);
        assert_eq!(cel.notes().unwrap()[0], n);
        assert_eq!(cel.days().unwrap()[0].label, "Feriado");

        cel.remove_day("2026-12-25").unwrap();
        n.date = None;
        n.time = None;
        n.repeat = None;
        cel.put_note(&n).unwrap();
        sync(&pc, &cel);
        assert!(pc.days().unwrap().is_empty());
        assert_eq!(pc.notes().unwrap()[0].date, None);
    }

    #[test]
    fn imagenes_de_ambos_lados_se_suman_y_se_pueden_quitar() {
        let image = |c: char| ImageRef { id: c.to_string().repeat(64), w: 10, h: 20 };
        let pc = Replica::new(1).unwrap();
        let cel = Replica::new(2).unwrap();
        let base = note("n", "Fotos");
        pc.put_note(&base).unwrap();
        sync(&pc, &cel);
        pc.put_note(&Note { images: vec![image('a')], ..base.clone() }).unwrap();
        cel.put_note(&Note { images: vec![image('b')], ..base.clone() }).unwrap();
        sync(&pc, &cel);
        assert_eq!(pc.notes().unwrap()[0].images, vec![image('a'), image('b')]);
        assert_eq!(pc.notes().unwrap(), cel.notes().unwrap());
        cel.put_note(&Note { images: vec![image('b')], ..base }).unwrap();
        sync(&pc, &cel);
        assert_eq!(pc.notes().unwrap()[0].images, vec![image('b')]);
    }

    #[test]
    fn una_version_anterior_no_borra_la_fecha() {
        let nueva = Replica::new(1).unwrap();
        let vieja = Replica::new(2).unwrap();
        let mut n = note("n", "Viaje");
        n.date = Some("2027-01-10".into());
        nueva.put_note(&n).unwrap();
        sync(&nueva, &vieja);
        // Simula una app sin calendario: escribe solo los campos que conoce.
        let m = vieja.child_map("notes", "n").unwrap();
        m.insert("pinned", true).unwrap();
        vieja.doc.commit();
        sync(&nueva, &vieja);
        let r = &nueva.notes().unwrap()[0];
        assert!(r.pinned);
        assert_eq!(r.date.as_deref(), Some("2027-01-10"));
    }

    #[test]
    fn importar_lo_mismo_dos_veces_no_cambia_nada() {
        let a = Replica::new(1).unwrap();
        let b = Replica::new(2).unwrap();
        a.put_note(&note("n", "x")).unwrap();
        let up = a.updates_since(&b.version()).unwrap();
        assert!(b.import(&up).unwrap());
        assert!(!b.import(&up).unwrap());
    }
}
