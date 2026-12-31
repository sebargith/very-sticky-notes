//! Servicio independiente de Activity y WebView, con la misma identidad que las notas.
use crate::sync::{self, Vault, files::Queue};
use jni::{
    JNIEnv,
    objects::{JObject, JString},
    sys::{jboolean, jint, jstring},
};
use std::{net::SocketAddr, path::PathBuf, sync::Mutex};

static PC: Mutex<Option<SocketAddr>> = Mutex::new(None);
static STATUS: Mutex<String> = Mutex::new(String::new());

/// El receptor de arranque no tiene el estado de Tauri. Usa la misma validación
/// que la sincronización y solo devuelve un booleano a Android.
#[unsafe(no_mangle)]
pub extern "system" fn Java_dev_sebargith_verystickynotes_TransferService_isPaired(
    mut env: JNIEnv,
    _class: jni::objects::JClass,
    base: JString,
) -> jboolean {
    let Ok(base) = env.get_string(&base) else {
        return 0;
    };
    let dir = PathBuf::from(String::from(base));
    matches!(Vault::load(&sync::vault_path(&dir)), Ok(Some(v)) if v.peer_name.is_some()) as jboolean
}

#[unsafe(no_mangle)]
pub extern "system" fn Java_dev_sebargith_verystickynotes_TransferService_status(
    env: JNIEnv,
    _this: JObject,
) -> jstring {
    let msg = std::mem::take(&mut *STATUS.lock().unwrap());
    env.new_string(msg)
        .map(|s| s.into_raw())
        .unwrap_or(std::ptr::null_mut())
}

#[unsafe(no_mangle)]
pub extern "system" fn Java_dev_sebargith_verystickynotes_TransferService_exchange(
    mut env: JNIEnv,
    _this: JObject,
    base: JString,
    source: JString,
    name: JString,
    mode: jint,
) -> jint {
    let mut string = |s: &JString| env.get_string(s).ok().map(String::from);
    let Some(dir) = string(&base).map(PathBuf::from) else {
        return -1;
    };
    let Ok(Some(v)) = Vault::load(&sync::vault_path(&dir)) else {
        return -2;
    };
    if v.peer_name.is_none() { return -2; }
    let root = dir.join("transfers");
    let q = Queue::new(root.clone(), root.join("in"), |msg| {
        let mut last = STATUS.lock().unwrap();
        if *last != "Nuevo mensaje en Envíos" { *last = msg.into(); }
    });
    if mode == 4 {
        let Some(text) = string(&source) else { return -1 };
        return if sync::files::inbox::send_android_share(&q, &v, text).is_ok() { 1 } else { -1 };
    }
    if mode == 3 {
        let (Some(text), Some(json)) = (string(&source), string(&name)) else { return -1 };
        return if crate::shared::android_send(&q, &v, text, &json).is_ok() { 1 } else { -1 };
    }
    if mode == 2 {
        let Some(path) = string(&source).map(PathBuf::from) else {
            return -1;
        };
        let Some(name) = string(&name) else { return -1 };
        return if path.parent() == Some(root.join("stage").as_path())
            && q.enqueue(&path, name, true, &v).is_ok()
        {
            1
        } else {
            -1
        };
    }
    let mut addr = PC.lock().unwrap();
    let Some(pc) = (*addr).or_else(sync::discover) else {
        return -3;
    };
    match sync::files::client(pc, &v, &q, mode == 1) {
        Ok(sent) => {
            *addr = Some(pc);
            sent as i32
        }
        Err(error) => {
            *addr = None;
            // Una versión antigua del PC cierra la sesión al recibir VSN1F.
            match error {
                sync::SyncError::Io(e) if matches!(e.kind(),
                    std::io::ErrorKind::UnexpectedEof | std::io::ErrorKind::ConnectionReset |
                    std::io::ErrorKind::BrokenPipe) => -4,
                _ => -1,
            }
        }
    }
}
