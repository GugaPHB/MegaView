use serde::Serialize;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ShellStatus {
    pub supported: bool,
    pub registered: bool,
    pub exe_path: String,
    pub registered_extensions: Vec<String>,
}

#[cfg(windows)]
mod win {
    use super::ShellStatus;
    use std::path::PathBuf;
    use windows_registry::CURRENT_USER;

    const PROG_ID: &str = "MegaView.Asset";
    const TRACK_KEY: &str = r"Software\MegaView\Shell";
    const CAPABILITIES_KEY: &str = r"Software\MegaView\Capabilities";
    const FILE_ASSOC_KEY: &str = r"Software\MegaView\Capabilities\FileAssociations";
    const REGISTERED_APPS_KEY: &str = r"Software\RegisteredApplications";

    fn exe_path() -> PathBuf {
        std::env::current_exe().unwrap_or_default()
    }

    fn normalize_ext(ext: &str) -> String {
        let trimmed = ext.trim().trim_start_matches('.').to_ascii_lowercase();
        format!(".{trimmed}")
    }

    pub fn get_status() -> ShellStatus {
        let exe = exe_path().to_string_lossy().to_string();
        let registered = CURRENT_USER
            .open(format!(r"Software\Classes\{PROG_ID}\shell\open\command"))
            .is_ok()
            && CURRENT_USER
                .open(REGISTERED_APPS_KEY)
                .ok()
                .and_then(|k| k.get_string("MegaView").ok())
                .is_some();

        let registered_extensions = CURRENT_USER
            .open(TRACK_KEY)
            .ok()
            .and_then(|k| k.get_string("Extensions").ok())
            .map(|s| {
                s.split(',')
                    .map(|x| x.trim().to_string())
                    .filter(|x| !x.is_empty())
                    .collect()
            })
            .unwrap_or_default();

        ShellStatus {
            supported: true,
            registered,
            exe_path: exe,
            registered_extensions,
        }
    }

    pub fn register(extensions: Vec<String>) -> Result<ShellStatus, String> {
        let exe = exe_path();
        let exe_str = exe.to_string_lossy().to_string();
        if exe_str.is_empty() {
            return Err("Caminho do executável não encontrado.".to_string());
        }

        // 1. Create ProgID under HKCU\Software\Classes\MegaView.Asset
        if let Ok(prog_key) = CURRENT_USER.create(format!(r"Software\Classes\{PROG_ID}")) {
            let _ = prog_key.set_string("", "MegaView 2D & 3D Asset");
            let _ = prog_key.set_string("FriendlyTypeName", "MegaView Asset");
        }
        if let Ok(icon_key) = CURRENT_USER.create(format!(r"Software\Classes\{PROG_ID}\DefaultIcon"))
        {
            let _ = icon_key.set_string("", format!("\"{exe_str}\",0"));
        }
        let cmd_key = CURRENT_USER
            .create(format!(r"Software\Classes\{PROG_ID}\shell\open\command"))
            .map_err(|e| format!("Falha ao registrar ProgID no Registro: {e}"))?;
        cmd_key
            .set_string("", format!("\"{exe_str}\" \"%1\""))
            .map_err(|e| format!("Falha ao gravar comando de abertura: {e}"))?;

        // 2. Register Applications\megaview.exe for "Open With" dialog
        let exe_name = exe
            .file_name()
            .and_then(|s| s.to_str())
            .unwrap_or("megaview.exe");
        if let Ok(app_key) =
            CURRENT_USER.create(format!(r"Software\Classes\Applications\{exe_name}"))
        {
            let _ = app_key.set_string("FriendlyAppName", "MegaView");
        }
        if let Ok(app_cmd) =
            CURRENT_USER.create(format!(r"Software\Classes\Applications\{exe_name}\shell\open\command"))
        {
            let _ = app_cmd.set_string("", format!("\"{exe_str}\" \"%1\""));
        }

        // 3. Register Capabilities + FileAssociations for Windows 10/11 Default Apps
        if let Ok(cap_key) = CURRENT_USER.create(CAPABILITIES_KEY) {
            let _ = cap_key.set_string("ApplicationName", "MegaView");
            let _ = cap_key.set_string(
                "ApplicationDescription",
                "Visualizador 2D RGBA e 3D PBR/ORM/UV",
            );
        }
        let assoc_key = CURRENT_USER
            .create(FILE_ASSOC_KEY)
            .map_err(|e| format!("Falha ao registrar Capabilities\\FileAssociations: {e}"))?;

        let mut clean_exts = Vec::new();
        for raw in extensions {
            let dot_ext = normalize_ext(&raw);
            if dot_ext.len() < 2 {
                continue;
            }
            if let Ok(ext_key) =
                CURRENT_USER.create(format!(r"Software\Classes\{dot_ext}\OpenWithProgids"))
            {
                let _ = ext_key.set_string(PROG_ID, "");
                clean_exts.push(dot_ext.trim_start_matches('.').to_string());
            }
            if let Ok(supp_key) = CURRENT_USER.create(format!(
                r"Software\Classes\Applications\{exe_name}\SupportedTypes"
            )) {
                let _ = supp_key.set_string(&dot_ext, "");
            }
            let _ = assoc_key.set_string(&dot_ext, PROG_ID);
        }

        let reg_apps = CURRENT_USER
            .create(REGISTERED_APPS_KEY)
            .map_err(|e| format!("Falha ao registrar RegisteredApplications: {e}"))?;
        reg_apps
            .set_string("MegaView", CAPABILITIES_KEY)
            .map_err(|e| format!("Falha ao gravar MegaView em RegisteredApplications: {e}"))?;

        if let Ok(track) = CURRENT_USER.create(TRACK_KEY) {
            let _ = track.set_string("Extensions", clean_exts.join(","));
            let _ = track.set_string("ExePath", &exe_str);
        }

        Ok(get_status())
    }

