use crate::decoders::decode_image_file;
use percent_encoding::percent_decode_str;
use std::path::Path;
use tauri::http::{header, Method, Request, Response, StatusCode};

fn extract_query_path(uri: &str) -> Option<String> {
    let (_, query) = uri.split_once('?')?;
    for pair in query.split('&') {
        if let Some((k, v)) = pair.split_once('=') {
            if k == "path" {
                let decoded = percent_decode_str(v).decode_utf8_lossy().to_string();
                return Some(decoded);
            }
        }
    }
    None
}

fn mime_for_ext(path: &Path) -> &'static str {
    match path
        .extension()
        .and_then(|s| s.to_str())
        .unwrap_or("")
        .to_ascii_lowercase()
        .as_str()
    {
        "png" => "image/png",
        "jpg" | "jpeg" => "image/jpeg",
        "webp" => "image/webp",
        "gif" => "image/gif",
        "bmp" => "image/bmp",
        "svg" => "image/svg+xml",
        "glb" => "model/gltf-binary",
        "gltf" => "model/gltf+json",
        "bin" => "application/octet-stream",
        "fbx" | "obj" | "mtl" | "stl" | "ply" | "dae" | "3ds" | "usdz" => {
            "application/octet-stream"
        }
        _ => "application/octet-stream",
    }
}

fn err_response(status: StatusCode, msg: &str) -> Response<Vec<u8>> {
    Response::builder()
        .status(status)
        .header(header::CONTENT_TYPE, "text/plain; charset=utf-8")
        .header(header::ACCESS_CONTROL_ALLOW_ORIGIN, "*")
        .body(msg.as_bytes().to_vec())
        .unwrap()
}

pub fn handle_megaview_protocol(request: &Request<Vec<u8>>) -> Response<Vec<u8>> {
    if request.method() == Method::OPTIONS {
        return Response::builder()
            .status(StatusCode::NO_CONTENT)
            .header(header::ACCESS_CONTROL_ALLOW_ORIGIN, "*")
            .header(header::ACCESS_CONTROL_ALLOW_METHODS, "GET, OPTIONS")
            .header(header::ACCESS_CONTROL_ALLOW_HEADERS, "*")
            .body(Vec::new())
            .unwrap();
    }

    let uri_str = request.uri().to_string();
    let route = request.uri().path();
    let Some(file_path_str) = extract_query_path(&uri_str) else {
        return err_response(StatusCode::BAD_REQUEST, "Parâmetro ?path= ausente.");
    };
    let path = Path::new(&file_path_str);

    match route {
        "/decode" => match decode_image_file(path) {
            Ok(img) => Response::builder()
                .status(StatusCode::OK)
                .header(header::CONTENT_TYPE, "application/octet-stream")
                .header(header::ACCESS_CONTROL_ALLOW_ORIGIN, "*")
                .header(
                    header::ACCESS_CONTROL_EXPOSE_HEADERS,
                    "X-Width, X-Height, X-Format, X-Bit-Depth, X-Has-Alpha, X-Pixel-Format, X-Original-Channels, X-Color-Space",
                )
                .header("X-Width", img.width.to_string())
                .header("X-Height", img.height.to_string())
                .header("X-Format", img.format_label)
                .header("X-Bit-Depth", img.bit_depth.to_string())
                .header("X-Has-Alpha", if img.has_alpha { "1" } else { "0" })
                .header("X-Pixel-Format", img.pixel_format)
                .header("X-Original-Channels", img.original_channels.to_string())
                .header("X-Color-Space", img.color_space)
                .body(img.data)
                .unwrap(),
            Err(e) => err_response(StatusCode::UNPROCESSABLE_ENTITY, &e),
        },
        "/raw" => match std::fs::read(path) {
            Ok(bytes) => Response::builder()
                .status(StatusCode::OK)
                .header(header::CONTENT_TYPE, mime_for_ext(path))
                .header(header::ACCESS_CONTROL_ALLOW_ORIGIN, "*")
                .body(bytes)
                .unwrap(),
            Err(e) => err_response(
                StatusCode::NOT_FOUND,
                &format!("Não foi possível ler {}: {e}", path.display()),
            ),
        },
        _ => err_response(StatusCode::NOT_FOUND, "Rota megaview:// desconhecida."),
    }
}
