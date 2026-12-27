//! Actualizaciones Android firmadas desde el PC o GitHub Releases.
//!
//! - El PC (versión de escritorio, siempre en la bandeja) sirve la última versión publicada
//!   desde `<datos locales de la app>/updates/android/`: `manifest.json` y `app.apk`.
//! - El celular pregunta por difusión UDP en la red local quién tiene actualizaciones, descarga
//!   el manifiesto, comprueba su firma Ed25519 con la llave pública incluida en la app y, si
//!   el usuario lo pide, descarga el APK, comprueba su SHA-256 y abre el instalador de Android.
//!
//! Solo se sirven esos dos archivos, que no contienen datos del usuario.

#![cfg_attr(not(any(desktop, target_os = "android")), allow(dead_code))]

pub const HTTP_PORT: u16 = 47820;
pub const DISCOVERY_PORT: u16 = 47821;
const DISCOVERY_ASK: &[u8] = b"VSN-UPDATE?";
const DISCOVERY_ANSWER: &str = "VSN-UPDATE";

/// Texto que se firma: liga la versión, el contenido del APK y su tamaño.
/// Debe coincidir con el que firma `scripts/publicar-android.mjs`.
#[cfg_attr(not(target_os = "android"), allow(dead_code))]
pub fn signed_message(version: &str, sha256: &str, size: u64) -> String {
    format!("very-sticky-notes android {version} {sha256} {size}")
}

// =====================================================================
// PC: servir la última versión publicada
// =====================================================================

#[cfg(desktop)]
pub fn serve(app: &tauri::AppHandle) {
    use std::io::{BufRead, BufReader, Write};
    use std::net::{TcpListener, UdpSocket};
    use tauri::Manager;

    let Ok(base) = app.path().app_local_data_dir() else {
        return;
    };
    let dir = base.join("updates").join("android");

    // Descubrimiento: responde a quien pregunte en la red local por actualizaciones
    // (puerto HTTP) o por sincronización (puerto de sincronización).
    let disc_dir = dir.clone();
    std::thread::spawn(move || {
        let Ok(sock) = UdpSocket::bind(("0.0.0.0", DISCOVERY_PORT)) else {
            return;
        };
        let mut buf = [0u8; 64];
        while let Ok((n, from)) = sock.recv_from(&mut buf) {
            let ask = &buf[..n];
            if ask == DISCOVERY_ASK && disc_dir.join("manifest.json").exists() {
                let _ = sock.send_to(format!("{DISCOVERY_ANSWER} {HTTP_PORT}").as_bytes(), from);
            } else if ask == crate::sync::DISCOVERY_ASK {
                let answer = format!("{} {}", crate::sync::DISCOVERY_ANSWER, crate::sync::SYNC_PORT);
                let _ = sock.send_to(answer.as_bytes(), from);
            }
        }
    });

    // HTTP mínimo de solo lectura con dos rutas fijas.
    std::thread::spawn(move || {
        let Ok(listener) = TcpListener::bind(("0.0.0.0", HTTP_PORT)) else {
            return;
        };
        for stream in listener.incoming().flatten() {
            let dir = dir.clone();
            std::thread::spawn(move || {
                let mut stream = stream;
                let _ = stream.set_read_timeout(Some(std::time::Duration::from_secs(10)));
                let mut line = String::new();
                if BufReader::new(&stream).read_line(&mut line).is_err() {
                    return;
                }
                let path = line.split_whitespace().nth(1).unwrap_or("");
                let (file, kind) = match path {
                    "/android/manifest.json" => ("manifest.json", "application/json"),
                    "/android/app.apk" => ("app.apk", "application/vnd.android.package-archive"),
                    _ => ("", ""),
                };
                match (!file.is_empty()).then(|| std::fs::File::open(dir.join(file))).and_then(Result::ok) {
                    Some(mut f) => {
                        let len = f.metadata().map(|m| m.len()).unwrap_or(0);
                        let head = format!(
                            "HTTP/1.1 200 OK\r\nContent-Type: {kind}\r\nContent-Length: {len}\r\nConnection: close\r\n\r\n"
                        );
                        if stream.write_all(head.as_bytes()).is_ok() {
                            let _ = std::io::copy(&mut f, &mut stream);
                        }
                    }
                    None => {
                        let _ = stream.write_all(b"HTTP/1.1 404 Not Found\r\nContent-Length: 0\r\nConnection: close\r\n\r\n");
                    }
                }
            });
        }
    });
}