    pub fn unregister() -> Result<ShellStatus, String> {
        let status = get_status();
        for ext in &status.registered_extensions {
            let dot_ext = normalize_ext(ext);
            if let Ok(ext_key) =
                CURRENT_USER.open(format!(r"Software\Classes\{dot_ext}\OpenWithProgids"))
            {
                let _ = ext_key.remove_value(PROG_ID);
            }
        }
        let exe_name = exe_path()
            .file_name()
            .and_then(|s| s.to_str())
            .unwrap_or("megaview.exe")
            .to_string();
        if let Ok(reg_apps) = CURRENT_USER.open(REGISTERED_APPS_KEY) {
            let _ = reg_apps.remove_value("MegaView");
        }
        let _ = CURRENT_USER.remove_tree(format!(r"Software\Classes\{PROG_ID}"));
        let _ = CURRENT_USER.remove_tree(format!(r"Software\Classes\Applications\{exe_name}"));
        let _ = CURRENT_USER.remove_tree(r"Software\MegaView");
        Ok(get_status())
    }

    pub fn open_default_apps() -> Result<(), String> {
        std::process::Command::new("cmd")
            .args(["/C", "start", "", "ms-settings:defaultapps"])
            .spawn()
            .map_err(|e| format!("Falha ao abrir Configurações do Windows: {e}"))?;
        Ok(())
    }
}

#[cfg(not(windows))]
mod win {
    use super::ShellStatus;

    pub fn get_status() -> ShellStatus {
        ShellStatus {
            supported: false,
            registered: false,
            exe_path: String::new(),
            registered_extensions: Vec::new(),
        }
    }

    pub fn register(_extensions: Vec<String>) -> Result<ShellStatus, String> {
        Err("Associação de arquivos suportada apenas no Windows.".to_string())
    }

    pub fn unregister() -> Result<ShellStatus, String> {
        Ok(get_status())
    }

    pub fn open_default_apps() -> Result<(), String> {
        Err("Disponível apenas no Windows.".to_string())
    }
}

#[tauri::command]
pub fn get_shell_integration() -> ShellStatus {
    win::get_status()
}

#[tauri::command]
pub fn register_file_associations(extensions: Vec<String>) -> Result<ShellStatus, String> {
    win::register(extensions)
}

#[tauri::command]
pub fn unregister_file_associations() -> Result<ShellStatus, String> {
    win::unregister()
}

#[tauri::command]
pub fn open_windows_default_apps() -> Result<(), String> {
    win::open_default_apps()
}
