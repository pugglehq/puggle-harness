import {
	about,
	Agent,
	contextOf,
	definePlugin,
	Drivers,
	errorText,
	failed,
	Machines,
	Models,
	newId,
	Prompt,
	textOf,
	Tools,
	ToolSources,
	type AgentService,
	type Block,
	type Delta,
	type Entry,
	type Host,
	type Message,
	type Model,
	type Queued,
	type Run,
	type Sender,
	type Session,
	type Tool,
	type ToolOutput,
} from "puggle";
import { provideRuns } from "./runs.ts";
import { answerEveryCall, contextOf as messagesOf, cutPoint, transcript } from "./context.ts";

/** Room kept free for the answer and the next results. */
const RESERVE = 24_000;
/** How much of the newest conversation a compaction leaves as it is. */
const KEEP = 20_000;
const COMPACT = `Summarize this conversation so that another agent can carry on the work without it. Give: the goal and what the person asked for, decisions and constraints, what is done, what is in progress, what is left, and every file path, command, name and value still needed. Be complete and brief. Answer with the summary alone.`;

class AgentRun implements Run {
	readonly controller = new AbortController();
	readonly signal = this.controller.signal;
	queue: Queued[] = [];
	constructor(
		private host: Host,
		private session: string,
		first?: Block[],
		from?: Sender,
	) {
		if (first) this.queue.push({ id: newId(), content: first, ...(from && { from }) });
	}
	show() {
		this.host.emit({ type: "queue", sessionId: this.session, queue: this.queue });
	}
	take() {
		if (!this.queue.length) return;
		for (const { content, from } of this.queue.splice(0)) append(this.host, this.session, { role: "user", content, ...(from && { from }) });
		this.show();
	}
}

function store(host: Host, session: string, entry: Entry): Entry {
	host.emit({ type: "entry", sessionId: session, entry });
	if (host.listens("entry")) void host.hook("entry", entry, contextOf(host.store.session(session)));
	return entry;
}
function modelOf(host: Host, s: Session): Model {
	const model = host.use(Models).model(s.provider, s.model);
	if (!model) throw new Error(`the model ${s.provider}/${s.model} is not available: choose another`);
	return model;
}
const append = (host: Host, session: string, message: Message) =>
	store(host, session, host.store.append(session, { kind: "message", message }));

