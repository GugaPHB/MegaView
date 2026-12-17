use image::{ColorType, ImageReader};
use std::fs::File;
use std::io::BufReader;
use std::path::Path;

pub struct DecodedImage {
    pub width: u32,
    pub height: u32,
    pub format_label: String,
    pub bit_depth: u8,
    pub has_alpha: bool,
    pub pixel_format: &'static str,
    pub color_space: &'static str,
    pub original_channels: u8,
    pub data: Vec<u8>,
}

fn rgba8_has_transparency(rgba: &[u8]) -> bool {
    rgba.chunks_exact(4).any(|px| px[3] < 255)
}

fn decode_dds(path: &Path) -> Result<DecodedImage, String> {
    let file = File::open(path).map_err(|e| format!("Falha ao abrir DDS: {e}"))?;
    let mut decoder =
        dds::Decoder::new(BufReader::new(file)).map_err(|e| format!("DDS inválido: {e}"))?;
    let size = decoder.main_size();
    let width = size.width;
    let height = size.height;
    let fmt_name = format!("{:?}", decoder.format());
    let is_hdr_float = fmt_name.contains("F32")
        || fmt_name.contains("F16")
        || fmt_name.contains("BC6H");

    if is_hdr_float {
        let px_count = (width as usize)
            .checked_mul(height as usize)
            .ok_or("Dimensão DDS inválida")?;
        let mut floats = vec![0.0_f32; px_count * 4];
        let byte_slice = unsafe {
            std::slice::from_raw_parts_mut(
                floats.as_mut_ptr() as *mut u8,
                floats.len() * std::mem::size_of::<f32>(),
            )
        };
        if let Some(view) = dds::ImageViewMut::new(byte_slice, size, dds::ColorFormat::RGBA_F32) {
            if decoder.read_surface(view).is_ok() {
                let mut bytes = Vec::with_capacity(floats.len() * 4);
                for f in floats {
                    bytes.extend_from_slice(&f.to_le_bytes());
                }
                return Ok(DecodedImage {
                    width,
                    height,
                    format_label: format!("DDS ({fmt_name})"),
                    bit_depth: 32,
                    has_alpha: true,
                    pixel_format: "rgba32f",
                    color_space: "linear",
                    original_channels: 4,
                    data: bytes,
                });
            }
        }
    }

    let px_count = (width as usize)
        .checked_mul(height as usize)
        .ok_or("Dimensão DDS inválida")?;
    let mut data = vec![0_u8; px_count * 4];
    let view = dds::ImageViewMut::new(&mut data, size, dds::ColorFormat::RGBA_U8)
        .ok_or("Falha ao alocar buffer RGBA para DDS")?;
    decoder
        .read_surface(view)
        .map_err(|e| format!("Falha ao decodificar superfície DDS ({fmt_name}): {e}"))?;

    let has_alpha = rgba8_has_transparency(&data);
    Ok(DecodedImage {
        width,
        height,
        format_label: format!("DDS ({fmt_name})"),
        bit_depth: 8,
        has_alpha,
        pixel_format: "rgba8",
        color_space: if fmt_name.contains("SRGB") { "srgb" } else { "linear" },
        original_channels: if has_alpha { 4 } else { 3 },
        data,
    })
}

fn decode_psd(path: &Path) -> Result<DecodedImage, String> {
    let bytes = std::fs::read(path).map_err(|e| format!("Falha ao abrir PSD: {e}"))?;
    let psd = psd::Psd::from_bytes(&bytes).map_err(|e| format!("PSD inválido: {e:?}"))?;
    let width = psd.width();
    let height = psd.height();
    let data = psd.rgba();
    let has_alpha = rgba8_has_transparency(&data);
    Ok(DecodedImage {
        width,
        height,
        format_label: "PSD".to_string(),
        bit_depth: 8,
        has_alpha,
        pixel_format: "rgba8",
        color_space: "srgb",
        original_channels: 4,
        data,
    })
}

