//! Quitting while agents work: the windows go at once, the agents finish, and then the app ends by itself.
use std::sync::atomic::Ordering;
use std::time::Duration;

use tauri::{AppHandle, Manager};
use tauri_plugin_window_state::{AppHandleExt, StateFlags};

use crate::{Shared, notify};

/// How many agents work. None: the engine did not answer in time.
async fn working(app: &AppHandle) -> Option<usize> {
	let asked = app.state::<Shared>().engine.call(r#"{"method":"session.running","params":{}}"#);
	let answer = tokio::time::timeout(Duration::from_secs(3), asked).await.ok()?;
	// An engine that ended has none.
	Some(answer.ok().and_then(|list| serde_json::from_str::<Vec<String>>(&list).ok()).map_or(0, |list| list.len()))
}

pub fn quit(app: &AppHandle) {
	let app = app.clone();
	tauri::async_runtime::spawn(async move {
		let left = &app.state::<Shared>().left;
		if left.swap(true, Ordering::Relaxed) { return; }
		let count = working(&app).await.unwrap_or(0);
		if count == 0 { return app.exit(0); }
		let _ = app.save_window_state(StateFlags::all());
		for window in app.webview_windows().values() { let _ = window.destroy(); }
		#[cfg(target_os = "macos")]
		let _ = app.set_activation_policy(tauri::ActivationPolicy::Accessory);
		let name = &app.package_info().name;
		let body = match count {
			1 => format!("An agent finishes its work in the background, then {name} quits."),
			_ => format!("{count} agents finish their work in the background, then {name} quits."),
		};
		notify::show(&app, name.clone(), body, notify::APP.into());
		// Opened again, it stays.
		while left.load(Ordering::Relaxed) {
			if working(&app).await == Some(0) { return app.exit(0); }
			tokio::time::sleep(Duration::from_secs(2)).await;
		}
	});
}

/// The Dock's Quit and other programs' ask macOS itself, which Tauri does not pass on. Shutting down or logging out is not held up.
#[cfg(target_os = "macos")]
pub fn listen(app: &AppHandle) {
	use std::sync::OnceLock;

	use objc2::runtime::{AnyClass, AnyObject, Imp, Sel};
	use objc2::{class, ffi, msg_send, sel};

	static APP: OnceLock<AppHandle> = OnceLock::new();
	/// `why?`: there when the system ends the person's session.
	const REASON: u32 = u32::from_be_bytes(*b"why?");
	const CANCEL: usize = 0;
	const NOW: usize = 1;

	extern "C-unwind" fn should_terminate(_: *mut AnyObject, _: Sel, _: *mut AnyObject) -> usize {
		// SAFETY: plain messages to AppKit's own objects, on the main thread that calls this.
		let ends: *mut AnyObject = unsafe {
			let manager: *mut AnyObject = msg_send![class!(NSAppleEventManager), sharedAppleEventManager];
			let event: *mut AnyObject = msg_send![manager, currentAppleEvent];
			msg_send![event, attributeDescriptorForKeyword: REASON]
		};
		let Some(app) = APP.get().filter(|_| ends.is_null()) else { return NOW };
		quit(app);
		CANCEL
	}
	let _ = APP.set(app.clone());
	// SAFETY: the signature is the one of `applicationShouldTerminate:`, which the delegate of tao does not have.
	unsafe {
		let shared: *mut AnyObject = msg_send![class!(NSApplication), sharedApplication];
		let delegate: *mut AnyObject = msg_send![shared, delegate];
		let Some(object) = delegate.as_ref() else { return };
		let class: *const AnyClass = object.class();
		let method = std::mem::transmute::<extern "C-unwind" fn(*mut AnyObject, Sel, *mut AnyObject) -> usize, Imp>(should_terminate);
		ffi::class_addMethod(class.cast_mut(), sel!(applicationShouldTerminate:), method, c"Q@:@".as_ptr());
		// AppKit looks at what a delegate answers when it gets it.
		let _: () = msg_send![shared, setDelegate: delegate];
	}
}
