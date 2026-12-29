/**
 * Keeps terminals running while the app is closed: a process of its own, which the app starts with the
 * first terminal and finds again later. It ends when it has no terminal left and nobody asks for one.
 * It stands alone, since it may be older than the app that talks to it: change PROTOCOL with the wire.
 *
 * JSON lines on a socket only its owner can open. In: `{ id, op, … }`. Out: `{ id, result | error }`,
 * `{ output, data }` in base64, and `{ ended }`.
 *
 * Windows has named pipes, which others on the device may open: there the first line is a key of the data folder. Its
 * terminals are the window's program, `--pty`.
 */
import { chmodSync, existsSync, rmSync } from "node:fs";
import type { Socket } from "bun";

export const PROTOCOL = 1;
const KEPT = 1024 * 1024;
const windows = process.platform === "win32";

interface Kept {
	session: string;
	title: string;
	startedAt: number;
	child: any;
	chunks: Uint8Array[];
	size: number;
}
type Client = Socket<{ text: TextDecoder; rest: string; out: Uint8Array[]; known: boolean }>;

/** The same as Bun's own, through app/src/pty.rs. */
function onWindows(command: string[], { cwd, env, terminal: { cols, rows, data } }: any) {
	const child: any = Bun.spawn([process.env.PUGGLE_WINDOW!, "--pty", String(cols), String(rows), ...command], {
		cwd,
		env,
		stdin: "pipe",
		stdout: "pipe",
		stderr: "ignore",
		windowsHide: true,
	});
	const send = (kind: string, a: number, body = new Uint8Array()) => {
		const head = new DataView(new ArrayBuffer(5));
		head.setUint8(0, kind.charCodeAt(0));
		head.setUint32(1, a);
		child.stdin.write(new Uint8Array(head.buffer));
		child.stdin.write(body);
		void child.stdin.flush();
	};
	void (async () => {
		for await (const chunk of child.stdout) data(null, chunk);
	})();
	return {
		exited: child.exited,
		kill: () => child.kill(),
		terminal: {
			write: (text: string) => {
				const bytes = new TextEncoder().encode(text);
				send("d", bytes.length, bytes);
			},
			resize: (cols: number, rows: number) => send("r", cols * 65536 + rows),
		},
	};
}

export async function serve(path: string, key = "") {
	const all = new Map<string, Kept>();
	const clients = new Set<Client>();
	const flush = (c: Client) => {
		while (c.data.out.length) {
			const next = c.data.out[0];
			const wrote = c.write(next);
			if (wrote < next.length) {
				c.data.out[0] = next.subarray(Math.max(0, wrote));
				return;
			}
			c.data.out.shift();
		}
	};
	const send = (c: Client, message: object) => {
		c.data.out.push(new TextEncoder().encode(`${JSON.stringify(message)}\n`));
		flush(c);
	};
	const tell = (message: object) => clients.forEach((c) => c.data.known && send(c, message));

	const ops: Record<string, (m: any) => unknown> = {
		open({ terminal, session, title, command, cwd, env, cols, rows }) {
			const t: Kept = { session, title, startedAt: Date.now(), chunks: [], size: 0, child: null };
			t.child = (windows ? onWindows : (Bun.spawn as any))(command, {
				cwd,
				env: { ...process.env, ...env, TERM: "xterm-256color", COLORTERM: "truecolor" },
				terminal: {
					cols,
					rows,
					data(_: unknown, bytes: Uint8Array) {
						const copy = new Uint8Array(bytes);
						t.chunks.push(copy);
						t.size += copy.length;
						while (t.size > KEPT && t.chunks.length > 1) t.size -= t.chunks.shift()!.length;
						tell({ output: terminal, data: Buffer.from(copy).toString("base64") });
					},
				},
			} as any);
			all.set(terminal, t);
			// Its last words may come a moment after its end.
			void t.child.exited.then(() =>
				setTimeout(() => {
					all.delete(terminal);
					tell({ ended: terminal });
					rest();
				}, 30),
			);
		},
		list: () => [...all].map(([id, { session, title, startedAt }]) => ({ id, session, title, startedAt })),
		write: ({ terminal, text }) => void all.get(terminal)?.child.terminal.write(text),
		resize: ({ terminal, cols, rows }) => void all.get(terminal)?.child.terminal.resize(cols, rows),
		scrollback: ({ terminal }) => Buffer.concat(all.get(terminal)?.chunks ?? []).toString("base64"),
		close({ terminal }) {
			const t = all.get(terminal);
			if (!t) return;
			t.child.kill("SIGHUP");
			// One that ignores that is not asked twice.
			setTimeout(() => all.has(terminal) && t.child.kill("SIGKILL"), 2000);
		},
	};

	let ending: Timer | undefined;
	const rest = () => {
		clearTimeout(ending);
		if (!all.size && !clients.size)
			ending = setTimeout(() => {
				if (!windows) rmSync(path, { force: true });
				process.exit(0);
			}, 5000);
	};
	const listen = () => {
		if (!windows) rmSync(path, { force: true });
		const server = Bun.listen<Client["data"]>({
			unix: path,
			socket: {
				open(c) {
					c.data = { text: new TextDecoder(), rest: "", out: [], known: !key };
					clients.add(c);
					rest();
				},
				close(c) {
					clients.delete(c);
					rest();
				},
				error(c) {
					clients.delete(c);
				},
				drain: flush,
				data(c, bytes) {
					const lines = (c.data.rest + c.data.text.decode(bytes, { stream: true })).split("\n");
					c.data.rest = lines.pop()!;
					for (const line of lines) {
						if (!c.data.known) {
							c.data.known = line === key;
							if (!c.data.known) return void c.end();
							continue;
						}
						const m = JSON.parse(line);
						try {
							send(c, { id: m.id, result: ops[m.op](m) ?? null });
						} catch (error) {
							send(c, { id: m.id, error: error instanceof Error ? error.message : String(error) });
						}
					}
				},
			},
		});
		if (!windows) chmodSync(path, 0o600);
		return server;
	};
	listen();
	rest();
	// The system sweeps its temporary folder now and then: whoever comes next must find the socket.
	if (!windows) setInterval(() => existsSync(path) || listen(), 30_000).unref();
}

if (import.meta.main) {
	const path = process.argv[2];
	// Two windows may start one at once: the second leaves the first alone.
	const taken = await Bun.connect({ unix: path, socket: { data() {} } }).then(
		(s) => (s.end(), true),
		() => false,
	);
	if (taken) process.exit(0);
	process.on("SIGHUP", () => {});
	await serve(path, process.env.PUGGLE_KEEPER_KEY);
}