// =====================================================================
// Android: buscar, descargar, comprobar e instalar
// =====================================================================

#[cfg(target_os = "android")]
pub use android::installer_plugin;

/// Los comandos se registran con su ruta completa (`update::android::…`): el macro de Tauri
/// no sigue las reexportaciones.
#[cfg(target_os = "android")]
pub mod android {
    use std::io::{BufRead, BufReader, Read, Write};
    use std::net::{SocketAddr, TcpStream, UdpSocket};
    use std::time::Duration;

    use base64::Engine;
    use ed25519_dalek::{Signature, Verifier, VerifyingKey};
    use serde::{Deserialize, Serialize};
    use sha2::{Digest, Sha256};
    use tauri::plugin::{Builder, PluginHandle, TauriPlugin};
    use tauri::{AppHandle, Manager, Wry};

    use super::*;

    /// Llave pública con la que se firman las versiones (la privada vive solo en el PC).
    const PUBLIC_KEY: &str = include_str!("../update-key.pub");

    #[derive(Deserialize)]
    struct Manifest {
        version: String,
        sha256: String,
        size: u64,
        signature: String,
    }

    #[derive(Serialize, Clone)]
    #[serde(rename_all = "camelCase")]
    pub struct UpdateInfo {
        version: String,
        size: u64,
        local: bool,
    }

    struct Installer(PluginHandle<Wry>);

    #[tauri::command]
    pub async fn transfer_settings(app: AppHandle, action:String) -> Result<serde_json::Value,String> {
        let handle = app.state::<Installer>().0.clone();
        tauri::async_runtime::spawn_blocking(move || {
            handle.run_mobile_plugin::<serde_json::Value>("transfers", serde_json::json!({"action":action}))
                .map_err(|_|"No se pudo configurar la transferencia".to_string())
        }).await.map_err(|e|e.to_string())?
    }

    pub fn installer_plugin() -> TauriPlugin<Wry> {
        Builder::new("vsn-installer")
            .setup(|app, api| {
                let handle = api.register_android_plugin("dev.sebargith.verystickynotes", "InstallerPlugin")?;
                app.manage(Installer(handle));
                Ok(())
            })
            .build()
    }

    #[derive(Deserialize)]
    struct Asset {
        value: String,
    }

    fn github(handle: &PluginHandle<Wry>, manifest: Option<&Manifest>) -> Result<String, String> {
        let args = match manifest {
            None => serde_json::json!({}),
            Some(m) => serde_json::json!({"version": m.version, "size": m.size}),
        };
        handle.run_mobile_plugin::<Asset>("releaseAsset", args)
            .map(|asset| asset.value)
            .map_err(|_| "No se pudo consultar GitHub. Comprueba tu conexión.".into())
    }

    fn public_manifest(handle: &PluginHandle<Wry>) -> Result<Manifest, String> {
        let m: Manifest = serde_json::from_str(&github(handle, None)?)
            .map_err(|_| "El manifiesto de GitHub no es válido.")?;
        verify(&m)?;
        Ok(m)
    }

