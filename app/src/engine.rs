//! The engine's process: Bun, running engine/main.ts. JSON lines go in and come out; nothing here reads them.
use std::collections::HashMap;
use std::fs::File;
use std::io::{BufRead, BufReader, Read, Write};
use std::path::PathBuf;
use std::process::{Child, ChildStdin, Command, Stdio};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use tokio::sync::oneshot;

type Answer = Result<String, String>;

pub struct Engine {
	/// Where the engine, its plugins and the page are.
	pub resources: PathBuf,
	pub data: PathBuf,
	version: String,
	inner: Mutex<Inner>,
	on_event: Box<dyn Fn(Vec<String>) + Send + Sync>,
	on_stopped: Box<dyn Fn(String) + Send + Sync>,
}
#[derive(Default)]
struct Inner {
	child: Option<Child>,
	input: Option<ChildStdin>,
	waiting: HashMap<u64, oneshot::Sender<Answer>>,
	next: u64,
	/// Which start is meant: an old process's end says nothing of the new one.
	turn: u64,
}

impl Engine {
	pub fn new(resources: PathBuf, data: PathBuf, version: String, on_event: impl Fn(Vec<String>) + Send + Sync + 'static, on_stopped: impl Fn(String) + Send + Sync + 'static) -> Arc<Self> {
		Arc::new(Self { resources, data, version, inner: Mutex::default(), on_event: Box::new(on_event), on_stopped: Box::new(on_stopped) })
	}

