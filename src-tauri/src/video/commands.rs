//! Comandos chamados pela interface. Só aceita ações e propriedades desta lista: o mpv tem comandos
//! que executam programas, e a WebView não deve alcançá-los.

// Fora do Windows só restam os comandos que respondem "indisponível".
#![cfg_attr(not(windows), allow(dead_code))]

use std::collections::BTreeMap;

const SETTABLE: &[&str] = &[
    "pause", "volume", "mute", "speed", "aid", "sid", "sub-delay", "sub-scale", "sub-pos",
    "sub-visibility", "ab-loop-a", "ab-loop-b", "chapter",
];
const COMMANDS: &[&str] = &["seek", "frame-step", "frame-back-step", "sub-add", "ab-loop"];
const READABLE: &[&str] = &[
    "frame-drop-count", "decoder-frame-drop-count", "estimated-frame-number", "hwdec-current",
    "video-codec", "audio-codec-name", "sub-text", "time-pos", "current-vo", "volume", "mute", "af", "sid", "aid",
    "estimated-vf-fps", "path", "video-target-params/gamma", "current-tracks/sub/external-filename",
];

fn allowed(list: &[&str], name: &str) -> Result<(), String> {
    if list.contains(&name) {
        Ok(())
    } else {
        Err(format!("Ação de vídeo não permitida: {name}"))
    }
}

#[cfg(windows)]
mod imp {
    use super::*;
    use crate::video::{host_win, player};
    use tauri::{AppHandle, Manager};

    fn active() -> Result<&'static player::Player, String> {
        player::get().ok_or_else(|| "Nenhum vídeo aberto.".to_string())
    }

    pub fn open(app: AppHandle, path: String, start: f64) -> Result<player::Snapshot, String> {
        player::ensure(&app)?.open(&app, &path, start)
    }

    pub fn close(app: AppHandle) -> Result<(), String> {
        match player::get() {
            Some(p) => p.close(&app),
            None => Ok(()),
        }
    }

    pub fn set(name: String, value: String) -> Result<(), String> {
        allowed(SETTABLE, &name)?;
        let player = active()?;
        if name == "volume" {
            let percent = value.parse().map_err(|_| "Volume inválido.".to_string())?;
            return player.set_volume(percent);
        }
        player.mpv.set(&name, &value)
    }

    pub fn command(args: Vec<String>) -> Result<(), String> {
        let refs: Vec<&str> = args.iter().map(String::as_str).collect();
        allowed(COMMANDS, refs.first().copied().unwrap_or(""))?;
        active()?.mpv.command(&refs)
    }

    pub fn stats() -> Result<BTreeMap<String, String>, String> {
        let p = active()?;
        let mut out: BTreeMap<String, String> = READABLE
            .iter()
            .filter_map(|n| p.mpv.get(n).map(|v| (n.to_string(), v)))
            .collect();
        for (name, ms) in p.timings() {
            if let Some(ms) = ms {
                out.insert(name.into(), ms.to_string());
            }
        }
        Ok(out)
    }

    pub fn screenshot(app: AppHandle, file_name: String) -> Result<String, String> {
        let base = app
            .path()
            .picture_dir()
            .map(|d| d.join("MegaView"))
            .map_err(|e| format!("Pasta de imagens indisponível: {e}"))?;
        std::fs::create_dir_all(&base).map_err(|e| format!("Falha ao criar {}: {e}", base.display()))?;
        let target = unique_png(&base, &file_name);
        let text = target.to_string_lossy().into_owned();
        active()?
            .mpv
            .command(&["screenshot-to-file", &text, "video"])
            .map_err(|e| format!("Falha ao capturar o quadro: {e}"))?;
        Ok(text)
    }

    pub fn top_inset(app: AppHandle, px: u32) {
        host_win::set_top_inset(&app, px);
    }
}

/// Nome seguro para o Windows e que nunca sobrescreve uma captura anterior.
fn unique_png(dir: &std::path::Path, stem: &str) -> std::path::PathBuf {
    let clean: String = stem
        .chars()
        .map(|ch| if ch.is_control() || r#"<>:"/\|?*"#.contains(ch) { '-' } else { ch })
        .take(150)
        .collect();
    let clean = clean.trim_matches([' ', '.']);
    let clean = if clean.is_empty() { "quadro" } else { clean };
    (1..)
        .map(|n| {
            dir.join(if n == 1 {
                format!("{clean}.png")
            } else {
                format!("{clean} ({n}).png")
            })
        })
        .find(|p| !p.exists())
        .expect("sequência infinita")
}

#[cfg(windows)]
use crate::video::player::Snapshot;

#[cfg(not(windows))]
#[derive(serde::Serialize)]
pub struct Snapshot {}

#[cfg(not(windows))]
mod imp {
    use super::*;
    use tauri::AppHandle;
    const MSG: &str = "O módulo de vídeo está disponível apenas no Windows.";

    pub fn open(_: AppHandle, _: String, _: f64) -> Result<Snapshot, String> {
        Err(MSG.into())
    }
    pub fn close(_: AppHandle) -> Result<(), String> {
        Ok(())
    }
    pub fn set(_: String, _: String) -> Result<(), String> {
        Err(MSG.into())
    }
    pub fn command(_: Vec<String>) -> Result<(), String> {
        Err(MSG.into())
    }
    pub fn stats() -> Result<BTreeMap<String, String>, String> {
        Err(MSG.into())
    }
    pub fn screenshot(_: AppHandle, _: String) -> Result<String, String> {
        Err(MSG.into())
    }
    pub fn top_inset(_: AppHandle, _: u32) {}
}

// `async`: rodam fora da thread da janela. O mpv troca mensagens com ela ao criar a superfície,
// então bloqueá-la aqui travaria o app.
#[tauri::command(async)]
pub fn video_open(app: tauri::AppHandle, path: String, start: f64) -> Result<Snapshot, String> {
    imp::open(app, path, start)
}

#[tauri::command(async)]
pub fn video_close(app: tauri::AppHandle) -> Result<(), String> {
    imp::close(app)
}

#[tauri::command(async)]
pub fn video_set(name: String, value: String) -> Result<(), String> {
    imp::set(name, value)
}

#[tauri::command(async)]
pub fn video_command(args: Vec<String>) -> Result<(), String> {
    imp::command(args)
}

#[tauri::command(async)]
pub fn video_stats() -> Result<BTreeMap<String, String>, String> {
    imp::stats()
}

#[tauri::command(async)]
pub fn video_screenshot(app: tauri::AppHandle, file_name: String) -> Result<String, String> {
    imp::screenshot(app, file_name)
}

#[tauri::command(async)]
pub fn video_top_inset(app: tauri::AppHandle, px: u32) {
    imp::top_inset(app, px);
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn blocks_commands_that_could_run_programs() {
        for bad in ["run", "subprocess", "load-script", "loadfile", ""] {
            assert!(allowed(COMMANDS, bad).is_err(), "{bad} deveria ser bloqueado");
        }
        assert!(allowed(COMMANDS, "seek").is_ok());
        assert!(allowed(SETTABLE, "wid").is_err());
    }

    #[test]
    fn screenshot_names_are_safe_and_never_overwrite() {
        let dir = std::env::temp_dir().join("megaview_test_shots");
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        let a = unique_png(&dir, r"..\filme: parte?");
        assert_eq!(a.parent().unwrap(), dir);
        std::fs::write(&a, b"x").unwrap();
        let b = unique_png(&dir, r"..\filme: parte?");
        assert_ne!(a, b);
        let _ = std::fs::remove_dir_all(&dir);
    }
}
