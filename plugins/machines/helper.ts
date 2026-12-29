/**
 * The way to the program in helper/ on an SSH host. The first connection puts it there, named by its
 * content, in the host's cache folder; it runs only while the app is connected.
 */
import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { decode, environment, quote, type ExecResult } from "puggle";
import { kept } from "./process.ts";

const MAGIC = new TextEncoder().encode("\0HNS1\n");
const MISSING = "\0HNS?";
const op = { exec: 1, cancel: 2, read: 3, write: 4, list: 5, files: 6, run: 7 };
/** An unused connection goes after this. */
const IDLE = 300_000;

function pack(...parts: (string | number | Uint8Array)[]): Uint8Array {
	const number = (n: number) => {
		const b = Buffer.alloc(4);
		b.writeUInt32BE(n);
		return b;
	};
	return Buffer.concat(
		parts.flatMap((p) =>
			typeof p === "number" ? [number(p)] : typeof p === "string" ? [number(Buffer.byteLength(p)), Buffer.from(p)] : [p],
		),
	);
}

/** The host cannot run it: plain ssh does the work there. */
export class Unsupported extends Error {}
/** The connection went. `sent`: the host may have begun what was asked. */
export class Lost extends Error {
	constructor(readonly sent: boolean) {
		super("the connection to the host was lost");
	}
}
interface Request {
	resolve(payload: Uint8Array): void;
	reject(error: Error): void;
	onChunk?(bytes: Uint8Array): void;
}

export class Helper {
	private waiting = new Map<number, Request>();
	private next = 0;
	private idle?: Timer;
	closed = false;

	private constructor(
		private child: Bun.Subprocess<"pipe", "pipe", "pipe">,
		private onClose: () => void,
	) {}