    #[tauri::command]
    pub async fn update_check(app: AppHandle, online: bool) -> Result<Option<UpdateInfo>, String> {
        let current = app.package_info().version.to_string();
        let handle = app.state::<Installer>().0.clone();
        tauri::async_runtime::spawn_blocking(move || {
            let local = discover().and_then(|pc| fetch_manifest(pc).ok());
            let (m, local) = match local {
                Some(m) if is_newer(&m.version, &current) => (m, true),
                _ if online => (public_manifest(&handle)?, false),
                Some(_) => return Ok(None),
                None => return Err("No se encontró el PC en la red local.".into()),
            };
            Ok(is_newer(&m.version, &current).then_some(UpdateInfo { version:m.version, size:m.size, local }))
        }).await.map_err(|e| e.to_string())?
    }

    fn from_github(handle: &PluginHandle<Wry>, version: &str) -> Result<std::path::PathBuf, String> {
        let m = public_manifest(handle)?;
        if m.version != version {
            return Err("La versión disponible cambió. Vuelve a buscar actualizaciones.".into());
        }
        let path = std::path::PathBuf::from(github(handle, Some(&m))?);
        let check = (|| -> Result<(), String> {
            let mut file = std::fs::File::open(&path).map_err(|_| "No se pudo abrir el instalador.")?;
            let mut hash = Sha256::new();
            let size = std::io::copy(&mut file, &mut hash).map_err(|_| "Descarga incompleta.")?;
            if size != m.size || !format!("{:x}", hash.finalize()).eq_ignore_ascii_case(&m.sha256) {
                return Err("El instalador no coincide con la versión firmada.".into());
            }
            Ok(())
        })();
        if check.is_err() { let _ = std::fs::remove_file(&path); }
        check.map(|_| path)
    }

    #[tauri::command]
    pub async fn update_install(app: AppHandle, version: String, online: bool, local: bool) -> Result<(), String> {
        if !is_newer(&version, &app.package_info().version.to_string()) {
            return Err("Ya tienes esa versión o una más reciente.".into());
        }
        let dir = app.path().app_cache_dir().map_err(|e| e.to_string())?;
        let handle = app.state::<Installer>().0.clone();
        tauri::async_runtime::spawn_blocking(move || {
            let from_pc = || -> Result<_, String> {
                let pc = discover().ok_or("No se encontró el PC.")?;
                let m = fetch_manifest(pc)?;
                if m.version != version { return Err("El PC ofrece otra versión.".into()) }
                std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
                let path = dir.join(format!("{}.apk", crate::model::new_id()));
                if let Err(e) = download_apk(pc, &path, &m) {
                    let _ = std::fs::remove_file(path);
                    return Err(e);
                }
                Ok(path)
            };
            let path = if !online { from_pc()? }
                else if local { from_pc().or_else(|_| from_github(&handle, &version))? }
                else { from_github(&handle, &version).or_else(|_| from_pc())? };
            let result = handle.run_mobile_plugin::<serde_json::Value>("install", serde_json::json!({"path":path}))
                .map(|_| ()).map_err(|_| "No se pudo iniciar la instalación en Android.".to_string());
            let _ = std::fs::remove_file(path);
            result
        }).await.map_err(|e| e.to_string())?
    }

    fn discover() -> Option<SocketAddr> {
        let sock = UdpSocket::bind("0.0.0.0:0").ok()?;
        sock.set_broadcast(true).ok()?;
        sock.set_read_timeout(Some(Duration::from_millis(1200))).ok()?;
        let mut buf = [0u8; 64];
        for _ in 0..2 {
            sock.send_to(DISCOVERY_ASK, ("255.255.255.255", DISCOVERY_PORT)).ok()?;
            if let Ok((n, from)) = sock.recv_from(&mut buf) {
                let answer = std::str::from_utf8(&buf[..n]).ok()?;
                let port: u16 = answer.strip_prefix(DISCOVERY_ANSWER)?.trim().parse().ok()?;
                return Some(SocketAddr::new(from.ip(), port));
            }
        }
        None
    }