export default definePlugin((host) => {
	if (host.process === "main") return provideRuns(host);
	const runs = new Map<string, AgentRun>();

	/** Bundles: a screen draws 60 times a second, a model may stream far faster. */
	const stream = (sessionId: string) => {
		let pending: Delta[] = [];
		let timer: Timer | undefined;
		const flush = () => {
			clearTimeout(timer);
			timer = undefined;
			if (pending.length) host.emit({ type: "stream", sessionId, deltas: pending });
			pending = [];
		};
		return {
			push(delta: Delta) {
				const last = pending.at(-1) as any;
				if (last && "text" in delta && last.type === delta.type && last.id === (delta as any).id) last.text += delta.text;
				else pending.push({ ...delta });
				timer ??= setTimeout(flush, 16);
			},
			flush,
		};
	};

	async function work(id: string, run: AgentRun, unread: boolean) {
		host.emit({ type: "run", sessionId: id, running: true });
		for (;;) {
			let over = false;
			try {
				const s = host.store.session(id);
				const api = host.use(Models).model(s.provider, s.model)?.api;
				const driver = (api && host.get(Drivers, api)) || host.get(Drivers, "loop");
				await driver!.run(s, run);
			} catch (error) {
				over = true;
				console.error(error);
				try {
					append(host, id, failed(host.store.session(id), errorText(error)));
				} catch {} // the session is gone
			}
			// No await between this look and the delete: a message sent now is queued here or starts a new run.
			if (over || run.signal.aborted || !run.queue.length) break;
		}
		runs.delete(id);
		// What the person wrote goes back to them; another agent's or an app's message has no field to go back to.
		const returned = run.queue.splice(0).flatMap((q) => (q.from ? [] : [q.content]));
		try {
			host.emit({ type: "session", session: host.store.updateSession(id, { unread }) });
			void host.hook("idle", {}, contextOf(host.store.session(id)));
		} catch {}
		host.emit({ type: "run", sessionId: id, running: false, returned });
	}

	const begin = (id: string, content?: Block[], from?: Sender) => {
		const run = new AgentRun(host, id, content, from);
		runs.set(id, run);
		return run;
	};

	const prompt = (id: string, content: Block[], { unread = false, from }: { unread?: boolean; from?: Sender } = {}) => {
		const s = host.store.session(id);
		const current = runs.get(id);
		if (current) {
			current.queue.push({ id: newId(), content, ...(from && { from }) });
			current.show();
			return;
		}
		// A session is named by what its person said first, not by an app or another agent.
		if (!s.title && !from)
			host.emit({
				type: "session",
				session: host.store.updateSession(id, {
					title: titleFrom(textOf(content.filter((b) => b.type === "text" && !b.text.startsWith("<")))),
				}),
			});
		void work(id, begin(id, content, from), unread);
	};
	const agent: AgentService = {
		stream,
		async tools(s) {
			const off = new Set<string>(host.setting("disabledTools") ?? []);
			const found = new Map<string, Tool>();
			for (const more of await Promise.all(
				host
					.all(ToolSources)
					.map(({ value, plugin }) => value(s).catch((error) => (host.notify(`${plugin}: ${errorText(error)}`, "error"), []))),
			))
				for (const t of more) found.set(t.name, t);
			for (const { value } of host.all(Tools)) if (!value.when || value.when(s)) found.set(value.name, value);
			return [...found.values()].filter((t) => !off.has(t.name));
		},
		call: (s, tool, id, input, signal) => call(host, s, tool, id, input, signal),
	};
	host.provide(Agent, agent);

	// What the main process asks of this session.
	const id = process.env.PUGGLE_SESSION!;
	host.method("agent.prompt", ({ content, options }) => prompt(id, content, options));
	host.method("agent.run", async ({ task }) => {
		await work(id, begin(id, [{ type: "text", text: task }]), false);
		return (
			host.store
				.branch(id)
				.flatMap((e) => (e.kind === "message" && e.message.role === "assistant" ? [e.message] : []))
				.at(-1) ?? null
		);
	});
	host.method("agent.stop", () => runs.get(id)?.controller.abort());
	host.method("agent.unqueue", ({ id: message }) => {
		const run = runs.get(id);
		if (!run) return;
		run.queue = run.queue.filter((q) => q.id !== message);
		run.show();
	});
	host.method("agent.compact", async (options) => {
		if (runs.has(id)) throw new Error("the agent is working: stop it first");
		const run = begin(id);
		try {
			await compact(host, id, options, run.signal);
		} finally {
			runs.delete(id);
			const waiting = run.queue.splice(0);
			// One by one, so each keeps who sent it.
			for (const q of waiting) prompt(id, q.content, { from: q.from });
			if (!waiting.length) run.show();
		}
	});

	host.contribute(Drivers, "loop", {
		async run({ id }, run) {
			let overflowed = false;
			for (;;) {
				run.take();
				const s = host.store.session(id);
				const context = contextOf(s);
				const models = host.use(Models);
				const model = modelOf(host, s);
				const tools = await agent.tools(s);
				const entries = host.store.branch(id);
				const messages = answerEveryCall((await host.hook("context", { messages: messagesOf(entries) }, context)).messages);
				const system = (await host.hook("system_prompt", { text: await host.use(Prompt).build(s, tools) }, context)).text;
				const request = {
					model,
					system,
					messages,
					tools: tools.map(({ name, description, parameters }) => ({ name, description, parameters })),
					thinking: s.thinking,
					sessionId: id,
					longCache: host.setting("longCache") === true,
				};
				const body = await host.hook("before_request", models.body(request), context);
				const out = stream(id);
				const answer = await models.stream(request, { signal: run.signal, body, onDelta: out.push });
				out.flush();
				if (
					answer.stop === "error" &&
					!overflowed &&
					/context.?(length|window)|too long|too many tokens|maximum context|exceeds the limit/i.test(answer.error ?? "")
				) {
					overflowed = true;
					await compact(host, id, {}, run.signal);
					continue;
				}
				append(host, id, answer);
				if (answer.stop === "error" || answer.stop === "aborted") return;
				const calls = answer.content.filter((b) => b.type === "toolCall");
				await Promise.all(
					calls.map(async (c) => {
						const tool = tools.find((t) => t.name === c.name);
						const result: ToolOutput = tool
							? await call(host, s, tool, c.id, c.arguments, run.signal)
							: { content: [{ type: "text", text: `There is no tool ${c.name}` }], isError: true };
						// Stored as each one ends, so a crash loses only what still ran.
						append(host, id, {
							role: "toolResult",
							callId: c.id,
							name: c.name,
							content: result.content,
							isError: !!result.isError,
							details: result.details,
						});
					}),
				);
				if (run.signal.aborted) return;
				const u = answer.usage;
				if (u.input + u.output + u.cacheRead + u.cacheWrite + RESERVE > model.contextWindow) await compact(host, id, {}, run.signal);
				if (calls.length || run.queue.length) continue;
				const next = (await host.hook("agent_end", { text: textOf(answer.content) }, context)).continue;
				if (next) append(host, id, { role: "user", content: [{ type: "text", text: next }] });
				else if (!run.queue.length) return;
			}
		},
	});

	host.onUnload(() => runs.forEach((run) => run.controller.abort()));
});