	static async connect(ssh: string[], folder: string, onClose: () => void): Promise<Helper> {
		const known: Record<string, string> = {};
		for (const name of existsSync(folder) ? readdirSync(folder) : [])
			if (name.includes("-"))
				known[name] = createHash("sha256")
					.update(readFileSync(join(folder, name)))
					.digest("hex")
					.slice(0, 16);
		if (!Object.keys(known).length) throw new Unsupported("this copy of the app has no helper");
		// biome-ignore lint/suspicious/noTemplateCurlyInString: a shell's own expansion, run on the other machine
		const place = 'd="${XDG_CACHE_HOME:-$HOME/.cache}/puggle"';
		// One trip when it is there already: the same command finds it and becomes it.
		const find = `case "$(uname -s)-$(uname -m)" in ${Object.entries(known)
			.map(([name, hash]) => `${name}) h=${hash};;`)
			.join(
				" ",
			)} *) printf '\\0HNS?none %s\\n' "$(uname -sm)"; exit;; esac; ${place}; f="$d/helper-$h"; [ -x "$f" ] && exec "$f"; printf '\\0HNS?%s\\n' "$h"`;
		for (let attempt = 0; ; attempt++) {
			const child = Bun.spawn([...ssh, `exec sh -c ${quote(find)}`], {
				stdin: "pipe",
				stdout: "pipe",
				stderr: "pipe",
				env: await environment(),
			});
			const helper = new Helper(child, onClose);
			const missing = await helper.greet();
			if (missing === null) return helper;
			const name = Object.keys(known).find((n) => known[n] === missing);
			if (!name || attempt)
				throw new Unsupported(name ? "the helper does not start there" : `no helper for ${missing.replace(/^none /, "")}`);
			// Whole or not at all, and for its owner alone.
			const put = `umask 077; ${place}; mkdir -p "$d" && t="$d/.helper-$$" && cat > "$t" && chmod 700 "$t" && mv -f "$t" "$d/helper-${missing}" && find "$d" -name 'helper-*' ! -name 'helper-${missing}' -mtime +30 -exec rm -f {} +`;
			const upload = Bun.spawn([...ssh, `exec sh -c ${quote(put)}`], {
				stdin: readFileSync(join(folder, name)),
				stdout: "ignore",
				stderr: "pipe",
				env: await environment(),
			});
			if ((await upload.exited) !== 0)
				throw new Unsupported((await new Response(upload.stderr).text()).trim() || "the helper could not be put there");
		}
	}

	/** Waits for its greeting. Null: it runs. Else what the host said is missing. */
	private async greet(): Promise<string | null> {
		const reader = this.child.stdout.getReader();
		const errors = new Response(this.child.stderr).text();
		let start: Uint8Array = new Uint8Array();
		for (;;) {
			const { value, done } = await reader.read();
			if (done) {
				const said = (await errors).trim();
				// 255 is ssh's own failure: no connection, no key. Anything else is the host's.
				if ((await this.child.exited) === 255) throw new Error(said || "ssh could not connect");
				throw new Unsupported(said || "the helper ended");
			}
			start = Buffer.concat([start, value]);
			const at = Buffer.from(start).indexOf(MAGIC);
			if (at >= 0) {
				void this.receive(reader, start.subarray(at + MAGIC.length));
				this.rest();
				return null;
			}
			const text = decode(start);
			const missing = text.indexOf(MISSING);
			if (missing >= 0 && text.indexOf("\n", missing) > 0) {
				this.child.kill();
				return text.slice(missing + MISSING.length, text.indexOf("\n", missing));
			}
			if (start.length > 1_000_000) {
				this.child.kill();
				throw new Unsupported("the host's login scripts print too much");
			}
		}
	}

	private async receive(reader: any, first: Uint8Array) {
		let parts: Uint8Array[] = [first];
		let size = first.length;
		const take = (n: number) => {
			const all = parts.length === 1 ? parts[0] : Buffer.concat(parts);
			parts = [all.subarray(n)];
			size -= n;
			return all.subarray(0, n);
		};
		let length = -1;
		try {
			for (;;) {
				while (size >= (length < 0 ? 4 : length)) {
					if (length < 0) {
						const b = take(4);
						length = new DataView(b.buffer, b.byteOffset).getUint32(0);
						continue;
					}
					const frame = take(length);
					length = -1;
					const id = new DataView(frame.buffer, frame.byteOffset).getUint32(0);
					const request = this.waiting.get(id);
					const payload = frame.subarray(5);
					if (frame[4] === 2) {
						request?.onChunk?.(payload);
						continue;
					}
					this.waiting.delete(id);
					this.rest();
					if (frame[4] === 1) request?.reject(new Error(decode(payload)));
					else request?.resolve(new Uint8Array(payload));
				}
				const { value, done } = await reader.read();
				if (done) break;
				parts.push(value);
				size += value.length;
			}
		} catch {}
		this.end(new Lost(true));
	}

	private rest() {
		clearTimeout(this.idle);
		if (this.waiting.size) return;
		this.idle = setTimeout(() => this.close(), IDLE);
		this.idle.unref?.();
	}
	private end(error: Error) {
		if (this.closed) return;
		this.closed = true;
		clearTimeout(this.idle);
		this.onClose();
		for (const w of this.waiting.values()) w.reject(error);
		this.waiting.clear();
		this.child.kill();
	}
	close() {
		this.end(new Error("the connection was closed"));
	}

	private async frame(id: number, kind: number, payload: Uint8Array) {
		this.child.stdin.write(pack(payload.length + 5, id, new Uint8Array([kind]), payload));
		await this.child.stdin.flush();
	}
	private ask(kind: number, payload: Uint8Array, onChunk?: (bytes: Uint8Array) => void): { id: number; answer: Promise<Uint8Array> } {
		const id = ++this.next;
		clearTimeout(this.idle);
		const answer = new Promise<Uint8Array>((resolve, reject) => {
			if (this.closed) return reject(new Lost(false));
			this.waiting.set(id, { resolve, reject, onChunk });
			this.frame(id, kind, payload).catch(() => {
				// The pipe was closed already: the host never heard of it.
				reject(new Lost(false));
				this.end(new Lost(true));
			});
		});
		return { id, answer };
	}

	async exec(
		folder: string,
		command: string,
		{ timeout = 0, signal, onOutput }: { timeout?: number; signal?: AbortSignal; onOutput?(text: string): void } = {},
	): Promise<ExecResult> {
		const text = new TextDecoder();
		let output = "";
		const { id, answer } = this.ask(op.exec, pack(folder, command, Math.round(timeout)), (bytes) => {
			const more = text.decode(bytes, { stream: true });
			output = kept(output + more);
			onOutput?.(more);
		});
		const cancel = () => void (!this.closed && this.frame(id, op.cancel, new Uint8Array()).catch(() => {}));
		signal?.addEventListener("abort", cancel, { once: true });
		if (signal?.aborted) cancel();
		try {
			const r = await answer;
			const code = new DataView(r.buffer, r.byteOffset).getInt32(2);
			return { output, ended: (["exited", "timeout", "cancelled"] as const)[r[0]], code: r[0] === 0 && r[1] ? code : null };
		} finally {
			signal?.removeEventListener("abort", cancel);
		}
	}
	run = (folder: string, command: string, input: Uint8Array = new Uint8Array()) => this.ask(op.run, pack(folder, command, input)).answer;
	read = (path: string) => this.ask(op.read, pack(path)).answer;
	write = async (path: string, bytes: Uint8Array) => void (await this.ask(op.write, pack(path, bytes)).answer);
	list = async (path: string) =>
		decode(await this.ask(op.list, pack(path)).answer)
			.split("\0")
			.filter(Boolean)
			.map((l) => ({ name: l.slice(1), dir: l[0] === "d" }));
	files = async (folder: string) =>
		decode(await this.ask(op.files, pack(folder)).answer)
			.split("\0")
			.filter(Boolean);
}
