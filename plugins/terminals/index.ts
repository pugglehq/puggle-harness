import { basename } from "node:path";
import { definePlugin, Machines, newId, tail, Terminals, windows } from "puggle";
import { stripAnsi } from "./ansi.ts";
import { keeper, type Row } from "./client.ts";

export default definePlugin(async (host) => {
	if (host.process === "main") await provide();

	async function provide() {
		const rows = new Map<string, Row>();
		const gone = (id: string) => {
			const row = rows.get(id);
			rows.delete(id);
			if (row) host.emit({ type: "terminal", sessionId: row.session, id, data: null });
		};
		const kept = keeper(host.folder, host.paths.data, {
			output: (id, data) => host.emit({ type: "terminal", sessionId: rows.get(id)?.session, id, data }),
			ended: gone,
			lost: () => [...rows.keys()].forEach(gone),
		});
		// Those of the last time the app ran are still there.
		for (const row of (await kept.call("list").catch(() => [])) ?? []) rows.set(row.id, row);
		const close = (id: string) => kept.call("close", { terminal: id });
		const closeOf = (session: string) => rows.forEach((row) => row.session === session && void close(row.id));
		const known = new Set([...host.store.sessions(), ...host.store.sessions(true)].map((s) => s.id));
		for (const row of rows.values()) if (!known.has(row.session)) void close(row.id);
		// Nothing runs on where nobody sees it.
		host.onEvent((e) => {
			if (e.type === "sessionDeleted") closeOf(e.sessionId);
			if (e.type === "session" && e.session.archived) closeOf(e.session.id);
		});
		const get = (id: string) => {
			if (!rows.has(id)) throw new Error(`no terminal ${id}`);
			return id;
		};
		host.provide(Terminals, {
			async open(session, { cols, rows: lines }) {
				const { machine, folder } = await host.use(Machines).place(session);
				const id = newId();
				const title = machine.id === "local" ? (windows ? "PowerShell" : basename(process.env.SHELL ?? "sh")) : machine.title;
				rows.set(id, { id, session: session.id, title, startedAt: Date.now() });
				try {
					await kept.call(
						"open",
						{ terminal: id, session: session.id, title, cols, rows: lines, ...(await machine.terminal(folder)) },
						true,
					);
				} catch (error) {
					rows.delete(id);
					throw error;
				}
				host.emit({ type: "terminals", sessionId: session.id });
				return id;
			},
			list: (session) => [...rows.values()].filter((r) => r.session === session).map(({ id, title }) => ({ id, title })),
			write: (id, text) => kept.call("write", { terminal: get(id), text }),
			resize: (id, cols, lines) =>
				rows.has(id) ? kept.call("resize", { terminal: id, cols: Math.max(2, cols), rows: Math.max(2, lines) }) : undefined,
			close,
			scrollback: async (id) => new Uint8Array(Buffer.from((await kept.call("scrollback", { terminal: get(id) })) ?? "", "base64")),
		});
		const terminals = () => host.use(Terminals);
		host.method("terminal.open", ({ sessionId, rows, cols }) =>
			terminals().open(host.store.session(sessionId), { cols: Math.max(2, cols), rows: Math.max(2, rows) }),
		);
		host.method("terminal.list", ({ sessionId }) => terminals().list(sessionId));
		host.method("terminal.write", ({ id, text }) => terminals().write(id, text));
		host.method("terminal.resize", ({ id, rows, cols }) => terminals().resize(id, cols, rows));
		host.method("terminal.scrollback", async ({ id }) => Buffer.from(await terminals().scrollback(id)).toString("base64"));
		host.method("terminal.close", ({ id }) => terminals().close(id));
		host.method("terminal.closeAll", () => Promise.all([...rows.keys()].map(close)).then(() => null));
		// The terminals stay; only the wire to them goes.
		host.onUnload(() => kept.close());
	}

	host.tool({
		name: "terminal",
		description:
			"Terminals the person sees, for dev servers and interactive programs. They run on when the app is closed. `send` types text (end a command with \\n), `read` gives the end of the output.",
		parameters: {
			type: "object",
			properties: { action: { enum: ["list", "open", "send", "read", "close"] }, id: { type: "string" }, text: { type: "string" } },
			required: ["action"],
		},
		async run({ action, id, text }, { session }) {
			const t = host.use(Terminals);
			const list = await t.list(session.id);
			if (["send", "read", "close"].includes(action) && !list.some((x) => x.id === id))
				throw new Error(`no terminal ${id} in this session`);
			switch (action) {
				case "list":
					return JSON.stringify(list);
				case "open": {
					const opened = await t.open(session, { cols: 100, rows: 30 });
					if (text) await t.write(opened, text);
					return `Opened ${opened}`;
				}
				case "send":
					return (await t.write(id, text), "Sent");
				case "read":
					return tail(stripAnsi(new TextDecoder().decode(await t.scrollback(id)))).text || "(nothing yet)";
				case "close":
					return (await t.close(id), "Closed");
				default:
					throw new Error(`no action ${action}`);
			}
		},
	});
});