    fn fetch_manifest(pc: SocketAddr) -> Result<Manifest, String> {
        let (len, mut body) = get(pc, "/android/manifest.json")?;
        if len > 64 * 1024 {
            return Err("Manifiesto demasiado grande.".into());
        }
        let mut text = String::new();
        body.read_to_string(&mut text).map_err(|e| e.to_string())?;
        let m: Manifest = serde_json::from_str(&text).map_err(|e| e.to_string())?;
        verify(&m)?;
        Ok(m)
    }

    /// La firma debe ser de la llave del PC; si no, no se instala nada.
    fn verify(m: &Manifest) -> Result<(), String> {
        let b64 = base64::engine::general_purpose::STANDARD;
        let key: [u8; 32] = b64
            .decode(PUBLIC_KEY.trim())
            .ok()
            .and_then(|k| k.try_into().ok())
            .ok_or("Llave pública inválida.")?;
        let key = VerifyingKey::from_bytes(&key).map_err(|e| e.to_string())?;
        let sig: [u8; 64] = b64
            .decode(m.signature.trim())
            .ok()
            .and_then(|s| s.try_into().ok())
            .ok_or("Firma inválida.")?;
        key.verify(signed_message(&m.version, &m.sha256, m.size).as_bytes(), &Signature::from_bytes(&sig))
            .map_err(|_| "La actualización no está firmada por tu PC.".to_string())
    }

    fn download_apk(pc: SocketAddr, path: &std::path::Path, m: &Manifest) -> Result<(), String> {
        let (len, mut body) = get(pc, "/android/app.apk")?;
        if len != m.size {
            return Err("El tamaño del APK no coincide.".into());
        }
        let mut file = std::fs::File::create(path).map_err(|e| e.to_string())?;
        let mut hasher = Sha256::new();
        let mut buf = vec![0u8; 64 * 1024];
        let mut total = 0u64;
        loop {
            let n = body.read(&mut buf).map_err(|e| e.to_string())?;
            if n == 0 {
                break;
            }
            hasher.update(&buf[..n]);
            file.write_all(&buf[..n]).map_err(|e| e.to_string())?;
            total += n as u64;
        }
        let digest: String = hasher.finalize().iter().map(|b| format!("{b:02x}")).collect();
        if total != m.size || !digest.eq_ignore_ascii_case(m.sha256.trim()) {
            let _ = std::fs::remove_file(path);
            return Err("El APK descargado no coincide con el publicado.".into());
        }
        Ok(())
    }

    /// GET HTTP/1.1 mínimo en la red local. Devuelve el tamaño anunciado y el cuerpo.
    fn get(pc: SocketAddr, path: &str) -> Result<(u64, impl Read), String> {
        let mut s = TcpStream::connect_timeout(&pc, Duration::from_secs(3)).map_err(|e| e.to_string())?;
        s.set_read_timeout(Some(Duration::from_secs(20))).map_err(|e| e.to_string())?;
        write!(s, "GET {path} HTTP/1.1\r\nHost: {pc}\r\nConnection: close\r\n\r\n").map_err(|e| e.to_string())?;
        let mut r = BufReader::new(s);
        let mut status = String::new();
        r.read_line(&mut status).map_err(|e| e.to_string())?;
        if !status.contains(" 200 ") {
            return Err("No hay ninguna versión publicada en el PC.".into());
        }
        let mut len = 0u64;
        loop {
            let mut h = String::new();
            r.read_line(&mut h).map_err(|e| e.to_string())?;
            let h = h.trim_end();
            if h.is_empty() {
                break;
            }
            if let Some(v) = h.to_ascii_lowercase().strip_prefix("content-length:") {
                len = v.trim().parse().unwrap_or(0);
            }
        }
        Ok((len, r.take(len)))
    }

    /// Compara versiones del tipo 1.2.3.
    fn is_newer(candidate: &str, current: &str) -> bool {
        let parse = |v: &str| v.split('.').map(|p| p.parse::<u64>().unwrap_or(0)).collect::<Vec<_>>();
        parse(candidate) > parse(current)
    }
}
