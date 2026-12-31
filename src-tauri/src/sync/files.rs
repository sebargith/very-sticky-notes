//! Sesiones de archivos independientes de las notas. El emisor conserva el trabajo
//! hasta recibir un acuse autenticado de escritura y verificación en el otro equipo.
use super::*;
use sha2::Digest;
pub(crate) mod inbox;
mod media;
use std::{
    fs::{self, File, OpenOptions},
    time::Instant,
};
pub(super) const MAGIC: &[u8] = b"VSN1F";
const BLOCK: usize = 512 * 1024;
const LABEL: &[u8] = b"vsn files v1";

#[derive(Serialize, Deserialize, Clone)]
struct Offer {
    id: String,
    name: String,
    size: u64,
    directory: bool,
    #[serde(default)]
    shared: bool,
}
#[derive(Serialize, Deserialize)]
struct Job {
    offer: Offer,
    source: PathBuf,
    staged: bool,
    binding: Vec<u8>,
    modified: Option<std::time::SystemTime>,
}

pub struct Queue {
    pub root: PathBuf,
    pub destination: Mutex<PathBuf>,
    pub report: Box<dyn Fn(&str) + Send + Sync>,
    open_media: Option<Box<dyn Fn(&tauri::Url) -> bool + Send + Sync>>,
    busy: Mutex<()>,
}

