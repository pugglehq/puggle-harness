//! What the page may load. Scripts come from the app and its plugins alone; the network is the engine's.
use std::path::{Component, Path};

use tauri::http::{Request, Response};

use crate::engine::Engine;

const PAGE: &str = "default-src 'none'; script-src 'self' app: 'wasm-unsafe-eval'; style-src 'self' app: 'unsafe-inline'; img-src 'self' app: data: blob:; font-src 'self' app: data:; connect-src 'self' app: data: ipc: http://ipc.localhost; worker-src 'self' app: blob:; frame-src widget: http://widget.localhost; media-src data: blob:";
const WIDGET: &str = "sandbox allow-scripts; default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; font-src data:; media-src data: blob:";

fn answer(status: u16, kind: &str, body: Vec<u8>, policy: &str) -> Response<Vec<u8>> {
	Response::builder().status(status).header("Content-Type", kind).header("Content-Security-Policy", policy).header("Cache-Control", "no-store").header("X-Content-Type-Options", "nosniff").body(body).unwrap()
}

/// `app://localhost/…`: the page, and at `plugins/` what the engine built of them. The page alone gets the key to the commands.
pub fn file(engine: &Engine, key: &str, request: &Request<Vec<u8>>) -> Response<Vec<u8>> {
	let path = request.uri().path().trim_start_matches('/');
	let (root, name) = match path.strip_prefix("plugins/") {
		Some(name) => (engine.data.join("build"), name),
		None => (engine.resources.join("page"), path),
	};
	// Never above its folder.
	if !Path::new(name).components().all(|c| matches!(c, Component::Normal(_))) { return answer(404, "text/plain", vec![], PAGE); }
	let Ok(mut body) = std::fs::read(root.join(name)) else { return answer(404, "text/plain", vec![], PAGE) };
	let kind = match name.rsplit('.').next().unwrap_or_default() {
		"html" => "text/html; charset=utf-8",
		"js" => "text/javascript; charset=utf-8",
		"css" => "text/css; charset=utf-8",
		"wasm" => "application/wasm",
		"svg" => "image/svg+xml",
		"png" => "image/png",
		_ => "application/octet-stream",
	};
	if path == "index.html" { body = String::from_utf8_lossy(&body).replace("<head>", &format!("<head><meta name=\"key\" content=\"{key}\" />")).into_bytes(); }
	answer(200, kind, body, PAGE)
}

/// `widget://localhost/<id>`: a page an agent wrote, on an origin of its own and without the network.
pub async fn widget(engine: &Engine, request: Request<Vec<u8>>) -> Response<Vec<u8>> {
	let id: String = request.uri().path().chars().filter(|c| c.is_ascii_alphanumeric() || *c == '-').collect();
	let page = engine.call(&format!("{{\"method\":\"widget.page\",\"params\":{{\"id\":\"{id}\"}}}}")).await;
	match page.ok().and_then(|text| serde_json::from_str::<String>(&text).ok()) {
		Some(text) => answer(200, "text/html; charset=utf-8", text.into_bytes(), WIDGET),
		None => answer(404, "text/plain", vec![], WIDGET),
	}
}
