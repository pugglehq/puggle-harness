//! Runs on an SSH host for as long as the app is connected. It takes requests on stdin and answers on
//! stdout, many at once, so a file costs one trip and not a new shell. When the connection goes, it
//! ends every command it still runs, then itself. It opens no port and keeps nothing.
//!
//! A frame is `length: u32, id: u32, kind: u8, payload`, numbers in big endian; `length` counts what
//! follows it. A text in a payload is its length and its bytes. Change MAGIC with any of this.

use std::collections::HashMap;
use std::fs;
use std::io::{self, Read, Write};
use std::os::unix::fs::PermissionsExt;
use std::os::unix::process::{CommandExt, ExitStatusExt};
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::mpsc::{channel, RecvTimeoutError};
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::{Duration, Instant};

/// What comes before it on stdout is a login script's.
const MAGIC: &[u8] = b"\0HNS1\n";

mod op {
    pub const EXEC: u8 = 1;
    pub const CANCEL: u8 = 2;
    pub const READ: u8 = 3;
    pub const WRITE: u8 = 4;
    pub const LIST: u8 = 5;
    pub const FILES: u8 = 6;
    pub const RUN: u8 = 7;
}
mod answer {
    pub const DONE: u8 = 0;
    pub const ERROR: u8 = 1;
    pub const CHUNK: u8 = 2;
}

const LARGEST_FILE: u64 = 50 * 1024 * 1024;
const LARGEST_FRAME: usize = 128 * 1024 * 1024;
const MOST_FILES: usize = 60_000;

extern "C" {
    fn kill(pid: i32, signal: i32) -> i32;
}
const SIGKILL: i32 = 9;

fn end_group(pid: u32) {
    // SAFETY: a plain system call; the group is one this process made.
    unsafe {
        kill(-(pid as i32), SIGKILL);
    }
}

type Out = Arc<Mutex<io::Stdout>>;
/// Commands that run, by their request: the process, and whether it was cancelled.
type Running = Arc<Mutex<HashMap<u32, (u32, bool)>>>;

fn send(out: &Out, id: u32, kind: u8, payload: &[u8]) {
    let mut frame = Vec::with_capacity(9 + payload.len());
    frame.extend((payload.len() as u32 + 5).to_be_bytes());
    frame.extend(id.to_be_bytes());
    frame.push(kind);
    frame.extend(payload);
    let mut out = out.lock().unwrap();
    // The connection is gone: stdin says so too, and ends everything.
    let _ = out.write_all(&frame).and_then(|_| out.flush());
}

struct Payload<'a>(&'a [u8]);

impl<'a> Payload<'a> {
    fn number(&mut self) -> io::Result<u32> {
        let (head, rest) = self.0.split_first_chunk::<4>().ok_or_else(broken)?;
        self.0 = rest;
        Ok(u32::from_be_bytes(*head))
    }
    fn text(&mut self) -> io::Result<String> {
        let length = self.number()? as usize;
        if length > self.0.len() {
            return Err(broken());
        }
        let (text, rest) = self.0.split_at(length);
        self.0 = rest;
        String::from_utf8(text.to_vec()).map_err(|_| broken())
    }
}

fn broken() -> io::Error {
    io::Error::new(io::ErrorKind::InvalidData, "a broken request")
}

fn main() {
    let mut input = io::stdin().lock();
    let out: Out = Arc::new(Mutex::new(io::stdout()));
    let running: Running = Default::default();
    {
        let mut out = out.lock().unwrap();
        if out.write_all(MAGIC).and_then(|_| out.flush()).is_err() {
            return;
        }
    }
    loop {
        let mut head = [0u8; 4];
        if input.read_exact(&mut head).is_err() {
            break;
        }
        let length = u32::from_be_bytes(head) as usize;
        if !(5..=LARGEST_FRAME).contains(&length) {
            break;
        }
        let mut frame = vec![0u8; length];
        if input.read_exact(&mut frame).is_err() {
            break;
        }
        let id = u32::from_be_bytes([frame[0], frame[1], frame[2], frame[3]]);
        let kind = frame[4];
        if kind == op::CANCEL {
            if let Some((pid, cancelled)) = running.lock().unwrap().get_mut(&id) {
                *cancelled = true;
                end_group(*pid);
            }
            continue;
        }
        let (out, running) = (out.clone(), running.clone());
        thread::spawn(move || match serve(kind, id, Payload(&frame[5..]), &out, &running) {
            Ok(payload) => send(&out, id, answer::DONE, &payload),
            Err(error) => send(&out, id, answer::ERROR, error.to_string().as_bytes()),
        });
    }
    for (pid, _) in running.lock().unwrap().values() {
        end_group(*pid);
    }
}

