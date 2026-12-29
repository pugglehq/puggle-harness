import { existsSync, lstatSync, mkdirSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { isAbsolute, join } from "node:path";
import type { Assistant, Block, Host, Session, SessionContext, Usage } from "./api.ts";

/** The product's name and folders: app.config.json, and nowhere else. */
export const app: { name: string; slug: string; identifier: string } = JSON.parse(
	readFileSync(process.env.PUGGLE_APP_CONFIG ?? join(import.meta.dir, "../app.config.json"), "utf8"),
);

export const definePlugin = (setup: (host: Host) => void | Promise<void>) => setup;
export const newId = () => Bun.randomUUIDv7();
export const errorText = (error: unknown): string => (error instanceof Error ? error.message : String(error));
export const decode = (bytes: Uint8Array) => new TextDecoder().decode(bytes);
/** Quotes a word for a POSIX shell. */
export const quote = (word: string) => `'${word.replaceAll("'", "'\\''")}'`;
export const textOf = (content: Block[]) => content.flatMap((b) => (b.type === "text" ? [b.text] : [])).join("\n");
export const contextOf = (s: Session): SessionContext => ({
	sessionId: s.id,
	folder: s.folder,
	machine: s.machine,
	provider: s.provider,
	model: s.model,
	title: s.title,
});

export const noUsage = (): Usage => ({ input: 0, output: 0, cacheRead: 0, cacheWrite: 0, cost: 0 });
/** The answer that stands for one that did not come. */
export const failed = (s: Session, error: string): Assistant => ({
	role: "assistant",
	content: [],
	provider: s.provider,
	model: s.model,
	usage: noUsage(),
	stop: "error",
	error,
});

/** Whole lines, from byte chunks cut anywhere. */
export function cutLines(): (chunk: Uint8Array) => string[] {
	const text = new TextDecoder();
	let rest = "";
	return (chunk) => {
		const lines = (rest + text.decode(chunk, { stream: true })).split("\n");
		rest = lines.pop()!;
		return lines;
	};
}

/** What a call works on, in a few words: a command, a file, a title. */
export function about(input: any): string {
	if (!input || typeof input !== "object") return "";
	const text =
		input.command ??
		input.path ??
		input.file_path ??
		input.task ??
		input.name ??
		input.title ??
		input.action ??
		Object.values(input).find((v) => typeof v === "string") ??
		"";
	return String(text).split("\n")[0].slice(0, 160);
}

/** The last whole lines that fit into what a model should get at once. */
export function tail(text: string, lines = 2000, bytes = 50 * 1024): { text: string; cut: boolean } {
	const all = text.split("\n");
	const kept: string[] = [];
	let size = 0;
	// A last line break is no line of its own.
	for (let i = all.length - 1; i >= 0 && kept.length < lines + (text.endsWith("\n") ? 1 : 0); i--) {
		size += Buffer.byteLength(all[i]) + 1;
		if (size > bytes + 1) break;
		kept.unshift(all[i]);
	}
	if (kept.length === 0 || (kept.length === 1 && kept[0] === "" && all.length > 1)) {
		const end = Buffer.from(text)
			.subarray(-bytes)
			.toString("utf8")
			.replace(/^\ufffd+/, "");
		return { text: end, cut: end.length < text.length };
	}
	return { text: kept.join("\n"), cut: kept.length < all.length };
}

export const windows = process.platform === "win32";

let path: Promise<string> | undefined;
/** An app started from the Finder has a bare PATH: this is the one of the person's login shell. */
export function shellPath(): Promise<string> {
	if (process.env.PUGGLE_PATH) return Promise.resolve(process.env.PUGGLE_PATH);
	if (windows) return Promise.resolve(process.env.PATH ?? "");
	return (path ??= (async () => {
		const inherited = process.env.PATH ?? "";
		try {
			const mark = "__PUGGLE_PATH__";
			const shell = Bun.spawn([process.env.SHELL ?? "/bin/sh", "-ilc", `printf '${mark}%s${mark}' "$PATH"`], {
				stdin: "ignore",
				stderr: "ignore",
				timeout: 5000,
			});
			return (await new Response(shell.stdout).text()).split(mark)[1] || inherited;
		} catch {
			return inherited;
		}
	})());
}

/** The variables a program of the person starts with. */
export const environment = async (more: Record<string, string | undefined> = {}) => ({ ...process.env, PATH: await shellPath(), ...more });

export async function findProgram(name: string): Promise<string | null> {
	if (/[\\/]/.test(name)) return existsSync(name) ? name : null;
	return Bun.which(name, { PATH: await shellPath() });
}

/** The shell commands run in. Windows has the one of Git: its own `bash` is another system's. */
export async function bash(): Promise<string> {
	if (!windows) return "/bin/bash";
	const git = await findProgram("git");
	const places = [
		process.env.PUGGLE_BASH,
		git && join(git, "../../bin/bash.exe"),
		join(process.env.ProgramFiles ?? "C:\\Program Files", "Git/bin/bash.exe"),
		join(process.env.LOCALAPPDATA ?? "", "Programs/Git/bin/bash.exe"),
	];
	const found = places.find((p) => p && existsSync(p));
	if (!found) throw new Error("Git for Windows is not installed: commands run in its bash (https://git-scm.com/download/win)");
	return found;
}

/** A folder for sockets that only this person can open, with a short path: a socket's holds about 100 bytes, and macOS's own temporary folder takes half. */
export function socketFolder(): string {
	if (windows) throw new Error("Windows has no such folder");
	const uid = process.getuid!();
	const folder = `/tmp/hns-${uid}`;
	try {
		mkdirSync(folder, { mode: 0o700 });
	} catch {}
	const found = lstatSync(folder);
	if (!found.isDirectory() || found.uid !== uid || (found.mode & 0o077) !== 0) throw new Error(`${folder} is not this person's alone`);
	return folder;
}

/** Runs a program to its end; what it said on stderr is the error when it fails. */
export async function run(
	command: string[],
	options: { cwd?: string; input?: Uint8Array; timeout?: number; signal?: AbortSignal; env?: Record<string, string> } = {},
): Promise<Uint8Array> {
	const program = await findProgram(command[0]);
	if (!program) throw new Error(`${command[0]} is not installed`);
	const child = Bun.spawn([program, ...command.slice(1)], {
		cwd: options.cwd,
		env: await environment(options.env),
		stdin: options.input ?? "ignore",
		stdout: "pipe",
		stderr: "pipe",
		timeout: options.timeout ?? 60_000,
		signal: options.signal,
	});
	const [out, err, code] = await Promise.all([new Response(child.stdout).bytes(), new Response(child.stderr).text(), child.exited]);
	if (code !== 0) throw new Error(err.trim() || `${command[0]} ended with ${child.signalCode ?? code}`);
	return out;
}

export function defaultPaths(builtin: string) {
	const home = homedir();
	const root = process.env.PUGGLE_HOME;
	const config = root
		? join(root, "config")
		: join(isAbsolute(process.env.XDG_CONFIG_HOME ?? "") ? process.env.XDG_CONFIG_HOME! : join(home, ".config"), app.slug);
	// The same as the window's: app/src/main.rs asks Tauri for it.
	const system = windows
		? (process.env.APPDATA ?? join(home, "AppData/Roaming"))
		: process.platform === "darwin"
			? join(home, "Library/Application Support")
			: (process.env.XDG_DATA_HOME ?? join(home, ".local/share"));
	return { config, data: root ? join(root, "data") : join(system, app.identifier), builtin, docs: join(builtin, "../docs"), home };
}
