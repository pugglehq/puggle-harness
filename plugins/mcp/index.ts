import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { app, Auth, definePlugin, errorText, service, ToolSources, type Session, type Tool } from "puggle";
import { connect, SignInNeeded, type ServerConfig, type Server } from "./client.ts";
import { signIn, signOut, tokenFor } from "./oauth.ts";

/** One place renews tokens: a refresh token works once, and every session has a process. */
const Tokens = service<{ get(url: string): Promise<string | null> }>("mcp-tokens", { main: true });

export default definePlugin((host) => {
	host.provide(Tokens, { get: (url) => tokenFor(auth(), url) });
	const auth = () => host.use(Auth);
	const servers = new Map<string, { config: string; server: Promise<Server> }>();
	const configs = (s: Session | null): Record<string, ServerConfig> => {
		const files = [
			join(host.paths.config, "mcp.json"),
			...(s && !s.machine && host.store.get("trust", s.folder) ? [join(s.folder, `.${app.slug}/mcp.json`)] : []),
		];
		return Object.assign(
			{},
			...files
				.filter((f) => existsSync(f))
				.map((f) => {
					try {
						return JSON.parse(readFileSync(f, "utf8")).mcpServers ?? {};
					} catch (error) {
						host.notify(`${f}: ${errorText(error)}`, "error");
						return {};
					}
				}),
		);
	};
	const folderOf = (s: Session | null) => (s && !s.machine && existsSync(s.folder) ? s.folder : host.paths.config);
	const end = (server: Promise<Server>) =>
		void server.then(
			(s) => s.close(),
			() => {},
		);
	/** A server starts at its first use, once per folder, and again when its configuration changed. */
	const open = (name: string, config: ServerConfig, folder: string) => {
		const key = `${folder}\0${name}`;
		const text = JSON.stringify(config);
		const known = servers.get(key);
		if (known?.config === text) return known.server;
		if (known) end(known.server);
		const server = connect(config, folder, (url) => host.use(Tokens).get(url));
		server.catch(() => {});
		servers.set(key, { config: text, server });
		return server;
	};
	const reset = () => {
		for (const { server } of servers.values()) end(server);
		servers.clear();
	};
	const usable = (s: Session | null) => Object.entries(configs(s)).filter(([, c]) => !c.disabled);
	const told = new Set<string>();

	host.contribute(ToolSources, "mcp", async (s) =>
		(
			await Promise.all(
				usable(s).map(async ([name, config]): Promise<Tool[]> => {
					try {
						const server = await open(name, config, folderOf(s));
						told.delete(name);
						return server.tools.map((t) => ({
							// Names models accept: letters, digits, _ and -, at most 64.
							name: `${name}_${t.name}`.replace(/[^\w-]/g, "_").slice(0, 64),
							description: t.description ?? "",
							parameters: t.inputSchema ?? { type: "object", properties: {} },
							run: (input, { signal }) => server.call(t.name, input, signal),
						}));
					} catch (error) {
						// Left out, and said once.
						if (!told.has(name)) host.notify(`${name}: ${errorText(error)}`, "error");
						told.add(name);
						return [];
					}
				}),
			)
		).flat(),
	);

	host.method("mcp.list", async ({ sessionId }) => {
		const s = sessionId ? host.store.session(sessionId) : null;
		return Promise.all(
			Object.entries(configs(s)).map(async ([name, c]) => {
				const row = {
					name,
					url: c.url ?? null,
					command: c.command ?? null,
					disabled: !!c.disabled,
					tools: 0,
					problem: null as string | null,
					needsSignIn: false,
				};
				if (c.disabled) return row;
				try {
					return { ...row, tools: (await open(name, c, folderOf(s))).tools.length };
				} catch (error) {
					return { ...row, problem: errorText(error), needsSignIn: error instanceof SignInNeeded };
				}
			}),
		);
	});
	host.method("mcp.login", ({ url }) =>
		auth().attempt(async (context) => {
			await signIn(auth(), url, context);
			await host.everywhere("mcp.reset");
		}),
	);
	host.method("mcp.signOut", async ({ url }) => {
		await signOut(auth(), url);
		await host.everywhere("mcp.reset");
	});
	host.method("mcp.reset", reset);
	host.onUnload(reset);
});
