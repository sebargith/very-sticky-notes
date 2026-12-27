//! Sincronización entre tus dispositivos por la red local, cifrada de extremo a extremo.
//!
//! - **Bóveda:** una llave de 256 bits compartida solo por tus dispositivos. Quien no la tiene
//!   no puede leer ni escribir. Vive en `vault.json`, junto a la base de datos.
//! - **Vinculación:** el PC muestra un código de 6 dígitos; el celular lo escribe. Con SPAKE2
//!   (un PAKE) ambos derivan una llave fuerte a partir del código sin revelarlo; con ella el PC
//!   entrega la llave de la bóveda. Cada código sirve para un solo intento y caduca en 3 minutos.
//! - **Sesión:** cada conexión deriva llaves nuevas (HKDF) de la bóveda y de dos números al azar,
//!   y cada mensaje va sellado con XChaCha20-Poly1305.
//! - **Protocolo:** el celular envía su versión; el PC responde con su versión y lo que al
//!   celular le falta; el celular lo fusiona y envía lo que al PC le falta.
//! - **Imágenes:** van en otra conexión, también cifrada y con llaves propias, después de las
//!   notas. Si el otro dispositivo tiene una versión anterior, solo se quedan esperando.
//!
//! El PC escucha (puerto 47822); el celular se conecta cuando está en la misma WiFi.

// El PC solo usa el lado servidor; el lado cliente es del celular (y de las pruebas).
#![cfg_attr(desktop, allow(dead_code))]

use std::io::{Read, Write};
use std::net::{SocketAddr, TcpStream, UdpSocket};
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::Duration;

use base64::Engine;
use chacha20poly1305::aead::Aead;
use chacha20poly1305::{KeyInit, XChaCha20Poly1305, XNonce};
use hkdf::Hkdf;
use serde::{Deserialize, Serialize};
use sha2::Sha256;
use spake2::{Ed25519Group, Identity, Password, Spake2};

use crate::store::Store;

pub const SYNC_PORT: u16 = 47822;
pub const DISCOVERY_PORT: u16 = crate::update::DISCOVERY_PORT;
pub const DISCOVERY_ASK: &[u8] = b"VSN-SYNC?";
pub const DISCOVERY_ANSWER: &str = "VSN-SYNC";
pub mod files;
const MAGIC_SYNC: &[u8] = b"VSN1S";
const MAGIC_IMAGES: &[u8] = b"VSN1I";
/// Imágenes por conexión en cada sentido; el resto va en la siguiente vuelta.
const IMAGES_PER_SESSION: usize = 12;
const MAGIC_PAIR: &[u8] = b"VSN1P";
const MAX_FRAME: usize = 256 * 1024 * 1024;
pub const VAULT_UNAVAILABLE: &str = "No se pudo cargar la vinculación guardada. No se generó otra clave. Vuelve a abrir la app para reintentar.";

#[derive(Debug, thiserror::Error)]
pub enum SyncError {
    #[error("sin conexión: {0}")]
    Io(#[from] std::io::Error),
    #[error("el otro dispositivo no tiene la llave de esta bóveda")]
    Crypto,
    #[error("respuesta inesperada del otro dispositivo")]
    Protocol,
    #[error("el código no es correcto o ya caducó")]
    BadCode,
    #[error("{0}")]
    Store(String),
    #[error("no se pudo cargar la vinculación guardada; no se generó otra clave")]
    VaultConfig,
}

pub type Result<T> = std::result::Result<T, SyncError>;

fn b64() -> base64::engine::GeneralPurpose {
    base64::engine::general_purpose::STANDARD
}

// =====================================================================
// Bóveda
// =====================================================================

#[derive(Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct Vault {
    /// Llave de la bóveda en base64 (32 bytes).
    pub key: String,
    /// Identificador de este dispositivo.
    pub device_id: String,
    pub device_name: String,
    /// Nombre del otro dispositivo con el que está vinculado (si lo hay).
    #[serde(default)]
    pub peer_name: Option<String>,
}

impl Vault {
    pub fn new(device_name: &str) -> Self {
        Self {
            key: b64().encode(rand::random::<[u8; 32]>()),
            device_id: crate::model::new_id(),
            device_name: device_name.to_owned(),
            peer_name: None,
        }
    }

    pub fn key_bytes(&self) -> Result<[u8; 32]> {
        b64().decode(&self.key).ok().and_then(|k| k.try_into().ok()).ok_or(SyncError::Crypto)
    }

    fn marker_path(path: &Path) -> PathBuf {
        path.with_extension("initialized")
    }

    fn mark_initialized(path: &Path) -> Result<()> {
        match std::fs::OpenOptions::new().write(true).create_new(true).open(Self::marker_path(path)) {
            Ok(file) => file.sync_all().map_err(SyncError::Io),
            Err(error) if error.kind() == std::io::ErrorKind::AlreadyExists => Ok(()),
            Err(error) => Err(SyncError::Io(error)),
        }
    }

