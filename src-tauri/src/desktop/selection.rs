//! Solo al pulsar Ctrl+Alt+Enter. La selección pertenece al control que tenía
//! el foco al recibir el atajo. No se simula Copiar ni se usa el portapapeles.
use crate::{settings::SettingsState, transfers::notify};
use std::sync::Mutex;
use tauri::{AppHandle, Manager};
use windows::Win32::{
    System::{
        Com::{
            CLSCTX_INPROC_SERVER, COINIT_MULTITHREADED, CoCreateInstance, CoInitializeEx,
            CoUninitialize,
        },
        Variant::{VARIANT, VT_BOOL},
    },
    UI::{
        Accessibility::{
            CUIAutomation, IUIAutomation, IUIAutomationTextPattern, SupportedTextSelection_None,
            UIA_IsPasswordPropertyId, UIA_TextPatternId,
        },
        WindowsAndMessaging::{
            GUITHREADINFO, GetForegroundWindow, GetGUIThreadInfo, GetWindowThreadProcessId,
        },
    },
};

const UNAVAILABLE: &str =
    "No se pudo leer la selección. Puedes arrastrar el texto a la pestaña de Very Sticky Notes.";

// Los identificadores solo se usan para comparar el foco entre hilos.
#[derive(Clone, Copy, PartialEq)]
struct Focus {
    active: usize,
    control: usize,
    pid: u32,
}

fn focus() -> Option<Focus> {
    unsafe {
        let active = GetForegroundWindow();
        let mut pid = 0;
        let thread = GetWindowThreadProcessId(active, Some(&mut pid));
        if thread == 0 || pid == 0 || pid == std::process::id() {
            return None;
        }
        let mut info = GUITHREADINFO {
            cbSize: size_of::<GUITHREADINFO>() as u32,
            ..Default::default()
        };
        GetGUIThreadInfo(0, &mut info).ok()?;
        if info.hwndActive != active || info.hwndFocus.0.is_null() {
            return None;
        }
        Some(Focus {
            active: active.0 as usize,
            control: info.hwndFocus.0 as usize,
            pid,
        })
    }
}

// Si el proveedor no declara IsPassword, el valor predeterminado de Windows
// puede ser falso. Exigir un booleano explícito evita aceptar esa ambigüedad.
fn non_password(value: &VARIANT) -> bool {
    value.vt() == VT_BOOL && bool::try_from(value).ok() == Some(false)
}

struct Apartment;
impl Drop for Apartment {
    fn drop(&mut self) {
        unsafe { CoUninitialize() }
    }
}

fn selected(expected: Focus) -> Option<String> {
    unsafe {
        CoInitializeEx(None, COINIT_MULTITHREADED).ok().ok()?;
        let _apartment = Apartment;
        let automation: IUIAutomation =
            CoCreateInstance(&CUIAutomation, None, CLSCTX_INPROC_SERVER).ok()?;
        if focus()? != expected {
            return None;
        }
        let element = automation.GetFocusedElement().ok()?;
        if element.CurrentProcessId().ok()? as u32 != expected.pid
            || !element.CurrentHasKeyboardFocus().ok()?.as_bool()
            || !non_password(
                &element
                    .GetCurrentPropertyValueEx(UIA_IsPasswordPropertyId, true)
                    .ok()?,
            )
        {
            return None;
        }
        let pattern: IUIAutomationTextPattern =
            element.GetCurrentPatternAs(UIA_TextPatternId).ok()?;
        if pattern.SupportedTextSelection().ok()? == SupportedTextSelection_None {
            return None;
        }
        let ranges = pattern.GetSelection().ok()?;
        let mut text = String::new();
        for i in 0..ranges.Length().ok()? {
            let range = ranges.GetElement(i).ok()?;
            if focus()? != expected
                || !element.CurrentHasKeyboardFocus().ok()?.as_bool()
                || element.CurrentIsPassword().ok()?.as_bool()
            {
                return None;
            }
            // Con solo el cursor, GetSelection puede devolver un intervalo vacío.
            let value = range.GetText(-1).ok()?;
            let part = String::from_utf16(&value).ok()?;
            if !part.is_empty() {
                if !text.is_empty() {
                    text.push('\n');
                }
                text.push_str(&part);
            }
        }
        if text.trim().is_empty() || focus()? != expected {
            return None;
        }
        let current = automation.GetFocusedElement().ok()?;
        automation
            .CompareElements(&element, &current)
            .ok()?
            .as_bool()
            .then_some(text)
    }
}

pub(super) fn send(app: &AppHandle) {
    static SENDING: Mutex<()> = Mutex::new(());
    let Some(expected) = focus() else {
        notify(app, UNAVAILABLE);
        return;
    };
    let app = app.clone();
    std::thread::spawn(move || {
        let Ok(_guard) = SENDING.try_lock() else {
            return;
        };
        let text = selected(expected);
        if !app.state::<SettingsState>().get().shortcut {
            return;
        }
        let Some(text) = text.filter(|_| focus() == Some(expected)) else {
            notify(&app, UNAVAILABLE);
            return;
        };
        match crate::shared::send_selected(&app, text) {
            Ok(()) => notify(&app, "Texto en cola para el celular"),
            Err(message) => notify(&app, &message),
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn exige_una_respuesta_explicita_sobre_contrasenas() {
        assert!(non_password(&VARIANT::from(false)));
        assert!(!non_password(&VARIANT::from(true)));
        assert!(!non_password(&VARIANT::default()));
        assert!(!non_password(&VARIANT::from(0i32)));
    }
}
