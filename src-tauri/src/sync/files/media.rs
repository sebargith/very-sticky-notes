//! La decisión se toma en el receptor y sin consultar la red. El texto original
//! permanece en Envíos incluso si no reconocemos la plataforma o falla Windows.
use tauri::Url;

pub(super) fn from_share(text: &str) -> Option<Url> {
    // Un único enlace, solo o acompañado del título que adjuntan algunas apps.
    // No seguir redirecciones, descargar vistas previas ni interpretar HTML.
    if text.matches("://").count() != 1 {
        return None;
    }
    let token = text.split_whitespace().find_map(|word| {
        let word = word.trim_start_matches(['(', '[', '<', '"', '\'', '«', '“']);
        word.get(..8)?
            .eq_ignore_ascii_case("https://")
            .then_some(word)
    })?;
    let raw = token.trim_end_matches(['.', ',', ')', ']', '>', '"', '\'', '»', '”']);
    let authority = raw[8..].split(['/', '?', '#']).next()?;
    if raw.contains(['\\', '"', '<', '>'])
        || raw.chars().any(char::is_control)
        || authority.is_empty()
        || authority.contains(['@', '%'])
    {
        return None;
    }
    let url = Url::parse(raw).ok()?;
    if url.scheme() != "https"
        || !url.username().is_empty()
        || url.password().is_some()
        || url.port().is_some()
    {
        return None;
    }
    // domain() excluye IP literales, incluidas las formas numéricas y IPv6.
    let host = url.domain()?;
    let host = host.strip_prefix("www.").unwrap_or(host);
    let path = url.path().trim_matches('/');
    if path.is_empty() {
        return None;
    }
    let parts: Vec<_> = path.split('/').collect();
    let id = |s: &str| {
        !s.is_empty()
            && s.bytes()
                .all(|c| c.is_ascii_alphanumeric() || matches!(c, b'_' | b'-'))
    };
    let media = match host {
        "instagram.com" | "m.instagram.com" | "instagr.am" => match parts.as_slice() {
            ["reel" | "reels" | "p" | "tv" | "share", code]
            | ["share", "reel" | "p" | "r", code]
            | [_, "reel" | "p", code]
            | ["stories", _, code] => id(code),
            _ => false,
        },
        "youtube.com" | "m.youtube.com" | "music.youtube.com" => match parts.as_slice() {
            ["watch"] => url.query_pairs().any(|(k, v)| k == "v" && id(&v)),
            ["shorts" | "live" | "clip" | "embed", code] => id(code),
            _ => false,
        },
        "youtu.be" | "vm.tiktok.com" | "vt.tiktok.com" | "fb.watch" | "clips.twitch.tv"
        | "streamable.com" | "dai.ly" | "spotify.link" | "on.soundcloud.com" => id(path),
        "tiktok.com" | "m.tiktok.com" => matches!(parts.as_slice(),
            [_, "video" | "photo", code] | ["t", code] if id(code)),
        "facebook.com" | "m.facebook.com" => {
            matches!(parts.as_slice(),
            ["reel" | "videos", code] | ["share", "r" | "v" | "p", code] | [_, "videos", code] if id(code))
                || (path == "watch" && url.query_pairs().any(|(k, v)| k == "v" && id(&v)))
        }
        "x.com" | "twitter.com" => matches!(parts.as_slice(), [_, "status", code, ..] if id(code)),
        "vimeo.com" | "player.vimeo.com" => {
            matches!(parts.as_slice(), [code] | ["video", code] if code.parse::<u64>().is_ok())
        }
        "twitch.tv" => matches!(parts.as_slice(), ["videos", code] | [_, "clip", code] if id(code)),
        "open.spotify.com" => matches!(parts.as_slice(),
            ["track" | "album" | "playlist" | "episode" | "show", code]
            | [_, "track" | "album" | "playlist" | "episode" | "show", code] if id(code)),
        "soundcloud.com" | "m.soundcloud.com" => {
            matches!(parts.as_slice(), [artist, track] if id(artist) && id(track))
        }
        _ => direct_media(host, path),
    };
    media.then_some(url)
}

fn direct_media(host: &str, path: &str) -> bool {
    let Some((_, suffix)) = host.rsplit_once('.') else {
        return false;
    };
    if suffix.len() < 2
        || !suffix.bytes().all(|b| b.is_ascii_alphabetic())
        || matches!(
            suffix,
            "localhost" | "local" | "internal" | "lan" | "home" | "arpa" | "onion"
        )
    {
        return false;
    }
    let Some((_, ext)) = path.rsplit_once('.') else {
        return false;
    };
    matches!(
        ext.to_ascii_lowercase().as_str(),
        "mp4"
            | "webm"
            | "mov"
            | "m4v"
            | "mp3"
            | "m4a"
            | "ogg"
            | "opus"
            | "wav"
            | "flac"
            | "jpg"
            | "jpeg"
            | "png"
            | "webp"
            | "avif"
            | "gif"
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reconoce_multimedia_con_titulos_sin_alterar_los_parametros() {
        for url in [
            "https://www.instagram.com/reel/Prueba_-1/?igsh=abc",
            "https://instagram.com/share/reel/123/",
            "https://www.instagram.com/p/Prueba/",
            "https://youtu.be/Ejemplo?t=42",
            "https://m.youtube.com/watch?v=Prueba&t=3",
            "https://www.youtube.com/shorts/Prueba",
            "https://vm.tiktok.com/Prueba/",
            "https://www.tiktok.com/@equipo/video/123",
            "https://www.facebook.com/share/r/Prueba/",
            "https://x.com/ejemplo/status/123/video/1",
            "https://open.spotify.com/intl-es/track/Prueba",
            "https://cdn.example.org/foto.JPG?ancho=900",
            "https://cdn.example.org/musica.mp3",
            "https://cdn.example.org/video.mp4#t=12",
        ] {
            let msg = format!("Mira esto 🎬\n<{url}>.");
            assert_eq!(from_share(&msg).unwrap().as_str(), url);
        }
    }

    #[test]
    fn no_ejecuta_texto_rutas_esquemas_ajenos_ni_enlaces_ambiguos() {
        for text in [
            "Texto de prueba",
            "file:///c:/archivo.mp4",
            "javascript:alert(1)",
            "intent://instagram.com/reel/a",
            "http://instagram.com/reel/123/",
            "https://www.instagram.com.ejemplo.org/reel/123",
            "https://instagram.com@ejemplo.org/reel/123",
            "https://foo@instagram.com/reel/prueba",
            "https://instagram.com:9090/reel/a",
            "https://instagram.com/perfil",
            "https://instagram.com/reel/",
            "https://youtube.com/redirect?q=foo",
            "https://youtu.be/uno y https://youtu.be/dos",
            "https://youtu.be/uno\nhttp://test",
            "https://localhost/pista.mp3",
            "https://127.1/v.mp4",
            "https://[::1]/v.mp4",
            "https://equipo.local/video.mp4",
            "https://ejemplo.org/archivo.exe",
            "https://ejemplo.org/archivo.jpg.cmd",
            "https://notas.example.org/entradas",
            "https://youtu.be/uno\\otro",
            "https://youtu.be/uno\0",
        ] {
            assert!(from_share(text).is_none());
        }
    }
}
