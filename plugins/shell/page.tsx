import {
	all,
	answer,
	app,
	Apps,
	attempt,
	Boundary,
	Button,
	call,
	Choice,
	closePane,
	Commands,
	component,
	currentId,
	currentSession,
	cx,
	definePage,
	deleteSession,
	focusPane,
	hidePanel,
	Icon,
	IconButton,
	isScratch,
	keyLabel,
	plain,
	Mascot,
	Modal,
	nameOf,
	native,
	openPanels,
	openSession,
	Panels,
	renameSession,
	saveSettings,
	selectSpace,
	type Session,
	SettingsPages,
	showSettings,
	Slot,
	t,
	Themes,
	toast,
	updateSession,
	useApp,
	useCurrentSession,
	useEffect,
	useRef,
	useRegistry,
	useState,
} from "puggle/page";
import { archiveSession, Sidebar, TopBar } from "./sidebar.tsx";
import { Palette, SpaceDialog } from "./dialogs.tsx";

const keysOf = (c: { id: string; value: { keys?: string } }) => {
	const { keys } = app.get();
	return (c.id in keys ? keys[c.id] : c.value.keys) || undefined;
};

function matches(e: KeyboardEvent, keys: string): boolean {
	const parts = keys.toLowerCase().split("+");
	const key = parts.pop();
	const mod = app.get().platform === "darwin" ? e.metaKey && !e.ctrlKey : e.ctrlKey && !e.metaKey;
	return (
		mod === parts.includes("mod") &&
		e.shiftKey === parts.includes("shift") &&
		e.altKey === parts.includes("alt") &&
		e.key.toLowerCase() === key
	);
}
function onKey(e: KeyboardEvent) {
	const command = all(Commands).find((c) => {
		const keys = keysOf(c);
		return keys && matches(e, keys);
	});
	if (command) {
		e.preventDefault();
		return void command.value.run();
	}
	// By the key's place: on some keyboards the digits need Shift.
	const { spaces, platform } = app.get();
	const space = spaces[Number(e.code.match(/^Digit([1-9])$/)?.[1]) - 1];
	if (space && (platform === "darwin" ? e.ctrlKey : e.altKey) && !e.metaKey) {
		e.preventDefault();
		selectSpace(space.id);
	}
}

const SidebarPart = component("sidebar", Sidebar);
const TopBarPart = component("top-bar", TopBar);
const PalettePart = component("palette", Palette);
const SettingsPart = component("settings", Settings);
const SidePart = component("side-panel", SidePanel);
const SessionPart = component<{ session: Session }>("session", () => null);
const StartPart = component<object>("start", () => null);

function Window() {
	const [sidebar, panes, shown, dialog, questions, side, platform] = useApp(
		(s) => [s.settings.sidebar !== false, s.panes, s.app, s.dialog, s.questions, s.side.length > 0, s.platform] as const,
	);
	const apps = useRegistry(Apps);
	const current = apps.find((a) => a.id === shown);
	useEffect(() => {
		addEventListener("keydown", onKey);
		return () => removeEventListener("keydown", onKey);
	}, []);
	const App = current?.value.component;
	const bare = !!current?.value.bare;
	return (
		<>
			<div className={cx("window", platform === "darwin" ? "mac" : "framed", (!sidebar || bare) && "no-sidebar")}>
				{!sidebar && !bare && <TopBarPart />}
				<div className="columns">
					{sidebar && !bare && <SidebarPart />}
					<main className="main">
						{App ? (
							<div className="pane">
								<div className="card-surface">
									<header className="titlebar" data-drag>
										<b className="title">{plain(current!.value.title)}</b>
										<span className="grow" />
										<IconButton icon="x" label={t("action.close")} onClick={() => app.set({ app: null })} />
									</header>
									<Boundary name={current!.plugin}>
										<App />
									</Boundary>
								</div>
							</div>
						) : (
							panes.map((id, index) => <Pane key={id} id={id} index={index} />)
						)}
					</main>
					{!App && side && <SidePart />}
				</div>
				{platform !== "darwin" && <WindowButtons />}
			</div>
			<Slot name="window" />
			{dialog === "palette" && <PalettePart />}
			{dialog === "settings" && <SettingsPart />}
			{dialog?.startsWith("space") && <SpaceDialog id={dialog.slice(6)} />}
			{questions[0] && <QuestionDialog key={questions[0].id} item={questions[0]} />}
			<Toasts />
		</>
	);
}
/** Windows and Linux have no buttons over the page: these are theirs. */
const WindowButtons = () => (
	<div className="window-buttons">
		<button type="button" aria-label={t("window.minimize")} onClick={() => native("minimize")}>
			<Icon name="minimize" />
		</button>
		<button type="button" aria-label={t("window.maximize")} onClick={() => native("zoom")}>
			<Icon name="maximize" />
		</button>
		<button type="button" className="end" aria-label={t("action.close")} onClick={() => native("close")}>
			<Icon name="x" />
		</button>
	</div>
);