fn decode_ktx2(path: &Path) -> Result<DecodedImage, String> {
    let bytes = std::fs::read(path).map_err(|e| format!("Falha ao abrir KTX2: {e}"))?;
    let reader = ktx2::Reader::new(&bytes).map_err(|e| format!("KTX2 inválido: {e:?}"))?;
    let header = reader.header();
    let width = header.pixel_width;
    let height = header.pixel_height.max(1);

    if header.supercompression_scheme.is_some() {
        return Err(
            "KTX2 com supercompressão Basis/Zstd — use o inspetor 3D ou descompacte para RGBA8."
                .to_string(),
        );
    }

    let level0 = reader
        .levels()
        .next()
        .ok_or("KTX2 não possui níveis de imagem.")?;
    let raw = level0.data;
    let px_count = (width as usize)
        .checked_mul(height as usize)
        .ok_or("Dimensão KTX2 inválida")?;

    let fmt = header.format.ok_or("Formato KTX2 ausente.")?;
    let (data, orig_ch, color_space) = match fmt {
        ktx2::Format::R8G8B8A8_UNORM | ktx2::Format::R8G8B8A8_SRGB => {
            if raw.len() < px_count * 4 {
                return Err("Dados KTX2 truncados.".to_string());
            }
            let cs = if fmt == ktx2::Format::R8G8B8A8_SRGB {
                "srgb"
            } else {
                "linear"
            };
            (raw[..px_count * 4].to_vec(), 4, cs)
        }
        ktx2::Format::R8G8B8_UNORM | ktx2::Format::R8G8B8_SRGB => {
            if raw.len() < px_count * 3 {
                return Err("Dados KTX2 truncados.".to_string());
            }
            let mut rgba = Vec::with_capacity(px_count * 4);
            for rgb in raw[..px_count * 3].chunks_exact(3) {
                rgba.extend_from_slice(&[rgb[0], rgb[1], rgb[2], 255]);
            }
            let cs = if fmt == ktx2::Format::R8G8B8_SRGB {
                "srgb"
            } else {
                "linear"
            };
            (rgba, 3, cs)
        }
        ktx2::Format::R8G8_UNORM => {
            if raw.len() < px_count * 2 {
                return Err("Dados KTX2 truncados.".to_string());
            }
            let mut rgba = Vec::with_capacity(px_count * 4);
            for rg in raw[..px_count * 2].chunks_exact(2) {
                rgba.extend_from_slice(&[rg[0], rg[1], 0, 255]);
            }
            (rgba, 2, "linear")
        }
        ktx2::Format::R8_UNORM => {
            if raw.len() < px_count {
                return Err("Dados KTX2 truncados.".to_string());
            }
            let mut rgba = Vec::with_capacity(px_count * 4);
            for &r in &raw[..px_count] {
                rgba.extend_from_slice(&[r, r, r, 255]);
            }
            (rgba, 1, "linear")
        }
        other => {
            return Err(format!(
                "Formato KTX2 comprimido ({other:?}) ainda não suportado no modo 2D direto."
            ));
        }
    };

    let has_alpha = rgba8_has_transparency(&data);
    Ok(DecodedImage {
        width,
        height,
        format_label: format!("KTX2 ({fmt:?})"),
        bit_depth: 8,
        has_alpha,
        pixel_format: "rgba8",
        color_space,
        original_channels: orig_ch,
        data,
    })
}

