/** The window's state. It holds no truth of its own: a reload asks the engine for everything again. */
import { useRef, useSyncExternalStore } from "react";
import type { Block, Delta, Entry, Model, PluginRow, Queued, Session, Space, Thing, Thinking } from "../engine/api.ts";
import { plain, t } from "./texts.ts";
import { all, Panels } from "./registry.ts";
import { call, errorText, native, onEvent, type Event } from "./transport.ts";

/** A value many components read, each its own part of it. */
export function createStore<S extends object>(initial: S) {
	let state = initial;
	const listeners = new Set<() => void>();
	return {
		get: () => state,
		set(change: Partial<S> | ((state: S) => Partial<S>)) {
			state = { ...state, ...(typeof change === "function" ? change(state) : change) };
			for (const l of [...listeners]) l();
		},
		subscribe: (l: () => void) => (listeners.add(l), () => void listeners.delete(l)),
	};
}
/** Lists count by what is in them, so a selector may build one anew each time. */
const same = (a: any, b: any): boolean =>
	Object.is(a, b) || (Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((x, i) => same(x, b[i])));
/** Draws again only when what `select` answers is another value, or a list of other values. */
export function useStore<S extends object, T>(store: { get(): S; subscribe(l: () => void): () => void }, select: (state: S) => T): T {
	const last = useRef<{ value: T } | null>(null);
	return useSyncExternalStore(store.subscribe, () => {
		const value = select(store.get());
		if (last.current && same(last.current.value, value)) return last.current.value;
		last.current = { value };
		return value;
	});
}

export interface Provider {
	id: string;
	name: string;
	mark: string | null;
	methods: string[];
	url: string | null;
	custom: boolean;
	models: Model[];
	signedIn: string | null;
}
export interface ModelChoice {
	provider: string;
	model: string;
	thinking: Thinking;
}
export interface Settings {
	theme?: string;
	size?: number;
	machines?: string[];
	model?: ModelChoice;
	space?: string;
	sidebar?: boolean;
	recent?: string[];
	sidebarBy?: "project" | "activity";
	collapsed?: string[];
}
export interface Toast {
	id: number;
	text: string;
	level: string;
	action?: { label: string; run(): void };
}
export interface Question {
	id: string;
	sessionId?: string | null;
	question: { kind: "confirm" | "select" | "input"; title: string; text?: string; options?: string[]; placeholder?: string };
}
export type Picture = Extract<Block, { type: "image" }>;
export interface Draft {
	text: string;
	images?: Picture[];
}

export const app = createStore({
	ready: false,
	version: "",
	platform: "darwin",
	device: "",
	home: "",
	configFolder: "",
	brand: { name: "", slug: "" },
	keys: {} as Record<string, string | null>,
	spaces: [] as Space[],
	sessions: [] as Session[],
	running: {} as Record<string, boolean>,
	/** What each session at work is doing, and since when it works. */
	doing: {} as Record<string, { tool: string; about: string } | undefined>,
	since: {} as Record<string, number>,
	providers: [] as Provider[],
	plugins: [] as PluginRow[],
	commands: [] as { id: string; title: string; plugin: string }[],
	settings: {} as Settings,
	space: "",
	/** The sessions side by side; "" is the page that starts one. */
	panes: [""] as string[],
	focus: 0,
	/** An app that is shown in place of the sessions. */
	app: null as string | null,
	/** The panels beside the sessions, from top to bottom. */
	side: [] as string[],
	/** The session whose conversation is searched. */
	find: null as string | null,
	/** Where the page that starts a session begins. */
	startIn: null as { folder: string | null; machine: string | null } | null,
	dialog: null as string | null,
	settingsPage: "models",
	/** What a panel should show next. */
	target: null as { panel: string; value: any } | null,
	drafts: {} as Record<string, Draft | undefined>,
	toasts: [] as Toast[],
	questions: [] as Question[],
});
const { set } = app;
/** Until version 0.5.2 `side` was one panel's name or null, and plugins from then still set it so. */
app.set = (change) =>
	set((s) => {
		const next = typeof change === "function" ? change(s) : change;
		const side: unknown = next.side;
		return side === undefined || Array.isArray(side) ? next : { ...next, side: side ? [String(side)] : [] };
	});