function Toasts() {
	const toasts = useApp((s) => s.toasts);
	return (
		<div className="toasts" role="status">
			{toasts.map((x) => (
				<div key={x.id} className={cx("toast", x.level === "error" && "error")}>
					<span>{x.text}</span>
					{x.action && (
						<button type="button" className="text-link" onClick={x.action.run}>
							{x.action.label}
						</button>
					)}
				</div>
			))}
		</div>
	);
}

/** How wide each pane is against the others, by session. */
const shares = new Map<string, number>();
function Pane({ id, index }: { id: string; index: number }) {
	const element = useRef<HTMLDivElement>(null);
	const [drop, setDrop] = useState<"left" | "right" | null>(null);
	const [focused, several] = useApp((s) => [s.focus === index, s.panes.length > 1] as const);
	const session = useApp((s) => s.sessions.find((x) => x.id === id));
	const focus = () => app.get().focus !== index && focusPane(index);
	const resize = (e: React.PointerEvent<HTMLElement>) => {
		const right = element.current!;
		const left = right.previousElementSibling as HTMLElement;
		const [a, b, from, other] = [left.offsetWidth, right.offsetWidth, e.clientX, app.get().panes[index - 1]];
		const sum = (shares.get(other) ?? 1) + (shares.get(id) ?? 1);
		follow(e, (m) => {
			const share = Math.min(0.85, Math.max(0.15, (a + m.clientX - from) / (a + b))) * sum;
			shares.set(other, share).set(id, sum - share);
			left.style.flexGrow = String(share);
			right.style.flexGrow = String(sum - share);
		});
	};
	return (
		<div
			className={cx("pane", !focused && several && "dim", drop && `drop-${drop}`)}
			ref={element}
			style={{ flexGrow: shares.get(id) ?? 1 }}
			onPointerDown={focus}
			onFocus={focus}
			onDragOver={(e) => {
				if (!e.dataTransfer.types.includes("text/x-session")) return;
				e.preventDefault();
				const box = element.current!.getBoundingClientRect();
				setDrop(e.clientX < box.left + box.width / 2 ? "left" : "right");
			}}
			onDragLeave={(e) => !element.current!.contains(e.relatedTarget as Node) && setDrop(null)}
			onDrop={(e) => {
				const dropped = e.dataTransfer.getData("text/x-session");
				setDrop(null);
				if (!dropped) return;
				e.preventDefault();
				if (dropped !== id) void openSession(dropped, index + (drop === "right" ? 1 : 0));
			}}
		>
			{index > 0 && <div className="resize" onPointerDown={resize} />}
			{!id ? <StartPart /> : session ? <SessionPart session={session} /> : <div className="card-surface" />}
		</div>
	);
}