    /// None significa primera ejecución, nunca un error al leer o descifrar la configuración.
    pub fn load(path: &Path) -> Result<Option<Self>> {
        let bytes = match std::fs::read(path) {
            Ok(bytes) => bytes,
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => {
                // Un enlace roto o una ruta que no se puede consultar tampoco son primera ejecución.
                for candidate in [path.to_path_buf(), Self::marker_path(path)] {
                    match std::fs::symlink_metadata(candidate) {
                        Err(error) if error.kind() == std::io::ErrorKind::NotFound => {}
                        _ => return Err(SyncError::VaultConfig),
                    }
                }
                return Ok(None);
            }
            Err(_) => return Err(SyncError::VaultConfig),
        };
        // El error de serde puede incluir el valor que no pudo interpretar: no se propaga.
        let vault: Self = serde_json::from_slice(&bytes).map_err(|_| SyncError::VaultConfig)?;
        vault.key_bytes().map_err(|_| SyncError::VaultConfig)?;
        Self::mark_initialized(path)?;
        Ok(Some(vault))
    }

    /// Solo el PC crea una bóveda al iniciarse. create_new impide pisar otra instancia.
    pub fn load_or_create(path: &Path, device_name: &str) -> Result<Self> {
        if let Some(vault) = Self::load(path)? {
            return Ok(vault);
        }
        let vault = Self::new(device_name);
        let mut file = match std::fs::OpenOptions::new().write(true).create_new(true).open(path) {
            Ok(file) => file,
            Err(error) if error.kind() == std::io::ErrorKind::AlreadyExists => {
                return Self::load(path)?.ok_or(SyncError::VaultConfig);
            }
            Err(error) => return Err(SyncError::Io(error)),
        };
        let bytes = serde_json::to_vec_pretty(&vault).map_err(|_| SyncError::VaultConfig)?;
        file.write_all(&bytes)?;
        file.sync_all()?;
        Self::mark_initialized(path)?;
        Ok(vault)
    }

    pub fn save(&self, path: &Path) -> Result<()> {
        self.key_bytes().map_err(|_| SyncError::VaultConfig)?;
        let tmp = path.with_extension(format!("{}.tmp", crate::model::new_id()));
        let result = (|| -> Result<()> {
            let mut file = std::fs::OpenOptions::new().write(true).create_new(true).open(&tmp)?;
            file.write_all(&serde_json::to_vec_pretty(self).map_err(|_| SyncError::VaultConfig)?)?;
            file.sync_all()?;
            drop(file);
            std::fs::rename(&tmp, path)?;
            Self::mark_initialized(path)
        })();
        if result.is_err() {
            let _ = std::fs::remove_file(tmp);
        }
        result
    }
}

// =====================================================================
// Acceso a las notas (la base o, en pruebas, cualquier Mutex<Store>)
// =====================================================================

pub trait Docs {
    fn version(&self) -> Vec<u8>;
    fn updates_since(&self, theirs: &[u8]) -> Result<Vec<u8>>;
    fn apply(&self, updates: &[u8]) -> Result<bool>;
    /// Imágenes que usan las notas: las que están aquí y las que faltan.
    fn images(&self) -> Result<(Vec<String>, Vec<String>)>;
    fn image(&self, id: &str) -> Result<Option<Vec<u8>>>;
    fn put_image(&self, bytes: &[u8]) -> Result<String>;
}

impl Docs for Mutex<Store> {
    fn version(&self) -> Vec<u8> {
        self.lock().unwrap_or_else(|e| e.into_inner()).sync_version()
    }
    fn updates_since(&self, theirs: &[u8]) -> Result<Vec<u8>> {
        self.lock()
            .unwrap_or_else(|e| e.into_inner())
            .sync_updates_since(theirs)
            .map_err(|e| SyncError::Store(e.to_string()))
    }
    fn apply(&self, updates: &[u8]) -> Result<bool> {
        self.lock()
            .unwrap_or_else(|e| e.into_inner())
            .apply_remote(updates)
            .map_err(|e| SyncError::Store(e.to_string()))
    }
    fn images(&self) -> Result<(Vec<String>, Vec<String>)> {
        self.lock().unwrap_or_else(|e| e.into_inner()).images_in_use().map_err(|e| SyncError::Store(e.to_string()))
    }
    fn image(&self, id: &str) -> Result<Option<Vec<u8>>> {
        self.lock().unwrap_or_else(|e| e.into_inner()).image(id).map_err(|e| SyncError::Store(e.to_string()))
    }
    fn put_image(&self, bytes: &[u8]) -> Result<String> {
        self.lock().unwrap_or_else(|e| e.into_inner()).put_image(bytes).map_err(|e| SyncError::Store(e.to_string()))
    }
}

