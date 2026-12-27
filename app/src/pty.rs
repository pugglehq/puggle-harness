//! A terminal of Windows for the engine, whose Bun has them on other systems only: `window --pty <cols> <rows> <program> …`.
//! In: `d`, four bytes of length and what was typed, or `r`, two bytes of columns and two of rows. Out: what it prints.
use std::io::{Read, Write};
use std::sync::{Arc, Mutex};

use portable_pty::{CommandBuilder, PtySize, native_pty_system};

const WHERE: &[u8] = b"\x1b[6n";

pub fn run(args: &[String]) -> Result<u32, Box<dyn std::error::Error>> {
	let size = |cols, rows| PtySize { cols, rows, pixel_width: 0, pixel_height: 0 };
	let pair = native_pty_system().openpty(size(args[0].parse()?, args[1].parse()?))?;
	let mut command = CommandBuilder::new(&args[2]);
	command.args(&args[3..]);
	command.cwd(std::env::current_dir()?);
	let mut child = pair.slave.spawn_command(command)?;
	drop(pair.slave);
	let (mut reader, writer) = (pair.master.try_clone_reader()?, Arc::new(Mutex::new(pair.master.take_writer()?)));
	let answers = writer.clone();
	let mut killer = child.clone_killer();
	std::thread::spawn(move || {
		let mut out = std::io::stdout();
		let mut chunk = [0; 8192];
		let mut asked = false;
		while let Ok(size @ 1..) = reader.read(&mut chunk) {
			let mut text = &chunk[..size];
			// Windows asks where the cursor is before anything else, and waits: nobody may be looking at this terminal.
			if !asked && let Some(at) = text.windows(WHERE.len()).position(|w| w == WHERE) {
				asked = true;
				let mut writer = answers.lock().unwrap();
				let _ = writer.write_all(b"\x1b[1;1R").and_then(|()| writer.flush());
				if out.write_all(&text[..at]).is_err() { break; }
				text = &text[at + WHERE.len()..];
			}
			if out.write_all(text).and_then(|()| out.flush()).is_err() { break; }
		}
	});
	std::thread::spawn(move || {
		let mut input = std::io::stdin();
		let mut next = || -> std::io::Result<()> {
			let mut head = [0; 5];
			input.read_exact(&mut head)?;
			if head[0] == b'r' {
				let _ = pair.master.resize(size(u16::from_be_bytes([head[1], head[2]]), u16::from_be_bytes([head[3], head[4]])));
				return Ok(());
			}
			let mut text = vec![0; u32::from_be_bytes([head[1], head[2], head[3], head[4]]) as usize];
			input.read_exact(&mut text)?;
			let mut writer = writer.lock().unwrap();
			writer.write_all(&text)?;
			writer.flush()
		};
		while next().is_ok() {}
		// Whoever asked for it is gone.
		let _ = killer.kill();
	});
	let code = child.wait()?.exit_code();
	std::thread::sleep(std::time::Duration::from_millis(80));
	Ok(code)
}