let sideWidth = 0;
const heights = new Map<string, number>();
/** What a drag does, until the button comes up. */
function follow(e: React.PointerEvent<HTMLElement>, move: (m: PointerEvent) => void) {
	const handle = e.currentTarget;
	handle.setPointerCapture(e.pointerId);
	handle.addEventListener("pointermove", move);
	handle.addEventListener("lostpointercapture", () => handle.removeEventListener("pointermove", move), { once: true });
}
function SidePanel() {
	useRegistry(Panels);
	const [side, id] = useApp((s) => [s.side, currentId(s)] as const);
	const session = useCurrentSession();
	const box = useRef<HTMLElement>(null);
	const shown = openPanels(side, session);
	sideWidth ||= Math.min(560, Math.max(360, innerWidth * 0.4));
	const across = (e: React.PointerEvent<HTMLElement>) => {
		const [from, width] = [e.clientX, sideWidth];
		follow(e, (m) => {
			sideWidth = Math.min(innerWidth * 0.7, Math.max(280, width + from - m.clientX));
			box.current!.style.width = `${sideWidth}px`;
		});
	};
	const down = (e: React.PointerEvent<HTMLElement>) => {
		const [top, bottom] = [...box.current!.querySelectorAll<HTMLElement>(".card-surface")];
		const [a, both, from] = [top.offsetHeight, top.offsetHeight + bottom.offsetHeight, e.clientY];
		follow(e, (m) => {
			const share = Math.min(0.85, Math.max(0.15, (a + m.clientY - from) / both));
			heights.set(shown[0].id, share).set(shown[1].id, 1 - share);
			top.style.flexGrow = String(share);
			bottom.style.flexGrow = String(1 - share);
		});
	};
	return (
		shown.length > 0 && (
			<aside className="side" ref={box} style={{ width: sideWidth }}>
				<div className="resize" onPointerDown={across} />
				{shown.map((p, i) => [
					i > 0 && <div key={`${p.id}-line`} className="resize-down" onPointerDown={down} />,
					<div key={p.id} className="card-surface" style={{ flexGrow: shown.length > 1 ? (heights.get(p.id) ?? 0.5) : 1 }}>
						<header className="titlebar" data-drag>
							<Icon name={p.value.icon ?? "puzzle"} />
							<b className="title">{plain(p.value.title)}</b>
							<span className="where">{!session || isScratch(session.folder) ? "" : nameOf(session.folder)}</span>
							<span className="grow" />
							<IconButton icon="x" label={t("action.close")} onClick={() => hidePanel(p.id)} />
						</header>
						<div className="panel-body">
							<Boundary key={id} name={p.plugin}>
								<p.value.component session={session!} />
							</Boundary>
						</div>
					</div>,
				])}
			</aside>
		)
	);
}
function QuestionDialog({ item }: { item: ReturnType<typeof app.get>["questions"][number] }) {
	const q = item.question;
	const [text, setText] = useState("");
	const done = (value: any) => answer(item.id, value);
	return (
		<Modal className="question ask" label={plain(q.title)} close={() => done(null)}>
			<h2>{plain(q.title)}</h2>
			{q.text && <p>{plain(q.text)}</p>}
			{q.kind === "select" ? (
				<div>
					{q.options?.map((o, i) => (
						<button key={o} type="button" className="menu-row" data-autofocus={i === 0 || undefined} onClick={() => done(o)}>
							{o}
						</button>
					))}
				</div>
			) : (
				<form
					onSubmit={(e) => {
						e.preventDefault();
						done(q.kind === "input" ? text.trim() || null : true);
					}}
				>
					{q.kind === "input" && (
						<input
							className="field"
							data-autofocus
							value={text}
							placeholder={plain(q.placeholder) || t("question.placeholder")}
							onChange={(e) => setText(e.currentTarget.value)}
						/>
					)}
					<div className="buttons">
						<Button onClick={() => done(null)}>{t("action.cancel")}</Button>
						<Button primary type="submit" data-autofocus={q.kind === "confirm" || undefined}>
							{t("action.ok")}
						</Button>
					</div>
				</form>
			)}
		</Modal>
	);
}