// =====================================================================
// Marcos y canal cifrado
// =====================================================================

fn write_frame(s: &mut TcpStream, data: &[u8]) -> Result<()> {
    s.write_all(&(data.len() as u32).to_be_bytes())?;
    s.write_all(data)?;
    s.flush()?;
    Ok(())
}

fn read_frame(s: &mut TcpStream) -> Result<Vec<u8>> {
    let mut len = [0u8; 4];
    s.read_exact(&mut len)?;
    let len = u32::from_be_bytes(len) as usize;
    if len > MAX_FRAME {
        return Err(SyncError::Protocol);
    }
    let mut buf = vec![0u8; len];
    s.read_exact(&mut buf)?;
    Ok(buf)
}

struct Channel {
    stream: TcpStream,
    send: XChaCha20Poly1305,
    recv: XChaCha20Poly1305,
    send_ctr: u64,
    recv_ctr: u64,
}

fn nonce(ctr: u64) -> XNonce {
    let mut n = [0u8; 24];
    n[..8].copy_from_slice(&ctr.to_be_bytes());
    *XNonce::from_slice(&n)
}

/// Deriva las dos llaves de la sesión (una por sentido) a partir de un secreto compartido.
fn session_keys(secret: &[u8], salt: &[u8], info: &[u8]) -> ([u8; 32], [u8; 32]) {
    let hk = Hkdf::<Sha256>::new(Some(salt), secret);
    let mut okm = [0u8; 64];
    hk.expand(info, &mut okm).expect("64 bytes es un largo válido para HKDF-SHA256");
    let (a, b) = okm.split_at(32);
    (a.try_into().unwrap(), b.try_into().unwrap())
}

impl Channel {
    fn new(stream: TcpStream, client_to_server: [u8; 32], server_to_client: [u8; 32], is_client: bool) -> Self {
        let (s, r) = if is_client { (client_to_server, server_to_client) } else { (server_to_client, client_to_server) };
        Self {
            stream,
            send: XChaCha20Poly1305::new(&s.into()),
            recv: XChaCha20Poly1305::new(&r.into()),
            send_ctr: 0,
            recv_ctr: 0,
        }
    }

    fn send(&mut self, data: &[u8]) -> Result<()> {
        let ct = self.send.encrypt(&nonce(self.send_ctr), data).map_err(|_| SyncError::Crypto)?;
        self.send_ctr += 1;
        write_frame(&mut self.stream, &ct)
    }

    fn recv(&mut self) -> Result<Vec<u8>> {
        let ct = read_frame(&mut self.stream)?;
        let pt = self.recv.decrypt(&nonce(self.recv_ctr), ct.as_slice()).map_err(|_| SyncError::Crypto)?;
        self.recv_ctr += 1;
        Ok(pt)
    }
}

fn configure(stream: &TcpStream) -> Result<()> {
    stream.set_read_timeout(Some(Duration::from_secs(30)))?;
    stream.set_write_timeout(Some(Duration::from_secs(30)))?;
    stream.set_nodelay(true)?;
    Ok(())
}

// =====================================================================
// Sincronización
// =====================================================================

/// Lado del celular: se conecta al PC, intercambia lo que falta en ambos sentidos.
/// Devuelve si cambió algo localmente.
pub fn sync_as_client(addr: SocketAddr, vault: &Vault, docs: &impl Docs) -> Result<bool> {
    let mut stream = TcpStream::connect_timeout(&addr, Duration::from_secs(3))?;
    configure(&stream)?;
    let client_nonce: [u8; 32] = rand::random();
    write_frame(&mut stream, &[MAGIC_SYNC, &client_nonce].concat())?;
    let server_nonce = read_frame(&mut stream)?;
    if server_nonce.len() != 32 {
        return Err(SyncError::Protocol);
    }
    let (c2s, s2c) = session_keys(&vault.key_bytes()?, &[&client_nonce[..], &server_nonce].concat(), b"vsn sync v1");
    let mut ch = Channel::new(stream, c2s, s2c, true);

    ch.send(&docs.version())?;
    let their_version = ch.recv()?;
    let incoming = ch.recv()?;
    let changed = docs.apply(&incoming)?;
    ch.send(&docs.updates_since(&their_version)?)?;
    let done = ch.recv()?;
    if done != b"ok" {
        return Err(SyncError::Protocol);
    }
    Ok(changed)
}

/// Lo que el celular tiene y lo que le falta.
#[derive(Serialize, Deserialize)]
struct ImagesAsk {
    have: Vec<String>,
    want: Vec<String>,
}

/// Lo que el PC va a enviar, lo que pide y si queda algo para otra vuelta.
#[derive(Serialize, Deserialize)]
struct ImagesAnswer {
    sending: Vec<String>,
    want: Vec<String>,
    more: bool,
}

