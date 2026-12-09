//! Avisos de las notas con fecha y hora.
//!
//! La interfaz calcula las próximas veces que cae cada nota (conoce la hora local y las
//! repeticiones) y las entrega aquí como instantes en milisegundos.
//! - En el PC, un hilo las revisa y muestra la notificación del sistema a su hora.
//! - En Android se programan en el sistema, que avisa aunque la app esté cerrada.
//!
//! Tocar el aviso abre la nota. Los registros nunca llevan el texto de las notas.

use std::collections::HashMap;
use std::sync::{Mutex, MutexGuard};

use serde::Deserialize;
use tauri::{AppHandle, Emitter, Manager};
use tauri_plugin_notification::NotificationExt;

use crate::model::now_ms;

/// Máximo de avisos pendientes a la vez.
pub const MAX: usize = 64;
const TITLE_MAX: usize = 120;
const BODY_MAX: usize = 200;

#[derive(Debug, Clone, PartialEq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Reminder {
    pub note_id: String,
    /// Instante del aviso, en milisegundos desde 1970 (UTC).
    pub at: i64,
    pub title: String,
    pub body: String,
}

#[derive(Default)]
pub struct Reminders(Mutex<Inner>);

#[derive(Default)]
struct Inner {
    list: Vec<Reminder>,
    /// Hasta qué instante ya se revisó (PC): cada aviso suena una sola vez.
    checked_until: i64,
    /// Notificación → nota, para abrirla al tocar el aviso.
    notes: HashMap<i32, String>,
    #[cfg(mobile)]
    asked_permission: bool,
}

impl Reminders {
    fn lock(&self) -> MutexGuard<'_, Inner> {
        self.0.lock().unwrap_or_else(|e| e.into_inner())
    }
}

/// Identificador estable (y positivo) de la notificación de un aviso.
pub fn notification_id(r: &Reminder) -> i32 {
    // FNV-1a: el mismo aviso recibe el mismo número en cada cálculo.
    let mut h: u32 = 0x811c_9dc5;
    for b in r.note_id.bytes().chain(r.at.to_le_bytes()) {
        h ^= b as u32;
        h = h.wrapping_mul(0x0100_0193);
    }
    ((h & 0x7fff_ffff) as i32).max(1)
}

/// Deja la lista ordenada, recortada y con textos de largo razonable.
pub fn clean(mut items: Vec<Reminder>, now: i64) -> Vec<Reminder> {
    items.retain(|r| r.at > now);
    items.sort_by_key(|r| r.at);
    items.dedup_by(|a, b| a.at == b.at && a.note_id == b.note_id);
    items.truncate(MAX);
    for r in &mut items {
        r.title = r.title.chars().take(TITLE_MAX).collect();
        r.body = r.body.chars().take(BODY_MAX).collect();
    }
    items
}

/// Avisos que tocan entre `after` (excluido) y `now` (incluido).
pub fn due(list: &[Reminder], after: i64, now: i64) -> Vec<Reminder> {
    list.iter().filter(|r| r.at > after && r.at <= now).cloned().collect()
}

/// Recibe los próximos avisos que calculó la interfaz.
#[tauri::command]
pub async fn set_reminders(app: AppHandle, items: Vec<Reminder>) -> Result<(), String> {
    let now = now_ms();
    let state = app.state::<Reminders>();
    // Lo ya revisado no se vuelve a avisar, aunque la lista nueva lo traiga.
    let items = clean(items, now);
    {
        let mut inner = state.lock();
        if inner.list == items {
            return Ok(());
        }
        inner.notes = items.iter().map(|r| (notification_id(r), r.note_id.clone())).collect();
        inner.list = items.clone();
    }
    #[cfg(mobile)]
    schedule_on_device(&app, &state, &items);
    Ok(())
}

