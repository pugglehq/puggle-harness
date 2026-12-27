//! The window, on macOS, Windows and Linux. It carries text between the page and the engine, and does what a page cannot.
#![cfg_attr(windows, windows_subsystem = "windows")]

mod engine;
#[cfg(target_os = "macos")]
mod menu;
mod notify;
#[cfg(windows)]
mod pty;
mod quit;
mod schemes;

use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::time::SystemTime;

use serde_json::{Value, json};
use tauri::webview::{Color, NewWindowResponse};
use tauri::{AppHandle, Manager, RunEvent, State, Theme, UserAttentionType, WebviewUrl, WebviewWindow, WebviewWindowBuilder, WindowEvent};
use tauri_plugin_dialog::{DialogExt, MessageDialogButtons, MessageDialogKind, MessageDialogResult};
use tauri_plugin_opener::OpenerExt;
use tauri_plugin_window_state::{AppHandleExt, StateFlags, WindowExt};

use engine::Engine;

struct Shared {
	engine: Arc<Engine>,
	/// Only the page reads it: a widget's frame may see the commands on Windows, and is refused.
	key: String,
	/// Events from before a window's page listens.
	early: Mutex<HashMap<String, Vec<String>>>,
	count: AtomicU64,
	/// The person quit, and agents still work.
	left: AtomicBool,
}

/// Prints how long the start took to reach a step, with `PUGGLE_TRACE` set.
pub fn trace(step: &str) {
	static BEGAN: std::sync::OnceLock<SystemTime> = std::sync::OnceLock::new();
	let began = BEGAN.get_or_init(SystemTime::now);
	if std::env::var_os("PUGGLE_TRACE").is_some() { eprintln!("{step}: {} ms", began.elapsed().unwrap_or_default().as_millis()); }
}

// Windows

fn open_window(app: &AppHandle) -> tauri::Result<WebviewWindow> {
	let shared = app.state::<Shared>();
	if shared.left.swap(false, Ordering::Relaxed) {
		#[cfg(target_os = "macos")]
		app.set_activation_policy(tauri::ActivationPolicy::Regular)?;
	}
	let label = if app.get_webview_window("main").is_none() { "main".into() } else { format!("window-{}", shared.count.fetch_add(1, Ordering::Relaxed)) };
	shared.early.lock().unwrap().insert(label.clone(), vec![]);
	let mut window = WebviewWindowBuilder::new(app, &label, WebviewUrl::CustomProtocol("app://localhost/index.html".parse().unwrap()))
		.title(&app.package_info().name).inner_size(1280.0, 820.0).min_inner_size(640.0, 440.0).center().visible(false)
		.accept_first_mouse(true).disable_drag_drop_handler().devtools(std::env::var_os("PUGGLE_INSPECT").is_some())
		// The page stays the page. What a person presses comes through `openUrl`.
		.on_navigation(|url| matches!(url.scheme(), "app" | "widget" | "about") || matches!(url.host_str(), Some("app.localhost" | "widget.localhost")))
		.on_new_window(|_, _| NewWindowResponse::Deny);
	#[cfg(target_os = "macos")]
	{
		window = window.title_bar_style(tauri::TitleBarStyle::Overlay).hidden_title(true).traffic_light_position(tauri::LogicalPosition::new(19.0, 28.0));
	}
	// Elsewhere the page draws the window's buttons.
	#[cfg(not(target_os = "macos"))]
	{
		window = window.decorations(false);
	}
	if let Some(script) = std::env::var_os("PUGGLE_SMOKE").and_then(|file| std::fs::read_to_string(file).ok()) { window = window.initialization_script(script); }
	let window = window.build()?;
	// The color of the page's start, so nothing flashes.
	let dark = window.theme().is_ok_and(|t| t == Theme::Dark);
	let _ = window.set_background_color(Some(if dark { Color(11, 11, 12, 255) } else { Color(245, 245, 245, 255) }));
	if label == "main" { let _ = window.restore_state(StateFlags::all() & !StateFlags::DECORATIONS & !StateFlags::VISIBLE); }
	window.show()?;
	window.set_focus()?;
	Ok(window)
}
fn focused(app: &AppHandle) -> Option<WebviewWindow> {
	let windows = app.webview_windows();
	windows.values().find(|w| w.is_focused().unwrap_or(false)).or_else(|| windows.values().next()).cloned()
}
fn focus_or_open(app: &AppHandle) -> Option<WebviewWindow> {
	let window = focused(app).or_else(|| open_window(app).ok())?;
	let _ = window.unminimize();
	let _ = window.set_focus();
	Some(window)
}
/// Hands events to a page, as one list. JSON is JavaScript.
fn receive(window: &WebviewWindow, events: &[String]) {
	if let Some(waiting) = window.state::<Shared>().early.lock().unwrap().get_mut(window.label()) { return waiting.extend_from_slice(events); }
	let _ = window.eval(format!("globalThis.__events([{}])", events.join(",")));
}
pub fn open_session(app: &AppHandle, session: &str) {
	let Some(window) = focus_or_open(app) else { return };
	if session != notify::APP { receive(&window, &[json!({ "type": "openSession", "sessionId": session }).to_string()]); }
}
/// Without a window no page tells the person. engine/main.ts writes `type` first.
fn tell(app: &AppHandle, events: &[String]) {
	for event in events.iter().filter(|e| e.starts_with("{\"type\":\"attention\"")) {
		let Ok(event) = serde_json::from_str::<Value>(event) else { continue };
		let session = event["sessionId"].as_str().unwrap_or_default();
		notify::show(app, event["title"].as_str().unwrap_or_default().into(), notify::body(event["waits"] == true), session.into());
		let unread = json!({ "method": "session.update", "params": { "sessionId": session, "unread": true } });
		tauri::async_runtime::spawn(app.state::<Shared>().engine.call(&unread.to_string()));
	}
}
fn reload(app: &AppHandle) {
	for (label, window) in app.webview_windows() {
		app.state::<Shared>().early.lock().unwrap().insert(label, vec![]);
		let _ = window.reload();
	}
}