async function call(host: Host, session: Session, tool: Tool, callId: string, input: any, signal: AbortSignal): Promise<ToolOutput> {
	const fail = (text: string): ToolOutput => ({ content: [{ type: "text", text }], isError: true });
	if (signal.aborted) return fail("Stopped by the person before it ran");
	if (typeof input?.__invalid === "string") return fail(`The arguments are not valid JSON: ${input.__invalid}`);
	const context = contextOf(session);
	const asked = await host.hook("tool_call", { id: callId, tool: tool.name, input }, context);
	if (asked.block) return fail(`Blocked: ${asked.block}`);
	host.emit({ type: "toolStart", sessionId: session.id, callId, tool: tool.name, about: about(input) });
	let pending = "";
	let timer: Timer | undefined;
	const flush = () => {
		timer = undefined;
		host.emit({ type: "toolOutput", sessionId: session.id, callId, text: pending });
		pending = "";
	};
	let output: ToolOutput;
	try {
		// A tool that ignores the signal does not hold a stop up.
		const stopped = new Promise<never>((_, reject) =>
			signal.addEventListener("abort", () => setTimeout(() => reject(new Error("Stopped by the person")), 1500), { once: true }),
		);
		const place = await host.use(Machines).place(session);
		const result = await Promise.race([
			stopped,
			tool.run(asked.input, {
				...context,
				callId,
				signal,
				session,
				place,
				output(text) {
					pending += text;
					timer ??= setTimeout(flush, 50);
				},
				detail: (details) => host.emit({ type: "toolDetails", sessionId: session.id, callId, details }),
			}),
		]);
		const plain = typeof result === "string" ? { content: result } : (result ?? { content: "(no output)" });
		output = { ...plain, content: typeof plain.content === "string" ? [{ type: "text", text: plain.content }] : plain.content };
	} catch (error) {
		output = fail(errorText(error));
	}
	clearTimeout(timer);
	return (await host.hook("tool_result", { id: callId, tool: tool.name, input: asked.input, result: output }, context)).result;
}

async function compact(
	host: Host,
	id: string,
	{ instructions, all }: { instructions?: string | null; all?: boolean },
	signal: AbortSignal,
) {
	const s = host.store.session(id);
	const models = host.use(Models);
	const model = modelOf(host, s);
	if (host.get(Drivers, model.api)?.ownContext) throw new Error("this agent keeps its own context");
	const entries = host.store.branch(id);
	const since = entries.findLastIndex((e) => e.kind === "compaction") + 1;
	const cut = all ? (entries.length > since ? entries.length : -1) : cutPoint(entries, since, Math.min(KEEP, model.contextWindow / 4));
	if (cut < 0) throw new Error("there is nothing to compact yet");
	host.emit({ type: "compaction", sessionId: id, running: true });
	try {
		const old = messagesOf(entries.slice(0, cut));
		// As text, so no provider asks for its signatures or tools; the oldest go first when it is too much.
		const lines = old.map(transcript);
		const most = (model.contextWindow - RESERVE) * 3;
		while (lines.length > 1 && lines.reduce((n, l) => n + l.length, 0) > most) lines.shift();
		const ask = `<conversation>\n${lines.join("\n\n")}\n</conversation>\n\n${COMPACT}${instructions ? `\n\nThe person adds: ${instructions}` : ""}`;
		const answer = await models.stream(
			{
				model,
				system: "You summarize conversations between a person and a coding agent.",
				messages: [{ role: "user", content: [{ type: "text", text: ask }] }],
				tools: [],
				thinking: "off",
				sessionId: `${id}-c`,
			},
			{ signal },
		);
		const summary = textOf(answer.content).trim();
		if (answer.stop === "aborted") throw new Error("stopped");
		if (answer.error || !summary) throw new Error(`the summary failed: ${answer.error ?? "it is empty"}`);
		store(host, id, host.store.append(id, { kind: "compaction", summary, keepFrom: entries[cut]?.id ?? null }));
	} finally {
		host.emit({ type: "compaction", sessionId: id, running: false });
	}
}

function titleFrom(text: string): string {
	const line =
		text
			.split("\n")
			.map((l) => l.trim())
			.find(Boolean) ?? "New session";
	return line.length <= 60 ? line : `${line.slice(0, 60).replace(/\s+\S*$/, "")}…`;
}