/// Android: reemplaza los avisos programados en el sistema.
#[cfg(mobile)]
fn schedule_on_device(app: &AppHandle, state: &Reminders, items: &[Reminder]) {
    use tauri::plugin::PermissionState;
    use tauri_plugin_notification::Schedule;

    let n = app.notification();
    let ask = !items.is_empty() && !std::mem::replace(&mut state.lock().asked_permission, true);
    let granted = match n.permission_state() {
        Ok(PermissionState::Granted) => true,
        _ if ask => matches!(n.request_permission(), Ok(PermissionState::Granted)),
        _ => false,
    };
    let _ = n.cancel_all();
    if !granted {
        return;
    }
    let mut failed = 0;
    for r in items {
        let Ok(date) = time::OffsetDateTime::from_unix_timestamp_nanos(r.at as i128 * 1_000_000) else {
            continue;
        };
        let shown = n
            .builder()
            .id(notification_id(r))
            .title(&r.title)
            .body(&r.body)
            .auto_cancel()
            .schedule(Schedule::At { date, repeating: false, allow_while_idle: true })
            .show();
        if shown.is_err() {
            failed += 1;
        }
    }
    if failed > 0 {
        eprintln!("avisos: {failed} de {} no se pudieron programar", items.len());
    }
}

/// Prepara los avisos: el estado, abrir la nota al tocar y, en el PC, el reloj que los revisa.
pub fn init(app: &AppHandle) {
    app.manage(Reminders::default());
    app.state::<Reminders>().lock().checked_until = now_ms();

    let handle = app.clone();
    let _ = app.notification().on_action(move |performed| {
        if performed.action_id() != "tap" {
            return;
        }
        let Some(id) = performed.notification().map(|n| n.id()) else { return };
        let Some(note) = handle.state::<Reminders>().lock().notes.get(&id).cloned() else { return };
        #[cfg(desktop)]
        crate::edge::open_main(&handle);
        let _ = handle.emit("open-note", note);
    });

    #[cfg(desktop)]
    {
        let handle = app.clone();
        std::thread::spawn(move || loop {
            std::thread::sleep(std::time::Duration::from_secs(15));
            ring_due(&handle, now_ms());
        });
    }
}

/// PC: muestra los avisos que tocan desde la última revisión.
#[cfg(desktop)]
fn ring_due(app: &AppHandle, now: i64) {
    /// Si el PC estuvo suspendido, los avisos más viejos que esto ya no se muestran.
    const STALE_MS: i64 = 6 * 60 * 60 * 1000;
    let ring = {
        let state = app.state::<Reminders>();
        let mut inner = state.lock();
        let after = inner.checked_until.max(now - STALE_MS);
        inner.checked_until = now;
        due(&inner.list, after, now)
    };
    for r in &ring {
        let _ = app
            .notification()
            .builder()
            .id(notification_id(r))
            .title(&r.title)
            .body(&r.body)
            .show();
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn r(id: &str, at: i64) -> Reminder {
        Reminder { note_id: id.into(), at, title: "Prueba".into(), body: String::new() }
    }

    #[test]
    fn limpia_ordena_y_recorta() {
        let items = vec![r("b", 300), r("a", 100), r("pasado", 5), r("a", 100)];
        let out = clean(items, 10);
        assert_eq!(out.iter().map(|x| x.at).collect::<Vec<_>>(), [100, 300]);

        let many: Vec<_> = (0..100).map(|i| r("n", 1000 + i)).collect();
        assert_eq!(clean(many, 0).len(), MAX);

        let long = Reminder { title: "x".repeat(500), ..r("n", 50) };
        assert_eq!(clean(vec![long], 0)[0].title.len(), TITLE_MAX);
    }

    #[test]
    fn solo_suena_lo_que_toca_y_una_vez() {
        let list = vec![r("a", 100), r("b", 200), r("c", 300)];
        let first: Vec<_> = due(&list, 50, 200).into_iter().map(|x| x.note_id).collect();
        assert_eq!(first, ["a", "b"]);
        // La siguiente revisión empieza donde terminó la anterior.
        let second: Vec<_> = due(&list, 200, 400).into_iter().map(|x| x.note_id).collect();
        assert_eq!(second, ["c"]);
    }

    #[test]
    fn el_numero_del_aviso_es_estable_y_positivo() {
        let a = notification_id(&r("nota", 123));
        assert_eq!(a, notification_id(&r("nota", 123)));
        assert_ne!(a, notification_id(&r("nota", 124)));
        assert!(a > 0);
    }
}
