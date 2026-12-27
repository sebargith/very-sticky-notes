//! El navegador inicia un proceso por selección. Se resuelve antes de arrancar
//! Tauri para mantener el texto fuera de los argumentos y la salida de depuración.
use std::{
    env,
    io::{self, Read, Write},
    path::{Path, PathBuf},
};

const CHROMIUM: &str = "chrome-extension://meojinlojkoiliiogekijjofekipcbbi/";
const FIREFOX: &str = "texto@verystickynotes.sebargith.dev";
const FIREFOX_HOST: &str = "dev.sebargith.verystickynotes.json";
// Límite del protocolo de mensajería nativa de Chromium hacia el host.
const MAX_FRAME: u32 = 64 * 1024 * 1024;

#[derive(serde::Deserialize)]
#[serde(deny_unknown_fields)]
struct Selection {
    text: String,
}

// None deja seguir el arranque normal, incluidos --send-phone y --autostart.
fn caller(first: &str, second: Option<&str>) -> Option<bool> {
    if first.starts_with("chrome-extension://") {
        return Some(first == CHROMIUM);
    }
    let manifest = Path::new(first);
    if manifest.is_absolute() && manifest.file_name()?.to_str()? == FIREFOX_HOST {
        return Some(second == Some(FIREFOX));
    }
    None
}

fn read_selection(mut input: impl Read) -> Option<String> {
    let mut length = [0; 4];
    input.read_exact(&mut length).ok()?;
    let size = u32::from_le_bytes(length);
    if !(1..=MAX_FRAME).contains(&size) {
        return None;
    }
    let mut bytes = Vec::new();
    input.take(size.into()).read_to_end(&mut bytes).ok()?;
    if bytes.len() != size as usize {
        return None;
    }
    let selection: Selection = serde_json::from_slice(&bytes).ok()?;
    (!selection.text.trim().is_empty()).then_some(selection.text)
}

fn reply(mut output: impl Write, ok: bool) -> io::Result<()> {
    let body: &[u8] = if ok {
        br#"{"ok":true}"#
    } else {
        br#"{"ok":false}"#
    };
    output.write_all(&(body.len() as u32).to_le_bytes())?;
    output.write_all(body)?;
    output.flush()
}

fn app_dir() -> Option<PathBuf> {
    let path = PathBuf::from(env::var_os("APPDATA")?).join("dev.sebargith.verystickynotes");
    #[cfg(debug_assertions)]
    let path = path.join("dev");
    path.is_absolute().then_some(path)
}

pub fn host_mode() -> bool {
    let mut args = env::args_os().skip(1);
    let first = args.next().unwrap_or_default();
    let second = args.next();
    let Some(allowed) = caller(
        &first.to_string_lossy(),
        second.as_deref().and_then(|s| s.to_str()),
    ) else {
        return false;
    };
    let ok = allowed
        && app_dir().is_some_and(|dir| {
            read_selection(io::stdin().lock())
                .is_some_and(|text| crate::shared::send_from_host(&dir, text).is_ok())
        });
    if ok {
        // Si se salió desde la bandeja, reabrir el receptor de red en segundo plano.
        // Nunca heredar los conductos del navegador ni pasar la selección por argv.
        use std::process::{Command, Stdio};
        if let Ok(exe) = env::current_exe() {
            let _ = Command::new(exe)
                .arg("--inbox-queued")
                .stdin(Stdio::null())
                .stdout(Stdio::null())
                .stderr(Stdio::null())
                .spawn();
        }
    }
    let _ = reply(io::stdout().lock(), ok);
    true
}

#[cfg(test)]
mod tests {
    use super::*;

    fn framed(data: &[u8]) -> Vec<u8> {
        let mut bytes = (data.len() as u32).to_le_bytes().to_vec();
        bytes.extend_from_slice(data);
        bytes
    }

    #[test]
    fn seleccion_en_cola_solo_con_vinculo_y_sin_abrir_notas() {
        use crate::sync::{Vault, files::inbox, vault_path};
        let base = env::temp_dir().join(crate::model::new_id());
        std::fs::create_dir(&base).unwrap();
        let mut vault = Vault::new("prueba");
        let text = "  ejemplo\n🦀 ";
        vault.save(&vault_path(&base)).unwrap();
        assert!(crate::shared::send_from_host(&base, text.into()).is_err());
        vault.peer_name = Some("pareja".into());
        vault.save(&vault_path(&base)).unwrap();
        crate::shared::send_from_host(&base, text.into()).unwrap();
        let entries = inbox::list(&base.join("transfers"), &vault).unwrap();
        assert!(entries.len() == 1 && entries[0].pending && entries[0].message.text == text);
        assert!(!base.join("notes.db").exists());
        std::fs::remove_dir_all(base).unwrap();
    }

    #[test]
    fn solo_los_origenes_registrados_activan_el_guardado() {
        assert_eq!(caller(CHROMIUM, Some("--parent-window=0")), Some(true));
        assert_eq!(caller("chrome-extension://otro/", None), Some(false));
        let manifest = format!("C:\\prueba\\{FIREFOX_HOST}");
        assert_eq!(caller(&manifest, Some(FIREFOX)), Some(true));
        assert_eq!(caller(&manifest, Some("otro")), Some(false));
        assert_eq!(caller("--send-phone", Some(FIREFOX)), None);
        assert_eq!(caller("--autostart", None), None);
    }

    #[test]
    fn texto_utf8_conserva_espacios_y_saltos() {
        let input = framed(r#"{"text":"  ¡Prueba 🦀!\n\t\"dos\"  "}"#.as_bytes());
        assert_eq!(
            read_selection(input.as_slice()).as_deref(),
            Some("  ¡Prueba 🦀!\n\t\"dos\"  ")
        );
    }

    #[test]
    fn descarta_mensajes_vacios_truncados_o_con_metadatos() {
        let mut short = framed(br#"{"text":"prueba"}"#);
        short.pop();
        for input in [
            short,
            (MAX_FRAME + 1).to_le_bytes().to_vec(),
            vec![],
            framed(b"{"),
            framed(br#"{"text":"  \n"}"#),
            framed(br#"{"text":"prueba","url":"fuera"}"#),
        ] {
            assert!(read_selection(input.as_slice()).is_none());
        }
    }

    #[test]
    fn respuesta_solo_confirma_el_resultado() {
        for ok in [true, false] {
            let mut output = Vec::new();
            reply(&mut output, ok).unwrap();
            assert_eq!(output, framed(format!(r#"{{"ok":{ok}}}"#).as_bytes()));
        }
    }
}
