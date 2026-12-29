/**
 * The engine's process. The window writes JSON lines `{ id, method, params }`; answers and events come
 * back the same way. The same file runs each session's process, which talks to this one.
 */
import { existsSync, mkdirSync, readdirSync, renameSync, rmSync, statSync, watch } from "node:fs";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { Kernel } from "./kernel.ts";
import { openStore } from "./store.ts";
import { defaultPaths, errorText, newId, shellPath, windows } from "./util.ts";
import { peer, Workers, type Wire } from "./workers.ts";

/** The main process, with every plugin. */
export async function start(emit: (event: any) => void, builtin = process.env.PUGGLE_PLUGINS ?? join(import.meta.dir, "../plugins")) {
	const paths = defaultPaths(builtin);
	for (const folder of [paths.config, paths.data]) mkdirSync(folder, { recursive: true, mode: 0o700 });
	restoreChosen(paths.data);
	void shellPath();
	const store = openStore(join(paths.data, "data.db"));
	if (!store.spaces().length) store.putSpace({ id: newId(), name: "Home", color: "dusk", icon: "", folder: null, position: 0 });
	const kernel = new Kernel(store, paths, emit);
	kernel.workers = new Workers(
		process.env.PUGGLE_HOME,
		builtin,
		async (sessionId, { call, name, args }) => {
			if (call === "method") return kernel.call(name, args[0]);
			if (call === "ask") return kernel.ask(name, { ...args[0], sessionId });
			const [method, ...rest] = args;
			if (name === "kernel" && method === "plan") return kernel.plan();
			if (name === "kernel") return kernel.workers!.everywhere(rest[0], rest[1]).then(() => kernel.call(rest[0], rest[1]));
			return (kernel.use({ service: name }) as any)[method](...rest);
		},
		(event) => kernel.emit(event),
		(sessionId, error) => kernel.emit({ type: "processEnded", sessionId, error }),
	);
	// The kernel's own methods. Everything else is a plugin's.
	kernel.serve("plugins.list", () => kernel.rows);
	kernel.serve("plugins.reload", () => kernel.reload());
	await kernel.reload();
	sweep(join(paths.data, "build"));
	return kernel;
}

/** A session's process: the same plugins, and the way back to the main one. */
async function startSession(session: string) {
	const paths = defaultPaths(process.env.PUGGLE_PLUGINS!);
	const send = (message: Wire) => void process.send!(message);
	const wire = peer(send, ({ name, args }) => kernel.call(name, args[0]));
	const kernel = new Kernel(openStore(join(paths.data, "data.db")), paths, (event) => send({ event }));
	kernel.session = session;
	kernel.main = {
		call: (method, params) => wire.ask("method", method, params),
		service: (name, method, args) => wire.ask("service", name, method, ...args),
		ask: (plugin, question) => wire.ask("ask", plugin, question),
	};
	kernel.serve("plugins.reload", () => kernel.reload().then(() => null));
	process.on("message", (message: Wire) => void wire.receive(message));
	const end = async () => {
		await Promise.race([kernel.close(), Bun.sleep(2500)]);
		process.exit(0);
	};
	process.on("disconnect", end);
	process.on("SIGTERM", end);
	await kernel.reload();
	send({ ready: true });
}

/** Puts a backup the person chose in place, before anything opens the database. The one it replaces is kept. */
function restoreChosen(data: string) {
	const chosen = join(data, "restore.db");
	if (!existsSync(chosen)) return;
	const backups = join(data, "backups");
	mkdirSync(backups, { recursive: true });
	const current = join(data, "data.db");
	if (existsSync(current)) {
		// Closing it first writes what is still in its log into it.
		openStore(current).close();
		// Windows holds it until the last process of the engine before this one has ended.
		for (let tries = 0; ; tries++)
			try {
				renameSync(current, join(backups, `before-restore-${Date.now()}.db`));
				break;
			} catch (error) {
				if (!windows || tries === 50) throw error;
				Bun.sleepSync(100);
			}
	}
	for (const rest of ["-wal", "-shm"]) rmSync(current + rest, { force: true });
	renameSync(chosen, current);
}

/** Old builds of plugins go after a week. */
function sweep(folder: string) {
	for (const file of existsSync(folder) ? readdirSync(folder) : []) {
		const path = join(folder, file);
		if (Date.now() - statSync(path).atimeMs > 7 * 86_400_000) rmSync(path, { force: true });
	}
}

if (import.meta.main) {
	// A plugin's own prints go to the log: stdout is the wire.
	console.log = console.info = console.debug = (...args) => console.error(...args);
	process.on("unhandledRejection", (error) => console.error("unhandled:", error));
	process.on("uncaughtException", (error) => console.error("uncaught:", error));
	if (process.env.PUGGLE_SESSION) await startSession(process.env.PUGGLE_SESSION);
	else await serveWindow();
}

async function serveWindow() {
	const out = Bun.stdout.writer();
	const send = (message: any) => {
		out.write(`${JSON.stringify(message)}\n`);
		void out.flush();
	};
	const began = performance.now();
	const kernel = await start(send);
	if (process.env.PUGGLE_TRACE)
		console.error(`engine ready: ${Math.round(performance.now() - began)} ms, process ${Math.round(performance.now())} ms`);
	send({ type: "ready" });
	if (process.env.PUGGLE_WATCH) {
		let timer: Timer | undefined;
		for (const folder of [kernel.paths.builtin, join(kernel.paths.config, "plugins")])
			if (existsSync(folder))
				watch(folder, { recursive: true }, () => {
					clearTimeout(timer);
					timer = setTimeout(() => void kernel.reload(), 150);
				});
	}
	const end = async () => {
		await Promise.race([kernel.close(), Bun.sleep(4500)]);
		process.exit(0);
	};
	const lines = createInterface({ input: process.stdin });
	lines.on("line", async (line) => {
		const { id, method, params } = JSON.parse(line);
		try {
			send({ id, result: await kernel.call(method, params) });
		} catch (error) {
			send({ id, error: errorText(error) });
		}
	});
	lines.on("close", end);
	process.on("SIGTERM", end);
	process.on("SIGINT", end);
}
