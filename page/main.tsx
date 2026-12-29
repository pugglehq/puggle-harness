import * as React from "react";
import * as ReactDOM from "react-dom";
import * as ReactDOMClient from "react-dom/client";
import * as jsx from "react/jsx-runtime";
import * as page from "./api.tsx";
import { component, useRegistry, Themes } from "./registry.ts";

// Plugins hold the window's own React and registries.
(globalThis as any).__page = { page, react: React, reactDom: ReactDOM, reactDomClient: ReactDOMClient, jsx: { ...jsx, jsxDEV: jsx.jsx } };

// What goes wrong in the window goes to engine.log beside the engine's own words: an agent reads both. Warnings and
// errors only, and no more than a few a second: a page that logs in a loop must not flood the engine.
const words = (args: unknown[]) =>
	args
		.map((a) =>
			a instanceof Error
				? (a.stack ?? a.message)
				: typeof a === "string"
					? a
					: (() => {
							try {
								return JSON.stringify(a) ?? String(a);
							} catch {
								return String(a);
							}
						})(),
		)
		.join(" ");
let told = { second: 0, count: 0 };
const tell = (level: string, text: string) => {
	const second = Math.floor(Date.now() / 1000);
	if (second !== told.second) told = { second, count: 0 };
	if (++told.count > 20) return;
	void page.call("app.log", { level, text: text.slice(0, 8000) }).catch(() => {});
};
for (const name of ["warn", "error"] as const) {
	const own = console[name].bind(console);
	console[name] = (...args: unknown[]) => {
		own(...args);
		tell(name, words(args));
	};
}
addEventListener("error", (event: ErrorEvent) =>
	tell(
		"error",
		`${event.message} (${event.filename}:${event.lineno}:${event.colno})${event.error instanceof Error && event.error.stack ? `\n${event.error.stack}` : ""}`,
	),
);
addEventListener("unhandledrejection", (event: PromiseRejectionEvent) => tell("error", `unhandled: ${words([event.reason])}`));

const { app, loadState, onEvent, toast, useApp } = page;
const LAYERS = ["builtin", "personal", "project"];
const loaded = new Map<string, { file: string; undo: (() => void)[] }>();
/** Where the window serves plugins' pages from. */
const base = (globalThis as any).__PLUGIN_BASE__ ?? new URL("plugins/", location.href).href;

/** Loads the pages that are new or changed and drops those that are gone. */
async function loadPages() {
	const rows = app.get().plugins.filter((p) => p.enabled && p.page);
	const modules = await Promise.all(
		rows.map(async (row) => {
			if (loaded.get(row.name)?.file === row.page) return null;
			try {
				return await import(/* @vite-ignore */ base + row.page);
			} catch (error) {
				toast(`${row.name}: ${page.errorText(error)}`, "error");
				return null;
			}
		}),
	);
	for (const [name, old] of [...loaded]) {
		const row = rows.find((r) => r.name === name);
		if (row?.page === old.file || (row && !modules[rows.indexOf(row)])) continue;
		for (const step of old.undo.reverse()) step();
		loaded.delete(name);
	}
	rows.forEach((row, i) => {
		if (!modules[i]) return;
		const undo: (() => void)[] = [];
		try {
			modules[i].default(page.pageFor(row.name, LAYERS.indexOf(row.layer), undo));
			loaded.set(row.name, { file: row.page!, undo });
		} catch (error) {
			for (const step of undo.reverse()) step();
			toast(`${row.name}: ${page.errorText(error)}`, "error");
		}
	});
}

const dark = matchMedia("(prefers-color-scheme: dark)");
/** The theme and the size, on the page's root. */
function useLook() {
	const settings = useApp((s) => s.settings);
	const themes = useRegistry(Themes);
	const system = React.useSyncExternalStore(
		(l) => (dark.addEventListener("change", l), () => dark.removeEventListener("change", l)),
		() => dark.matches,
	);
	React.useLayoutEffect(() => {
		const root = document.documentElement;
		const custom = themes.find((x) => x.id === settings.theme)?.value;
		const isDark = custom ? custom.dark : settings.theme === "dark" || (settings.theme !== "light" && system);
		root.dataset.theme = isDark ? "dark" : "light";
		for (const name of [...root.style]) if (name.startsWith("--")) root.style.removeProperty(name);
		for (const [name, value] of Object.entries(custom?.vars ?? {})) if (name.startsWith("--")) root.style.setProperty(name, value);
		root.style.setProperty("--size", `${settings.size ?? 13}px`);
		void page.native("look", { dark: isDark });
	}, [settings, themes, system]);
}

/** The whole window. The plugin `shell` gives it; another may. */
const Window = component("window", () => <p className="pad">No plugin draws the window: turn on "shell".</p>);
function Root() {
	useLook();
	return useApp((s) => s.ready) ? <Window /> : null;
}

// An empty part of a title bar moves the window; two presses zoom it.
addEventListener("mousedown", (e: MouseEvent) => {
	const element = e.target as HTMLElement;
	if (e.button === 0 && element.closest("[data-drag]") && !element.closest("button, input, a, select, [draggable=true]"))
		void page.native(e.detail === 2 ? "zoom" : "drag");
});

ReactDOMClient.createRoot(document.getElementById("root")!).render(<Root />);
let turn: Promise<unknown> = loadState()
	.then(loadPages)
	.then(
		() => app.set({ ready: true }),
		(error) => {
			document.getElementById("root")!.textContent = String(error);
		},
	);
onEvent((e) => {
	if (e.type === "reloaded") turn = turn.then(page.refreshPlugins).then(loadPages);
	// The type checker said what it found of a plugin of one's own, after it loaded.
	else if (e.type === "pluginTypes") turn = turn.then(page.refreshPlugins);
});
