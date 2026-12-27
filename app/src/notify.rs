//! Notifications whose press opens a session. Each system has its own way to say it was pressed.
#[cfg(not(target_os = "macos"))]
use tauri::AppHandle;

/// In a session's place: a press opens the app alone.
pub const APP: &str = "app";

/// What a session's notification says: it is done, or it asks something.
pub fn body(waits: bool) -> String {
	let text = if waits { "The agent needs your input." } else { "The agent has finished." };
	text.into()
}

#[cfg(target_os = "linux")]
pub fn show(app: &AppHandle, title: String, body: String, session: String) {
	let app = app.clone();
	std::thread::spawn(move || {
		let made = notify_rust::Notification::new().appname(&app.package_info().name).summary(&title).body(&body).action("default", "Open").show();
		if let Ok(shown) = made { shown.wait_for_action(|action| if action == "default" { crate::open_session(&app, &session) }) }
	});
}

#[cfg(windows)]
pub fn show(app: &AppHandle, title: String, body: String, session: String) {
	let app = app.clone();
	let _ = tauri_winrt_notification::Toast::new(&app.config().identifier.clone()).title(&title).text1(&body).on_activated(move |_| {
		crate::open_session(&app, &session);
		Ok(())
	}).show();
}

#[cfg(target_os = "macos")]
pub use mac::{listen, show};
#[cfg(target_os = "macos")]
mod mac {
	use std::sync::OnceLock;

	use block2::{DynBlock, RcBlock};
	use objc2::rc::Retained;
	use objc2::runtime::{Bool, NSObject, NSObjectProtocol, ProtocolObject};
	use objc2::{AllocAnyThread, define_class, msg_send};
	use objc2_foundation::{NSBundle, NSError, NSString};
	use objc2_user_notifications::{UNAuthorizationOptions, UNMutableNotificationContent, UNNotificationRequest, UNNotificationResponse, UNUserNotificationCenter, UNUserNotificationCenterDelegate};
	use tauri::AppHandle;

	static APP: OnceLock<AppHandle> = OnceLock::new();

	define_class!(
		#[unsafe(super(NSObject))]
		struct Listener;
		unsafe impl NSObjectProtocol for Listener {}
		unsafe impl UNUserNotificationCenterDelegate for Listener {
			#[unsafe(method(userNotificationCenter:didReceiveNotificationResponse:withCompletionHandler:))]
			fn pressed(&self, _center: &UNUserNotificationCenter, response: &UNNotificationResponse, done: &DynBlock<dyn Fn()>) {
				// The notification's own name is the session's.
				let session = response.notification().request().identifier().to_string();
				if let Some(app) = APP.get() { crate::open_session(app, &session); }
				done.call(());
			}
		}
	);

	/// Only an app in a bundle may notify.
	fn center() -> Option<Retained<UNUserNotificationCenter>> { NSBundle::mainBundle().bundleIdentifier().map(|_| UNUserNotificationCenter::currentNotificationCenter()) }

	pub fn listen(app: &AppHandle) {
		let Some(center) = center() else { return };
		let _ = APP.set(app.clone());
		let listener: Retained<Listener> = unsafe { msg_send![Listener::alloc(), init] };
		center.setDelegate(Some(ProtocolObject::from_ref(&*listener)));
		// The center holds it weakly, and it lives as long as the app.
		std::mem::forget(listener);
	}
	pub fn show(_app: &AppHandle, title: String, body: String, session: String) {
		let Some(center) = center() else { return };
		let granted = RcBlock::new(move |yes: Bool, _: *mut NSError| {
			if !yes.as_bool() { return; }
			let content = UNMutableNotificationContent::new();
			content.setTitle(&NSString::from_str(&title));
			content.setBody(&NSString::from_str(&body));
			let request = UNNotificationRequest::requestWithIdentifier_content_trigger(&NSString::from_str(&session), &content, None);
			UNUserNotificationCenter::currentNotificationCenter().addNotificationRequest_withCompletionHandler(&request, None);
		});
		center.requestAuthorizationWithOptions_completionHandler(UNAuthorizationOptions::Alert | UNAuthorizationOptions::Sound, &granted);
	}
}
