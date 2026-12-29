/**
 * The kernel: registries, services, hooks, and plugins that load, reload and leave while the app runs.
 * It knows nothing of agents or models. Those are plugins.
 */
import { createHash } from "node:crypto";
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, statSync } from "node:fs";
import { basename, dirname, extname, isAbsolute, join, relative, resolve } from "node:path";
import * as api from "./api.ts";
import type { Host, Paths, PluginRow, Registry, Service, Store } from "./api.ts";
import { errorText, newId } from "./util.ts";
import type { Workers } from "./workers.ts";

// Plugins share the engine's own copy of "puggle".
(globalThis as any).__puggle = api;

/** The main process, as a session's process reaches it. */
export interface Main {
	call(method: string, params: any): Promise<any>;
	service(name: string, method: string, args: any[]): Promise<any>;
	ask(plugin: string, question: object): Promise<any>;
}

interface Slot {
	value: any;
	plugin: string;
	layer: number;
	order: number;
	sequence: number;
}
interface Loaded extends Built {
	row: PluginRow;
	unload: (() => unknown)[];
}
interface Built {
	hash: string;
	engine?: string;
	page?: string;
}

const LAYERS = ["builtin", "personal", "project"] as const;

export class Kernel {
	private registries = new Map<string, Map<string, Slot[]>>();
	private services = new Map<string, Slot[]>();
	private handlers = new Map<string, Slot[]>();
	private loaded = new Map<string, Loaded>();
	private questions = new Map<string, (answer: any) => void>();
	private sequence = 0;
	private reloading: Promise<unknown> = Promise.resolve();
	private watchers = new Set<(event: any) => void>();
	private holds = 0;
	rows: PluginRow[] = [];
	/** The main process has the sessions' processes; each of those has the way back. */
	workers?: Workers;
	main?: Main;
	session?: string;

	constructor(
		readonly store: Store,
		readonly paths: Paths,
		private send: (event: { type: string; [key: string]: any }) => void,
	) {
		this.serve("process.held", () => this.holds);
	}

	emit = (event: { type: string; [key: string]: any }) => {
		this.send(event);
		for (const watch of [...this.watchers]) {
			try {
				watch(event);
			} catch (error) {
				console.error(event.type, error);
			}
		}
	};

	// Registries and services

	/** Answers how to take it away again. */
	private put(map: Map<string, Slot[]>, key: string, slot: Slot) {
		if (!map.has(key)) map.set(key, []);
		const slots = map.get(key)!;
		slots.push(slot);
		// The last one is in use: a personal plugin's before a built-in's, a later one before an earlier.
		slots.sort((a, b) => a.layer - b.layer || a.sequence - b.sequence);
		return () => slots.splice(slots.indexOf(slot) >>> 0, 1);
	}
	private registry(name: string) {
		if (!this.registries.has(name)) this.registries.set(name, new Map());
		return this.registries.get(name)!;
	}

	all<T>({ registry }: Registry<T>): { id: string; value: T; plugin: string }[] {
		return [...this.registry(registry)]
			.flatMap(([id, slots]) => (slots.length ? [{ id, ...slots.at(-1)! }] : []))
			.sort((a, b) => a.order - b.order || a.sequence - b.sequence)
			.map(({ id, value, plugin }) => ({ id, value, plugin }));
	}

	get<T>({ registry }: Registry<T>, id: string): T | undefined {
		return this.registry(registry).get(id)?.at(-1)?.value;
	}

	use<T>({ service, main }: Service<T>): T {
		if (main && this.main) {
			const { main: far } = this;
			return new Proxy(
				{},
				{ get: (_, method) => (method === "then" ? undefined : (...args: any[]) => far.service(service, String(method), args)) },
			) as T;
		}
		const slot = this.services.get(service)?.at(-1);
		if (!slot) throw new Error(`nothing provides "${service}": the plugin that does is off or failed`);
		return slot.value;
	}

