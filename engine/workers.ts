/**
 * A process per session. Its agent, tools and every plugin's handlers run there, so one that computes
 * for ever or crashes takes its session down and nothing else. The main process keeps what there is
 * once: the window, sign-ins, terminals.
 */
import { join } from "node:path";
import { errorText, shellPath } from "./util.ts";

/** What goes over the wire between the two. */
export type Wire =
	| { id: number; call: "method" | "service" | "ask"; name: string; args: any[] }
	| { id: number; result?: any; error?: string }
	| { event: any }
	| { ready: true };

/** Asks the other side, and answers what it asks. */
export function peer(send: (message: Wire) => void, serve: (call: Extract<Wire, { call: string }>) => Promise<any>) {
	const waiting = new Map<number, { resolve(value: any): void; reject(error: Error): void }>();
	let next = 0;
	return {
		ask: (call: "method" | "service" | "ask", name: string, ...args: any[]) =>
			new Promise<any>((resolve, reject) => {
				const id = ++next;
				waiting.set(id, { resolve, reject });
				send({ id, call, name, args });
			}),
		async receive(message: Wire) {
			if ("call" in message) {
				const { id } = message;
				try {
					send({ id, result: (await serve(message)) ?? null });
				} catch (error) {
					send({ id, error: errorText(error) });
				}
			} else if ("id" in message) {
				const w = waiting.get(message.id);
				waiting.delete(message.id);
				if (message.error !== undefined) w?.reject(new Error(message.error));
				else w?.resolve(message.result);
			}
		},
		fail(why: string) {
			for (const w of waiting.values()) w.reject(new Error(why));
			waiting.clear();
		},
		get asking() {
			return waiting.size;
		},
	};
}

interface Worker {
	child: Bun.Subprocess;
	peer: ReturnType<typeof peer>;
	ready: Promise<void>;
	running: boolean;
	used: number;
	ending: boolean;
}

/** An idle session's process ends after this. The next message starts another in a few hundredths of a second. */
const IDLE = Number(process.env.PUGGLE_IDLE ?? 600_000);
/** One that does not even hear a stop is ended. */
const DEAF = 3000;

export class Workers {
	private all = new Map<string, Worker>();
	private env: Record<string, string | undefined>;
	private timer: Timer;

	constructor(
		home: string | undefined,
		builtin: string,
		private serve: (session: string, call: Extract<Wire, { call: string }>) => Promise<any>,
		private onEvent: (event: any) => void,
		private onEnd: (session: string, why: string) => void,
	) {
		this.env = { ...process.env, PUGGLE_HOME: home, PUGGLE_PLUGINS: builtin };
		this.timer = setInterval(() => this.rest(), Math.min(30_000, IDLE));
		this.timer.unref();
	}

	private async start(session: string): Promise<Worker> {
		// Found out once, here: a login shell for each session would cost each its time.
		const path = await shellPath();
		const found = this.all.get(session);
		if (found && !found.ending) return found;
		const ready = Promise.withResolvers<void>();
		ready.promise.catch(() => {});
		const worker: Worker = {
			ready: ready.promise,
			running: false,
			used: Date.now(),
			ending: false,
			peer: peer(
				(m) => worker.child.send(m),
				(call) => this.serve(session, call),
			),
			child: Bun.spawn([process.execPath, Bun.main.endsWith(".js") ? Bun.main : join(import.meta.dir, "main.ts")], {
				env: { ...this.env, PUGGLE_SESSION: session, PUGGLE_PATH: path },
				stdio: ["ignore", "ignore", "inherit"],
				serialization: "advanced",
				ipc: (message: Wire) => {
					if ("ready" in message) return ready.resolve();
					if ("event" in message) {
						if (message.event.type === "run" && message.event.sessionId === session) worker.running = message.event.running;
						return this.onEvent(message.event);
					}
					void worker.peer.receive(message);
				},
				onExit: (_, code, signal) => {
					if (this.all.get(session) === worker) this.all.delete(session);
					const why = `the session's process ended (${signal ?? code})`;
					ready.reject(new Error(why));
					worker.peer.fail(why);
					if (!worker.ending || worker.running) this.onEnd(session, why);
				},
			}),
		};
		this.all.set(session, worker);
		return worker;
	}

	async call(session: string, method: string, params: any): Promise<any> {
		const worker = await this.start(session);
		await worker.ready;
		worker.used = Date.now();
		return worker.peer.ask("method", method, params);
	}

	/** Calls a method in every session's process that runs. */
	async everywhere(method: string, params: any): Promise<void> {
		await Promise.all([...this.all.values()].map((w) => w.ready.then(() => w.peer.ask("method", method, params)).catch(() => {})));
	}

	/** Asks a session to stop, and ends its process when it does not hear. */
	async stop(session: string): Promise<void> {
		const worker = this.all.get(session);
		if (!worker) return;
		const heard = await Promise.race([
			this.call(session, "agent.stop", {}).then(
				() => true,
				() => true,
			),
			Bun.sleep(DEAF).then(() => false),
		]);
		if (heard || this.all.get(session) !== worker) return;
		worker.child.kill("SIGKILL");
		await worker.child.exited;
		await Bun.sleep(0); // so its end is known before this one's
	}

	/** Plugins changed: a session at work loads them now, any other with its next process. */
	async reload(): Promise<void> {
		await Promise.all(
			[...this.all].map(async ([session, w]) => {
				if (w.running || w.peer.asking) await w.ready.then(() => w.peer.ask("method", "plugins.reload")).catch(() => {});
				else this.end(session);
			}),
		);
	}

	end(session: string) {
		const worker = this.all.get(session);
		if (!worker) return;
		worker.ending = true;
		this.all.delete(session);
		worker.child.disconnect();
		// It ends by itself once the wire is cut; one that hangs does not.
		const kill = setTimeout(() => worker.child.kill("SIGKILL"), DEAF);
		void worker.child.exited.then(() => clearTimeout(kill));
	}

	private async rest() {
		for (const [session, w] of this.all) {
			if (w.running || w.peer.asking || Date.now() - w.used < IDLE) continue;
			// A plugin may still have a reason to stay.
			const held = await Promise.race([w.peer.ask("method", "process.held").catch(() => 0), Bun.sleep(DEAF).then(() => 0)]);
			if (!held && !w.running && Date.now() - w.used >= IDLE) this.end(session);
		}
	}

	async close() {
		clearInterval(this.timer);
		const children = [...this.all.values()].map((w) => w.child);
		for (const session of [...this.all.keys()]) this.end(session);
		await Promise.all(children.map((c) => c.exited));
	}
}
