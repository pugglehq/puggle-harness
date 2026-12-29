import { failed, Runs, type Assistant, type Block, type Host, type Queued } from "puggle";

/** The main process's half: which agents work, and their processes' messages. */
export function provideRuns(host: Host) {
	const { store } = host;
	interface State {
		on: boolean;
		asked: number;
		queue: Queued[];
	}
	const states = new Map<string, State>();
	const stopping = new Set<string>();
	const of = (id: string) => {
		if (!states.has(id)) states.set(id, { on: false, asked: 0, queue: [] });
		return states.get(id)!;
	};
	const running = (id: string) => {
		const s = states.get(id);
		// Asked, and not yet heard back: it is about to run.
		return !!s && (s.on || s.asked > 0);
	};
	/** Calls a session's process, and counts as running until it answered. */
	const ask = async <T>(id: string, method: string, params: object): Promise<T> => {
		of(id).asked++;
		try {
			return await host.inSession<T>(id, method, params);
		} finally {
			of(id).asked--;
		}
	};
	const fail = (id: string, error: string) => {
		const entry = store.append(id, { kind: "message", message: failed(store.session(id), error) });
		host.emit({ type: "entry", sessionId: id, entry });
	};

	host.onEvent((e) => {
		if (e.type === "run") of(e.sessionId).on = e.running;
		else if (e.type === "queue") of(e.sessionId).queue = e.queue;
		else if (e.type === "processEnded" && states.get(e.sessionId)?.on) {
			// A plugin or tool took the process with it. What waited goes back to the person.
			const state = of(e.sessionId);
			const returned = state.queue.splice(0).flatMap((q) => (q.from ? [] : [q.content]));
			try {
				fail(e.sessionId, stopping.has(e.sessionId) ? "Stopped. Something in this session hung, so its process was ended" : e.error);
			} catch {} // the session is gone
			host.emit({ type: "run", sessionId: e.sessionId, running: false, returned });
		}
	});

	host.provide(Runs, {
		prompt(id: string, content: Block[], options) {
			if (!content.length && !options?.from) throw new Error("the message is empty");
			if (store.session(id).archived) throw new Error("the session is archived");
			void ask(id, "agent.prompt", { content, options }).catch((error) => {
				console.error(error);
				if (!of(id).on) fail(id, String(error.message));
			});
		},
		runToEnd: (id, task) => ask<Assistant | null>(id, "agent.run", { task }),
		async stop(id) {
			if (!running(id) || stopping.has(id)) return;
			stopping.add(id);
			await host.stopSession(id).finally(() => stopping.delete(id));
		},
		running: () => [...states.keys()].filter(running),
		queue: (id) => states.get(id)?.queue ?? [],
	});

	host.method("session.stop", ({ sessionId }) => host.use(Runs).stop(sessionId));
	host.method("session.unqueue", ({ sessionId, id }) => (running(sessionId) ? host.inSession(sessionId, "agent.unqueue", { id }) : null));
	host.method("session.compact", ({ sessionId, instructions, all }) => {
		if (running(sessionId)) throw new Error("the agent is working: stop it first");
		return ask(sessionId, "agent.compact", { instructions, all });
	});
}
