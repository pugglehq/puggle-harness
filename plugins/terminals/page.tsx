import type { Terminal as GhosttyTerminal } from "ghostty-web";
import {
	attempt,
	call,
	cx,
	definePage,
	Icon,
	IconButton,
	onEvent,
	t,
	togglePanel,
	useEffect,
	useRef,
	useState,
	type Session,
} from "puggle/page";

interface Info {
	id: string;
	title: string;
}
const bytes = (data: string) => Uint8Array.from(atob(data), (c) => c.charCodeAt(0));
let ghostty: Promise<typeof import("ghostty-web")> | undefined;
/** Ghostty's own terminal, compiled to WebAssembly. Loaded with the first terminal. */
const load = () => (ghostty ??= import("ghostty-web").then(async (g) => (await g.init(), g)));

function Terminals({ session }: { session: Session }) {
	const [all, setAll] = useState<Info[]>([]);
	const [active, setActive] = useState<string>();
	const refresh = async () => {
		const list = await call<Info[]>("terminal.list", { sessionId: session.id });
		setAll(list);
		setActive((now) => (list.some((x) => x.id === now) ? now : list.at(-1)?.id));
		return list;
	};
	const add = async () => {
		const id = await attempt(call<string>("terminal.open", { sessionId: session.id, rows: 24, cols: 80 }));
		await refresh();
		if (id) setActive(id);
	};
	useEffect(() => {
		let current = true;
		void refresh().then((list) => void (current && !list.length && add()));
		const stop = onEvent((e) => {
			if (e.sessionId === session.id && (e.type === "terminals" || (e.type === "terminal" && e.data === null))) void refresh();
		});
		return () => {
			current = false;
			stop();
		};
	}, []);
	return (
		<div className="panel-fill">
			<div className="panel-bar">
				{all.map((x) => (
					<div key={x.id} className={cx("chip-tab", x.id === active && "on")}>
						<button type="button" onClick={() => setActive(x.id)}>
							{x.title}
						</button>
						<button type="button" aria-label={t("action.close")} onClick={() => call("terminal.close", { id: x.id })}>
							<Icon name="x" size={11} />
						</button>
					</div>
				))}
				<IconButton icon="plus" label={t("terminal.new")} onClick={add} />
			</div>
			{all.length ? (
				all.map((x) => <Screen key={x.id} id={x.id} shown={x.id === active} />)
			) : (
				<p className="empty">{t("terminal.empty")}</p>
			)}
		</div>
	);
}

function Screen({ id, shown }: { id: string; shown: boolean }) {
	const element = useRef<HTMLDivElement>(null);
	const terminal = useRef<{ t: GhosttyTerminal; fit(): void } | null>(null);
	useEffect(() => {
		let gone = false;
		const undo: (() => void)[] = [];
		void load().then(async ({ Terminal, FitAddon }) => {
			if (gone) return;
			const style = getComputedStyle(document.documentElement);
			const color = (name: string) => style.getPropertyValue(name).trim();
			const dark = document.documentElement.dataset.theme === "dark";
			const x = new Terminal({
				fontFamily: "Menlo, monospace",
				fontSize: 12.5,
				cursorBlink: true,
				scrollback: 10_000,
				theme: {
					background: getComputedStyle(element.current!).getPropertyValue("--card").trim(),
					foreground: color("--term-ink"),
					cursor: color("--accent-solid"),
					selectionBackground: color("--term-select"),
					...(dark
						? {}
						: {
								black: "#1a1c20",
								red: "#c0362c",
								green: "#1f7a34",
								yellow: "#93650f",
								blue: "#1f5fd0",
								magenta: "#8a3fc0",
								cyan: "#1f7a86",
								white: "#63666e",
								brightBlack: "#8b8e97",
								brightRed: "#c9483b",
								brightGreen: "#38905b",
								brightYellow: "#a87512",
								brightBlue: "#357fbc",
								brightMagenta: "#b85e9d",
								brightCyan: "#258f96",
								brightWhite: "#1a1c20",
							}),
				},
			} as any);
			const fit = new FitAddon();
			x.loadAddon(fit as any);
			x.open(element.current!);
			undo.push(() => x.dispose());
			// Ghostty has no room for nothing: an empty write breaks it.
			const write = (data: string) => data && x.write(bytes(data));
			// The scrollback already holds what comes while it is asked for.
			let ready = false;
			const early: string[] = [];
			undo.push(
				onEvent((e) => {
					if (e.type !== "terminal" || e.id !== id || e.data === null) return;
					if (ready) write(e.data);
					else early.push(e.data);
				}),
			);
			x.onResize(({ rows, cols }: { rows: number; cols: number }) => void call("terminal.resize", { id, rows, cols }).catch(() => {}));
			x.onData((text: string) => void call("terminal.write", { id, text }).catch(() => {}));
			const observer = new ResizeObserver(() => element.current?.offsetWidth && fit.fit());
			observer.observe(element.current!);
			undo.push(() => observer.disconnect());
			// Another window may have shown it since, in its own size.
			const back = () => void (element.current?.offsetWidth && call("terminal.resize", { id, rows: x.rows, cols: x.cols }).catch(() => {}));
			addEventListener("focus", back);
			undo.push(() => removeEventListener("focus", back));
			fit.fit();
			terminal.current = { t: x, fit: () => fit.fit() };
			const old = await call<string>("terminal.scrollback", { id }).catch(() => null);
			if (gone) return;
			if (old !== null) write(old);
			else early.forEach(write);
			ready = true;
			x.focus();
		});
		return () => {
			gone = true;
			undo.reverse().forEach((step) => step());
		};
	}, []);
	useEffect(() => {
		if (shown) requestAnimationFrame(() => (terminal.current?.fit(), terminal.current?.t.focus()));
	}, [shown]);
	return <div className={cx("terminal", !shown && "hidden")} ref={element} />;
}

export default definePage((page) => {
	page.panel({ id: "terminal", title: t("panel.terminal"), icon: "terminal", order: 3, component: Terminals });
	page.command({ id: "terminal", title: t("panel.terminal"), keys: "mod+shift+j", run: () => togglePanel("terminal") });
});