fn engine_stopped(app: &AppHandle, words: String) {
	// Nobody looks, and nothing is left to wait for: quit.rs ends the app.
	if app.state::<Shared>().left.load(Ordering::Relaxed) { return; }
	let name = &app.package_info().name;
	let (title, again, safe, quit) = (format!("{name}’s engine stopped"), "Start again", "Without my plugins", "Quit");
	let after = app.clone();
	app.dialog().message(if words.is_empty() { again.into() } else { words }).title(title).kind(MessageDialogKind::Error)
		.buttons(MessageDialogButtons::YesNoCancelCustom(again.into(), safe.into(), quit.into()))
		.show_with_result(move |chosen| match chosen {
			// A plugin that breaks the engine must not lock its owner out.
			MessageDialogResult::Yes => restart(&after, false),
			MessageDialogResult::Custom(text) if text == again => restart(&after, false),
			MessageDialogResult::No => restart(&after, true),
			MessageDialogResult::Custom(text) if text == safe => restart(&after, true),
			_ => after.exit(1),
		});
}
fn restart(app: &AppHandle, safe: bool) {
	let engine = &app.state::<Shared>().engine;
	engine.stop();
	engine.start(safe || std::env::var_os("PUGGLE_SAFE").is_some());
	reload(app);
}

// What the page calls

#[tauri::command]
async fn engine(shared: State<'_, Shared>, key: String, message: String) -> Result<String, String> {
	if key != shared.key || !message.starts_with('{') { return Err("refused".into()); }
	shared.engine.call(&message).await
}

#[tauri::command]
async fn native(app: AppHandle, window: WebviewWindow, shared: State<'_, Shared>, key: String, action: String, params: Value) -> Result<Value, String> {
	if key != shared.key { return Err("refused".into()); }
	let text = |name: &str| params[name].as_str().unwrap_or_default().to_string();
	let said = |e: tauri::Error| e.to_string();
	let path = |p: Option<tauri_plugin_dialog::FilePath>| p.and_then(|p| p.into_path().ok()).map_or(Value::Null, |p| json!(p));
	match action.as_str() {
		"listening" => {
			trace("page ready");
			let waiting = shared.early.lock().unwrap().remove(window.label()).unwrap_or_default();
			if !waiting.is_empty() { receive(&window, &waiting); }
		}
		"openUrl" => {
			let url = text("url");
			if ["https://", "http://", "mailto:"].iter().any(|s| url.starts_with(s)) { app.opener().open_url(url, None::<&str>).map_err(|e| e.to_string())?; }
		}
		"reveal" => {
			let path = PathBuf::from(text("path"));
			if path.is_dir() { app.opener().open_path(path.to_string_lossy(), None::<&str>) } else { app.opener().reveal_item_in_dir(&path) }.map_err(|e| e.to_string())?;
		}
		"pickFolder" | "pickFile" | "pickSave" => {
			let dialog = app.dialog().file().set_parent(&window);
			let (to, picked) = tokio::sync::oneshot::channel();
			let done = move |p| { let _ = to.send(p); };
			match action.as_str() {
				"pickFolder" => dialog.pick_folder(done),
				"pickFile" => dialog.pick_file(done),
				_ => dialog.set_file_name(text("name")).save_file(done),
			}
			return Ok(path(picked.await.unwrap_or(None)));
		}
		"drag" => window.start_dragging().map_err(said)?,
		"zoom" => if window.is_maximized().map_err(said)? { window.unmaximize() } else { window.maximize() }.map_err(said)?,
		"minimize" => window.minimize().map_err(said)?,
		"close" => window.close().map_err(said)?,
		"look" => window.set_theme(params["dark"].as_bool().map(|dark| if dark { Theme::Dark } else { Theme::Light })).map_err(said)?,
		"notify" => if !app.webview_windows().values().any(|w| w.is_focused().unwrap_or(false)) {
			let title = Some(text("title")).filter(|t| !t.is_empty()).unwrap_or_else(|| app.package_info().name.clone());
			notify::show(&app, title, notify::body(params["waits"] == true), text("session"));
			let _ = window.request_user_attention(Some(UserAttentionType::Informational));
		},
		"newWindow" => drop(open_window(&app).map_err(said)?),
		"restart" => {
			// The answer goes with the engine that is about to end.
			let app = app.clone();
			std::thread::spawn(move || restart(&app, false));
		}
		_ => {}
	}
	Ok(Value::Null)
}

