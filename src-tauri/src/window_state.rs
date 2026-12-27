use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};
use tauri::{App, Manager, PhysicalPosition, PhysicalSize, WebviewWindow, WindowEvent};

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(default)]
pub struct WindowState {
    pub x: i32,
    pub y: i32,
    pub width: u32,
    pub height: u32,
    pub maximized: bool,
    pub fullscreen: bool,
}

impl Default for WindowState {
    fn default() -> Self {
        Self {
            x: 0,
            y: 0,
            width: 1440,
            height: 900,
            maximized: false,
            fullscreen: false,
        }
    }
}

struct TrackedWindow {
    state: WindowState,
    has_position: bool,
    last_save: Instant,
    path: PathBuf,
}

/// Checks whether a candidate window rectangle intersects at least one active monitor
/// by a usable margin so windows restored after unplugging a secondary monitor never spawn off-screen.
pub fn rect_visible_on_monitors(
    x: i32,
    y: i32,
    w: u32,
    h: u32,
    monitors: &[(i32, i32, u32, u32)],
) -> bool {
    if w == 0 || h == 0 {
        return false;
    }
    let rx2 = i64::from(x) + i64::from(w);
    let ry2 = i64::from(y) + i64::from(h);
    let min_vis_w = i64::from(w.min(100));
    let min_vis_h = i64::from(h.min(60));

    for &(mx, my, mw, mh) in monitors {
        let mx2 = i64::from(mx) + i64::from(mw);
        let my2 = i64::from(my) + i64::from(mh);

        let ix1 = i64::from(x).max(i64::from(mx));
        let iy1 = i64::from(y).max(i64::from(my));
        let ix2 = rx2.min(mx2);
        let iy2 = ry2.min(my2);

        if ix2 - ix1 >= min_vis_w && iy2 - iy1 >= min_vis_h {
            return true;
        }
    }
    false
}

fn load_state(path: &Path) -> Option<WindowState> {
    let raw = std::fs::read_to_string(path).ok()?;
    let parsed: WindowState = serde_json::from_str(&raw).ok()?;
    if parsed.width < 400 || parsed.height < 300 {
        return None;
    }
    Some(parsed)
}

fn save_state_to_disk(path: &Path, state: &WindowState) {
    if let Some(parent) = path.parent() {
        let _ = std::fs::create_dir_all(parent);
    }
    if let Ok(json) = serde_json::to_string_pretty(state) {
        let _ = std::fs::write(path, json);
    }
}

fn sample_window_into_tracked(window: &WebviewWindow, tracked: &mut TrackedWindow, force_save: bool) {
    let Ok(minimized) = window.is_minimized() else {
        return;
    };
    if minimized {
        return;
    }

    let Ok(maximized) = window.is_maximized() else {
        return;
    };
    let Ok(fullscreen) = window.is_fullscreen() else {
        return;
    };
    // Em tela cheia o Windows perde a noção de "maximizada"; vale o estado de antes dela.
    if fullscreen {
        return;
    }
    let prev_mode = (tracked.state.maximized, tracked.state.fullscreen);

    tracked.state.maximized = maximized;
    tracked.state.fullscreen = fullscreen;

    if !maximized && !fullscreen {
        if let Ok(size) = window.inner_size() {
            if size.width >= 400 && size.height >= 300 {
                tracked.state.width = size.width;
                tracked.state.height = size.height;
            }
        }
        if let Ok(pos) = window.outer_position() {
            if pos.x > -10_000 && pos.y > -10_000 {
                tracked.state.x = pos.x;
                tracked.state.y = pos.y;
                tracked.has_position = true;
            }
        }
    }

    let mode_changed = prev_mode != (maximized, fullscreen);
    if force_save || mode_changed || tracked.last_save.elapsed() >= Duration::from_millis(350) {
        if tracked.has_position || maximized || fullscreen {
            save_state_to_disk(&tracked.path, &tracked.state);
            tracked.last_save = Instant::now();
        }
    }
}

