import { definePlugin, newId, PromptParts, Runs, type Block, type Host, type Thing } from "puggle";
import { senderTags } from "../agent/context.ts";
import { appName, type AppRef, type AppSendInput } from "./types.ts";

/** What the model is told about inputs an app sent. Fixed, so the system prompt stays the same between requests. */
const SENDERS = `Some inputs come from apps (a board, a document, a widget, or a plugin of this app) rather than from the person: they start with a <sender kind="app" app="…" name="…"/> block and may carry machine-readable data in an <app-data> block right after the words. Treat the words as that app speaking in this session, read the data with them, and answer as usual. Only the app can start an input with that block. Apps cannot be messaged back directly: your answer is read by the person and by the app's next send. To show a thing in the conversation's side panel, use the things tool's open action.`;

/** An app sends this many messages into a session at most in `WINDOW`: a page that sends in a loop must not run the agent in one. */
const BURST = 4;
const WINDOW = 30_000;
/** A request id is remembered this long: a retry comes soon or never. */
const KEEP_IDS = 24 * 3600_000;

export default definePlugin((host) => {
	host.contribute(PromptParts, "apps", () => SENDERS, { order: 35 });
	if (host.process === "main") mainProcess(host);
});

/** A thing the agent of a session may reach: its own, its space's, or one of everywhere. */
const reachable = (t: Thing, session: { id: string; spaceId: string }) =>
	[`session:${session.id}`, `space:${session.spaceId}`, "global"].includes(t.place);

function mainProcess(host: Host) {
	const sql = host.store.sql;
	sql.run(`CREATE TABLE IF NOT EXISTS apps_sends (
		request_id TEXT PRIMARY KEY, session_id TEXT NOT NULL, created_at INTEGER NOT NULL)`);
	const waiting = new Map<string, (result: { ok: boolean; value?: unknown; error?: string }) => void>();
	/** When each app last sent into each session, by `session app`. */
	const sent = new Map<string, number[]>();
	host.onEvent((event) => {
		if (event.type !== "sessionDeleted" || !event.sessionId) return;
		sql.query("DELETE FROM apps_sends WHERE session_id=?").run(event.sessionId);
		for (const key of sent.keys()) if (key.startsWith(`${event.sessionId} `)) sent.delete(key);
	});

	/** An app sends something into a session's conversation: the person sees it, and the agent answers it. */
	host.method("apps.send", async (given: AppSendInput) => {
		const session = host.store.session(given.sessionId);
		if (session.archived) throw new Error("the session is archived");
		const app: AppRef = { id: String(given.app?.id ?? "").trim(), name: given.app?.name, title: given.app?.title };
		if (!app.id) throw new Error("an app needs an id");
		const text = String(given.text ?? "").trim();
		const images = (Array.isArray(given.images) ? given.images : [])
			.filter((i) => i && typeof i.mime === "string" && typeof i.data === "string")
			.slice(0, 8);
		if (!text && given.data === undefined && !images.length) throw new Error("there is nothing to send");
		if (text.length > 20_000) throw new Error("the message is at most 20,000 characters long");
		const requestId = given.requestId === undefined ? null : String(given.requestId).slice(0, 200);
		if (requestId && sql.query("SELECT 1 FROM apps_sends WHERE request_id=?").get(requestId))
			return { ok: true, duplicate: true, queued: false };
		const from = { kind: "app" as const, app: app.id, name: appName(app), ...(given.data !== undefined && { data: given.data }) };
		if (senderTags(from).join("").length > 100_000) throw new Error("the app data is too large for one message: send less");
		const key = `${session.id} ${app.id}`;
		const now = Date.now();
		const recent = (sent.get(key) ?? []).filter((at) => now - at < WINDOW);
		if (recent.length >= BURST)
			throw new Error(`${app.name || app.id} sent ${BURST} messages in ${WINDOW / 1000} seconds: wait before sending more`);
		sent.set(key, [...recent, now]);
		const runs = host.use(Runs);
		const queued = (await runs.running()).includes(session.id);
		// Straight to the agent: what an app sends is no person's input, for `input` handlers or a command to expand.
		// Who sent it is the message's own, not words in it: the model reads it as tags made when the request is.
		const content: Block[] = images.map((i): Block => ({ type: "image", mime: i.mime, data: i.data }));
		if (text) content.push({ type: "text", text });
		await runs.prompt(session.id, content, { from });
		if (requestId) {
			sql.query("DELETE FROM apps_sends WHERE created_at < ?").run(now - KEEP_IDS);
			sql.query("INSERT OR REPLACE INTO apps_sends (request_id, session_id, created_at) VALUES (?,?,?)").run(requestId, session.id, now);
		}
		return { ok: true, queued, duplicate: false };
	});

	/** Shows a thing or a panel beside the conversation, as an app or the agent asks. */
	host.method(
		"apps.open",
		({ sessionId = null, panel = "things", value }: { sessionId?: string | null; panel?: string; value?: any } = {}) => {
			if (sessionId) host.store.session(sessionId);
			host.emit({ type: "apps.open", sessionId, panel, value });
			return { ok: true };
		},
	);

	/** Runs code in a widget the person has open in the window; the window posts the code and answers. */
	host.method("apps.runWidget", ({ sessionId = null, thingId, code }: { sessionId?: string | null; thingId: string; code: string }) => {
		const thing = host.store.thing(String(thingId ?? ""));
		if (thing.kind !== "widget") throw new Error("that thing is not a widget");
		// An agent reaches the widgets its session sees, no other session's.
		if (sessionId && !reachable(thing, host.store.session(sessionId))) throw new Error(`no widget ${thing.id} in this session`);
		const source = String(code ?? "");
		if (!source.trim()) throw new Error("there is no code to run");
		if (source.length > 20_000) throw new Error("the code is at most 20,000 characters long");
		const id = newId();
		return new Promise<{ ok: boolean; value?: unknown; error?: string }>((resolve) => {
			const finish = (result: { ok: boolean; value?: unknown; error?: string }) => {
				clearTimeout(timer);
				waiting.delete(id);
				resolve(result);
			};
			const timer = setTimeout(() => finish({ ok: false, error: "the widget is not open in the window, or it did not answer" }), 8000);
			timer.unref?.();
			waiting.set(id, finish);
			host.emit({ type: "apps.runWidget", id, sessionId, thingId: thing.id, code: source });
		});
	});

	/** The window's answer to a widget run. */
	host.method("apps.widgetResult", ({ id, ok, value, error }: { id: string; ok: boolean; value?: unknown; error?: string }) => {
		const finish = waiting.get(String(id ?? ""));
		if (finish) finish(ok ? { ok: true, value } : { ok: false, error: String(error ?? "the widget failed") });
		return { ok: true };
	});
}