	async call(method: string, params: any = {}): Promise<any> {
		if (method === "question.answer") {
			const resolve = this.questions.get(params.id);
			this.questions.delete(params.id);
			resolve?.(params.answer ?? null);
			// Whoever else shows it takes it away.
			if (resolve) this.emit({ type: "answered", id: params.id });
			return null;
		}
		const found = this.get(api.Methods, method);
		if (!found) throw new Error(`no method ${method}`);
		return (await found(params ?? {})) ?? null;
	}

	/** A method of the kernel itself. */
	serve(name: string, value: api.Method) {
		this.registry(api.Methods.registry).set(name, [{ value, plugin: "kernel", layer: 0, order: 0, sequence: 0 }]);
	}

	listens = (event: string) => !!this.handlers.get(event)?.length;

	async hook(event: string, value: any, context: any): Promise<any> {
		for (const h of [...(this.handlers.get(event) ?? [])]) {
			try {
				value = (await h.value(value, context)) ?? value;
			} catch (error) {
				console.error(`[${h.plugin}] ${event}:`, error);
				// A guard that breaks must not let the call through.
				if (event === "tool_call") return { ...value, block: `the plugin ${h.plugin} failed: ${errorText(error)}` };
				this.emit({ type: "notice", level: "error", text: `${h.plugin} (${event}): ${errorText(error)}` });
			}
			if (value?.block || value?.handled) break;
		}
		return value;
	}

	ask(plugin: string, question: object): Promise<any> {
		if (this.main) return this.main.ask(plugin, question);
		const id = newId();
		return new Promise((resolve) => {
			this.questions.set(id, resolve);
			this.emit({ type: "question", id, question: { plugin, ...question } });
		});
	}

	// Plugins

	private host(row: PluginRow, undo: (() => unknown)[]): Host {
		const kernel = this;
		const layer = LAYERS.indexOf(row.layer);
		const into = (map: Map<string, Slot[]>, key: string, value: any, order?: number) =>
			void undo.push(kernel.put(map, key, { value, plugin: row.name, layer, order: order ?? 0, sequence: ++kernel.sequence }));
		const host: Host = {
			name: row.name,
			folder: row.path,
			paths: kernel.paths,
			store: kernel.store,
			contribute: ({ registry }, id, value, options) => into(kernel.registry(registry), id, value, options?.order),
			all: (of) => kernel.all(of),
			get: (of, id) => kernel.get(of, id),
			process: kernel.main ? "session" : "main",
			// The main process's are not a session's to give.
			provide: ({ service, main }, value) => void ((main && kernel.main) || into(kernel.services, service, value)),
			use: (service) => kernel.use(service),
			on: (event, run) => into(kernel.handlers, event, run),
			hook: (event, value, context) => kernel.hook(event, value, context),
			listens: kernel.listens,
			tool(tool) {
				if (!tool?.name || typeof tool.run !== "function") throw new Error("a tool needs a name and a run function");
				host.contribute(api.Tools, tool.name, tool);
			},
			command: (id, command) => host.contribute(api.Commands, id, command),
			provider: (id, config) => host.contribute(api.Providers, id, config),
			kind: (kind) => host.contribute(api.Kinds, kind.id, kind),
			skill: (path) => host.contribute(api.Skills, path, isAbsolute(path) ? path : join(row.path, path)),
			method: (name, method) => host.contribute(api.Methods, name.includes(".") ? name : `${row.name}.${name}`, method),
			call: (method, params) => (kernel.main ? kernel.main.call(method, params) : kernel.call(method, params)),
			inSession: (session, method, params = {}) =>
				kernel.session === session
					? kernel.call(method, params)
					: kernel.workers
						? kernel.workers.call(session, method, params)
						: Promise.reject(new Error("ask the main process")),
			stopSession: async (session) => void (await kernel.workers?.stop(session)),
			async everywhere(method, params = {}) {
				if (kernel.main) return void (await kernel.main.service("kernel", "everywhere", [method, params]));
				await Promise.all([kernel.call(method, params), kernel.workers?.everywhere(method, params)]);
			},
			hold() {
				kernel.holds++;
				let held = true;
				const release = () => {
					if (held) kernel.holds--;
					held = false;
				};
				undo.push(release);
				return release;
			},
			onEvent(handler) {
				kernel.watchers.add(handler);
				undo.push(() => kernel.watchers.delete(handler));
			},
			emit: kernel.emit,
			notify: (text, level = "info") => kernel.emit({ type: "notice", level, text }),
			confirm: async (title, text) => (await kernel.ask(row.name, { kind: "confirm", title, text })) === true,
			select: (title, options) => kernel.ask(row.name, { kind: "select", title, options }),
			input: (title, placeholder) => kernel.ask(row.name, { kind: "input", title, placeholder }),
			storage: {
				get: (key) => kernel.store.get(`plugin:${row.name}`, key),
				set: (key, value) => kernel.store.set(`plugin:${row.name}`, key, value),
			},
			setting: (key) => kernel.store.get("settings", key),
			onUnload: (handler) => void undo.push(handler),
		};
		return host;
	}