/// Recibe las imágenes anunciadas y guarda solo las que coinciden con su identificador.
fn receive_images(ch: &mut Channel, ids: &[String], docs: &impl Docs) -> Result<bool> {
    let mut changed = false;
    for id in ids {
        let bytes = ch.recv()?;
        // Vacía: el otro lado ya no la tiene.
        if bytes.is_empty() {
            continue;
        }
        use sha2::Digest;
        let actual: String = Sha256::digest(&bytes).iter().map(|b| format!("{b:02x}")).collect();
        if actual != *id {
            return Err(SyncError::Protocol);
        }
        docs.put_image(&bytes)?;
        changed = true;
    }
    Ok(changed)
}

fn send_images(ch: &mut Channel, ids: &[String], docs: &impl Docs) -> Result<()> {
    for id in ids {
        ch.send(&docs.image(id)?.unwrap_or_default())?;
    }
    Ok(())
}

fn json<T: Serialize>(v: &T) -> Result<Vec<u8>> {
    serde_json::to_vec(v).map_err(|_| SyncError::Protocol)
}

#[derive(Default)]
pub struct ImagesSynced {
    /// Llegaron imágenes nuevas a este dispositivo.
    pub changed: bool,
    /// Quedan imágenes para otra vuelta.
    pub more: bool,
}

/// Lado del celular: intercambia las imágenes que le faltan a cada uno.
pub fn sync_images_as_client(addr: SocketAddr, vault: &Vault, docs: &impl Docs) -> Result<ImagesSynced> {
    let (have, mut want) = docs.images()?;
    let missing = want.len();
    want.truncate(IMAGES_PER_SESSION);
    let mut stream = TcpStream::connect_timeout(&addr, Duration::from_secs(3))?;
    configure(&stream)?;
    let client_nonce: [u8; 32] = rand::random();
    write_frame(&mut stream, &[MAGIC_IMAGES, &client_nonce].concat())?;
    let server_nonce = read_frame(&mut stream)?;
    if server_nonce.len() != 32 {
        return Err(SyncError::Protocol);
    }
    let (c2s, s2c) = session_keys(&vault.key_bytes()?, &[&client_nonce[..], &server_nonce].concat(), b"vsn images v1");
    let mut ch = Channel::new(stream, c2s, s2c, true);
    ch.send(&json(&ImagesAsk { have: have.clone(), want: want.clone() })?)?;
    let answer: ImagesAnswer = serde_json::from_slice(&ch.recv()?).map_err(|_| SyncError::Protocol)?;
    if answer.sending.iter().any(|id| !want.contains(id)) || answer.want.iter().any(|id| !have.contains(id)) {
        return Err(SyncError::Protocol);
    }
    let changed = receive_images(&mut ch, &answer.sending, docs)?;
    send_images(&mut ch, &answer.want, docs)?;
    if ch.recv()? != b"ok" {
        return Err(SyncError::Protocol);
    }
    Ok(ImagesSynced { changed, more: answer.more || (missing > want.len() && !answer.sending.is_empty()) })
}

/// Lado del PC. Devuelve si llegaron imágenes nuevas.
fn serve_images(mut stream: TcpStream, first: &[u8], vault: &Vault, docs: &impl Docs) -> Result<bool> {
    let client_nonce = &first[MAGIC_IMAGES.len()..];
    if client_nonce.len() != 32 {
        return Err(SyncError::Protocol);
    }
    let server_nonce: [u8; 32] = rand::random();
    write_frame(&mut stream, &server_nonce)?;
    let (c2s, s2c) = session_keys(&vault.key_bytes()?, &[client_nonce, &server_nonce[..]].concat(), b"vsn images v1");
    let mut ch = Channel::new(stream, c2s, s2c, false);
    let ask: ImagesAsk = serde_json::from_slice(&ch.recv()?).map_err(|_| SyncError::Protocol)?;
    let (have, missing) = docs.images()?;
    let sending: Vec<String> = ask.want.into_iter().filter(|id| have.contains(id)).take(IMAGES_PER_SESSION).collect();
    let mut want: Vec<String> = missing.into_iter().filter(|id| ask.have.contains(id)).collect();
    let more = want.len() > IMAGES_PER_SESSION;
    want.truncate(IMAGES_PER_SESSION);
    ch.send(&json(&ImagesAnswer { sending: sending.clone(), want: want.clone(), more })?)?;
    send_images(&mut ch, &sending, docs)?;
    let changed = receive_images(&mut ch, &want, docs)?;
    ch.send(b"ok")?;
    Ok(changed)
}