fn serve(kind: u8, id: u32, mut payload: Payload, out: &Out, running: &Running) -> io::Result<Vec<u8>> {
    match kind {
        op::EXEC => {
            let (folder, command, timeout) = (payload.text()?, payload.text()?, payload.number()?);
            exec(id, &folder, &command, timeout, out, running)
        }
        op::RUN => {
            let (folder, command) = (payload.text()?, payload.text()?);
            run(id, &folder, &command, payload.0, running)
        }
        op::READ => read(&PathBuf::from(payload.text()?)),
        op::WRITE => {
            let path = PathBuf::from(payload.text()?);
            write(&path, payload.0).map(|_| vec![])
        }
        op::LIST => list(&PathBuf::from(payload.text()?)),
        op::FILES => files(&PathBuf::from(payload.text()?)),
        _ => Err(io::Error::new(io::ErrorKind::Unsupported, "not supported")),
    }
}

fn shell(folder: &str, command: &str) -> Command {
    let mut c = Command::new("bash");
    c.arg("-c").arg(command).current_dir(folder).process_group(0);
    c
}

fn start(mut command: Command, folder: &str) -> io::Result<std::process::Child> {
    command.spawn().map_err(|e| {
        let why = if Path::new(folder).is_dir() { "bash did not start".to_string() } else { format!("the folder {folder} does not exist") };
        io::Error::new(e.kind(), format!("{why} ({e})"))
    })
}

/// Output goes out as it comes, stdout and stderr together. Answers how it ended (0 by itself, 1 out of
/// time, 2 cancelled), whether it has a code, and the code.
fn exec(id: u32, folder: &str, command: &str, timeout: u32, out: &Out, running: &Running) -> io::Result<Vec<u8>> {
    let mut c = shell(folder, command);
    c.stdin(Stdio::null()).stdout(Stdio::piped()).stderr(Stdio::piped());
    let mut child = start(c, folder)?;
    let pid = child.id();
    running.lock().unwrap().insert(id, (pid, false));

    // After the answer nothing more goes out, also from a background process that still prints.
    let open = Arc::new(Mutex::new(true));
    let (closed, both_closed) = channel::<()>();
    let pipes: [Box<dyn Read + Send>; 2] = [Box::new(child.stdout.take().unwrap()), Box::new(child.stderr.take().unwrap())];
    for mut pipe in pipes {
        let (out, open, closed) = (out.clone(), open.clone(), closed.clone());
        thread::spawn(move || {
            let mut buffer = vec![0u8; 32 * 1024];
            while let Ok(n) = pipe.read(&mut buffer) {
                let open = open.lock().unwrap();
                if n == 0 || !*open {
                    break;
                }
                send(&out, id, answer::CHUNK, &buffer[..n]);
            }
            drop(closed);
        });
    }
    drop(closed);

    let (ended, end) = channel();
    thread::spawn(move || {
        let _ = ended.send(child.wait());
    });
    let mut timed_out = false;
    let status = if timeout == 0 {
        end.recv().map_err(|_| broken())?
    } else {
        match end.recv_timeout(Duration::from_millis(timeout as u64)) {
            Err(RecvTimeoutError::Timeout) => {
                timed_out = true;
                end_group(pid);
                end.recv().map_err(|_| broken())?
            }
            other => other.map_err(|_| broken())?,
        }
    }?;
    let cancelled = running.lock().unwrap().remove(&id).is_some_and(|(_, c)| c);
    // A background process may hold the pipes open: wait for it only briefly.
    let _ = both_closed.recv_timeout(Duration::from_millis(250));
    *open.lock().unwrap() = false;
    let how = if cancelled { 2 } else { timed_out as u8 };
    let mut answer = vec![how, status.signal().is_none() as u8];
    answer.extend(status.code().unwrap_or(0).to_be_bytes());
    Ok(answer)
}