	/** Every plugin there is, and which one of two with the same name counts. */
	private discover(): PluginRow[] {
		const off = new Set<string>(this.store.get("settings", "disabledPlugins") ?? []);
		const roots: [string, PluginRow["layer"]][] = [[this.paths.builtin, "builtin"]];
		// Safe mode: a plugin that breaks the app must not lock its owner out.
		const safe = !!process.env.PUGGLE_SAFE;
		if (!safe) roots.push([join(this.paths.config, "plugins"), "personal"]);
		const slug = basename(this.paths.config);
		for (const { folder } of this.store.spaces()) {
			if (!safe && folder && this.store.get("trust", folder))
				roots.push([join(folder, `.${slug === "config" ? api.app.slug : slug}`, "plugins"), "project"]);
		}
		const found = new Map<string, PluginRow>();
		for (const [root, layer] of roots) {
			for (const file of existsSync(root) ? readdirSync(root).sort() : []) {
				const path = join(root, file);
				if (file.startsWith(".") || !(statSync(path).isDirectory() || /\.[cm]?[jt]sx?$/.test(file)) || file.endsWith(".d.ts")) continue;
				const row: PluginRow = {
					name: basename(file, extname(file)),
					title: "",
					description: "",
					path,
					layer,
					enabled: true,
					requires: [],
					readme: existsSync(join(path, "README.md")),
				};
				try {
					const manifest = existsSync(join(path, "plugin.json")) ? JSON.parse(readFileSync(join(path, "plugin.json"), "utf8")) : {};
					Object.assign(row, {
						name: manifest.name ?? row.name,
						title: manifest.title ?? row.name,
						description: manifest.description ?? "",
						icon: manifest.icon,
						requires: manifest.requires ?? [],
					});
					row.enabled =
						!off.has(row.name) && (manifest.default !== "off" || !!this.store.get("settings", "enabledPlugins")?.includes(row.name));
					row.source = existsSync(join(path, ".source")) ? readFileSync(join(path, ".source"), "utf8") : undefined;
				} catch (error) {
					Object.assign(row, { title: row.name, error: `plugin.json: ${errorText(error)}` });
				}
				found.set(row.name, row);
			}
		}
		return [...found.values()];
	}

	/** Loads what is new or changed and drops what is gone. What did not change keeps running. */
	reload(): Promise<PluginRow[]> {
		const next = this.reloading
			.catch(() => {})
			.then(async () => {
				const rows = await this.load();
				await this.workers?.reload();
				return rows;
			});
		this.reloading = next;
		return next;
	}