export type AppState = ReturnType<typeof app.get>;
export const useApp = <T>(select: (state: AppState) => T): T => useStore(app, select);

/** One session on screen. Each is a store of its own, so one that streams draws no other again. */
/** `more`: there are entries before these. `loadEarlier` gets them. */
export interface View {
	entries: Entry[];
	more: boolean;
	live: { blocks: Block[]; inputs: Record<string, string> } | null;
	queue: Queued[];
	things: Thing[];
	output: Record<string, string>;
	details: Record<string, any>;
	trusted: boolean;
	hasProjectFiles: boolean;
	compacting: boolean;
	loaded: boolean;
}
const blank = (): View => ({
	entries: [],
	more: false,
	live: null,
	queue: [],
	things: [],
	output: {},
	details: {},
	trusted: true,
	hasProjectFiles: false,
	compacting: false,
	loaded: false,
});
const views = new Map<string, ReturnType<typeof createStore<View>>>();
export const viewOf = (id: string) => {
	if (!views.has(id)) views.set(id, createStore(blank()));
	return views.get(id)!;
};
export const useView = <T>(id: string, select: (view: View) => T): T => useStore(viewOf(id), select);

export const currentId = (s: AppState = app.get()) => s.panes[s.focus] || null;
export const currentSession = (s: AppState = app.get()) => s.sessions.find((x) => x.id === currentId(s)) ?? null;
export const useCurrentSession = () => useApp((s) => currentSession(s));
export const useSession = (id: string) => useApp((s) => s.sessions.find((x) => x.id === id));
export const signedIn = (s: AppState = app.get()) => s.providers.filter((p) => p.signedIn);
export const findModel = (c?: { provider: string; model: string } | null): Model | undefined =>
	app
		.get()
		.providers.find((p) => p.id === c?.provider)
		?.models.find((m) => m.id === c?.model);

let counter = 0;
export function toast(text: string, level = "info", action?: Toast["action"]) {
	const id = ++counter;
	const drop = () => app.set((s) => ({ toasts: s.toasts.filter((x) => x.id !== id) }));
	app.set((s) => ({
		toasts: [...s.toasts.slice(-3), { id, text, level, action: action && { ...action, run: () => (drop(), action.run()) } }],
	}));
	setTimeout(drop, level === "error" ? 12_000 : 5000);
}
/** Runs something a person asked for, and says so when it fails. */
export async function attempt<T>(work: Promise<T>): Promise<T | undefined> {
	try {
		return await work;
	} catch (error) {
		toast(errorText(error), "error");
	}
}
export function saveSettings(change: Partial<Settings>) {
	app.set((s) => ({ settings: { ...s.settings, ...change } }));
	void attempt(call("settings.set", { key: "ui", value: app.get().settings }));
}

// Panes

export const MAX_PANES = 4;
export function focusPane(index: number) {
	const { panes } = app.get();
	app.set({ focus: Math.max(0, Math.min(index, panes.length - 1)) });
	const s = currentSession();
	if (s && s.spaceId !== app.get().space) selectSpace(s.spaceId, false);
}
function setPanes(panes: string[], focused: string) {
	const once = [...new Set(panes)];
	while (once.length > MAX_PANES)
		once.splice(
			once.findIndex((p) => p !== focused),
			1,
		);
	if (!once.length) once.push("");
	app.set({ panes: once, focus: Math.max(0, once.indexOf(focused)) });
	focusPane(app.get().focus);
}
export function closePane(id: string) {
	const { panes } = app.get();
	const now = currentId() ?? "";
	const rest = panes.filter((p) => p !== id);
	setPanes(rest, id === now ? (rest[Math.min(panes.indexOf(id), rest.length - 1)] ?? "") : now);
}

