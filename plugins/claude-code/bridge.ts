import { randomBytes } from "node:crypto";
import { rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { Agent, app, errorText, newId, ToolSources, type Host, type Session } from "puggle";

/** The outside agent has its own of these, and its context is its own to hand off. */
const LEFT_OUT = new Set(["read", "write", "edit", "bash", "handoff", "run_script"]);

/** Gives Claude Code this app's tools: a small MCP server on this device, open for one run, which answers only who has the run's token. */
export async function openBridge(host: Host, session: Session, signal: AbortSignal) {
	// It reads its own MCP servers too, so only what is this app's is offered.
	const outside = new Set(
		(await Promise.all(host.all(ToolSources).map(({ value }) => value(session).catch(() => [])))).flat().map((t) => t.name),
	);
	const tools = (await host.use(Agent).tools(session)).filter((t) => !LEFT_OUT.has(t.name) && !outside.has(t.name));
	const token = randomBytes(32).toString("hex");
	const answer = async (method: string, params: any) => {
		if (method === "initialize")
			return {
				protocolVersion: params?.protocolVersion ?? "2025-06-18",
				capabilities: { tools: {} },
				serverInfo: { name: app.slug, version: "2" },
			};
		if (method === "ping") return {};
		if (method === "tools/list")
			return { tools: tools.map((t) => ({ name: t.name, description: t.description, inputSchema: t.parameters })) };
		if (method !== "tools/call") throw new Error("not supported");
		const tool = tools.find((t) => t.name === params.name);
		if (!tool) throw new Error(`no tool ${params.name}`);
		const r = await host.use(Agent).call(session, tool, newId(), params.arguments ?? {}, signal);
		return {
			isError: !!r.isError,
			content: r.content.flatMap((b): any[] =>
				b.type === "text"
					? [{ type: "text", text: b.text }]
					: b.type === "image"
						? [{ type: "image", mimeType: b.mime, data: b.data }]
						: [],
			),
		};
	};
	const server = Bun.serve({
		hostname: "127.0.0.1",
		port: 0,
		idleTimeout: 0,
		async fetch(request) {
			if (request.headers.get("authorization") !== `Bearer ${token}`) return new Response(null, { status: 401 });
			if (request.method !== "POST") return new Response(null, { status: 405 });
			const { id, method, params }: any = await request.json();
			if (id === undefined) return new Response(null, { status: 202 });
			try {
				return Response.json({ jsonrpc: "2.0", id, result: await answer(method, params) });
			} catch (error) {
				return Response.json({ jsonrpc: "2.0", id, error: { code: -32601, message: errorText(error) } });
			}
		},
	});
	const config = join(host.paths.data, `bridge-${newId()}.json`);
	writeFileSync(
		config,
		JSON.stringify({
			mcpServers: {
				[app.slug]: { type: "http", url: `http://127.0.0.1:${server.port}/mcp`, headers: { Authorization: `Bearer ${token}` } },
			},
		}),
		{ mode: 0o600 },
	);
	return {
		config,
		async [Symbol.asyncDispose]() {
			void server.stop(true);
			rmSync(config, { force: true });
		},
	};
}