	/** What runs here, for the sessions' processes to run too: the last code of each plugin that works. */
	plan = () =>
		[...this.loaded.values()].map(({ row, hash, engine, page }) => ({ row: { ...row, error: undefined }, built: { hash, engine, page } }));

	private async load(): Promise<PluginRow[]> {
		const plan: ReturnType<Kernel["plan"]> | undefined = await this.main?.service("kernel", "plan", []);
		const rows = plan?.map((p) => p.row) ?? this.discover();
		const built: (Built | undefined | void)[] =
			plan?.map((p) => p.built) ??
			(await Promise.all(
				rows.map((row) =>
					row.enabled && !row.error
						? build(row, this.paths.data, this.paths.builtin).catch((error) => void (row.error = errorText(error)))
						: undefined,
				),
			));
		for (const [name, old] of [...this.loaded]) {
			const at = rows.findIndex((r) => r.name === name && r.enabled);
			// One whose new code does not build keeps running as it was.
			if (at >= 0 && (built[at]?.hash === old.hash || (rows[at].error && !old.row.error))) continue;
			await this.unload(name, old);
		}
		for (const [i, row] of rows.entries()) {
			const code = built[i];
			if (!code) continue;
			row.page = code.page;
			const running = this.loaded.get(row.name);
			if (running) {
				Object.assign(running.row, row);
				continue;
			}
			const undo: (() => unknown)[] = [];
			try {
				if (code.engine) {
					const module = await import(code.engine);
					if (typeof module.default !== "function") throw new Error("the default export must be a function");
					await module.default(this.host(row, undo));
				}
				this.loaded.set(row.name, { ...code, row, unload: undo });
			} catch (error) {
				// Nothing of a plugin that failed half way stays.
				for (const step of undo.reverse())
					await Promise.resolve()
						.then(step)
						.catch(() => {});
				row.page = undefined;
				row.error = errorText(error);
				console.error(`[${row.name}]`, error);
			}
		}
		this.rows = rows;
		if (!this.main) this.checkTypes(rows, built);
		if (!this.main) {
			for (const row of rows) if (row.error) this.emit({ type: "notice", level: "error", text: `${row.name}: ${row.error}` });
			this.emit({ type: "reloaded" });
		}
		return rows;
	}

	/** What the type checker said of each build of a plugin: code that did not change is not checked again. */
	private typed = new Map<string, string | undefined>();
	/**
	 * Checks the types of the plugins of one's own after they run: what it finds is a warning, and a plugin never
	 * waits for it. The window hears of it with `pluginTypes`.
	 */
	private checkTypes(rows: PluginRow[], built: (Built | undefined | void)[]) {
		const pending: Promise<void>[] = [];
		for (const [i, row] of rows.entries()) {
			const hash = built[i]?.hash;
			if (!hash || row.layer === "builtin" || row.error) continue;
			if (this.typed.has(hash)) {
				row.types = this.typed.get(hash);
				continue;
			}
			pending.push(
				typecheck(row, this.paths.data, this.paths.builtin)
					.catch(() => undefined)
					.then((said) => {
						this.typed.set(hash, said);
						// The rows of a later reload are other objects: the one of this name and this code gets it.
						const now = this.rows.find((r) => r.name === row.name && this.loaded.get(r.name)?.hash === hash);
						if (now) now.types = said;
					}),
			);
		}
		if (pending.length) void Promise.all(pending).then(() => this.emit({ type: "pluginTypes" }));
	}

	private async unload(name: string, old: Loaded) {
		this.loaded.delete(name);
		for (const step of old.unload.reverse()) {
			await Promise.race([Promise.resolve().then(step), Bun.sleep(2000)]).catch((error) => console.error(`[${name}] unload:`, error));
		}
	}

	async close() {
		await this.workers?.close();
		for (const [name, old] of [...this.loaded].reverse()) await this.unload(name, old);
	}
}