const opening = new Map<string, Event[]>();
let keep: string[] = [];
/** Shows a session in the pane in use, or in a new one at `beside`. `null` is the page that starts one. */
export async function openSession(id: string | null, beside?: number) {
	const key = id ?? "";
	const { panes, focus } = app.get();
	app.set({ dialog: null, app: null });
	if (beside !== undefined)
		setPanes([...panes.slice(0, beside).filter((p) => p !== key), key, ...panes.slice(beside).filter((p) => p !== key)], key);
	else if (panes.includes(key)) focusPane(panes.indexOf(key));
	else
		setPanes(
			panes.map((p, i) => (i === focus ? key : p)),
			key,
		);
	if (!id) return;
	const buffered: Event[] = [];
	opening.set(id, buffered);
	try {
		const r = await call("session.open", { sessionId: id });
		if (opening.get(id) !== buffered) return; // opened again since
		opening.delete(id);
		viewOf(id).set({
			...blank(),
			entries: r.entries,
			more: r.more,
			queue: r.queue,
			things: r.things,
			trusted: r.trusted,
			hasProjectFiles: r.hasProjectFiles,
			loaded: true,
		});
		putSession(r.session);
		app.set((s) => ({ running: { ...s.running, [id]: r.running } }));
		// What happened while the answer was on its way.
		for (const e of buffered) handle(e);
		if (currentId() === id) focusPane(app.get().focus);
	} catch (error) {
		opening.delete(id);
		toast(errorText(error), "error");
		closePane(id);
	}
	// Long conversations stay in memory only while they are recent or on screen.
	keep = [...new Set([id, ...app.get().panes.filter(Boolean), ...keep])].slice(0, 8);
	for (const old of views.keys()) if (!keep.includes(old)) views.delete(old);
}
/** Puts entries before those a view has: the next page, or `all` there are. */
export async function loadEarlier(id: string, all = false) {
	const before = viewOf(id).get().entries[0]?.id;
	const r = await attempt(call<{ entries: Entry[]; more: boolean }>("session.earlier", { sessionId: id, before, all }));
	// Loaded, gone back or opened again since.
	if (r) viewOf(id).set((v) => (v.more && v.entries[0]?.id === before ? { entries: [...r.entries, ...v.entries], more: r.more } : {}));
}
export function selectSpace(id: string, leave = true) {
	saveSettings({ space: id });
	app.set({ space: id });
	if (leave && currentSession()?.spaceId !== id) {
		app.set({ app: null });
		setPanes([""], "");
	}
}

function putSession(session: Session) {
	app.set((s) => {
		const at = s.sessions.findIndex((x) => x.id === session.id);
		if (session.archived) return { sessions: s.sessions.filter((x) => x.id !== session.id) };
		return { sessions: at < 0 ? [session, ...s.sessions] : s.sessions.with(at, { ...s.sessions[at], ...session }) };
	});
}

function applyDeltas(live: View["live"], deltas: Delta[]): NonNullable<View["live"]> {
	let blocks = live ? [...live.blocks] : [];
	let inputs = { ...live?.inputs };
	for (const d of deltas) {
		const last = blocks.at(-1);
		if (d.type === "reset") [blocks, inputs] = [[], {}];
		else if (d.type === "text" || d.type === "thinking") {
			if (last?.type === d.type) blocks[blocks.length - 1] = { ...last, text: (last as any).text + d.text } as Block;
			else blocks.push({ type: d.type, text: d.text });
		} else if (d.type === "toolStart") blocks.push({ type: "toolCall", id: d.id, name: d.name, arguments: {} });
		else if (d.type === "toolInput") inputs[d.id] = (inputs[d.id] ?? "") + d.text;
	}
	return { blocks, inputs };
}

