mod commands;
mod decoders;
mod protocol;
mod shell_win;
mod window_state;

use std::path::Path;
use std::sync::Mutex;
use std::thread::JoinHandle;
use tauri::{Emitter, Manager};

pub struct PendingLaunchFile {
    pub path: String,
    pub handle: JoinHandle<commands::files::LaunchBootPayload>,
}

pub struct LaunchState(pub Mutex<Option<PendingLaunchFile>>);

fn first_arg_file(args: &[String]) -> Option<String> {
    args.iter()
        .skip(1)
        .find(|arg| !arg.starts_with('-'))
        .cloned()
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let args: Vec<String> = std::env::args().collect();
    let pending_launch = first_arg_file(&args).map(|path| {
        let bg_path = path.clone();
        let handle = std::thread::spawn(move || {
            match commands::files::build_file_context(Path::new(&bg_path)) {
                Ok(ctx) => commands::files::LaunchBootPayload {
                    path: bg_path,
                    context: Some(ctx),
                    error: None,
                },
                Err(err) => commands::files::LaunchBootPayload {
                    path: bg_path,
                    context: None,
                    error: Some(err),
                },
            }
        });
        PendingLaunchFile { path, handle }
    });

    tauri::Builder::default()
        .manage(LaunchState(Mutex::new(pending_launch)))
        .setup(|app| {
            window_state::setup_window_state(app);
            Ok(())
        })
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_single_instance::init(|app, argv, _cwd| {
            if let Some(window) = app.get_webview_window("main") {
                let _ = window.unminimize();
                let _ = window.set_focus();
            }
            if let Some(path) = first_arg_file(&argv) {
                if Path::new(&path).is_file() {
                    let _ = app.emit("megaview://open-file", path);
                }
            }
        }))
        .register_uri_scheme_protocol("megaview", |_ctx, request| {
            protocol::handle_megaview_protocol(&request)
        })
        .invoke_handler(tauri::generate_handler![
            commands::files::get_launch_file,
            commands::files::take_launch_context,
            commands::files::inspect_file,
            commands::files::resolve_sibling_path,
            commands::export::save_edited_image,
            shell_win::get_shell_integration,
            shell_win::register_file_associations,
            shell_win::unregister_file_associations,
            shell_win::open_windows_default_apps,
        ])
        .run(tauri::generate_context!())
        .expect("error while running MegaView");
}