fn decode_standard_or_hdr(path: &Path, ext: &str) -> Result<DecodedImage, String> {
    let reader = ImageReader::open(path)
        .map_err(|e| format!("Falha ao abrir imagem: {e}"))?
        .with_guessed_format()
        .map_err(|e| format!("Formato de imagem não reconhecido: {e}"))?;

    let dyn_img = reader
        .decode()
        .map_err(|e| format!("Falha ao decodificar imagem: {e}"))?;
    let color_type = dyn_img.color();
    let width = dyn_img.width();
    let height = dyn_img.height();

    let (bit_depth, orig_channels) = match color_type {
        ColorType::L8 => (8, 1),
        ColorType::La8 => (8, 2),
        ColorType::Rgb8 => (8, 3),
        ColorType::Rgba8 => (8, 4),
        ColorType::L16 => (16, 1),
        ColorType::La16 => (16, 2),
        ColorType::Rgb16 => (16, 3),
        ColorType::Rgba16 => (16, 4),
        ColorType::Rgb32F => (32, 3),
        ColorType::Rgba32F => (32, 4),
        _ => (8, 4),
    };

    if ext == "exr" || ext == "hdr" || matches!(color_type, ColorType::Rgb32F | ColorType::Rgba32F)
    {
        let rgba_f32 = dyn_img.into_rgba32f();
        let raw_floats = rgba_f32.as_raw();
        let mut data = Vec::with_capacity(raw_floats.len() * 4);
        for &val in raw_floats {
            data.extend_from_slice(&val.to_le_bytes());
        }
        let has_alpha = raw_floats
            .chunks_exact(4)
            .any(|px| (px[3] - 1.0).abs() > 0.001);
        return Ok(DecodedImage {
            width,
            height,
            format_label: ext.to_ascii_uppercase(),
            bit_depth: 32,
            has_alpha,
            pixel_format: "rgba32f",
            color_space: "linear",
            original_channels: orig_channels,
            data,
        });
    }

    // `into_rgba8()` preserves exact unpremultiplied R/G/B even when alpha == 0.
    let rgba8 = dyn_img.into_rgba8();
    let data = rgba8.into_raw();
    let has_alpha = rgba8_has_transparency(&data);

    Ok(DecodedImage {
        width,
        height,
        format_label: ext.to_ascii_uppercase(),
        bit_depth,
        has_alpha,
        pixel_format: "rgba8",
        color_space: "srgb",
        original_channels: orig_channels,
        data,
    })
}

pub fn decode_image_file(path: &Path) -> Result<DecodedImage, String> {
    if !path.is_file() {
        return Err(format!("Arquivo não encontrado: {}", path.display()));
    }
    let ext = path
        .extension()
        .and_then(|s| s.to_str())
        .unwrap_or("")
        .to_ascii_lowercase();

    match ext.as_str() {
        "dds" => decode_dds(path),
        "psd" => decode_psd(path),
        "ktx2" => decode_ktx2(path),
        _ => decode_standard_or_hdr(path, &ext),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use image::{ImageFormat, Rgba, RgbaImage};

    #[test]
    fn preserves_rgb_values_under_zero_alpha_for_png_and_tga() {
        let dir = std::env::temp_dir().join("megaview_test_decoders");
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();

        let mut img = RgbaImage::new(2, 2);
        // Pixel (0,0): R=210, G=142, B=18, A=0 (must NOT be premultiplied to 0!)
        img.put_pixel(0, 0, Rgba([210, 142, 18, 0]));
        img.put_pixel(1, 0, Rgba([10, 200, 30, 255]));
        img.put_pixel(0, 1, Rgba([50, 60, 70, 128]));
        img.put_pixel(1, 1, Rgba([255, 255, 255, 255]));

        for (name, fmt) in [("test_orm.png", ImageFormat::Png), ("test_orm.tga", ImageFormat::Tga)] {
            let p = dir.join(name);
            img.save_with_format(&p, fmt).unwrap();
            let decoded = decode_image_file(&p).unwrap();
            assert_eq!(decoded.width, 2);
            assert_eq!(decoded.height, 2);
            assert!(decoded.has_alpha);
            assert_eq!(&decoded.data[0..4], &[210, 142, 18, 0]);
            assert_eq!(&decoded.data[4..8], &[10, 200, 30, 255]);
        }

        let _ = std::fs::remove_dir_all(&dir);
    }
}