/// Lado del PC para una sesión de sincronización ya identificada por su primer marco.
fn serve_sync(stream: TcpStream, first: &[u8], vault: &Vault, docs: &impl Docs) -> Result<bool> {
    let client_nonce = &first[MAGIC_SYNC.len()..];
    if client_nonce.len() != 32 {
        return Err(SyncError::Protocol);
    }
    let mut stream = stream;
    let server_nonce: [u8; 32] = rand::random();
    write_frame(&mut stream, &server_nonce)?;
    let (c2s, s2c) = session_keys(&vault.key_bytes()?, &[client_nonce, &server_nonce[..]].concat(), b"vsn sync v1");
    let mut ch = Channel::new(stream, c2s, s2c, false);

    // Si el otro no tiene la llave, este primer mensaje no se puede abrir y la sesión termina aquí.
    let their_version = ch.recv()?;
    ch.send(&docs.version())?;
    ch.send(&docs.updates_since(&their_version)?)?;
    let incoming = ch.recv()?;
    let changed = docs.apply(&incoming)?;
    ch.send(b"ok")?;
    Ok(changed)
}

// =====================================================================
// Vinculación
// =====================================================================

#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct PairHello {
    device_id: String,
    name: String,
}

#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct PairWelcome {
    vault_key: String,
    name: String,
}

fn spake(code: &str) -> (spake2::Spake2<Ed25519Group>, Vec<u8>) {
    Spake2::<Ed25519Group>::start_symmetric(&Password::new(code.as_bytes()), &Identity::new(b"very-sticky-notes pair v1"))
}

/// Lado del celular: con el código que muestra el PC, recibe la llave de la bóveda.
/// Devuelve la bóveda nueva de este dispositivo.
pub fn pair_as_client(addr: SocketAddr, code: &str, device_name: &str) -> Result<Vault> {
    let mut stream = TcpStream::connect_timeout(&addr, Duration::from_secs(3))?;
    configure(&stream)?;
    let (state, msg) = spake(code);
    write_frame(&mut stream, &[MAGIC_PAIR, &msg].concat())?;
    let theirs = read_frame(&mut stream)?;
    let key = state.finish(&theirs).map_err(|_| SyncError::BadCode)?;
    let (c2s, s2c) = session_keys(&key, b"", b"vsn pair v1");
    let mut ch = Channel::new(stream, c2s, s2c, true);

    let mut vault = Vault::new(device_name);
    let hello = PairHello { device_id: vault.device_id.clone(), name: device_name.to_owned() };
    ch.send(&serde_json::to_vec(&hello).map_err(|_| SyncError::Protocol)?)?;
    // Con un código equivocado el PC no puede abrir el saludo y cierra: no hay respuesta.
    let welcome: PairWelcome = match ch.recv() {
        Ok(w) => serde_json::from_slice(&w).map_err(|_| SyncError::Protocol)?,
        Err(SyncError::Io(_)) | Err(SyncError::Crypto) => return Err(SyncError::BadCode),
        Err(e) => return Err(e),
    };
    vault.key = welcome.vault_key;
    vault.key_bytes()?;
    vault.peer_name = Some(welcome.name);
    Ok(vault)
}

/// Lado del PC. Devuelve el nombre del dispositivo vinculado.
fn serve_pair(stream: TcpStream, first: &[u8], code: &str, vault: &Vault) -> Result<String> {
    let mut stream = stream;
    let (state, msg) = spake(code);
    write_frame(&mut stream, &msg)?;
    let key = state.finish(&first[MAGIC_PAIR.len()..]).map_err(|_| SyncError::BadCode)?;
    let (c2s, s2c) = session_keys(&key, b"", b"vsn pair v1");
    let mut ch = Channel::new(stream, c2s, s2c, false);
    let hello: PairHello = serde_json::from_slice(&ch.recv().map_err(|_| SyncError::BadCode)?)
        .map_err(|_| SyncError::Protocol)?;
    let welcome = PairWelcome { vault_key: vault.key.clone(), name: vault.device_name.clone() };
    ch.send(&serde_json::to_vec(&welcome).map_err(|_| SyncError::Protocol)?)?;
    Ok(hello.name)
}

// =====================================================================
// Servidor (PC)
// =====================================================================

pub struct PairCode {
    pub code: String,
    pub expires_ms: i64,
}

/// Atiende una conexión entrante: sincronización o vinculación.
/// `pair` es el código vigente (se consume en cualquier intento). Devuelve qué pasó.
pub enum Served {
    Synced { changed: bool },
    Paired { name: String },
    Files,
}