function handle(e: Event) {
	const id = e.sessionId as string | undefined;
	if (id && opening.has(id)) opening.get(id)!.push(e);
	const view = id && views.has(id) ? viewOf(id) : null;
	switch (e.type) {
		case "stream":
			return view?.set((v) => ({ live: applyDeltas(v.live, e.deltas) }));
		case "entry":
			return view?.set((v) => {
				if (v.entries.some((x) => x.id === e.entry.id)) return {};
				const m = e.entry.kind === "message" ? e.entry.message : null;
				const { [m?.callId]: _, ...output } = v.output;
				return {
					entries: [...v.entries, e.entry],
					...(m?.role === "assistant" && { live: null }),
					...(m?.role === "toolResult" && { output }),
				};
			});
		case "toolStart":
			return app.set((s) => ({ doing: { ...s.doing, [id!]: { tool: e.tool, about: e.about ?? "" } } }));
		case "toolOutput":
			return view?.set((v) => ({ output: { ...v.output, [e.callId]: ((v.output[e.callId] ?? "") + e.text).slice(-20_000) } }));
		case "toolDetails":
			return view?.set((v) => ({ details: { ...v.details, [e.callId]: e.details } }));
		case "queue":
			return view?.set({ queue: e.queue });
		case "compaction":
			return view?.set({ compacting: e.running });
		case "run": {
			app.set((s) => ({
				running: { ...s.running, [id!]: e.running },
				doing: { ...s.doing, [id!]: undefined },
				...(e.running && !s.running[id!] && { since: { ...s.since, [id!]: Date.now() } }),
			}));
			if (e.running) return;
			view?.set({ live: null, queue: [], output: {} });
			if (e.returned?.length) {
				const blocks: Block[] = e.returned.flat();
				setDraft(id!, { text: plainText(blocks), images: blocks.filter((b): b is Picture => b.type === "image") });
			}
			return;
		}
		case "attention": {
			const shown = app.get().panes.includes(id!);
			if (!shown && !e.waits) void call("session.update", { sessionId: id, unread: true }).catch(() => {});
			if (!shown || !document.hasFocus()) void native("notify", { title: e.title, session: id, waits: e.waits });
			return;
		}
		case "session":
			return putSession(e.session);
		case "sessionDeleted":
			app.set((s) => ({ sessions: s.sessions.filter((x) => x.id !== id && x.parentId !== id) }));
			if (app.get().panes.includes(id!)) closePane(id!);
			return;
		case "spaces":
			app.set({ spaces: e.spaces });
			if (!e.spaces.some((s: Space) => s.id === app.get().space)) selectSpace(e.spaces[0].id);
			return;
		case "thing":
			return views
				.get(e.thing.place.replace("session:", ""))
				?.set((v) => ({ things: [e.thing, ...v.things.filter((x) => x.id !== e.thing.id)] }));
		case "thingDeleted":
			return views.get(e.place.replace("session:", ""))?.set((v) => ({ things: v.things.filter((x) => x.id !== e.id) }));
		case "providers":
			return void refreshProviders();
		case "notice":
			return toast(plain(e.text), e.level);
		case "question":
			return app.set((s) => ({ questions: [...s.questions, { id: e.id, sessionId: e.question.sessionId, question: e.question }] }));
		case "answered":
			return app.set((s) => ({ questions: s.questions.filter((q) => q.id !== e.id) }));
		case "openSession":
			return void openSession(id!);
	}
}
onEvent(handle);

export const refreshProviders = async () => app.set({ providers: await call("providers.list") });
/** What plugins bring, as it is now. */
export async function refreshPlugins() {
	const [providers, plugins, commands, keys] = await Promise.all([
		call("providers.list").catch(() => []),
		call("plugins.list"),
		call("commands.list").catch(() => []),
		call("app.keys").catch(() => ({})),
	]);
	app.set({ providers, plugins, commands, keys });
}
export async function loadState() {
	const [s] = await Promise.all([call("app.state"), refreshPlugins()]);
	const settings: Settings = s.settings ?? {};
	app.set({
		version: s.version,
		platform: s.platform,
		device: s.device,
		home: s.home,
		configFolder: s.configFolder,
		brand: s.app,
		spaces: s.spaces,
		sessions: s.sessions,
		settings,
		running: Object.fromEntries(s.running.map((id: string) => [id, true])),
		space: s.spaces.some((x: Space) => x.id === settings.space) ? settings.space! : s.spaces[0].id,
	});
}

// What people do

export const setDraft = (id: string, draft: Draft | undefined) => app.set((s) => ({ drafts: { ...s.drafts, [id]: draft } }));
export const updateSession = (sessionId: string, change: Partial<Session>) =>
	attempt(call<Session>("session.update", { sessionId, ...change }));
