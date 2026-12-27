//! Módulo de vídeo (libmpv). Isolado: para remover, apague esta pasta e as linhas
//! `video::` em `lib.rs` e `commands/files.rs`.
//!
//! Só existe no Windows; nas outras plataformas os comandos respondem com erro amigável e
//! as extensões de vídeo continuam "não suportadas".

pub mod commands;
#[cfg(windows)]
mod ffi;
#[cfg(windows)]
mod host_win;
#[cfg(windows)]
pub mod player;

pub const EXTENSIONS: &[&str] = &[
    "mkv", "mp4", "mov", "avi", "webm", "ts", "m2ts", "wmv", "flv", "mpg", "mpeg", "m4v",
];

pub fn handles_ext(ext: &str) -> bool {
    cfg!(windows) && EXTENSIONS.iter().any(|e| e.eq_ignore_ascii_case(ext))
}

/// Abertura por arquivo: aquece o motor em paralelo com a WebView para o primeiro quadro sair antes.
pub fn prewarm(app: &tauri::AppHandle, path: &str) {
    #[cfg(windows)]
    {
        let p = std::path::Path::new(path);
        let is_video = p
            .extension()
            .and_then(|s| s.to_str())
            .is_some_and(handles_ext);
        if is_video && p.is_file() {
            player::prewarm(app.clone(), path.to_string());
        }
    }
    #[cfg(not(windows))]
    let _ = (app, path);
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    #[cfg(windows)]
    fn recognizes_video_extensions_case_insensitively() {
        assert!(handles_ext("MKV"));
        assert!(handles_ext("mp4"));
        assert!(!handles_ext("srt"));
        assert!(!handles_ext("png"));
    }
}