pub fn setup_window_state(app: &App) {
    let Some(window) = app.get_webview_window("main") else {
        return;
    };

    let state_path = app
        .path()
        .app_config_dir()
        .unwrap_or_else(|_| std::env::temp_dir().join("megaview"))
        .join("window-state.json");

    let saved = load_state(&state_path);
    let mut initial = saved.clone().unwrap_or_default();
    let mut has_position = saved.is_some();

    if let Some(ref st) = saved {
        let w = st.width.max(960);
        let h = st.height.max(600);
        let _ = window.set_size(PhysicalSize::new(w, h));
        initial.width = w;
        initial.height = h;

        let monitors: Vec<(i32, i32, u32, u32)> = window
            .available_monitors()
            .unwrap_or_default()
            .into_iter()
            .map(|m| {
                let p = m.position();
                let s = m.size();
                (p.x, p.y, s.width, s.height)
            })
            .collect();

        if monitors.is_empty() || rect_visible_on_monitors(st.x, st.y, w, h, &monitors) {
            let _ = window.set_position(PhysicalPosition::new(st.x, st.y));
        } else {
            let _ = window.center();
            has_position = false;
        }

        // Tela cheia só existe durante um vídeo: nunca reabrir o app nela.
        initial.fullscreen = false;
        if st.maximized {
            let _ = window.maximize();
        }
    } else {
        let _ = window.center();
        if let Ok(pos) = window.outer_position() {
            initial.x = pos.x;
            initial.y = pos.y;
            has_position = true;
        }
    }

    let _ = window.show();
    let _ = window.set_focus();

    let tracked = Arc::new(Mutex::new(TrackedWindow {
        state: initial,
        has_position,
        last_save: Instant::now(),
        path: state_path,
    }));

    let tracked_cb = Arc::clone(&tracked);
    let win_cb = window.clone();
    window.on_window_event(move |event| match event {
        WindowEvent::Moved(_) | WindowEvent::Resized(_) => {
            if let Ok(mut guard) = tracked_cb.lock() {
                sample_window_into_tracked(&win_cb, &mut guard, false);
            }
        }
        WindowEvent::Focused(false) | WindowEvent::CloseRequested { .. } => {
            if let Ok(mut guard) = tracked_cb.lock() {
                sample_window_into_tracked(&win_cb, &mut guard, true);
            }
        }
        WindowEvent::Destroyed => {
            if let Ok(guard) = tracked_cb.lock() {
                if guard.has_position || guard.state.maximized || guard.state.fullscreen {
                    save_state_to_disk(&guard.path, &guard.state);
                }
            }
        }
        _ => {}
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn monitor_visibility_checks_partial_and_disconnected_displays() {
        let primary = vec![(0, 0, 1920, 1080)];
        assert!(rect_visible_on_monitors(100, 100, 1280, 720, &primary));
        // Mostly right of primary edge, but >= 100x60 remains visible
        assert!(rect_visible_on_monitors(1800, 900, 1280, 720, &primary));
        // Saved on disconnected secondary monitor to the right
        assert!(!rect_visible_on_monitors(2200, 100, 1280, 720, &primary));
        // Visible once secondary monitor is attached
        let dual = vec![(0, 0, 1920, 1080), (1920, 0, 1920, 1080)];
        assert!(rect_visible_on_monitors(2200, 100, 1280, 720, &dual));
    }

    #[test]
    fn window_state_round_trips_json() {
        let dir = std::env::temp_dir().join("megaview_window_state_test");
        let path = dir.join("window-state.json");
        let _ = std::fs::remove_dir_all(&dir);

        let st = WindowState {
            x: 42,
            y: 84,
            width: 1200,
            height: 760,
            maximized: true,
            fullscreen: false,
        };
        save_state_to_disk(&path, &st);
        let loaded = load_state(&path).unwrap();
        assert_eq!(loaded, st);

        let _ = std::fs::remove_dir_all(&dir);
    }
}
