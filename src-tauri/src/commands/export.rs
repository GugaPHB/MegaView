use image::{DynamicImage, ImageFormat, RgbaImage};
use percent_encoding::percent_decode_str;
use std::path::Path;
use tauri::ipc::{InvokeBody, Request};

#[tauri::command]
pub fn save_edited_image(request: Request<'_>) -> Result<String, String> {
    let InvokeBody::Raw(bytes) = request.body() else {
        return Err("Corpo binário inválido para exportação de imagem.".to_string());
    };

    let headers = request.headers();
    let raw_path = headers
        .get("x-save-path")
        .and_then(|v| v.to_str().ok())
        .ok_or("Cabeçalho x-save-path ausente.")?;
    let decoded_path = percent_decode_str(raw_path).decode_utf8_lossy().to_string();

    let width: u32 = headers
        .get("x-width")
        .and_then(|v| v.to_str().ok())
        .and_then(|s| s.parse().ok())
        .ok_or("Cabeçalho x-width inválido.")?;
    let height: u32 = headers
        .get("x-height")
        .and_then(|v| v.to_str().ok())
        .and_then(|s| s.parse().ok())
        .ok_or("Cabeçalho x-height inválido.")?;

    let expected_len = (width as usize)
        .checked_mul(height as usize)
        .and_then(|px| px.checked_mul(4))
        .ok_or("Dimensões inválidas.")?;
    if bytes.len() != expected_len {
        return Err(format!(
            "Buffer RGBA inconsistente: esperado {expected_len} bytes, recebido {}.",
            bytes.len()
        ));
    }

    let format_hint = headers
        .get("x-format")
        .and_then(|v| v.to_str().ok())
        .unwrap_or("")
        .to_ascii_lowercase();

    let save_path = Path::new(&decoded_path);
    if let Some(parent) = save_path.parent() {
        std::fs::create_dir_all(parent).map_err(|e| format!("Falha ao criar pasta: {e}"))?;
    }

    let ext = if format_hint.is_empty() {
        save_path
            .extension()
            .and_then(|s| s.to_str())
            .unwrap_or("png")
            .to_ascii_lowercase()
    } else {
        format_hint
    };

    let rgba = RgbaImage::from_raw(width, height, bytes.clone())
        .ok_or("Falha ao construir imagem RGBA.")?;

    match ext.as_str() {
        "jpg" | "jpeg" => {
            let rgb = DynamicImage::ImageRgba8(rgba).into_rgb8();
            rgb.save_with_format(save_path, ImageFormat::Jpeg)
                .map_err(|e| format!("Erro ao salvar JPEG: {e}"))?;
        }
        "webp" => {
            rgba.save_with_format(save_path, ImageFormat::WebP)
                .map_err(|e| format!("Erro ao salvar WebP: {e}"))?;
        }
        "tga" => {
            rgba.save_with_format(save_path, ImageFormat::Tga)
                .map_err(|e| format!("Erro ao salvar TGA: {e}"))?;
        }
        "bmp" => {
            rgba.save_with_format(save_path, ImageFormat::Bmp)
                .map_err(|e| format!("Erro ao salvar BMP: {e}"))?;
        }
        _ => {
            rgba.save_with_format(save_path, ImageFormat::Png)
                .map_err(|e| format!("Erro ao salvar PNG: {e}"))?;
        }
    }

    Ok(decoded_path)
}