/// The whole of stdout. What it said on stderr is the error when it fails.
fn run(id: u32, folder: &str, command: &str, input: &[u8], running: &Running) -> io::Result<Vec<u8>> {
    let mut c = shell(folder, command);
    c.stdin(if input.is_empty() { Stdio::null() } else { Stdio::piped() }).stdout(Stdio::piped()).stderr(Stdio::piped());
    let mut child = start(c, folder)?;
    running.lock().unwrap().insert(id, (child.id(), false));
    let stdin = child.stdin.take();
    let output = thread::scope(|scope| {
        if let Some(mut stdin) = stdin {
            // One that reads nothing closes early: its own answer says what matters.
            scope.spawn(move || stdin.write_all(input));
        }
        child.wait_with_output()
    });
    running.lock().unwrap().remove(&id);
    let output = output?;
    if output.status.success() {
        return Ok(output.stdout);
    }
    let said = String::from_utf8_lossy(&output.stderr).trim().to_string();
    Err(io::Error::other(if said.is_empty() { output.status.to_string() } else { said }))
}

fn at(path: &Path, error: io::Error) -> io::Error {
    io::Error::new(error.kind(), format!("{}: {error}", path.display()))
}

fn read(path: &Path) -> io::Result<Vec<u8>> {
    let info = fs::metadata(path).map_err(|e| at(path, e))?;
    if info.is_dir() {
        return Err(io::Error::other(format!("{} is a folder", path.display())));
    }
    if info.len() > LARGEST_FILE {
        return Err(io::Error::other(format!("{} is larger than 50 MB", path.display())));
    }
    fs::read(path).map_err(|e| at(path, e))
}

/// Through a temporary file, so a crash never leaves half a file.
fn write(path: &Path, bytes: &[u8]) -> io::Result<()> {
    // Writing through a link changes its target, and keeps the link.
    let target = fs::canonicalize(path).unwrap_or_else(|_| path.to_path_buf());
    let folder = target.parent().ok_or_else(broken)?;
    fs::create_dir_all(folder).map_err(|e| at(folder, e))?;
    let unique = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_nanos()).unwrap_or(0);
    let draft = folder.join(format!(".{}-{unique}-{:?}.tmp", std::process::id(), thread::current().id()));
    let done = (|| {
        let mut file = fs::File::create_new(&draft)?;
        file.write_all(bytes)?;
        if let Ok(old) = fs::metadata(&target) {
            fs::set_permissions(&draft, fs::Permissions::from_mode(old.permissions().mode()))?;
        }
        fs::rename(&draft, &target)
    })();
    if done.is_err() {
        let _ = fs::remove_file(&draft);
    }
    done.map_err(|e| at(path, e))
}

/// Names after a `d` or an `f`, each ended by a zero: a name may hold anything else.
fn list(path: &Path) -> io::Result<Vec<u8>> {
    let mut out = Vec::new();
    for entry in fs::read_dir(path).map_err(|e| at(path, e))? {
        let entry = entry?;
        // Follows a link: one to a folder opens as a folder.
        out.push(if fs::metadata(entry.path()).is_ok_and(|m| m.is_dir()) { b'd' } else { b'f' });
        out.extend(entry.file_name().to_string_lossy().as_bytes());
        out.push(0);
    }
    Ok(out)
}

/// Every file git does not ignore; without git, every file but those of `.git` and `node_modules`.
fn files(folder: &Path) -> io::Result<Vec<u8>> {
    let git = Command::new("git").args(["ls-files", "-coz", "--exclude-standard"]).current_dir(folder).stdin(Stdio::null()).stderr(Stdio::null()).output();
    if let Ok(output) = git {
        if output.status.success() {
            return Ok(output.stdout);
        }
    }
    let (mut out, mut count) = (Vec::new(), 0);
    let mut open = vec![PathBuf::new()];
    let end = Instant::now() + Duration::from_secs(10);
    while let Some(inside) = open.pop() {
        let Ok(entries) = fs::read_dir(folder.join(&inside)) else { continue };
        for entry in entries.flatten() {
            let path = inside.join(entry.file_name());
            match entry.file_type() {
                Ok(t) if t.is_dir() => {
                    if entry.file_name() != ".git" && entry.file_name() != "node_modules" {
                        open.push(path);
                    }
                }
                Ok(_) => {
                    out.extend(path.to_string_lossy().as_bytes());
                    out.push(0);
                    count += 1;
                }
                Err(_) => {}
            }
        }
        if count >= MOST_FILES || Instant::now() > end {
            break;
        }
    }
    Ok(out)
}