	/// `safe` leaves the person's own plugins out.
	pub fn start(self: &Arc<Self>, safe: bool) {
		let mut command = Command::new(self.resources.join("bin").join(if cfg!(windows) { "bun.exe" } else { "bun" }));
		command.arg(self.resources.join("engine/main.js"))
			.env("PUGGLE_PLUGINS", self.resources.join("plugins"))
			.env("PUGGLE_APP_CONFIG", self.resources.join("app.config.json"))
			.env("PUGGLE_VERSION", &self.version)
			.stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::piped());
		if let Ok(program) = std::env::current_exe() {
			command.env("PUGGLE_WINDOW", program);
		}
		if safe { command.env("PUGGLE_SAFE", "1"); }
		if let Some(home) = std::env::home_dir() { command.current_dir(home); }
		#[cfg(windows)]
		{
			use std::os::windows::process::CommandExt;
			command.creation_flags(0x0800_0000); // CREATE_NO_WINDOW
		}
		let mut child = match command.spawn() {
			Ok(child) => child,
			Err(error) => return (self.on_stopped)(format!("{}: {error}", self.resources.display())),
		};
		let (stdout, stderr) = (child.stdout.take().unwrap(), child.stderr.take().unwrap());
		let turn = {
			let mut inner = self.inner.lock().unwrap();
			inner.turn += 1;
			inner.input = child.stdin.take();
			inner.child = Some(child);
			inner.turn
		};
		crate::trace("engine started");
		let log = self.log(stderr);
		let engine = self.clone();
		std::thread::spawn(move || {
			let mut lines = BufReader::with_capacity(1 << 16, stdout);
			let mut events = Vec::new();
			let mut line = Vec::new();
			while lines.read_until(b'\n', &mut line).unwrap_or(0) > 0 {
				let text = String::from_utf8_lossy(&line).trim_end().to_string();
				line.clear();
				match answer(&text) {
					Some((id, result)) => {
						// An event from before an answer is seen before it.
						if !events.is_empty() { (engine.on_event)(std::mem::take(&mut events)); }
						if let Some(to) = engine.inner.lock().unwrap().waiting.remove(&id) { let _ = to.send(result); }
					}
					None if !text.is_empty() => events.push(text),
					None => {}
				}
				// What has already come goes out as one.
				if !events.is_empty() && !lines.buffer().contains(&b'\n') { (engine.on_event)(std::mem::take(&mut events)); }
			}
			let words = log.join().unwrap_or_default();
			engine.ended(turn, words);
		});
	}

	/// What the engine and its plugins print, kept in one file that begins anew at each start. Answers the end of it.
	fn log(&self, mut from: impl Read + Send + 'static) -> std::thread::JoinHandle<String> {
		let _ = std::fs::create_dir_all(&self.data);
		let mut file = private(&self.data.join("engine.log")).ok();
		std::thread::spawn(move || {
			let mut last = Vec::new();
			let mut chunk = [0; 4096];
			while let Ok(size @ 1..) = from.read(&mut chunk) {
				let _ = std::io::stderr().write_all(&chunk[..size]);
				if let Some(file) = &mut file { let _ = file.write_all(&chunk[..size]); }
				last.extend_from_slice(&chunk[..size]);
				if last.len() > 1200 { last.drain(..last.len() - 1200); }
			}
			String::from_utf8_lossy(&last).trim().to_string()
		})
	}

	fn ended(&self, turn: u64, words: String) {
		let mut inner = self.inner.lock().unwrap();
		if inner.turn != turn { return; }
		let expected = inner.input.is_none();
		if let Some(mut child) = inner.child.take() { let _ = child.wait(); }
		inner.input = None;
		// Dropped senders answer every call that waits.
		inner.waiting.clear();
		drop(inner);
		if !expected { (self.on_stopped)(words); }
	}

	/// Calls a method. `message` is `{"method":…,"params":…}`.
	pub fn call(&self, message: &str) -> impl Future<Output = Answer> + Send + use<> {
		let (to, answer) = oneshot::channel();
		let mut inner = self.inner.lock().unwrap();
		inner.next += 1;
		let id = inner.next;
		let line = format!("{{\"id\":{id},{}\n", message.strip_prefix('{').unwrap_or("}"));
		// A dead engine's pipe drops the sender, which is the answer.
		if inner.input.as_mut().is_some_and(|input| input.write_all(line.as_bytes()).is_ok()) { inner.waiting.insert(id, to); }
		async { answer.await.unwrap_or_else(|_| Err("the engine stopped".into())) }
	}

	/// Closing its input asks it to end; it ends its own children first.
	pub fn stop(&self) {
		let child = {
			let mut inner = self.inner.lock().unwrap();
			inner.input = None;
			inner.child.take()
		};
		let Some(mut child) = child else { return };
		let until = Instant::now() + Duration::from_secs(5);
		while matches!(child.try_wait(), Ok(None)) {
			if Instant::now() > until {
				let _ = child.kill();
				let _ = child.wait();
				break;
			}
			std::thread::sleep(Duration::from_millis(10));
		}
	}
}

/// engine/main.ts writes `{"id":7,"result":…}`, `{"id":7,"error":"…"}`, or an event: `{"type":…}`.
fn answer(line: &str) -> Option<(u64, Answer)> {
	let (id, body) = line.strip_prefix("{\"id\":")?.split_once(',')?;
	let (id, body) = (id.parse().ok()?, body.strip_suffix('}')?);
	Some((id, match body.strip_prefix("\"result\":") {
		Some(result) => Ok(result.to_string()),
		None => Err(body.strip_prefix("\"error\":").and_then(|e| serde_json::from_str(e).ok()).unwrap_or_else(|| body.to_string())),
	}))
}

fn private(path: &std::path::Path) -> std::io::Result<File> {
	let mut options = File::options();
	options.write(true).create(true).truncate(true);
	#[cfg(unix)]
	{
		use std::os::unix::fs::OpenOptionsExt;
		options.mode(0o600);
	}
	options.open(path)
}

#[cfg(test)]
mod tests {
	use super::answer;
	#[test]
	fn answers_and_events() {
		assert_eq!(answer(r#"{"id":7,"result":{"a":"}"}}"#), Some((7, Ok(r#"{"a":"}"}"#.into()))));
		assert_eq!(answer(r#"{"id":8,"error":"no \"x\""}"#), Some((8, Err("no \"x\"".into()))));
		assert_eq!(answer(r#"{"type":"ready"}"#), None);
	}
}