fn main() {
	trace("launched");
	#[cfg(windows)]
	{
		let args: Vec<String> = std::env::args().skip(1).collect();
		if args.first().is_some_and(|a| a == "--pty") { std::process::exit(pty::run(&args[1..]).map_or(1, |code| code as i32)); }
	}
	let mut builder = tauri::Builder::default();
	// macOS does this by itself. An app with a home of its own is another one.
	if cfg!(not(target_os = "macos")) && std::env::var_os("PUGGLE_HOME").is_none() { builder = builder.plugin(tauri_plugin_single_instance::init(|app, _, _| drop(focus_or_open(app)))); }
	#[cfg(target_os = "macos")]
	{
		builder = builder.on_web_content_process_terminate(|webview| drop(webview.reload()));
	}
	let app = builder
		.plugin(tauri_plugin_dialog::init())
		.plugin(tauri_plugin_opener::init())
		.plugin(tauri_plugin_window_state::Builder::new().skip_initial_state("main").with_filter(|label| label == "main").build())
		.register_uri_scheme_protocol("app", |context, request| {
			let shared = context.app_handle().state::<Shared>();
			schemes::file(&shared.engine, &shared.key, &request)
		})
		.register_asynchronous_uri_scheme_protocol("widget", |context, request, responder| {
			let engine = context.app_handle().state::<Shared>().engine.clone();
			tauri::async_runtime::spawn(async move { responder.respond(schemes::widget(&engine, request).await) });
		})
		.invoke_handler(tauri::generate_handler![engine, native])
		.on_menu_event(|app, event| match event.id().as_ref() {
			"app:quit" => quit::quit(app),
			"app:close" => if let Some(window) = focused(app) { let _ = window.close(); },
			"app:help" => { let _ = app.opener().open_path(app.state::<Shared>().engine.resources.join("docs").to_string_lossy(), None::<&str>); }
			// The page's commands, by their ids.
			id => if let Some(window) = focus_or_open(app) { receive(&window, &[json!({ "type": "menu", "command": id }).to_string()]); },
		})
		.setup(|app| {
			let handle = app.handle().clone();
			let resources = match std::env::var_os("PUGGLE_RESOURCES") { Some(path) => path.into(), None => app.path().resource_dir()?.join("app") };
			let data = match std::env::var_os("PUGGLE_HOME") { Some(home) => PathBuf::from(home).join("data"), None => app.path().app_data_dir()? };
			let (events, stopped) = (handle.clone(), handle.clone());
			let engine = Engine::new(resources, data, app.package_info().version.to_string(),
				move |list| {
					let windows = events.webview_windows();
					if windows.is_empty() { tell(&events, &list) }
					for window in windows.values() { receive(window, &list) }
				},
				move |words| engine_stopped(&stopped, words));
			app.manage(Shared { engine: engine.clone(), key: format!("{:032x}", u128::from_ne_bytes(random())), early: Mutex::default(), count: AtomicU64::new(1), left: AtomicBool::new(false) });
			engine.start(std::env::var_os("PUGGLE_SAFE").is_some());
			#[cfg(target_os = "macos")]
			{
				app.set_menu(menu::make(&handle)?)?;
				notify::listen(&handle);
				quit::listen(&handle);
			}
			open_window(&handle)?;
			Ok(())
		})
		.on_window_event(|window, event| match event {
			// In full screen macOS hides the window's buttons, and the room for them goes too.
			WindowEvent::Resized(_) => if let Some(view) = window.app_handle().get_webview_window(window.label()) {
				let (full, large) = (window.is_fullscreen().unwrap_or(false), window.is_maximized().unwrap_or(false));
				let _ = view.eval(format!("document.documentElement?.toggleAttribute('data-fullscreen', {full}), document.documentElement?.toggleAttribute('data-maximized', {large})"));
			},
			WindowEvent::Destroyed => { window.state::<Shared>().early.lock().unwrap().remove(window.label()); }
			_ => {}
		})
		.build(tauri::generate_context!())
		.expect("the window could not start");
	app.run(|app, event| match event {
		// The last window closed. That is no end on macOS, and elsewhere it is once no agent works.
		RunEvent::ExitRequested { api, code: None, .. } => {
			api.prevent_exit();
			if cfg!(not(target_os = "macos")) { quit::quit(app); }
		}
		#[cfg(target_os = "macos")]
		RunEvent::Reopen { has_visible_windows: false, .. } => drop(focus_or_open(app)),
		// The engine ends first, so what it started ends with it.
		RunEvent::Exit => {
			let _ = app.save_window_state(StateFlags::all());
			app.state::<Shared>().engine.stop();
		}
		_ => {}
	});
}
fn random() -> [u8; 16] {
	let mut bytes = [0; 16];
	getrandom::fill(&mut bytes).expect("the system has no random numbers");
	bytes
}
