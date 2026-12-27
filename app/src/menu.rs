//! The menu bar of macOS. Copy, paste and undo work in the page there only because they are here.
use tauri::menu::{AboutMetadata, Menu, MenuItem, PredefinedMenuItem as Item, Submenu};
use tauri::{AppHandle, Wry};

pub fn make(app: &AppHandle) -> tauri::Result<Menu<Wry>> {
	let name = &app.package_info().name;
	let line = || Item::separator(app);
	// Without their keys: the page has them, and a person may change them there.
	let command = |title: &str, id: &str| MenuItem::with_id(app, id, title, true, None::<&str>);
	let keyed = |title: &str, id: &str, keys: &str| MenuItem::with_id(app, id, title, true, Some(keys));
	Menu::with_items(app, &[
		&Submenu::with_items(app, name, true, &[
			&Item::about(app, Some(&format!("{} {name}", "About")), Some(AboutMetadata::default()))?, &line()?,
			&command("Settings…", "settings")?, &line()?,
			&Item::hide(app, Some(&format!("{} {name}", "Hide")))?, &Item::hide_others(app, Some("Hide Others"))?, &line()?,
			&keyed(&format!("{} {name}", "Quit"), "app:quit", "Cmd+Q")?,
		])?,
		&Submenu::with_items(app, "File", true, &[
			&command("New Session", "new")?, &command("New Session Beside", "pane")?, &command("New Window", "window")?, &line()?,
			&command("Archive Session", "archive")?, &keyed("Close Window", "app:close", "Cmd+Alt+W")?,
		])?,
		&Submenu::with_items(app, "Edit", true, &[
			&Item::undo(app, Some("Undo"))?, &Item::redo(app, Some("Redo"))?, &line()?,
			&Item::cut(app, Some("Cut"))?, &Item::copy(app, Some("Copy"))?, &Item::paste(app, Some("Paste"))?, &Item::select_all(app, Some("Select All"))?, &line()?,
			&command("Find…", "find")?,
		])?,
		&Submenu::with_items(app, "View", true, &[
			&command("Command Bar", "palette")?, &command("Sidebar", "sidebar")?, &command("Side Panel", "panel")?, &line()?,
			&command("Reload Plugins", "reload")?, &line()?, &Item::fullscreen(app, Some("Enter Full Screen"))?,
		])?,
		&Submenu::with_id_and_items(app, tauri::menu::WINDOW_SUBMENU_ID, "Window", true, &[&Item::minimize(app, Some("Minimize"))?, &Item::maximize(app, Some("Zoom"))?])?,
		&Submenu::with_id_and_items(app, tauri::menu::HELP_SUBMENU_ID, "Help", true, &[&command("Documentation", "app:help")?])?,
	])
}