pub fn serve_connection(
    stream: TcpStream,
    vault: &Vault,
    docs: &impl Docs,
    pair: &Mutex<Option<PairCode>>,
    transfers: Option<&files::Queue>,
) -> Result<Served> {
    configure(&stream)?;
    let mut s = stream;
    let first = read_frame(&mut s)?;
    if first.starts_with(files::MAGIC) {
        files::serve(s, &first, vault, transfers.ok_or(SyncError::Protocol)?)?;
        return Ok(Served::Files);
    }
    if first.starts_with(MAGIC_SYNC) {
        return Ok(Served::Synced { changed: serve_sync(s, &first, vault, docs)? });
    }
    if first.starts_with(MAGIC_IMAGES) {
        return Ok(Served::Synced { changed: serve_images(s, &first, vault, docs)? });
    }
    if first.starts_with(MAGIC_PAIR) {
        // Un solo intento por código: se retira antes de probarlo.
        let code = pair.lock().unwrap_or_else(|e| e.into_inner()).take();
        let Some(code) = code.filter(|c| c.expires_ms > crate::model::now_ms()) else {
            return Err(SyncError::BadCode);
        };
        return Ok(Served::Paired { name: serve_pair(s, &first, &code.code, vault)? });
    }
    Err(SyncError::Protocol)
}

/// Código de 6 dígitos al azar.
pub fn new_pair_code() -> String {
    format!("{:06}", rand::random::<u32>() % 1_000_000)
}

