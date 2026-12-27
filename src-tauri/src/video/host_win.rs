//! Janela nativa preta que hospeda o vídeo, filha da janela principal e sempre ABAIXO da WebView.
//! A WebView fica transparente só no modo vídeo, então a interface aparece por cima.

use std::sync::atomic::{AtomicIsize, AtomicU32, Ordering};
use tauri::{AppHandle, Manager, WebviewWindow};
use windows::core::w;
use windows::Win32::Foundation::{HWND, RECT};
use windows::Win32::UI::WindowsAndMessaging::{
    CreateWindowExW, GetClientRect, SetWindowPos, ShowWindow, HWND_BOTTOM, SWP_NOACTIVATE, SW_HIDE,
    SW_SHOWNA, WINDOW_EX_STYLE, WINDOW_STYLE, WS_CHILD, WS_CLIPCHILDREN,
    WS_DISABLED,
};

const SS_BLACKRECT: u32 = 0x0004;

static HOST: AtomicIsize = AtomicIsize::new(0);
/// Altura da barra superior em pixels físicos (0 em tela cheia). Quem mede é a interface: o tamanho
/// de texto do Windows aumenta a página sem mudar a escala da janela.
static TOP_INSET: AtomicU32 = AtomicU32::new(48);

fn hwnd(raw: isize) -> HWND {
    HWND(raw as *mut _)
}

fn main_window(app: &AppHandle) -> Result<WebviewWindow, String> {
    app.get_webview_window("main")
        .ok_or_else(|| "Janela principal indisponível.".to_string())
}

/// Executa na thread da janela (Win32 exige que filhos nasçam na thread do laço de mensagens).
fn on_main<T: Send + 'static>(
    app: &AppHandle,
    f: impl FnOnce() -> T + Send + 'static,
) -> Result<T, String> {
    let (tx, rx) = std::sync::mpsc::channel();
    app.run_on_main_thread(move || {
        let _ = tx.send(f());
    })
    .map_err(|e| e.to_string())?;
    rx.recv().map_err(|e| e.to_string())
}

/// Cria a janela uma única vez e devolve o identificador para a opção `wid` do mpv.
pub fn ensure(app: &AppHandle) -> Result<isize, String> {
    let existing = HOST.load(Ordering::Acquire);
    if existing != 0 {
        return Ok(existing);
    }
    let window = main_window(app)?;
    let parent = window.hwnd().map_err(|e| e.to_string())?.0 as isize;
    // Sem WS_CLIPSIBLINGS de propósito: a WebView cobre esta janela inteira, e com ele o Windows
    // recortaria o vídeo por completo.
    let created = on_main(app, move || unsafe {
        CreateWindowExW(
            WINDOW_EX_STYLE(0),
            w!("STATIC"),
            w!(""),
            WINDOW_STYLE(SS_BLACKRECT) | WS_CHILD | WS_DISABLED | WS_CLIPCHILDREN,
            0,
            0,
            16,
            16,
            Some(hwnd(parent)),
            None,
            None,
            None,
        )
        .map(|h| h.0 as isize)
        .map_err(|e| format!("Falha ao criar a área de vídeo: {e}"))
    })??;
    HOST.store(created, Ordering::Release);
    layout(app);

    let app2 = app.clone();
    window.on_window_event(move |ev| {
        if matches!(ev, tauri::WindowEvent::Resized(_)) {
            layout(&app2);
        }
    });
    Ok(created)
}

/// Ajusta a área de vídeo ao espaço abaixo da barra superior.
pub fn layout(app: &AppHandle) {
    let host = HOST.load(Ordering::Acquire);
    let Ok(window) = main_window(app) else {
        return;
    };
    let Ok(parent) = window.hwnd() else {
        return;
    };
    if host == 0 {
        return;
    }
    let top = TOP_INSET.load(Ordering::Acquire) as i32;
    unsafe {
        let mut rc = RECT::default();
        if GetClientRect(parent, &mut rc).is_err() || rc.right <= 0 || rc.bottom <= top {
            return; // minimizada
        }
        let _ = SetWindowPos(
            hwnd(host),
            Some(HWND_BOTTOM),
            0,
            top,
            rc.right,
            rc.bottom - top,
            SWP_NOACTIVATE,
        );
    }
}

pub fn set_top_inset(app: &AppHandle, px: u32) {
    TOP_INSET.store(px, Ordering::Release);
    layout(app);
}

/// Mostra o vídeo (WebView transparente) ou devolve a WebView opaca de antes.
pub fn set_visible(app: &AppHandle, visible: bool) -> Result<(), String> {
    let host = HOST.load(Ordering::Acquire);
    let window = main_window(app)?;
    let color = if visible {
        tauri::webview::Color(0, 0, 0, 0)
    } else {
        tauri::webview::Color(18, 20, 24, 255)
    };
    let webview: &tauri::Webview = window.as_ref();
    webview
        .set_background_color(Some(color))
        .map_err(|e| e.to_string())?;
    if host != 0 {
        on_main(app, move || unsafe {
            let _ = ShowWindow(hwnd(host), if visible { SW_SHOWNA } else { SW_HIDE });
        })?;
        layout(app);
    }
    Ok(())
}
