import { existsSync, mkdirSync } from "node:fs";
import { hostname } from "node:os";
import { join } from "node:path";
import { speaker, unforged } from "../agent/context.ts";
import { app, contextOf, definePlugin, Mentions, Models, newId, Prompt, Runs, tail, textOf, type Block, type Session } from "puggle";

/** How many entries a window gets at once. */
const PAGE = 400;

export default definePlugin((host) => {
	const { store } = host;
	const runs = () => host.use(Runs);
	const show = (session: Session) => (host.emit({ type: "session", session }), session);
	const idle = async (id: string) => {
		if ((await runs().running()).includes(id)) throw new Error("the agent is working: stop it first");
	};
	const known = (provider: string, model: string) => {
		if (!host.use(Models).model(provider, model)) throw new Error(`no model ${provider}/${model}`);
	};
	const project = (s: Session) => join(s.folder, `.${app.slug}`);

	host.method("app.state", async () => ({
		app,
		version: process.env.PUGGLE_VERSION ?? "dev",
		platform: process.platform,
		device: hostname().replace(/\.local$/, ""),
		home: host.paths.home,
		configFolder: host.paths.config,
		spaces: store.spaces(),
		sessions: store.sessions(),
		running: await runs().running(),
		settings: store.get("settings", "ui"),
	}));
	/** What the window prints or throws, in engine.log beside the engine's own words. */
	host.method(
		"app.log",
		({ level = "error", text = "" }: { level?: string; text?: string }) =>
			void console.error(`[page:${String(level).replace(/\W/g, "").slice(0, 10)}] ${String(text).slice(0, 8000)}`),
	);
	host.method("session.running", () => runs().running());
	/** What is worth telling a person who looks elsewhere: an agent is done, or asks something. */
	if (host.process === "main")
		host.onEvent((e) => {
			const waits = e.type === "question";
			const id = waits ? e.question.sessionId : e.type === "run" && !e.running && e.sessionId;
			const s = id && store.sessions().find((x) => x.id === id);
			if (s && (waits || !s.parentId)) host.emit({ type: "attention", sessionId: s.id, title: s.title, waits });
		});
	host.method("settings.get", ({ key }) => store.get("settings", key));
	host.method("settings.set", ({ key, value }) => {
		store.set("settings", key, value);
		host.emit({ type: "setting", key, value });
	});

	host.method("spaces.save", (space) => {
		const saved = { ...space, id: space.id || newId() };
		store.putSpace(saved);
		host.emit({ type: "spaces", spaces: store.spaces() });
		return saved;
	});
	host.method("spaces.delete", async ({ id }) => {
		if (store.spaces().length < 2) throw new Error("the last space stays");
		for (const s of store.sessions()) if (s.spaceId === id) await idle(s.id);
		store.deleteSpace(id);
		host.emit({ type: "spaces", spaces: store.spaces() });
	});

	host.method("session.create", async ({ spaceId, folder, machine = null, provider, model, thinking = "medium", title = "" }) => {
		known(provider, model);
		const id = newId();
		if (!folder && !machine) {
			folder = join(host.paths.data, "scratch", id);
			mkdirSync(folder, { recursive: true });
		}
		if (!machine && !existsSync(folder)) throw new Error(`the folder ${folder} does not exist`);
		return show(store.insertSession({ id, spaceId, folder: folder || ".", machine, provider, model, thinking, title }));
	});
	/** The end of a branch, from a person's message on when one is near: a long session opens as fast as a short one. */
	const endOf = (id: string, before?: string) => {
		const entries = store.branch(id, { before, limit: PAGE + 1 });
		const more = entries.length > PAGE;
		if (!more) return { entries, more };
		const said = entries.findIndex((e, i) => i > 0 && e.kind === "message" && e.message.role === "user");
		return { entries: entries.slice(said > 0 && said < PAGE / 2 ? said : 1), more };
	};
	host.method("session.earlier", ({ sessionId, before, all }) =>
		all ? { entries: store.branch(sessionId, { before }), more: false } : endOf(sessionId, before),
	);
	/** What the answers before an entry cost. */
	host.method("session.cost", ({ sessionId, before }) =>
		store
			.branch(sessionId, { before })
			.reduce((sum, e) => sum + (e.kind === "message" && e.message.role === "assistant" ? e.message.usage.cost : 0), 0),
	);
	host.method("session.open", async ({ sessionId }) => {
		const session = store.updateSession(sessionId, { unread: false });
		return {
			session,
			...endOf(sessionId),
			running: (await runs().running()).includes(sessionId),
			queue: await runs().queue(sessionId),
			things: store.things({ place: `session:${sessionId}` }),
			trusted: !!store.get("trust", session.folder),
			hasProjectFiles: !session.machine && existsSync(project(session)),
		};
	});
	const fields = ["title", "spaceId", "folder", "provider", "model", "thinking", "pinned", "archived", "unread"] as const;
	host.method("session.update", async ({ sessionId, ...given }) => {
		const change = Object.fromEntries(fields.filter((f) => given[f] !== undefined).map((f) => [f, given[f]])) as Partial<Session>;
		if (change.provider || change.model) {
			const old = store.session(sessionId);
			known(change.provider ?? old.provider, change.model ?? old.model);
		}
		if (change.archived || change.folder) await idle(sessionId);
		return show(store.updateSession(sessionId, { ...change, ...(change.folder && { externalId: null }) }));
	});
	host.method("session.delete", async ({ sessionId }) => {
		await idle(sessionId);
		// Subagents still at work in the background go with it.
		for (const s of store.sessions()) if (s.parentId === sessionId) await runs().stop(s.id);
		store.deleteSession(sessionId);
		host.emit({ type: "sessionDeleted", sessionId });
	});
	host.method("session.archived", () => store.sessions(true));
	host.method("session.rewind", async ({ sessionId, entryId }) => {
		await idle(sessionId);
		store.rewind(sessionId, entryId);
		// An outside agent cannot go back with us: it starts over with this branch as text.
		store.updateSession(sessionId, { externalId: null });
		return endOf(sessionId);
	});
	host.method("session.fork", ({ sessionId, entryId }) => {
		const { id: _, ...from } = store.session(sessionId);
		let entries = store.branch(sessionId);
		if (entryId) {
			const at = entries.findIndex((e) => e.id === entryId);
			if (at < 0) throw new Error("no such entry");
			entries = entries.slice(0, at + 1);
		}
		const now = Date.now();
		const copy = store.insertSession({
			...from,
			head: null,
			externalId: null,
			pinned: false,
			parentId: null,
			createdAt: now,
			updatedAt: now,
		});
		const ids = new Map<string, string>();
		store.sql
			.transaction(() => {
				for (const { id, parentId: __, createdAt: ___, ...data } of entries) {
					if (data.kind === "compaction" && data.keepFrom) data.keepFrom = ids.get(data.keepFrom) ?? null;
					ids.set(id, store.append(copy.id, data).id);
				}
			})
			.immediate();
		return show(store.session(copy.id));
	});
	/** An entry a plugin draws in the conversation. No model gets it. */
	host.method("session.append", ({ sessionId, name, data }) => {
		const entry = store.append(sessionId, { kind: "custom", name, data });
		host.emit({ type: "entry", sessionId, entry });
		return entry;
	});
	host.method("folder.trust", ({ folder, trusted }) => store.set("trust", folder, trusted || null));

	// In the session's own process: plugins' `input` handlers run there, as all others of a session.
	if (host.process === "main")
		host.method("session.prompt", ({ sessionId, ...params }) => {
			if (store.session(sessionId).archived) throw new Error("the session is archived");
			return host.inSession(sessionId, "session.submit", { sessionId, ...params });
		});
	else
		host.method("session.submit", async ({ sessionId, text = "", images = [], mentions = [] }) => {
			const s = store.session(sessionId);
			// What a person types is theirs: a tag that would make it another's is taken apart.
			const value = await host.hook("input", { text: unforged(text) }, contextOf(s));
			if (value.handled) return;
			const content: Block[] = images.map((i: any) => ({ type: "image", mime: i.mime, data: i.data }));
			const expanded = await host.use(Prompt).expand(s, value.text);
			if (expanded.trim()) content.push({ type: "text", text: expanded });
			const named = await Promise.all(
				mentions.map(async ({ kind, id }: any) => {
					const found = host.get(Mentions, kind);
					if (!found) throw new Error(`no kind of mention ${kind}`);
					const says = await found.expand?.(id);
					return says && { kind, id, ...says };
				}),
			);
			if (named.some(Boolean)) content.push({ type: "text", text: `<mentions>${JSON.stringify(named.filter(Boolean))}</mentions>` });
			await host.inSession(sessionId, "agent.prompt", { content });
		});

	host.tool({
		name: "sessions",
		description: "The person's other sessions: `list` them, `read` the end of one, or `send` its agent a message (it answers there).",
		parameters: {
			type: "object",
			properties: { action: { enum: ["list", "read", "send"] }, session: { type: "string" }, text: { type: "string" } },
			required: ["action"],
		},
		when: (s) => !s.parentId,
		async run({ action, session, text }, call) {
			const busy = action === "list" ? await runs().running() : [];
			if (action === "list")
				return JSON.stringify(
					store
						.sessions()
						.filter((s) => !s.parentId && s.id !== call.sessionId)
						.slice(0, 50)
						.map((s) => ({ session: s.id, title: s.title, folder: s.folder, running: busy.includes(s.id) })),
				);
			if (action === "read") {
				const lines = store
					.branch(session)
					.flatMap((e) =>
						e.kind === "message" && e.message.role !== "toolResult" && textOf(e.message.content)
							? [`${speaker(e.message)}: ${textOf(e.message.content)}`]
							: [],
					);
				return tail(lines.slice(-10).join("\n\n")).text || "(nothing yet)";
			}
			if (action !== "send") throw new Error(`no action ${action}`);
			if (session === call.sessionId) throw new Error("that is this session");
			await runs().prompt(session, [{ type: "text", text: String(text ?? "") }], {
				unread: true,
				from: { kind: "agent", via: "session", session: call.sessionId, title: call.title },
			});
			return "Sent";
		},
	});
});