/// Busca el PC en la red local por difusión UDP.
pub fn discover() -> Option<SocketAddr> {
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

pub fn vault_path(data_dir: &Path) -> PathBuf {
    data_dir.join("vault.json")
}

#[cfg(test)]
mod tests {
    use std::net::TcpListener;

    use super::*;
    use crate::model::NoteInput;

    fn store() -> Mutex<Store> {
        Mutex::new(Store::open_in_memory().unwrap())
    }

    struct VaultFixture(PathBuf);

    impl VaultFixture {
        fn new() -> Self {
            let dir = std::env::temp_dir().join(format!("vsn-vault-test-{}", crate::model::new_id()));
            std::fs::create_dir(&dir).unwrap();
            Self(dir)
        }

        fn path(&self) -> PathBuf {
            self.0.join("vault.json")
        }
    }

    impl Drop for VaultFixture {
        fn drop(&mut self) {
            let _ = std::fs::remove_dir_all(&self.0);
        }
    }

    #[test]
    fn primera_ejecucion_crea_una_sola_identidad_y_reiniciar_la_conserva() {
        let fixture = VaultFixture::new();
        assert!(Vault::load(&fixture.path()).unwrap().is_none());
        let first = Vault::load_or_create(&fixture.path(), "PC de prueba").unwrap();
        let bytes = std::fs::read(fixture.path()).unwrap();
        let restarted = Vault::load_or_create(&fixture.path(), "Otro nombre").unwrap();
        assert!(first.key == restarted.key);
        assert!(first.device_id == restarted.device_id);
        assert!(std::fs::read(fixture.path()).unwrap() == bytes);
    }

    #[test]
    fn archivo_danado_no_es_primera_ejecucion_y_no_se_reemplaza() {
        let fixture = VaultFixture::new();
        let damaged = br#"{"key":"valor-inventado","deviceId":42}"#;
        std::fs::write(fixture.path(), damaged).unwrap();
        let error = Vault::load(&fixture.path()).err().unwrap();
        assert!(matches!(error, SyncError::VaultConfig));
        assert!(!error.to_string().contains("valor-inventado"));
        assert!(Vault::load_or_create(&fixture.path(), "Prueba").is_err());
        assert!(std::fs::read(fixture.path()).unwrap() == damaged);
    }

    #[test]
    fn llave_invalida_en_json_valido_no_genera_otra() {
        let fixture = VaultFixture::new();
        let mut vault = Vault::new("Prueba");
        vault.key = "dato-inventado-invalido".into();
        let bytes = serde_json::to_vec(&vault).unwrap();
        std::fs::write(fixture.path(), &bytes).unwrap();
        assert!(Vault::load_or_create(&fixture.path(), "Prueba").is_err());
        assert!(std::fs::read(fixture.path()).unwrap() == bytes);
    }

    #[test]
    fn error_de_lectura_no_se_trata_como_ausencia() {
        let fixture = VaultFixture::new();
        std::fs::create_dir(fixture.path()).unwrap();
        assert!(Vault::load(&fixture.path()).is_err());
        assert!(Vault::load_or_create(&fixture.path(), "Prueba").is_err());
        assert!(fixture.path().is_dir());
    }

    #[test]
    fn ausencia_de_un_archivo_ya_inicializado_no_crea_otra_boveda() {
        let fixture = VaultFixture::new();
        Vault::load_or_create(&fixture.path(), "Prueba").unwrap();
        std::fs::remove_file(fixture.path()).unwrap();
        assert!(Vault::load_or_create(&fixture.path(), "Prueba").is_err());
        assert!(!fixture.path().exists());
    }

    #[test]
    fn archivo_anterior_al_marcador_conserva_su_identidad() {
        let fixture = VaultFixture::new();
        let vault = Vault::new("Prueba");
        let bytes = serde_json::to_vec(&vault).unwrap();
        std::fs::write(fixture.path(), &bytes).unwrap();
        let loaded = Vault::load(&fixture.path()).unwrap().unwrap();
        assert!(vault.key == loaded.key);
        assert!(std::fs::read(fixture.path()).unwrap() == bytes);
        assert!(Vault::marker_path(&fixture.path()).exists());
    }

    #[test]
    fn guardar_el_nombre_del_par_conserva_la_llave_tras_reiniciar() {
        let fixture = VaultFixture::new();
        let original = Vault::load_or_create(&fixture.path(), "Prueba").unwrap();
        let mut updated = original.clone();
        updated.peer_name = Some("Celular de prueba".into());
        updated.save(&fixture.path()).unwrap();
        let restarted = Vault::load_or_create(&fixture.path(), "Prueba").unwrap();
        assert!(restarted.key == original.key);
        assert!(restarted.device_id == original.device_id);
        assert!(restarted.peer_name == updated.peer_name);
    }

    #[cfg(windows)]
    #[test]
    fn fallo_al_reemplazar_el_archivo_conserva_el_original() {
        let fixture = VaultFixture::new();
        Vault::load_or_create(&fixture.path(), "Prueba").unwrap();
        let original = std::fs::read(fixture.path()).unwrap();
        let permissions = std::fs::metadata(fixture.path()).unwrap().permissions();
        let mut readonly = permissions.clone();
        readonly.set_readonly(true);
        std::fs::set_permissions(fixture.path(), readonly).unwrap();
        let result = Vault::new("Otra identidad de prueba").save(&fixture.path());
        std::fs::set_permissions(fixture.path(), permissions).unwrap();
        assert!(result.is_err());
        assert!(std::fs::read(fixture.path()).unwrap() == original);
        assert_eq!(std::fs::read_dir(&fixture.0).unwrap().count(), 2);
    }

    /// Levanta un "PC" en un puerto local que atiende una conexión.
    fn serve_once(
        vault: Vault,
        docs: std::sync::Arc<Mutex<Store>>,
        pair: std::sync::Arc<Mutex<Option<PairCode>>>,
    ) -> (SocketAddr, std::thread::JoinHandle<Result<Served>>) {
        let l = TcpListener::bind("127.0.0.1:0").unwrap();
        let addr = l.local_addr().unwrap();
        let h = std::thread::spawn(move || {
            let (s, _) = l.accept().unwrap();
            serve_connection(s, &vault, &*docs, &pair, None)
        });
        (addr, h)
    }

    #[test]
    fn vincular_y_sincronizar() {
        let pc_vault = Vault::new("PC");
        let pc = std::sync::Arc::new(store());
        let n = pc.lock().unwrap().create_note(None, None).unwrap();
        pc.lock()
            .unwrap()
            .save_note(&NoteInput {
                id: n.id.clone(),
                section_id: None,
                text: "Desde el PC".into(),
                color: "yellow".into(),
                pinned: false,
                checklist: vec![],
                date: None,
                time: None,
                repeat: None,
                images: None,
            })
            .unwrap();
        let pair = std::sync::Arc::new(Mutex::new(Some(PairCode { code: "123456".into(), expires_ms: i64::MAX })));

        // Vinculación con el código correcto.
        let (addr, h) = serve_once(pc_vault.clone(), pc.clone(), pair.clone());
        let cel_vault = pair_as_client(addr, "123456", "Celular").unwrap();
        assert!(matches!(h.join().unwrap().unwrap(), Served::Paired { ref name } if name == "Celular"));
        assert_eq!(cel_vault.key, pc_vault.key);
        assert!(pair.lock().unwrap().is_none(), "el código se consume");

        // Sincronización en ambos sentidos.
        let cel = store();
        let c = cel.lock().unwrap().create_note(None, Some("blue")).unwrap();
        let (addr, h) = serve_once(pc_vault.clone(), pc.clone(), pair.clone());
        assert!(sync_as_client(addr, &cel_vault, &cel).unwrap());
        assert!(matches!(h.join().unwrap().unwrap(), Served::Synced { changed: true }));
        assert_eq!(cel.lock().unwrap().get_note(&n.id).unwrap().text, "Desde el PC");
        assert_eq!(pc.lock().unwrap().get_note(&c.id).unwrap().color, "blue");
    }

    #[test]
    fn nota_creada_en_celular_despues_de_sincronizar_llega_al_pc() {
        let vault = Vault::new("PC de prueba");
        let pc = std::sync::Arc::new(store());
        let phone = store();
        pc.lock().unwrap().create_note(None, None).unwrap();
        let pair = std::sync::Arc::new(Mutex::new(None));

        let (addr, server) = serve_once(vault.clone(), pc.clone(), pair.clone());
        assert!(sync_as_client(addr, &vault, &phone).unwrap());
        assert!(matches!(server.join().unwrap().unwrap(), Served::Synced { changed: false }));

        let section = phone.lock().unwrap().create_section("Prueba").unwrap();
        let note = phone.lock().unwrap().create_note(Some(&section.id), Some("green")).unwrap();
        phone.lock().unwrap().save_note(&NoteInput {
            id: note.id.clone(), section_id: Some(section.id.clone()),
            text: "Texto inventado para prueba".into(), color: "green".into(),
            pinned: false, checklist: vec![], date: None, time: None, repeat: None, images: None,
        }).unwrap();

        let (addr, server) = serve_once(vault.clone(), pc.clone(), pair.clone());
        // El celular solo envía cambios: su false no implica que el PC no los recibió.
        assert!(!sync_as_client(addr, &vault, &phone).unwrap());
        assert!(matches!(server.join().unwrap().unwrap(), Served::Synced { changed: true }));
        let received = pc.lock().unwrap().get_note(&note.id).unwrap();
        assert_eq!(received.section_id, Some(section.id));
        assert_eq!(received.color, "green");

        let (addr, server) = serve_once(vault.clone(), pc.clone(), pair);
        assert!(!sync_as_client(addr, &vault, &phone).unwrap());
        assert!(matches!(server.join().unwrap().unwrap(), Served::Synced { changed: false }));
    }

    #[test]
    fn las_imagenes_viajan_en_ambos_sentidos_y_por_tandas() {
        use crate::model::{ImageRef, IMAGES_PER_NOTE};
        let png = |n: usize| [b"\x89PNG\r\n\x1a\n".as_slice(), &n.to_le_bytes()].concat();
        let add = |s: &Mutex<Store>, from: usize, count: usize| {
            let s = s.lock().unwrap();
            let id = s.create_note(None, None).unwrap().id;
            let images: Vec<_> = (from..from + count)
                .map(|n| ImageRef { id: s.put_image(&png(n)).unwrap(), w: 1, h: 1 })
                .collect();
            s.save_note(&NoteInput {
                id, section_id: None, text: String::new(), color: "blue".into(), pinned: false, checklist: vec![],
                date: None, time: None, repeat: None, images: Some(images),
            }).unwrap();
        };
        assert!(IMAGES_PER_SESSION * 2 < IMAGES_PER_NOTE);
        let vault = Vault::new("PC de prueba");
        let pc = std::sync::Arc::new(store());
        let phone = store();
        add(&pc, 0, IMAGES_PER_SESSION + 3);
        add(&phone, 100, IMAGES_PER_SESSION + 1);
        let pair = std::sync::Arc::new(Mutex::new(None));

        let (addr, h) = serve_once(vault.clone(), pc.clone(), pair.clone());
        sync_as_client(addr, &vault, &phone).unwrap();
        h.join().unwrap().unwrap();
        let mut rounds = 0;
        loop {
            let (addr, h) = serve_once(vault.clone(), pc.clone(), pair.clone());
            let r = sync_images_as_client(addr, &vault, &phone).unwrap();
            h.join().unwrap().unwrap();
            rounds += 1;
            if !r.more { break; }
        }
        assert_eq!(rounds, 2);
        for s in [&*pc, &phone] {
            let (have, missing) = s.lock().unwrap().images_in_use().unwrap();
            assert_eq!((have.len(), missing.len()), (IMAGES_PER_SESSION * 2 + 4, 0));
        }

        // Sin la llave no se entrega nada.
        let (addr, h) = serve_once(vault, pc, pair);
        assert!(sync_images_as_client(addr, &Vault::new("Otro"), &phone).is_err());
        assert!(h.join().unwrap().is_err());
    }

    #[test]
    fn codigo_equivocado_no_entrega_la_llave() {
        let pc_vault = Vault::new("PC");
        let pair = std::sync::Arc::new(Mutex::new(Some(PairCode { code: "111111".into(), expires_ms: i64::MAX })));
        let (addr, h) = serve_once(pc_vault, std::sync::Arc::new(store()), pair.clone());
        assert!(matches!(pair_as_client(addr, "222222", "Intruso"), Err(SyncError::BadCode)));
        assert!(h.join().unwrap().is_err());
        assert!(pair.lock().unwrap().is_none(), "tras un intento fallido el código ya no sirve");
    }

    #[test]
    fn sin_la_llave_no_se_sincroniza() {
        let pc_vault = Vault::new("PC");
        let pc = std::sync::Arc::new(store());
        pc.lock().unwrap().create_note(None, None).unwrap();
        let (addr, h) = serve_once(pc_vault, pc, std::sync::Arc::new(Mutex::new(None)));
        let otro = Vault::new("Otro");
        let cel = store();
        assert!(sync_as_client(addr, &otro, &cel).is_err());
        assert!(matches!(h.join().unwrap(), Err(SyncError::Crypto)));
        assert!(cel.lock().unwrap().list_notes(&crate::model::Scope::All, "").unwrap().is_empty());
    }
}
