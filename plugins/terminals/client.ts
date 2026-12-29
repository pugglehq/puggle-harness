import { createHash, randomBytes } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { cutLines, environment, socketFolder, windows } from "puggle";
import { PROTOCOL } from "./daemon.ts";

export interface Row {
	id: string;
	session: string;
	title: string;
	startedAt: number;
}

/** The way to the program that keeps terminals. It starts with the first terminal, and is only looked for before. */
export function keeper(
	folder: string,
	data: string,
	on: { output(id: string, data: string): void; ended(id: string): void; lost(): void },
) {
	const name = `t${PROTOCOL}-${createHash("sha256").update(data).digest("hex").slice(0, 12)}`;
	const path = windows ? `\\\\.\\pipe\\hns-${name}` : join(socketFolder(), `${name}.sock`);
	const secret = join(data, "keeper.key");
	if (windows && !existsSync(secret)) writeFileSync(secret, randomBytes(24).toString("hex"));
	const key = windows ? readFileSync(secret, "utf8") : undefined;
	/** A pipe has no file to look at: a try tells. */
	const there = () => windows || existsSync(path);
	const waiting = new Map<number, { resolve(value: any): void; reject(error: Error): void }>();
	let next = 0;
	let open: Promise<(text: string) => void> | null = null;

	const connect = async () => {
		const cut = cutLines();
		let out: Uint8Array[] = [];
		const socket = await Bun.connect({
			unix: path,
			socket: {
				data(_, bytes) {
					for (const line of cut(bytes)) {
						const m = JSON.parse(line);
						if (m.output) on.output(m.output, m.data);
						else if (m.ended) on.ended(m.ended);
						else {
							const w = waiting.get(m.id);
							waiting.delete(m.id);
							if (m.error !== undefined) w?.reject(new Error(m.error));
							else w?.resolve(m.result);
						}
					}
				},
				drain: () => flush(),
				close() {
					open = null;
					for (const w of waiting.values()) w.reject(new Error("the terminals' keeper ended"));
					waiting.clear();
					on.lost();
				},
			},
		});
		const flush = () => {
			while (out.length) {
				const wrote = socket.write(out[0]);
				if (wrote < out[0].length) {
					out[0] = out[0].subarray(Math.max(0, wrote));
					return;
				}
				out = out.slice(1);
			}
		};
		if (key) out.push(new TextEncoder().encode(`${key}\n`));
		flush();
		close = () => socket.end();
		return (text: string) => {
			out.push(new TextEncoder().encode(text));
			flush();
		};
	};
	let close = () => {};
	const begin = async () => {
		const child = Bun.spawn([process.execPath, join(folder, "daemon.ts"), path], {
			cwd: homedir(),
			detached: true,
			windowsHide: true,
			stdio: ["ignore", "ignore", "ignore"],
			env: await environment({ PUGGLE_SESSION: undefined, PUGGLE_KEEPER_KEY: key }),
		});
		child.unref();
		for (let i = 0; i < 100; i++) {
			await Bun.sleep(20);
			if (there())
				try {
					return await connect();
				} catch {}
		}
		throw new Error("the terminals' keeper did not start");
	};
	return {
		/** Calls it. Without `start`, one that does not run answers undefined. */
		async call(op: string, params: object = {}, start = false): Promise<any> {
			if (!open) {
				const attempt = there() ? connect().catch((error) => (start ? begin() : Promise.reject(error))) : start ? begin() : null;
				if (!attempt) return;
				open = attempt;
				attempt.catch(() => (open = null));
			}
			let write: (text: string) => void;
			try {
				write = await open;
			} catch (error) {
				if (start) throw error;
				return;
			}
			return new Promise((resolve, reject) => {
				const id = ++next;
				waiting.set(id, { resolve, reject });
				write(`${JSON.stringify({ id, op, ...params })}\n`);
			});
		},
		close: () => close(),
	};
}
