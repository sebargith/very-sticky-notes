//! Un mensaje completo es un trabajo reanudable. La cola y las notificaciones
//! solo conocen un UUID. El texto, los nombres y cada adjunto permanecen cifrados.
use super::*;
use chacha20poly1305::aead::stream::{NewStream, StreamBE32, StreamPrimitive};
use std::io::{Seek, SeekFrom};

type Stream = StreamBE32<XChaCha20Poly1305>;
const TAG: u64 = 16;
const NONCE: usize = 19;
const MAX_HEADER: u64 = 32 * 1024 * 1024;

#[derive(Deserialize, Serialize)]
pub struct Attachment {
    pub name: String,
    pub size: u64,
}

#[derive(Deserialize, Serialize)]
pub struct Message {
    pub text: String,
    pub created: i64,
    pub files: Vec<Attachment>,
    // Solo en la cabecera autenticada, jamás en el nombre ni la cola.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    android_share: bool,
}

#[derive(Serialize)]
pub struct Entry {
    pub id: String,
    pub sent: bool,
    pub pending: bool,
    #[serde(flatten)]
    pub message: Message,
}

#[derive(Deserialize)]
pub struct Source {
    pub path: PathBuf,
    pub name: String,
}

pub fn check_id(id: &str) -> Result<()> {
    if uuid::Uuid::parse_str(id).is_ok_and(|u| u.to_string() == id) {
        Ok(())
    } else {
        Err(SyncError::Protocol)
    }
}

fn stream(v: &Vault, id: &str, nonce: &[u8; NONCE]) -> Result<Stream> {
    let key = session_keys(&v.key_bytes()?, id.as_bytes(), b"vsn inbox v1").0;
    Ok(Stream::new((&key).into(), nonce.into()))
}

fn blocks(size: u64) -> u64 {
    size.div_ceil(BLOCK as u64)
}

fn valid_file(name: &str) -> bool {
    valid(name) && !name.contains('/')
}

impl Message {
    // El bloque 0 contiene los metadatos. Cada archivo empieza en un bloque nuevo.
    fn layout(&self, count: usize) -> Result<(u64, u32)> {
        let mut offset = 0u64;
        let mut index = 1u64;
        for a in self.files.iter().take(count) {
            if !valid_file(&a.name) {
                return Err(SyncError::Protocol);
            }
            let n = blocks(a.size);
            index = index.checked_add(n).ok_or(SyncError::Protocol)?;
            offset = offset
                .checked_add(a.size)
                .and_then(|p| p.checked_add(n * TAG))
                .ok_or(SyncError::Protocol)?;
        }
        Ok((offset, index.try_into().map_err(|_| SyncError::Protocol)?))
    }
}

pub fn send(q: &Queue, v: &Vault, text: String, sources: &[Source]) -> Result<()> {
    send_bundle(q, v, text, sources, false)
}

#[cfg(any(target_os = "android", test))]
pub fn send_android_share(q: &Queue, v: &Vault, text: String) -> Result<()> {
    send_bundle(q, v, text, &[], true)
}

fn send_bundle(
    q: &Queue,
    v: &Vault,
    text: String,
    sources: &[Source],
    android_share: bool,
) -> Result<()> {
    if v.peer_name.is_none() || (sources.is_empty() && text.trim().is_empty()) {
        return Err(SyncError::Protocol);
    }
    let mut files = Vec::new();
    for src in sources {
        let m = fs::metadata(&src.path)?;
        if !m.is_file() || link(&src.path)? {
            return Err(SyncError::Protocol);
        }
        files.push(Attachment {
            name: src.name.clone(),
            size: m.len(),
        });
    }
    let msg = Message {
        text,
        created: crate::model::now_ms(),
        files,
        android_share,
    };
    let (_, end) = msg.layout(msg.files.len())?;
    let id = crate::model::new_id();
    let folder = q.root.join("shared");
    fs::create_dir_all(&folder)?;
    let tmp = folder.join(format!("{id}.tmp"));
    let target = folder.join(format!("{id}.sent"));
    let nonce = rand::random::<[u8; NONCE]>();
    let cipher = stream(v, &id, &nonce)?;
    let meta = json(&msg)?;
    if meta.len() as u64 + TAG > MAX_HEADER {
        return Err(SyncError::Protocol);
    }
    let header = cipher
        .encrypt(0, end == 1, meta.as_slice())
        .map_err(|_| SyncError::Crypto)?;
    let result = (|| -> Result<()> {
        let mut out = File::create_new(&tmp)?;
        out.write_all(&nonce)?;
        out.write_all(&(header.len() as u32).to_be_bytes())?;
        out.write_all(&header)?;
        let mut i = 1;
        for (source, a) in sources.iter().zip(&msg.files) {
            let mut src = File::open(&source.path)?;
            let mut left = a.size;
            while left > 0 {
                let n = left.min(BLOCK as u64) as usize;
                let mut buf = vec![0; n];
                src.read_exact(&mut buf)?;
                cipher
                    .encrypt_in_place(i, i + 1 == end, b"", &mut buf)
                    .map_err(|_| SyncError::Crypto)?;
                out.write_all(&buf)?;
                i += 1;
                left -= n as u64;
            }
            if src.metadata()?.len() != a.size {
                return Err(SyncError::Protocol);
            }
        }
        out.sync_all()?;
        drop(out);
        fs::rename(&tmp, &target)?;
        if let Err(e) = q.queue_file(&target, String::new(), false, v, id, true) {
            let _ = fs::remove_file(&target);
            return Err(e);
        }
        Ok(())
    })();
    if result.is_err() {
        let _ = fs::remove_file(tmp);
    }
    result
}