/** Asks before what cannot be taken back. */
export const sure = (title: string, text: string) => ask({ kind: "confirm", title, text });
/** Whether it worked. A failure is said on screen. */
export const worked = async (work: Promise<unknown>) => (await attempt(work.then(() => true))) === true;
export const titleOf = (s: Session) => s.title || t("session.untitled");
export async function deleteSession(s: Session) {
	if (await sure(t("session.delete"), t("session.deleteConfirm", { title: titleOf(s) })))
		await attempt(call("session.delete", { sessionId: s.id }));
}
export async function renameSession(s: Session) {
	const title = await ask({ kind: "input", title: t("session.rename"), placeholder: s.title });
	if (title) await updateSession(s.id, { title });
}
export interface Named {
	kind: string;
	id: string;
	label: string;
}
export const send = (sessionId: string, text: string, images: { mime: string; data: string }[] = [], mentions: Named[] = []) =>
	call("session.prompt", { sessionId, text, images, mentions: mentions.map(({ kind, id }) => ({ kind, id })) });
/** What a person wrote, without the block that explains its mentions to the agent. */
export const plainText = (content: Block[]) =>
	content.flatMap((b) => (b.type === "text" && !b.text.startsWith("<mentions>") ? [b.text] : [])).join("\n\n");
/** The last name of a path, of any system. */
export const nameOf = (path: string) => path.split(/[\\/]/).filter(Boolean).pop() ?? path;
/** A folder the app made for a session says nothing to a person. */
export const isScratch = (folder: string) => /[\\/]scratch[\\/]/.test(folder);
export const showSettings = (page?: string) => app.set((s) => ({ dialog: "settings", settingsPage: page ?? s.settingsPage }));
/** Two fit one above the other: a third takes the first one's place. */
export const showPanel = (panel: string, value?: any) =>
	app.set((s) => ({
		side: s.side.includes(panel) ? s.side : [...s.side, panel].slice(-2),
		...(value !== undefined && { target: { panel, value } }),
	}));
export const hidePanel = (panel: string) => app.set((s) => ({ side: s.side.filter((p) => p !== panel) }));
/** The panels there is room for: without a session, those that need none. */
export const openPanels = (side: string[], session: unknown) =>
	side.flatMap((name) => all(Panels).find((p) => p.id === name && (session || p.value.anywhere)) ?? []);
export function togglePanel(panel: string) {
	if (!openPanels([panel], currentSession()).length) return toast(t("panel.noSession"));
	if (app.get().side.includes(panel)) hidePanel(panel);
	else showPanel(panel);
}
/** The page that starts a session, in this folder. */
export const startIn = (folder: string | null, machine: string | null = null) => {
	app.set({ startIn: { folder, machine } });
	return openSession(null);
};

/** How long ago, as short as it can be. */
export function age(at: number): string {
	const minutes = Math.max(0, Math.round((Date.now() - at) / 60_000));
	return minutes < 60 ? `${minutes}m` : minutes < 1440 ? `${Math.round(minutes / 60)}h` : `${Math.round(minutes / 1440)}d`;
}

export type Status = "waiting" | "working" | "done" | "idle";
export const statusOf = (s: Session, a: AppState = app.get()): Status =>
	a.questions.some((q) => q.sessionId === s.id) ? "waiting" : a.running[s.id] ? "working" : s.unread ? "done" : "idle";
/** The value another part asked this panel to show, once. */
export function useTarget(panel: string, show: (value: any) => void) {
	const target = useApp((s) => (s.target?.panel === panel ? s.target : null));
	if (target)
		queueMicrotask(() => {
			if (app.get().target !== target) return;
			app.set({ target: null });
			show(target.value);
		});
}

const mine = new Map<string, (answer: any) => void>();
/** Asks the person inside the window. Null when they close it. */
export function ask(question: Question["question"]): Promise<any> {
	const id = `local-${++counter}`;
	return new Promise((resolve) => {
		mine.set(id, resolve);
		app.set((s) => ({ questions: [...s.questions, { id, question }] }));
	});
}
export function answer(id: string, value: any) {
	app.set((s) => ({ questions: s.questions.filter((q) => q.id !== id) }));
	const resolve = mine.get(id);
	mine.delete(id);
	if (resolve) resolve(value);
	else void attempt(call("question.answer", { id, answer: value }));
}
