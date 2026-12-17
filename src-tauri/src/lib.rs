mod commands;
mod decoders;
mod protocol;
mod shell_win;
mod window_state;

use std::path::Path;
use std::sync::Mutex;
use tauri::{Emitter, Manager};

pub struct LaunchState(pub Mutex<Option<String>>);

fn first_arg_file(args: &[String]) -> Option<String> {
    args.iter()
        .skip(1)
        .find(|arg| !arg.starts_with('-') && Path::new(arg).is_file())
        .cloned()
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let args: Vec<String> = std::env::args().collect();
    let initial_file = first_arg_file(&args);

    tauri::Builder::default()
        .manage(LaunchState(Mutex::new(initial_file)))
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
                let _ = app.emit("megaview://open-file", path);
            }
        }))
        .register_uri_scheme_protocol("megaview", |_ctx, request| {
            protocol::handle_megaview_protocol(&request)
        })
        .invoke_handler(tauri::generate_handler![
            commands::files::get_launch_file,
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