pub(crate) fn valid(name: &str) -> bool {
    name.split('/').all(|part| {
        let stem = part
            .split('.')
            .next()
            .unwrap_or("")
            .trim()
            .to_ascii_uppercase();
        !part.is_empty()
            && !part.ends_with([' ', '.'])
            && !part
                .chars()
                .any(|c| c.is_control() || r#"\:*?"<>|"#.contains(c))
            && !matches!(
                stem.as_str(),
                "CON" | "PRN" | "AUX" | "NUL" | "CONIN$" | "CONOUT$"
            )
            && !((stem.starts_with("COM") || stem.starts_with("LPT"))
                && stem.chars().count() == 4
                && stem.ends_with([
                    '0', '1', '2', '3', '4', '5', '6', '7', '8', '9', '¹', '²', '³',
                ]))
    })
}
fn binding(v: &Vault) -> Result<Vec<u8>> {
    Ok(session_keys(&v.key_bytes()?, b"", b"vsn queue binding v1")
        .0
        .to_vec())
}
fn link(path: &Path) -> Result<bool> {
    let m = fs::symlink_metadata(path)?;
    #[cfg(windows)]
    {
        use std::os::windows::fs::MetadataExt;
        if m.file_attributes() & 0x400 != 0 {
            return Ok(true);
        }
    }
    Ok(m.is_symlink())
}
fn write_new(path: &Path, data: &[u8]) -> Result<()> {
    let mut f = OpenOptions::new().create_new(true).write(true).open(path)?;
    f.write_all(data)?;
    f.sync_all()?;
    Ok(())
}
impl Queue {
    #[cfg(desktop)]
    pub(crate) fn is_idle(&self) -> bool {
        self.busy.try_lock().is_ok()
    }

    pub fn new(
        root: PathBuf,
        destination: PathBuf,
        report: impl Fn(&str) + Send + Sync + 'static,
    ) -> Self {
        Self {
            root,
            destination: destination.into(),
            report: Box::new(report),
            open_media: None,
            busy: Mutex::new(()),
        }
    }
    #[cfg(any(windows, test))]
    pub fn with_media_opener(
        mut self,
        open: impl Fn(&tauri::Url) -> bool + Send + Sync + 'static,
    ) -> Self {
        self.open_media = Some(Box::new(open));
        self
    }
    pub fn enqueue(&self, source: &Path, name: String, staged: bool, v: &Vault) -> Result<()> {
        if !valid(&name) || link(source)? {
            return Err(SyncError::Protocol);
        }
        let m = fs::metadata(source)?;
        if m.is_dir() {
            let mut empty = true;
            for entry in fs::read_dir(source)? {
                let entry = entry?;
                let child = entry
                    .file_name()
                    .into_string()
                    .map_err(|_| SyncError::Protocol)?;
                self.enqueue(&entry.path(), format!("{name}/{child}"), staged, v)?;
                empty = false;
            }
            if !empty {
                return Ok(());
            }
        } else if !m.is_file() {
            return Err(SyncError::Protocol);
        }
        self.queue_file(source, name, staged, v, crate::model::new_id(), false)
    }
    fn queue_file(
        &self,
        source: &Path,
        name: String,
        staged: bool,
        v: &Vault,
        id: String,
        shared: bool,
    ) -> Result<()> {
        let m = fs::metadata(source)?;
        let offer = Offer {
            id: id.clone(),
            name,
            size: if m.is_dir() { 0 } else { m.len() },
            directory: m.is_dir(),
            shared,
        };
        let job = Job {
            offer,
            source: source.into(),
            staged,
            binding: binding(v)?,
            modified: m.modified().ok(),
        };
        let out = self.root.join("out");
        fs::create_dir_all(&out)?;
        let tmp = out.join(format!("{id}.tmp"));
        write_new(&tmp, &json(&job)?)?;
        fs::rename(tmp, out.join(format!("{id}.job")))?;
        Ok(())
    }
    fn send_one(&self, ch: &mut Channel, v: &Vault, supports_inbox: bool) -> Result<bool> {
        let out = self.root.join("out");
        fs::create_dir_all(&out)?;
        let mut entries = fs::read_dir(&out)?.collect::<std::io::Result<Vec<_>>>()?;
        entries.sort_by_key(|e| e.file_name());
        let key = binding(v)?;
        for entry in entries {
            let path = entry.path();
            if !path.extension().is_some_and(|x| x == "job") {
                continue;
            }
            let Ok(job) = serde_json::from_slice::<Job>(&fs::read(&path)?) else {
                continue;
            };
            if job.binding != key || (job.offer.shared && !supports_inbox) {
                continue;
            }
            let offer = &job.offer;
            let Ok(mut file) = File::open(&job.source)
                .map(Some)
                .or_else(|e| if offer.directory { Ok(None) } else { Err(e) })
            else {
                (self.report)("Archivo de origen no disponible");
                continue;
            };
            if !offer.directory
                && (link(&job.source)?
                    || fs::metadata(&job.source)?.len() != offer.size
                    || fs::metadata(&job.source)?.modified().ok() != job.modified)
            {
                (self.report)("Cambió el archivo de origen");
                continue;
            }
            ch.send(&json(offer)?)?;
            let answer = ch.recv()?;
            if answer != b"done" {
                let offset =
                    u64::from_be_bytes(answer.try_into().map_err(|_| SyncError::Protocol)?);
                if offset > offer.size {
                    return Err(SyncError::Protocol);
                }
                let mut hash = Sha256::new();
                if !offer.directory {
                    let f = file.as_mut().ok_or(SyncError::Protocol)?;
                    let mut buf = vec![0; BLOCK];
                    let mut pos = 0;
                    let mut meter = Meter::new(offset);
                    while pos < offer.size {
                        let end = if pos < offset { offset } else { offer.size };
                        let n = (end - pos).min(BLOCK as u64) as usize;
                        f.read_exact(&mut buf[..n])?;
                        hash.update(&buf[..n]);
                        if pos >= offset {
                            ch.send(&buf[..n])?
                        }
                        pos += n as u64;
                        if pos > offset {
                            meter.tick(self, "Enviando", pos, offer.size)
                        }
                    }
                }
                if !offer.directory && fs::metadata(&job.source)?.modified().ok() != job.modified {
                    return Err(SyncError::Protocol);
                }
                ch.send(&hash.finalize())?;
                if ch.recv()? != b"done" {
                    return Err(SyncError::Protocol);
                }
            }
            drop(file);
            fs::remove_file(path)?;
            if job.staged {
                if offer.directory {
                    let _ = fs::remove_dir(job.source);
                } else {
                    let _ = fs::remove_file(job.source);
                }
            }
            (self.report)("Envío completado");
            return Ok(true);
        }
        ch.send(b"")?;
        Ok(false)
    }

    fn receive_one(&self, ch: &mut Channel, v: &Vault, supports_inbox: bool) -> Result<bool> {
        let bytes = ch.recv()?;
        if bytes.is_empty() {
            return Ok(false);
        }
        let o: Offer = serde_json::from_slice(&bytes).map_err(|_| SyncError::Protocol)?;
        if (if o.shared {
            !supports_inbox || o.directory || !o.name.is_empty()
        } else {
            !valid(&o.name)
        }) || uuid::Uuid::parse_str(&o.id)
            .map(|x| x.to_string())
            .ok()
            .as_ref()
            != Some(&o.id)
            || (o.directory && o.size != 0)
        {
            return Err(SyncError::Protocol);
        }
        let receipts = self.root.join("received");
        fs::create_dir_all(&receipts)?;
        let receipt = receipts.join(&o.id);
        if receipt.try_exists()? {
            ch.send(b"done")?;
            return Ok(true);
        }
        let base = if o.shared {
            self.root.join("shared")
        } else {
            self.destination.lock().unwrap().clone()
        };
        fs::create_dir_all(&base)?;
        let mut parent = base.clone();
        let mut parts = o.name.split('/').peekable();
        while let Some(part) = parts.next() {
            if parts.peek().is_none() && !o.directory {
                break;
            }
            parent.push(part);
            if !parent.try_exists()? {
                fs::create_dir(&parent)?
            }
            if link(&parent)? || !parent.is_dir() {
                return Err(SyncError::Protocol);
            }
        }
        let tmp = self.root.join(format!("{}.part", o.id));
        let mut f = OpenOptions::new()
            .create(true)
            .truncate(false)
            .read(true)
            .write(true)
            .open(&tmp)?;
        let mut pos = f.metadata()?.len();
        if pos > o.size {
            f.set_len(0)?;
            pos = 0
        }
        ch.send(&pos.to_be_bytes())?;
        let mut hash = Sha256::new();
        std::io::copy(&mut f, &mut hash)?;
        let mut meter = Meter::new(pos);
        while pos < o.size {
            let block = ch.recv()?;
            if block.is_empty() || block.len() > BLOCK || block.len() as u64 > o.size - pos {
                return Err(SyncError::Protocol);
            }
            f.write_all(&block)?;
            hash.update(&block);
            pos += block.len() as u64;
            meter.tick(self, "Recibiendo", pos, o.size);
        }
        if ch.recv()?.as_slice() != &hash.finalize()[..] {
            f.set_len(0)?;
            return Err(SyncError::Protocol);
        }
        f.sync_all()?;
        drop(f);
        let shared_text = if o.shared {
            inbox::receive(&base, &tmp, &o.id, v)?
        } else {
            if !o.directory {
                let target = base.join(&o.name);
                publish(&tmp, &target, &o.id)?;
            }
            None
        };
        write_new(&receipt, b"")?;
        let _ = fs::remove_file(tmp);
        // Solo el primer recibo abre el enlace. Perder el acuse no debe omitir
        // la apertura ni repetirla al reintentar la entrega.
        let ack = ch.send(b"done");
        let opened = self.open_media.as_ref().and_then(|open| {
            let url = media::from_share(shared_text.as_deref()?)?;
            Some(open(&url))
        });
        (self.report)(if opened == Some(false) {
            "No se pudo abrir el navegador. El enlace quedó guardado en Envíos."
        } else if o.shared {
            "Nuevo mensaje en Envíos"
        } else {
            "Recepción completada"
        });
        ack?;
        Ok(true)
    }
}

// Publica solo archivos completos. El temporal en destino también admite otras unidades.
#[cfg(target_os = "android")]
fn publish(tmp: &Path, target: &Path, _id: &str) -> Result<PathBuf> {
    // El buzón es privado y solo lo escribe el único trabajador del servicio.
    // SELinux no permite crear enlaces duros en todos los dispositivos.
    if target.try_exists()? {
        return Err(SyncError::Protocol);
    }
    fs::rename(tmp, target)?;
    Ok(target.into())
}

#[cfg(not(target_os = "android"))]
fn publish(tmp: &Path, target: &Path, id: &str) -> Result<PathBuf> {
    let stage = target.with_file_name(format!(".vsn-{id}-{}.partial", crate::model::new_id()));
    if fs::hard_link(tmp, &stage).is_err() {
        let mut out = OpenOptions::new()
            .create_new(true)
            .write(true)
            .open(&stage)?;
        if let Err(err) =
            std::io::copy(&mut File::open(tmp)?, &mut out).and_then(|_| out.sync_all())
        {
            drop(out);
            let _ = fs::remove_file(&stage);
            return Err(err.into());
        }
    }
    let stem = target.file_stem().unwrap().to_string_lossy();
    let ext = target
        .extension()
        .map(|e| format!(".{}", e.to_string_lossy()))
        .unwrap_or_default();
    for i in 0u64.. {
        let dest = if i == 0 {
            target.to_owned()
        } else {
            target.with_file_name(format!("{stem} ({i}){ext}"))
        };
        #[cfg(windows)]
        let result = {
            use std::os::windows::ffi::OsStrExt;
            unsafe extern "system" {
                fn MoveFileW(from: *const u16, to: *const u16) -> i32;
            }
            let wide = |p: &Path| p.as_os_str().encode_wide().chain([0]).collect::<Vec<_>>();
            if unsafe { MoveFileW(wide(&stage).as_ptr(), wide(&dest).as_ptr()) } != 0 {
                Ok(())
            } else {
                Err(std::io::Error::last_os_error())
            }
        };
        #[cfg(not(windows))]
        let result = fs::hard_link(&stage, &dest);
        match result {
            Ok(()) => {
                let _ = fs::remove_file(&stage);
                return Ok(dest);
            }
            Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists => continue,
            Err(e) => {
                let _ = fs::remove_file(stage);
                return Err(e.into());
            }
        }
    }
    unreachable!()
}

struct Meter {
    start: Instant,
    last: Instant,
    offset: u64,
}
impl Meter {
    fn new(offset: u64) -> Self {
        let now = Instant::now();
        Self {
            start: now,
            last: now,
            offset,
        }
    }
    fn tick(&mut self, q: &Queue, what: &str, pos: u64, total: u64) {
        if self.last.elapsed().as_millis() < 800 {
            return;
        }
        self.last = Instant::now();
        let speed = (pos - self.offset) as f64 / self.start.elapsed().as_secs_f64() / 1048576.;
        (q.report)(&format!(
            "{what} · {:.0}% · {speed:.1} MB/s",
            pos as f64 * 100. / total as f64
        ));
    }
}

pub fn client(addr: SocketAddr, v: &Vault, q: &Queue, upload: bool) -> Result<bool> {
    exchange_version(addr, v, q, upload, true)
}

fn exchange_version(
    addr: SocketAddr,
    v: &Vault,
    q: &Queue,
    upload: bool,
    inbox: bool,
) -> Result<bool> {
    let mut s = TcpStream::connect_timeout(&addr, Duration::from_secs(3))?;
    configure(&s)?;
    let a: [u8; 32] = rand::random();
    write_frame(&mut s, &[MAGIC, &a].concat())?;
    let b = read_frame(&mut s)?;
    if b.len() != 32 {
        return Err(SyncError::Protocol);
    }
    let (c, d) = session_keys(&v.key_bytes()?, &[&a[..], &b].concat(), LABEL);
    let mut ch = Channel::new(s, c, d, true);
    let mode = [upload as u8, 1];
    ch.send(if inbox { &mode } else { &mode[..1] })?;
    let ready = ch.recv()?;
    if inbox && ready == b"ready" {
        // Un PC anterior solo entiende [dirección] y cierra tras el saludo.
        drop(ch);
        return exchange_version(addr, v, q, upload, false);
    }
    if (inbox && ready != b"ready-inbox") || (!inbox && ready != b"ready") {
        return Err(SyncError::Protocol);
    }
    if upload {
        q.send_one(&mut ch, v, inbox)
    } else {
        q.receive_one(&mut ch, v, inbox)
    }
}
pub(super) fn serve(mut s: TcpStream, first: &[u8], v: &Vault, q: &Queue) -> Result<()> {
    let a = &first[MAGIC.len()..];
    if a.len() != 32 {
        return Err(SyncError::Protocol);
    }
    let b: [u8; 32] = rand::random();
    write_frame(&mut s, &b)?;
    let (c, d) = session_keys(&v.key_bytes()?, &[a, &b[..]].concat(), LABEL);
    let mut ch = Channel::new(s, c, d, false);
    let mode = ch.recv()?;
    let _guard = q.busy.try_lock().map_err(|_| SyncError::Protocol)?;
    let inbox = matches!(mode.as_slice(), [0 | 1, 1]);
    ch.send(if inbox { b"ready-inbox" } else { b"ready" })?;
    let result = match mode.as_slice() {
        [1] | [1, 1] => q.receive_one(&mut ch, v, inbox),
        [0] | [0, 1] => q.send_one(&mut ch, v, inbox),
        _ => return Err(SyncError::Protocol),
    };
    if result.is_err() {
        (q.report)("Transferencia interrumpida · se reintentará")
    }
    result.map(|_| ())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::{net::TcpListener, sync::Arc};

    fn pair() -> (Arc<Queue>, Arc<Queue>, Vault) {
        let make = || {
            let root = std::env::temp_dir().join(crate::model::new_id());
            fs::create_dir_all(&root).unwrap();
            Arc::new(Queue::new(root.clone(), root.join("in"), |_| {}))
        };
        (make(), make(), Vault::new("prueba"))
    }
    fn exchange(
        pc: Arc<Queue>,
        phone: &Queue,
        v: &Vault,
        upload: bool,
        wrong: bool,
    ) -> Result<bool> {
        let l = TcpListener::bind("127.0.0.1:0")?;
        let addr = l.local_addr()?;
        let server = if wrong { Vault::new("otra") } else { v.clone() };
        let h = std::thread::spawn(move || {
            let (mut s, _) = l.accept().unwrap();
            let first = read_frame(&mut s).unwrap();
            serve(s, &first, &server, &pc)
        });
        let res = client(addr, v, phone, upload);
        let server = h.join().unwrap();
        if res.is_ok() {
            server.unwrap()
        }
        res
    }
    #[test]
    fn ambos_sentidos_reanudacion_colisiones_y_carpetas() {
        for upload in [true, false] {
            let (pc, phone, v) = pair();
            let (src, dst) = if upload { (&phone, &pc) } else { (&pc, &phone) };
            let data = (0..BLOCK * 3 + 37)
                .map(|i| (i % 239) as u8)
                .collect::<Vec<_>>();
            let path = src.root.join("a");
            fs::write(&path, &data).unwrap();
            src.enqueue(&path, "fotos/ñ.bin".into(), false, &v).unwrap();
            let job = fs::read_dir(src.root.join("out"))
                .unwrap()
                .next()
                .unwrap()
                .unwrap()
                .path();
            let partial = dst
                .root
                .join(job.with_extension("part").file_name().unwrap());
            fs::write(&partial, &data[..BLOCK + 23]).unwrap();
            let dir = dst.root.join("in/fotos");
            fs::create_dir_all(&dir).unwrap();
            fs::write(dir.join("ñ.bin"), b"antes").unwrap();
            assert!(exchange(pc.clone(), &phone, &v, upload, true).is_err());
            assert!(job.exists());
            assert!(exchange(pc.clone(), &phone, &v, upload, false).unwrap());
            assert_eq!(fs::read(dir.join("ñ.bin")).unwrap(), b"antes");
            assert!(fs::read(dir.join("ñ (1).bin")).unwrap() == data);
            assert!(!job.exists());
            assert!(!exchange(pc.clone(), &phone, &v, upload, false).unwrap());
            fs::remove_dir_all(&pc.root).unwrap();
            fs::remove_dir_all(&phone.root).unwrap();
        }
    }
    #[test]
    fn la_imagen_compartida_sobrevive_al_cierre_de_un_pc_sin_soporte() {
        let (pc, phone, v) = pair();
        let source = phone.root.join("imagen");
        let bytes = include_bytes!("../../icons/icon.png");
        fs::write(&source, bytes).unwrap();
        phone
            .enqueue(&source, "imagen.png".into(), true, &v)
            .unwrap();

        // Un PC anterior a las transferencias cierra la conexión al leer VSN1F.
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let addr = listener.local_addr().unwrap();
        let old = std::thread::spawn(move || {
            let (mut stream, _) = listener.accept().unwrap();
            assert!(read_frame(&mut stream).unwrap().starts_with(MAGIC));
        });
        assert!(client(addr, &v, &phone, true).is_err());
        old.join().unwrap();
        assert!(source.is_file());

        // El servicio reanuda desde disco sin pedir el URI de Compartir otra vez.
        let resumed = Queue::new(phone.root.clone(), phone.root.join("in"), |_| {});
        assert!(exchange(pc.clone(), &resumed, &v, true, false).unwrap());
        assert!(fs::read(pc.root.join("in/imagen.png")).unwrap() == bytes);
        assert!(!source.exists());
        assert!(!exchange(pc.clone(), &resumed, &v, true, false).unwrap());
        fs::remove_dir_all(&pc.root).unwrap();
        fs::remove_dir_all(&phone.root).unwrap();
    }

    #[test]
    fn contenido_parcial_corrupto_se_descarta_y_reintenta() {
        let (pc, phone, v) = pair();
        let path = pc.root.join("a");
        fs::write(&path, b"contenido de prueba").unwrap();
        pc.enqueue(&path, "b".into(), false, &v).unwrap();
        let job = fs::read_dir(pc.root.join("out"))
            .unwrap()
            .next()
            .unwrap()
            .unwrap()
            .path();
        let partial = phone
            .root
            .join(job.with_extension("part").file_name().unwrap());
        fs::write(&partial, b"xyz").unwrap();
        assert!(exchange(pc.clone(), &phone, &v, false, false).is_err());
        assert!(!phone.root.join("in/b").exists());
        assert!(exchange(pc.clone(), &phone, &v, false, false).unwrap());
        assert_eq!(
            fs::read(phone.root.join("in/b")).unwrap(),
            b"contenido de prueba"
        );
        fs::remove_dir_all(&pc.root).unwrap();
        fs::remove_dir_all(&phone.root).unwrap();
    }
    #[test]
    fn solo_compartir_desde_android_abre_multimedia_una_vez_tras_entregar() {
        let (pc, phone, mut v) = pair();
        v.peer_name = Some("pareja".into());
        let opened = Arc::new(Mutex::new(Vec::new()));
        let capture = opened.clone();
        let pc = Arc::new(Arc::into_inner(pc).unwrap().with_media_opener(move |url| {
            capture.lock().unwrap().push(url.to_string());
            true
        }));
        let url = "https://www.instagram.com/reel/Prueba123/?igsh=ejemplo";
        let text = format!("Título inventado\n{url}");
        inbox::send_android_share(&phone, &v, text.clone()).unwrap();
        let id = inbox::list(&phone.root, &v).unwrap().remove(0).id;
        let job = phone.root.join(format!("out/{id}.job"));
        let queued = fs::read(&job).unwrap();
        assert!(!queued.windows(url.len()).any(|s| s == url.as_bytes()));
        assert!(exchange(pc.clone(), &phone, &v, true, true).is_err());
        assert!(opened.lock().unwrap().is_empty());
        assert!(exchange(pc.clone(), &phone, &v, true, false).unwrap());
        assert_eq!(inbox::list(&pc.root, &v).unwrap()[0].message.text, text);
        assert_eq!(*opened.lock().unwrap(), [url]);

        // El emisor reintenta el mismo trabajo como si hubiera perdido el acuse.
        fs::write(job, queued).unwrap();
        assert!(exchange(pc.clone(), &phone, &v, true, false).unwrap());
        assert_eq!(inbox::list(&pc.root, &v).unwrap().len(), 1);
        // Mensaje normal con el mismo enlace (también ejercita la cabecera antigua).
        inbox::send(&phone, &v, text, &[]).unwrap();
        assert!(exchange(pc.clone(), &phone, &v, true, false).unwrap());
        inbox::send_android_share(&phone, &v, "https://localhost/video.mp4".into()).unwrap();
        assert!(exchange(pc.clone(), &phone, &v, true, false).unwrap());
        assert_eq!(inbox::list(&pc.root, &v).unwrap().len(), 3);
        assert_eq!(*opened.lock().unwrap(), [url]);
        fs::remove_dir_all(&phone.root).unwrap();
        fs::remove_dir_all(&pc.root).unwrap();
    }

    #[test]
    fn envios_privados_funcionan_en_ambos_sentidos_con_y_sin_adjuntos() {
        use inbox::{Bundle, Source};
        for upload in [true, false] {
            let (pc, phone, mut v) = pair();
            v.peer_name = Some("pareja".into());
            let (src, dst) = if upload { (&phone, &pc) } else { (&pc, &phone) };
            let text = "  fragmento ficticio ñ\n😀\t<&>  ";
            let stage = src.root.join("stage");
            fs::create_dir(&stage).unwrap();
            let img = include_bytes!("../../icons/icon.png");
            let data = vec![123; BLOCK * 2 + 7];
            let cases = [
                ("imagen con ñ.png", img.as_slice()),
                ("vacío.dat", &[]),
                ("otro.bin", data.as_slice()),
            ];
            let mut files = Vec::new();
            for (name, bytes) in cases {
                let path = stage.join(crate::model::new_id());
                fs::write(&path, bytes).unwrap();
                files.push(serde_json::json!({"path":path,"name":name}));
            }
            crate::shared::android_send(
                src,
                &v,
                text.into(),
                &serde_json::to_string(&files).unwrap(),
            )
            .unwrap();
            assert!(fs::read_dir(&stage).unwrap().next().is_none());
            let sent = inbox::list(&src.root, &v).unwrap().remove(0);
            assert!(sent.sent && sent.pending);
            let id = sent.id;
            assert!(inbox::delete(&src.root, &id, &v).is_err());
            let packet = fs::read(src.root.join(format!("shared/{id}.sent"))).unwrap();
            for needle in [b"fragmento ficticio".as_slice(), b"otro.bin", &img[..32]] {
                assert!(!packet.windows(needle.len()).any(|w| w == needle));
            }
            fs::write(dst.root.join(format!("{id}.part")), &packet[..BLOCK + 19]).unwrap();
            assert!(exchange(pc.clone(), &phone, &v, upload, true).is_err());
            assert!(inbox::list(&dst.root, &v).unwrap().is_empty());
            assert!(exchange(pc.clone(), &phone, &v, upload, false).unwrap());
            assert!(!dst.root.join("in").exists());
            assert!(!inbox::list(&src.root, &v).unwrap()[0].pending);
            let received = inbox::list(&dst.root, &v).unwrap().remove(0);
            assert!(!received.sent && !received.pending);
            assert!(received.message.text == text && received.id == id);
            assert!(
                inbox::list(&dst.root, &Vault::new("distinto"))
                    .unwrap()
                    .is_empty()
            );
            let mut bundle = Bundle::open(&dst.root, &id, &v).unwrap();
            for (index, (name, bytes)) in cases.into_iter().enumerate().rev() {
                let mut out = vec![];
                bundle.extract(index, &mut out).unwrap();
                assert!(out == bytes && bundle.message.files[index].name == name);
            }
            assert!(bundle.extract(3, &mut vec![]).is_err());
            let path = bundle.save(dst, 2).unwrap();
            assert!(fs::read(&path).unwrap() == data);
            assert_ne!(bundle.save(dst, 2).unwrap(), path);
            drop(bundle);
            let mut damaged = packet;
            *damaged.last_mut().unwrap() ^= 1;
            fs::write(dst.root.join(format!("shared/{id}.received")), damaged).unwrap();
            assert!(
                Bundle::open(&dst.root, &id, &v)
                    .unwrap()
                    .extract(2, &mut vec![])
                    .is_err()
            );
            inbox::delete(&dst.root, &id, &v).unwrap();
            assert!(inbox::list(&dst.root, &v).unwrap().is_empty());
            assert_eq!(inbox::list(&src.root, &v).unwrap().len(), 1);
            assert!(inbox::send(src, &v, " ".into(), &[]).is_err());
            assert!(
                inbox::send(
                    src,
                    &v,
                    text.into(),
                    &[Source {
                        path,
                        name: "../otro.bin".into()
                    }]
                )
                .is_err()
            );
            assert!(inbox::delete(&src.root, "../id", &v).is_err());
            inbox::send(src, &v, text.into(), &[]).unwrap();
            assert!(exchange(pc.clone(), &phone, &v, upload, false).unwrap());
            assert!(inbox::list(&dst.root, &v).unwrap()[0].message.text == text);
            assert!(!exchange(pc.clone(), &phone, &v, upload, false).unwrap());
            fs::remove_dir_all(&pc.root).unwrap();
            fs::remove_dir_all(&phone.root).unwrap();
        }
    }
    #[test]
    fn cliente_anterior_solo_recibe_archivos_ordinarios() {
        let (pc, phone, mut v) = pair();
        v.peer_name = Some("pareja".into());
        inbox::send(&pc, &v, "texto de prueba".into(), &[]).unwrap();
        let path = pc.root.join("original");
        fs::write(&path, b"datos").unwrap();
        pc.enqueue(&path, "ejemplo.bin".into(), false, &v).unwrap();
        let l = TcpListener::bind("127.0.0.1:0").unwrap();
        let addr = l.local_addr().unwrap();
        let server = v.clone();
        let q = pc.clone();
        let h = std::thread::spawn(move || {
            let (mut s, _) = l.accept().unwrap();
            let first = read_frame(&mut s).unwrap();
            serve(s, &first, &server, &q).unwrap();
        });
        assert!(exchange_version(addr, &v, &phone, false, false).unwrap());
        h.join().unwrap();
        assert!(phone.root.join("in/ejemplo.bin").is_file());
        assert!(inbox::list(&pc.root, &v).unwrap()[0].pending);
        assert!(inbox::list(&phone.root, &v).unwrap().is_empty());
        fs::remove_dir_all(&pc.root).unwrap();
        fs::remove_dir_all(&phone.root).unwrap();
    }
    #[test]
    fn rutas_no_confiables() {
        for name in [
            "../a",
            "x/../../z",
            r"C:\x",
            "/abc",
            "a/b:stream",
            "CON.txt",
            "a/.. ",
            "a//b",
        ] {
            assert!(!valid(name))
        }
    }
}
