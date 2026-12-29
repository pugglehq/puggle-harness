import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync } from "node:fs";
import { join } from "node:path";
import { Commands, definePlugin, errorText, newId, run, type SessionContext } from "puggle";
import { sourceName } from "./source.ts";

const SOURCE = ".source";

export default definePlugin((host) => {
	const folder = join(host.paths.config, "plugins");
	const own = (name: string) => {
		if (!name || name.startsWith(".") || /[/\\]/.test(name)) throw new Error(`not a plugin's name: ${name}`);
		return join(folder, name);
	};
	const reload = () => host.call("plugins.reload");
	/** Gets a plugin whole beside its place, then swaps it in: a failed update leaves the old one. */
	async function fetchPlugin(name: string, source: string) {
		mkdirSync(folder, { recursive: true });
		const draft = join(folder, `.${newId()}`);
		try {
			if (source.startsWith("npm:")) {
				mkdirSync(draft);
				const meta: any = await (
					await fetch(
						`https://registry.npmjs.org/${source
							.slice(4)
							.replace(/(.)@([^@/]+)$/, "$1/$2")
							.replace(/^(@[^/]+)\/([^/]+)$/, "$1%2f$2")}`,
					)
				).json();
				const version = meta.dist ? meta : meta.versions?.[meta["dist-tags"]?.latest];
				if (!version?.dist?.tarball) throw new Error(`npm has no ${source.slice(4)}`);
				const bytes = await (await fetch(version.dist.tarball)).bytes();
				if (version.dist.integrity && `sha512-${new Bun.CryptoHasher("sha512").update(bytes).digest("base64")}` !== version.dist.integrity)
					throw new Error("the package does not match its checksum");
				await run(["tar", "-xzf", "-", "--strip-components=1", "-C", draft], { input: bytes });
			} else await run(["git", "clone", "--depth", "1", "--", source, draft], { timeout: 300_000, env: { GIT_TERMINAL_PROMPT: "0" } });
			const wants = existsSync(join(draft, "package.json"))
				? JSON.parse(readFileSync(join(draft, "package.json"), "utf8")).dependencies
				: null;
			if (wants && Object.keys(wants).length)
				await run([process.execPath, "install", "--production", "--ignore-scripts"], {
					cwd: draft,
					timeout: 300_000,
					env: { BUN_BE_BUN: "1" },
				});
			await Bun.write(join(draft, SOURCE), source);
			const old = join(folder, `.${newId()}`);
			if (existsSync(own(name))) renameSync(own(name), old);
			renameSync(draft, own(name));
			rmSync(old, { recursive: true, force: true });
		} catch (error) {
			rmSync(draft, { recursive: true, force: true });
			throw error;
		}
	}
	host.method("plugins.install", async ({ source }) => {
		const name = sourceName(String(source).trim());
		if (existsSync(own(name))) throw new Error(`${name} is installed already`);
		await fetchPlugin(name, String(source).trim());
		await reload();
		return { name };
	});
	const installed = (path: string) => {
		const name = readdirSync(folder).find((f) => join(folder, f) === path);
		if (!name || !existsSync(join(path, SOURCE))) throw new Error("this plugin was not installed here");
		return name;
	};
	const row = async (name: string) =>
		(await host.call("plugins.list")).find((r: any) => r.name === name) ?? Promise.reject(new Error(`no plugin ${name}`));
	host.method("plugins.update", async ({ name }) => {
		const { path } = await row(name);
		await fetchPlugin(installed(path), readFileSync(join(path, SOURCE), "utf8"));
		return reload();
	});
	host.method("plugins.remove", async ({ name }) => {
		const { path } = await row(name);
		installed(path);
		rmSync(path, { recursive: true });
		return reload();
	});
	host.method("plugins.switch", async ({ name, on }) => {
		const change = (key: string, add: boolean) => {
			const set = new Set<string>(host.setting(key) ?? []);
			if (add) set.add(name);
			else set.delete(name);
			host.store.set("settings", key, [...set]);
		};
		if (name === host.name && !on) throw new Error("this one stays on: without it nothing could be turned on again");
		change("disabledPlugins", !on);
		change("enabledPlugins", on);
		return reload();
	});
	/** Writes a small plugin that works, to grow from. */
	host.method("plugins.new", async ({ name, title }) => {
		const path = own(name);
		if (existsSync(path)) throw new Error(`${path} exists already`);
		await Bun.write(
			join(path, "plugin.json"),
			`${JSON.stringify({ title: title ?? name, description: "", icon: "puzzle" }, null, "\t")}\n`,
		);
		await Bun.write(
			join(path, "index.ts"),
			`import { definePlugin } from "puggle";\n\nexport default definePlugin((host) => {\n\thost.method("hello", () => "Hello from the engine");\n});\n`,
		);
		await Bun.write(
			join(path, "page.tsx"),
			`import { call, definePage, useEffect, useState } from "puggle/page";\n\nfunction Panel() {\n\tconst [text, setText] = useState("");\n\tuseEffect(() => void call("${name}.hello").then(setText), []);\n\treturn <p className="pad">{text}</p>;\n}\n\nexport default definePage((page) => {\n\tpage.panel({ id: "${name}", title: ${JSON.stringify(title ?? name)}, icon: "puzzle", component: Panel });\n});\n`,
		);
		await reload();
		return { path };
	});
	host.method("commands.list", () => host.all(Commands).map(({ id, value, plugin }) => ({ id, title: value.title, plugin })));
	host.method("commands.run", ({ id, args = "", session = null }) => {
		const command = host.get(Commands, id);
		if (!command) throw new Error(`no command ${id}`);
		return Promise.resolve(command.run(args, session as SessionContext | null)).then(() => null);
	});
	host.method("app.keys", async () => {
		const file = Bun.file(join(host.paths.config, "keybindings.json"));
		if (!(await file.exists())) return {};
		return file.json().catch((e) => (host.notify(`keybindings.json: ${errorText(e)}`, "error"), {}));
	});
	host.tool({
		name: "plugins",
		description:
			"This app's plugins: `list` them with their errors, `new` writes a starter in the person's plugin folder, `reload` loads changed ones.",
		parameters: {
			type: "object",
			properties: { action: { enum: ["list", "new", "reload"] }, name: { type: "string" }, title: { type: "string" } },
			required: ["action"],
		},
		async run({ action, name, title }) {
			if (action === "new") return `Made ${(await host.call("plugins.new", { name, title })).path}`;
			const rows: any[] = await host.call(action === "reload" ? "plugins.reload" : "plugins.list");
			return JSON.stringify(
				rows
					.filter((r) => action === "list" || r.layer !== "builtin" || r.error)
					.map(({ name, layer, enabled, error, types, path }) => ({ name, layer, enabled, error, types, path })),
			);
		},
	});
});