const first = (folder: string, names: string[]) => names.map((n) => join(folder, n)).find((p) => existsSync(p));
/** Modules the app shares, so a plugin and the app hold the same React and the same registries. */
const shared: Record<string, string> = {
	puggle: "__puggle",
	"puggle/page": "__page.page",
	react: "__page.react",
	"react-dom": "__page.reactDom",
	"react-dom/client": "__page.reactDomClient",
	"react/jsx-runtime": "__page.jsx",
	"react/jsx-dev-runtime": "__page.jsx",
};

/** Bundles a plugin's `index.ts` for the engine and its `page.tsx` for the window, each into one file named by its content. */
export async function build(row: PluginRow, data: string, builtin = join(row.path, "..")): Promise<Built> {
	const folder = statSync(row.path).isDirectory();
	const names = (stem: string) => ["ts", "tsx", "js", "mjs", "jsx"].map((e) => `${stem}.${e}`);
	const engine = folder ? first(row.path, names("index")) : row.path;
	const page = folder ? first(row.path, names("page")) : undefined;
	if (!engine && !page) throw new Error("no index.ts and no page.tsx");
	const cache = join(data, "build");
	mkdirSync(cache, { recursive: true });
	// The app comes with its own plugins built: a start copies nothing and compiles nothing.
	if (row.layer === "builtin" && folder && existsSync(join(row.path, "dist/build.json"))) {
		const made = JSON.parse(readFileSync(join(row.path, "dist/build.json"), "utf8"));
		if (made.page && !existsSync(join(cache, made.page))) copyFileSync(join(row.path, "dist", made.page), join(cache, made.page));
		return { hash: `${row.path}:${made.hash}`, engine: made.engine && join(row.path, "dist", made.engine), page: made.page };
	}
	const bundle = async (entry: string | undefined, target: "bun" | "browser") => {
		if (!entry) return;
		const result = await Bun.build({
			entrypoints: [entry],
			target,
			format: "esm",
			define: { "process.env.NODE_ENV": '"production"' },
			jsx: { runtime: "automatic", development: false } as any,
			plugins: [
				{
					name: "shared",
					setup(b) {
						b.onResolve({ filter: /^(puggle(\/page)?|react(-dom)?(\/.+)?)$/ }, ({ path }) => {
							if (!(path in shared)) throw new Error(`the app does not share ${path}`);
							return { path, namespace: "shared" };
						});
						// A plugin copied out of the app still finds the packages the app has.
						b.onResolve({ filter: /^[a-z@]/i }, ({ path, importer }) => {
							if (path.startsWith("bun:") || path.startsWith("node:")) return;
							for (const from of [importer, import.meta.dir])
								try {
									return { path: Bun.resolveSync(path, /[\\/]$/.test(from) ? from : join(from, "..")) };
								} catch {}
						});
						// And the built-in plugins that were beside it.
						b.onResolve({ filter: /^\.\.\// }, ({ path, importer }) =>
							row.layer === "builtin" || existsSync(join(importer, "..", path)) ? undefined : { path: join(builtin, path.slice(3)) },
						);
						b.onLoad({ filter: /.*/, namespace: "shared" }, ({ path }) => ({
							contents: `module.exports = globalThis.${shared[path]};`,
							loader: "js",
						}));
					},
				},
			],
			throw: false,
		});
		if (!result.success)
			throw new Error(
				result.logs.map((l) => `${l.position ? `${basename(l.position.file)}:${l.position.line}: ` : ""}${l.message}`).join("\n") ||
					"it does not build",
			);
		const main = result.outputs.find((o) => o.kind === "entry-point")!;
		const style = result.outputs.find((o) => o.path.endsWith(".css"));
		let code = await main.text();
		// `import.meta.dir` of a bundled file would be the cache.
		if (target === "bun") code = code.replaceAll("import.meta.dir", JSON.stringify(folder ? row.path : join(row.path, "..")));
		if (style)
			code += `\n;{const s=document.createElement("style");s.dataset.plugin=${JSON.stringify(row.name)};s.textContent=${JSON.stringify(await style.text())};document.head.append(s)}`;
		const hash = createHash("sha256").update(code).digest("hex").slice(0, 16);
		const file = join(cache, `${row.name.replace(/[^\w.-]/g, "_")}-${hash}.js`);
		if (!existsSync(file)) await Bun.write(file, code);
		return { hash, file };
	};
	const [a, b] = await Promise.all([bundle(engine, "bun"), bundle(page, "browser")]);
	return { hash: `${row.path}:${a?.hash}`, engine: a?.file, page: b ? basename(b.file) : undefined };
}

/**
 * What the type checker says of a plugin's own files. The Bun the app carries checks them the way `bun run check`
 * checks the app's own; what it finds is a warning, never a reason for the plugin not to run.
 */
export async function typecheck(row: PluginRow, data: string, builtin = join(row.path, "..")): Promise<string | undefined> {
	if (row.layer === "builtin") return;
	const isFolder = statSync(row.path).isDirectory();
	const names = (stem: string) => ["ts", "tsx", "js", "mjs", "jsx"].map((e) => `${stem}.${e}`);
	const entries = (isFolder ? [first(row.path, names("index")), first(row.path, names("page"))] : [row.path]).filter(Boolean) as string[];
	if (!entries.length) return;
	// In the app the types are beside the plugins; in the sources they are where they are written.
	const root = join(builtin, "..");
	const types = existsSync(join(root, "types")) ? join(root, "types") : root;
	const modules = join(types, "node_modules");
	if (!existsSync(join(modules, "bun-types"))) return;
	const folder = join(data, "build", "types");
	mkdirSync(folder, { recursive: true });
	const config = join(folder, `${row.name.replace(/[^\w.-]/g, "_")}.json`);
	await Bun.write(
		config,
		JSON.stringify(
			{
				compilerOptions: {
					target: "ESNext",
					module: "ESNext",
					moduleResolution: "bundler",
					lib: ["ESNext", "DOM", "DOM.Iterable"],
					jsx: "react-jsx",
					allowJs: true,
					strict: true,
					noEmit: true,
					skipLibCheck: true,
					allowImportingTsExtensions: true,
					types: ["bun-types"],
					typeRoots: [join(modules, "@types"), modules],
					paths: { puggle: [join(types, "engine/api.ts")], "puggle/page": [join(types, "page/api.tsx")] },
				},
				include: entries,
			},
			null,
			"\t",
		),
	);
	const cwd = dirname(row.path);
	const checked = Bun.spawn([process.execPath, "check", "--no-pretty", "--no-script", "-p", config], {
		cwd,
		stdout: "pipe",
		stderr: "pipe",
	});
	// A plugin too big to be checked in time is not waited for: no types said is better than a window that hangs.
	const timer = setTimeout(() => checked.kill(), 20_000);
	const [out, err] = await Promise.all([new Response(checked.stdout).text(), new Response(checked.stderr).text()]);
	await checked.exited;
	clearTimeout(timer);
	const said = `${out}\n${err}`
		.split("\n")
		.map((line) => line.trim())
		.filter((line) => /\berror TS\d+:/.test(line));
	if (!said.length) return;
	// The paths run from where it ran to the plugin; the plugin's own are enough to find it.
	const base = statSync(row.path).isDirectory() ? row.path : cwd;
	const short = said.map((line) => {
		const m = line.match(/^(.+?)\((\d+),(\d+)\): (error TS\d+: .*)$/);
		return m ? `${relative(base, resolve(cwd, m[1])).replaceAll("\\", "/")}(${m[2]},${m[3]}): ${m[4]}` : line;
	});
	return short.length > 4 ? `${short.slice(0, 4).join("\n")}\nand ${short.length - 4} more` : short.join("\n");
}