function Settings() {
	const pages = useRegistry(SettingsPages);
	const chosen = useApp((s) => s.settingsPage);
	const page = pages.find((p) => p.id === chosen) ?? pages[0];
	const Body = page.value.component;
	return (
		<Modal className="settings" label={t("settings.title")} close={() => app.set({ dialog: null })}>
			<aside>
				<h2>{t("settings.title")}</h2>
				{pages.map((p) => (
					<button key={p.id} type="button" className={cx("tab", p === page && "on")} onClick={() => app.set({ settingsPage: p.id })}>
						<Icon name={p.value.icon ?? "puzzle"} />
						{plain(p.value.title)}
					</button>
				))}
			</aside>
			<section>
				<IconButton className="settings-close" icon="x" label={t("action.close")} onClick={() => app.set({ dialog: null })} />
				<h1>{plain(page.value.title)}</h1>
				<Boundary key={page.id} name={page.plugin}>
					<Body />
				</Boundary>
			</section>
		</Modal>
	);
}
function Appearance() {
	const settings = useApp((s) => s.settings);
	const themes = useRegistry(Themes);
	return (
		<>
			<Choice
				label={t("appearance.theme")}
				value={settings.theme ?? "system"}
				options={[
					["system", t("appearance.system")],
					["light", t("appearance.light")],
					["dark", t("appearance.dark")],
					...themes.map((x): [string, string] => [x.id, plain(x.value.name)]),
				]}
				onChange={(theme) => saveSettings({ theme })}
			/>
			<Choice
				label={t("appearance.size")}
				value={String(settings.size ?? 13)}
				options={["12", "13", "14", "15"].map((x) => [x, x])}
				onChange={(size) => saveSettings({ size: Number(size) })}
			/>
			<Slot name="settings.appearance" />
		</>
	);
}
function Keys() {
	useApp((s) => s.keys);
	const commands = useRegistry(Commands);
	return (
		<div>
			<p className="muted">{t("keys.intro")}</p>
			{commands.filter(keysOf).map((c) => (
				<div key={c.id} className="setting" title={c.id}>
					<span>{plain(c.value.title)}</span>
					<kbd>{keyLabel(keysOf(c)!)}</kbd>
				</div>
			))}
		</div>
	);
}
function About() {
	const [brand, version] = useApp((s) => [s.brand.name, s.version] as const);
	return (
		<div className="about">
			<Mascot size={72} />
			<p>
				<b>{brand}</b>
				<br />
				{t("about.version", { version })}
			</p>
		</div>
	);
}

let last = ["changes"];
const toggleSide = () => {
	const { side } = app.get();
	if (!openPanels(side.length ? side : last, currentSession()).length) return toast(t("panel.noSession"));
	if (side.length) last = side;
	app.set({ side: side.length ? [] : last });
};

export default definePage((page) => {
	page.replace("window", Window);
	page.settings({ id: "appearance", title: t("settings.appearance"), icon: "image", order: 2, component: Appearance });
	page.settings({ id: "keys", title: t("settings.keys"), icon: "terminal", order: 80, component: Keys });
	page.settings({ id: "about", title: t("settings.about"), icon: "home", order: 90, component: About });
	const add = (id: string, title: string, run: () => unknown, keys?: string) => page.command({ id, title, run, keys });
	const session = (work: (s: Session) => unknown) => () => {
		const s = currentSession();
		if (s) return work(s);
	};
	const panes = (step: number) => () => {
		const { focus, panes } = app.get();
		focusPane((focus + step + panes.length) % panes.length);
	};
	add("new", t("sidebar.new"), () => openSession(null), "mod+t");
	add("palette", t("sidebar.search"), () => app.set({ dialog: "palette" }), "mod+k");
	add(
		"find",
		t("find.title"),
		session((s) => {
			app.set({ find: s.id, app: null });
			dispatchEvent(new Event("find"));
		}),
		"mod+f",
	);
	add("settings", t("sidebar.settings"), () => showSettings(), "mod+,");
	add("sidebar", t("sidebar.toggle"), () => saveSettings({ sidebar: app.get().settings.sidebar === false }), "mod+s");
	add("panel", t("panel.toggle"), () => toggleSide(), "mod+j");
	add(
		"pin",
		t("session.pin"),
		session((s) => updateSession(s.id, { pinned: !s.pinned })),
		"mod+d",
	);
	add("archive", t("session.archive"), session(archiveSession), "mod+w");
	add("pane", t("pane.new"), () => openSession(null, app.get().focus + 1), "mod+shift+n");
	add("closePane", t("pane.close"), () => app.get().panes.length > 1 && closePane(currentId() ?? ""), "mod+shift+w");
	add("nextPane", t("pane.next"), panes(1), "mod+alt+arrowright");
	add("previousPane", t("pane.previous"), panes(-1), "mod+alt+arrowleft");
	add("window", t("window.new"), () => native("newWindow"), "mod+shift+o");
	add("rename", t("session.rename"), session(renameSession));
	add(
		"compact",
		t("session.compact"),
		session((s) => attempt(call("session.compact", { sessionId: s.id }))),
	);
	add(
		"handoff",
		t("session.handoff"),
		session((s) => attempt(call("session.compact", { sessionId: s.id, all: true }))),
	);
	add("delete", t("session.delete"), session(deleteSession));
	add("reload", t("extensions.reload"), () => attempt(call("plugins.reload")), "mod+shift+r");
	// The window's menu runs commands by their ids.
	page.on(
		"menu",
		({ command }) =>
			void all(Commands)
				.find((c) => c.id === command)
				?.value.run(),
	);
});