pub struct Bundle {
    file: File,
    cipher: Stream,
    pub message: Message,
    start: u64,
    end: u32,
}

impl Bundle {
    fn read(path: &Path, id: &str, v: &Vault) -> Result<Self> {
        let mut file = File::open(path)?;
        let len = file.metadata()?.len();
        let mut nonce = [0; NONCE];
        let mut size = [0; 4];
        file.read_exact(&mut nonce)?;
        file.read_exact(&mut size)?;
        let n = u32::from_be_bytes(size) as u64;
        let start = NONCE as u64 + 4 + n;
        if n > MAX_HEADER || start > len {
            return Err(SyncError::Protocol);
        }
        let mut bytes = vec![0; n as usize];
        file.read_exact(&mut bytes)?;
        let cipher = stream(v, id, &nonce)?;
        cipher
            .decrypt_in_place(0, start == len, b"", &mut bytes)
            .map_err(|_| SyncError::Crypto)?;
        let message: Message = serde_json::from_slice(&bytes).map_err(|_| SyncError::Protocol)?;
        let (extra, end) = message.layout(message.files.len())?;
        if extra != len - start || (message.text.trim().is_empty() && message.files.is_empty()) {
            return Err(SyncError::Protocol);
        }
        Ok(Self {
            file,
            cipher,
            message,
            start,
            end,
        })
    }

    pub fn open(root: &Path, id: &str, v: &Vault) -> Result<Self> {
        let (path, _) = locate(root, id)?;
        Self::read(&path, id, v)
    }

    pub fn extract(&mut self, index: usize, out: &mut impl Write) -> Result<()> {
        let mut left = self
            .message
            .files
            .get(index)
            .ok_or(SyncError::Protocol)?
            .size;
        let (offset, mut i) = self.message.layout(index)?;
        self.file.seek(SeekFrom::Start(self.start + offset))?;
        while left > 0 {
            let n = left.min(BLOCK as u64);
            let mut buf = vec![0; (n + TAG) as usize];
            self.file.read_exact(&mut buf)?;
            self.cipher
                .decrypt_in_place(i, i + 1 == self.end, b"", &mut buf)
                .map_err(|_| SyncError::Crypto)?;
            out.write_all(&buf)?;
            i += 1;
            left -= n;
        }
        Ok(())
    }

    pub fn save(&mut self, q: &Queue, index: usize) -> Result<PathBuf> {
        let name = self
            .message
            .files
            .get(index)
            .ok_or(SyncError::Protocol)?
            .name
            .clone();
        let id = crate::model::new_id();
        let tmp = q.root.join(format!("{id}.export"));
        let result = (|| -> Result<PathBuf> {
            let mut out = File::create_new(&tmp)?;
            self.extract(index, &mut out)?;
            out.sync_all()?;
            drop(out);
            let base = q.destination.lock().unwrap();
            fs::create_dir_all(&*base)?;
            publish(&tmp, &base.join(name), &id)
        })();
        let _ = fs::remove_file(tmp);
        result
    }
}

fn locate(root: &Path, id: &str) -> Result<(PathBuf, bool)> {
    check_id(id)?;
    let sent = root.join(format!("shared/{id}.sent"));
    if sent.try_exists()? {
        Ok((sent, true))
    } else {
        Ok((root.join(format!("shared/{id}.received")), false))
    }
}

fn pending(root: &Path, id: &str) -> bool {
    root.join(format!("out/{id}.job"))
        .try_exists()
        .unwrap_or(true)
}

pub fn list(root: &Path, v: &Vault) -> Result<Vec<Entry>> {
    let mut entries = Vec::new();
    let dir = root.join("shared");
    if !dir.try_exists()? {
        return Ok(entries);
    }
    for f in fs::read_dir(&dir)? {
        let path = f?.path();
        let sent = match path.extension().and_then(|s| s.to_str()) {
            Some("sent") => true,
            Some("received") => false,
            _ => continue,
        };
        let Some(id) = path.file_stem().and_then(|s| s.to_str()) else {
            continue;
        };
        if check_id(id).is_err() {
            continue;
        }
        // Cambiar de pareja no vuelve a enviar ni muestra mensajes de la anterior.
        let Ok(bundle) = Bundle::read(&path, id, v) else {
            continue;
        };
        entries.push(Entry {
            id: id.into(),
            sent,
            pending: sent && pending(root, id),
            message: bundle.message,
        });
    }
    entries.sort_unstable_by(|a, b| {
        b.message
            .created
            .cmp(&a.message.created)
            .then(b.id.cmp(&a.id))
    });
    Ok(entries)
}

pub fn delete(root: &Path, id: &str, v: &Vault) -> Result<()> {
    let (path, sent) = locate(root, id)?;
    if sent && pending(root, id) {
        return Err(SyncError::Protocol);
    }
    Bundle::read(&path, id, v)?;
    fs::remove_file(path)?;
    Ok(())
}

pub(super) fn receive(dir: &Path, tmp: &Path, id: &str, v: &Vault) -> Result<Option<String>> {
    let target = dir.join(format!("{id}.received"));
    // El SHA-256 del paquete entero ya se verificó antes de publicar.
    let msg = Bundle::read(tmp, id, v)?.message;
    if target.try_exists()? {
        return Ok(None);
    }
    fs::rename(tmp, target)?;
    Ok((msg.android_share && msg.files.is_empty()).then_some(msg.text))
}
