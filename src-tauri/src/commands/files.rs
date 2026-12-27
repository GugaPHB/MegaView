use serde::Serialize;
use std::collections::HashSet;
use std::path::{Path, PathBuf};

pub const EXTENSIONS_2D: &[&str] = &[
    "png", "jpg", "jpeg", "webp", "tga", "bmp", "tif", "tiff", "gif", "ico", "qoi", "psd", "dds",
    "exr", "hdr", "ktx2",
];

pub const EXTENSIONS_3D: &[&str] = &[
    "glb", "gltf", "fbx", "obj", "stl", "ply", "dae", "3ds", "usdz",
];

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SiblingEntry {
    pub path: String,
    pub name: String,
    pub ext: String,
    pub kind: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TextureCandidate {
    pub path: String,
    pub name: String,
    pub rel_path: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FileContext {
    pub kind: String,
    pub path: String,
    pub name: String,
    pub ext: String,
    pub size_bytes: u64,
    pub folder: String,
    pub siblings: Vec<SiblingEntry>,
    pub current_index: isize,
    pub texture_candidates: Vec<TextureCandidate>,
}

pub fn classify_ext(ext: &str) -> &'static str {
    let lower = ext.to_ascii_lowercase();
    if EXTENSIONS_2D.contains(&lower.as_str()) {
        "2d"
    } else if EXTENSIONS_3D.contains(&lower.as_str()) {
        "3d"
    } else if crate::video::handles_ext(&lower) {
        "video"
    } else {
        "unsupported"
    }
}

fn ext_of(path: &Path) -> String {
    path.extension()
        .and_then(|s| s.to_str())
        .unwrap_or("")
        .to_ascii_lowercase()
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LaunchBootPayload {
    pub path: String,
    pub context: Option<FileContext>,
    pub error: Option<String>,
}

const MAX_TEXTURE_CANDIDATES: usize = 500;
const MAX_VISITED_DIRS: usize = 64;

fn is_ignored_dir(name: &str) -> bool {
    name.starts_with('.')
        || name.eq_ignore_ascii_case("node_modules")
        || name.eq_ignore_ascii_case("target")
}

fn is_priority_texture_dir(name: &str) -> bool {
    let lower = name.to_ascii_lowercase();
    matches!(
        lower.as_str(),
        "textures" | "texture" | "maps" | "materials" | "material" | "tex" | "images" | "pbr" | "source"
    ) || lower.ends_with(".fbm")
}

fn scan_texture_tree(
    dir: &Path,
    prefix: &str,
    depth: usize,
    max_depth: usize,
    visited_dirs: &mut usize,
    out: &mut Vec<TextureCandidate>,
    seen: &mut HashSet<String>,
) {
    if out.len() >= MAX_TEXTURE_CANDIDATES || *visited_dirs >= MAX_VISITED_DIRS {
        return;
    }
    *visited_dirs += 1;
    let Ok(entries) = std::fs::read_dir(dir) else {
        return;
    };
    let mut files: Vec<PathBuf> = Vec::new();
    let mut subdirs: Vec<PathBuf> = Vec::new();
    for entry in entries.flatten() {
        let p = entry.path();
        if p.is_file() {
            files.push(p);
        } else if p.is_dir() && depth < max_depth {
            if let Some(name) = p.file_name().and_then(|s| s.to_str()) {
                if !is_ignored_dir(name) {
                    subdirs.push(p);
                }
            }
        }
    }
    files.sort_by(|a, b| a.file_name().cmp(&b.file_name()));
    subdirs.sort_by(|a, b| {
        let pa = a
            .file_name()
            .and_then(|s| s.to_str())
            .map(is_priority_texture_dir)
            .unwrap_or(false);
        let pb = b
            .file_name()
            .and_then(|s| s.to_str())
            .map(is_priority_texture_dir)
            .unwrap_or(false);
        pb.cmp(&pa).then_with(|| a.file_name().cmp(&b.file_name()))
    });

    for item in files {
        if out.len() >= MAX_TEXTURE_CANDIDATES {
            break;
        }
        let ext = ext_of(&item);
        if classify_ext(&ext) != "2d" {
            continue;
        }
        let Some(name) = item.file_name().and_then(|s| s.to_str()).map(str::to_string) else {
            continue;
        };
        let path_str = item.to_string_lossy().to_string();
        let key = path_str.to_ascii_lowercase();
        if !seen.insert(key) {
            continue;
        }
        let rel_path = if prefix.is_empty() {
            name.clone()
        } else {
            format!("{prefix}/{name}")
        };
        out.push(TextureCandidate {
            path: path_str,
            name,
            rel_path,
        });
    }

    if depth < max_depth {
        for subdir in subdirs {
            if out.len() >= MAX_TEXTURE_CANDIDATES || *visited_dirs >= MAX_VISITED_DIRS {
                break;
            }
            let Some(sub_name) = subdir.file_name().and_then(|s| s.to_str()) else {
                continue;
            };
            let next_prefix = if prefix.is_empty() {
                sub_name.to_string()
            } else {
                format!("{prefix}/{sub_name}")
            };
            scan_texture_tree(
                &subdir,
                &next_prefix,
                depth + 1,
                max_depth,
                visited_dirs,
                out,
                seen,
            );
        }
    }
}

fn collect_texture_candidates(folder: &Path) -> Vec<TextureCandidate> {
    let mut out = Vec::new();
    let mut seen = HashSet::new();
    let mut visited_dirs = 0usize;

    // 1. Recursively scan the model's folder and nested subfolders (Textures/, Textures/4K/, *.fbm/, etc.)
    scan_texture_tree(folder, "", 0, 3, &mut visited_dirs, &mut out, &mut seen);

    // 2. Also scan sibling texture folders in parent directory (Asset/Meshes/SM_X.fbx -> Asset/Textures/...)
    if let Some(parent_dir) = folder.parent() {
        if let Ok(entries) = std::fs::read_dir(parent_dir) {
            let mut dirs: Vec<PathBuf> = entries
                .flatten()
                .map(|e| e.path())
                .filter(|p| p.is_dir() && p != folder)
                .collect();
            dirs.sort_by(|a, b| a.file_name().cmp(&b.file_name()));
            for dir in dirs {
                if out.len() >= MAX_TEXTURE_CANDIDATES || visited_dirs >= MAX_VISITED_DIRS {
                    break;
                }
                let Some(dir_name) = dir.file_name().and_then(|s| s.to_str()) else {
                    continue;
                };
                if !is_ignored_dir(dir_name) && is_priority_texture_dir(dir_name) {
                    let prefix = format!("../{dir_name}");
                    scan_texture_tree(&dir, &prefix, 0, 2, &mut visited_dirs, &mut out, &mut seen);
                }
            }
        }
    }
    out
}

pub fn build_file_context(target: &Path) -> Result<FileContext, String> {
    if !target.is_file() {
        return Err(format!("Arquivo não encontrado: {}", target.display()));
    }
    let canonical = std::fs::canonicalize(target).unwrap_or_else(|_| target.to_path_buf());
    // Strip Windows verbatim prefix `\\?\` when possible for cleaner UI paths & URLs
    let clean_str = {
        let s = canonical.to_string_lossy().to_string();
        s.strip_prefix(r"\\?\").map(str::to_string).unwrap_or(s)
    };
    let clean_path = PathBuf::from(&clean_str);
    let ext = ext_of(&clean_path);
    let kind = classify_ext(&ext).to_string();
    let name = clean_path
        .file_name()
        .and_then(|s| s.to_str())
        .unwrap_or("arquivo")
        .to_string();
    let size_bytes = std::fs::metadata(&clean_path).map(|m| m.len()).unwrap_or(0);
    let folder_path = clean_path
        .parent()
        .map(Path::to_path_buf)
        .unwrap_or_else(|| PathBuf::from("."));
    let folder = folder_path.to_string_lossy().to_string();

    let mut siblings = Vec::new();
    if let Ok(entries) = std::fs::read_dir(&folder_path) {
        for entry in entries.flatten() {
            let p = entry.path();
            if !p.is_file() {
                continue;
            }
            let e_ext = ext_of(&p);
            let e_kind = classify_ext(&e_ext);
            if e_kind == "unsupported" {
                continue;
            }
            let e_name = p
                .file_name()
                .and_then(|s| s.to_str())
                .unwrap_or("")
                .to_string();
            siblings.push(SiblingEntry {
                path: p.to_string_lossy().to_string(),
                name: e_name,
                ext: e_ext,
                kind: e_kind.to_string(),
            });
        }
    }
    siblings.sort_by(|a, b| a.name.to_ascii_lowercase().cmp(&b.name.to_ascii_lowercase()));

    let current_index = siblings
        .iter()
        .position(|s| s.path.eq_ignore_ascii_case(&clean_str))
        .map(|i| i as isize)
        .unwrap_or(-1);

    let texture_candidates = if kind == "3d" {
        collect_texture_candidates(&folder_path)
    } else {
        Vec::new()
    };

    Ok(FileContext {
        kind,
        path: clean_str,
        name,
        ext,
        size_bytes,
        folder,
        siblings,
        current_index,
        texture_candidates,
    })
}

#[tauri::command]
pub fn get_launch_file(state: tauri::State<'_, crate::LaunchState>) -> Option<String> {
    state.0.lock().ok().and_then(|mut guard| {
        guard.take().map(|entry| entry.path)
    })
}

#[tauri::command]
pub async fn take_launch_context(
    state: tauri::State<'_, crate::LaunchState>,
) -> Result<Option<LaunchBootPayload>, String> {
    let entry = state.0.lock().ok().and_then(|mut guard| guard.take());
    let Some(pending) = entry else {
        return Ok(None);
    };
    let payload = tauri::async_runtime::spawn_blocking(move || match pending.handle.join() {
        Ok(res) => res,
        Err(_) => LaunchBootPayload {
            path: pending.path,
            context: None,
            error: Some("Falha interna ao pré-carregar arquivo inicial.".to_string()),
        },
    })
    .await
    .map_err(|e| format!("Falha ao aguardar pré-carregamento: {e}"))?;
    Ok(Some(payload))
}

#[tauri::command]
pub async fn inspect_file(path: String) -> Result<FileContext, String> {
    tauri::async_runtime::spawn_blocking(move || build_file_context(Path::new(&path)))
        .await
        .map_err(|e| format!("Falha ao inspecionar arquivo: {e}"))?
}

#[tauri::command]
pub fn resolve_sibling_path(base_file: String, relative_ref: String) -> Option<String> {
    let base = Path::new(&base_file);
    let parent = base.parent()?;
    let normalized_rel = relative_ref.replace('\\', "/");

    // 1. Direct relative join (excluding traversal outside weird absolute strings)
    let rel_path = Path::new(&normalized_rel);
    if !rel_path.is_absolute() {
        let joined = parent.join(rel_path);
        if joined.is_file() {
            return Some(joined.to_string_lossy().to_string());
        }
    }

    // 2. Fallback: exact filename match in folder and standard texture subfolders
    let file_name = Path::new(&normalized_rel)
        .file_name()
        .and_then(|s| s.to_str())?;
    let candidates = collect_texture_candidates(parent);
    if let Some(found) = candidates
        .iter()
        .find(|c| c.name.eq_ignore_ascii_case(file_name))
    {
        return Some(found.path.clone());
    }

    // Also allow matching non-2D sidecars (.bin, .mtl) directly in parent folder
    if let Ok(entries) = std::fs::read_dir(parent) {
        for entry in entries.flatten() {
            let p = entry.path();
            if p.is_file() {
                if let Some(n) = p.file_name().and_then(|s| s.to_str()) {
                    if n.eq_ignore_ascii_case(file_name) {
                        return Some(p.to_string_lossy().to_string());
                    }
                }
            }
        }
    }
    None
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    #[test]
    fn classifies_2d_and_3d_extensions() {
        assert_eq!(classify_ext("png"), "2d");
        assert_eq!(classify_ext("TGA"), "2d");
        assert_eq!(classify_ext("dds"), "2d");
        assert_eq!(classify_ext("fbx"), "3d");
        assert_eq!(classify_ext("GLB"), "3d");
        assert_eq!(classify_ext("txt"), "unsupported");
    }

    #[test]
    fn resolves_sibling_from_textures_subfolder() {
        let dir = std::env::temp_dir().join("megaview_test_siblings");
        let tex_dir = dir.join("Textures");
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&tex_dir).unwrap();
        let model = dir.join("hero.fbx");
        let tex = tex_dir.join("T_Hero_ORM.png");
        fs::write(&model, b"fbx").unwrap();
        fs::write(&tex, b"png").unwrap();

        let resolved = resolve_sibling_path(
            model.to_string_lossy().to_string(),
            r"C:\ArtistPC\Exports\T_Hero_ORM.png".to_string(),
        );
        assert!(resolved.is_some());
        assert!(resolved.unwrap().ends_with("T_Hero_ORM.png"));

        let ctx = build_file_context(&model).unwrap();
        assert_eq!(ctx.kind, "3d");
        assert_eq!(ctx.texture_candidates.len(), 1);
        assert_eq!(ctx.texture_candidates[0].name, "T_Hero_ORM.png");

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn discovers_nested_and_parent_sibling_textures() {
        let dir = std::env::temp_dir().join("megaview_test_nested_parent_siblings");
        let meshes_dir = dir.join("Meshes");
        let nested_4k = meshes_dir.join("Textures").join("4K");
        let parent_tex = dir.join("Textures");
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&nested_4k).unwrap();
        fs::create_dir_all(&parent_tex).unwrap();

        let model = meshes_dir.join("SM_Hero.fbx");
        let tex_nested = nested_4k.join("T_Nested_Normal.png");
        let tex_parent = parent_tex.join("T_Hero_OcclusionRoughnessMetallic.png");
        fs::write(&model, b"fbx").unwrap();
        fs::write(&tex_nested, b"png").unwrap();
        fs::write(&tex_parent, b"png").unwrap();

        let ctx = build_file_context(&model).unwrap();
        assert_eq!(ctx.kind, "3d");
        assert!(ctx
            .texture_candidates
            .iter()
            .any(|c| c.rel_path == "Textures/4K/T_Nested_Normal.png"));
        assert!(ctx
            .texture_candidates
            .iter()
            .any(|c| c.rel_path == "../Textures/T_Hero_OcclusionRoughnessMetallic.png"
                && c.name == "T_Hero_OcclusionRoughnessMetallic.png"));

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn prioritizes_texture_dirs_and_respects_visited_cap() {
        let dir = std::env::temp_dir().join("megaview_test_priority_cap");
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();

        // Create more generic directories than MAX_VISITED_DIRS so cap must trigger
        for i in 0..80 {
            let generic = dir.join(format!("aaa_dir_{i:02}"));
            fs::create_dir_all(&generic).unwrap();
            fs::write(generic.join(format!("img_{i:02}.png")), b"png").unwrap();
        }
        // Create a Textures/ folder that sorts AFTER "aaa_dir_*" alphabetically
        let tex_dir = dir.join("Textures");
        fs::create_dir_all(&tex_dir).unwrap();
        fs::write(tex_dir.join("T_Priority_Albedo.png"), b"png").unwrap();

        let candidates = collect_texture_candidates(&dir);
        assert!(
            candidates.iter().any(|c| c.rel_path == "Textures/T_Priority_Albedo.png"),
            "Expected Textures/ subfolder to be prioritized before generic folders"
        );
        assert!(
            candidates.len() < 80,
            "Expected MAX_VISITED_DIRS ({MAX_VISITED_DIRS}) to cap directory traversal, got {}",
            candidates.len()
        );

        let _ = fs::remove_dir_all(&dir);
    }
}
