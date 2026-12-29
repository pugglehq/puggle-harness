import { app, cutLines, environment, findProgram, tail, type Block, type ToolOutput } from "puggle";
import { sse } from "../models/shared.ts";

const PROTOCOL = "2025-06-18";
export interface ServerConfig {
	command?: string;
	args?: string[];
	env?: Record<string, string>;
	url?: string;
	headers?: Record<string, string>;
	disabled?: boolean;
}
export interface Server {
	tools: { name: string; description?: string; inputSchema?: any }[];
	call(tool: string, input: any, signal: AbortSignal): Promise<ToolOutput>;
	close(): void;
}
export class SignInNeeded extends Error {
	constructor() {
		super("the server wants a sign-in: Settings › MCP servers");
	}
}
type Ask = (method: string, params?: any, signal?: AbortSignal) => Promise<any>;

export async function connect(config: ServerConfig, folder: string, token: (url: string) => Promise<string | null>): Promise<Server> {
	if (!config.command && !config.url) throw new Error("a server needs a `command` or a `url`");
	const { ask, tell, close } = config.command ? await overStdio(config, folder) : overHttp(config, token);
	try {
		await ask(
			"initialize",
			{ protocolVersion: PROTOCOL, capabilities: {}, clientInfo: { name: app.slug, version: "2" } },
			AbortSignal.timeout(30_000),
		);
		await tell("notifications/initialized");
		const tools: Server["tools"] = [];
		let cursor: string | undefined;
		for (let i = 0; i < 50; i++) {
			const page = await ask("tools/list", cursor ? { cursor } : {}, AbortSignal.timeout(30_000));
			tools.push(...(page.tools ?? []));
			if (!(cursor = page.nextCursor)) break;
		}
		return {
			tools,
			close,
			async call(name, input, signal) {
				const r = await ask("tools/call", { name, arguments: input }, signal);
				const content = (r.content ?? []).flatMap((c: any): Block[] =>
					c.type === "text"
						? [{ type: "text", text: tail(c.text).text }]
						: c.type === "image"
							? [{ type: "image", mime: c.mimeType, data: c.data }]
							: c.resource?.text
								? [{ type: "text", text: tail(c.resource.text).text }]
								: [],
				);
				return { content, isError: !!r.isError, details: r.structuredContent };
			},
		};
	} catch (error) {
		close();
		throw error;
	}
}

async function overStdio(config: ServerConfig, folder: string) {
	const program = await findProgram(config.command!);
	if (!program) throw new Error(`${config.command} is not installed`);
	const child = Bun.spawn([program, ...(config.args ?? [])], {
		cwd: folder,
		env: await environment(config.env),
		stdin: "pipe",
		stdout: "pipe",
		stderr: "ignore",
	});
	const waiting = new Map<number, { resolve(v: any): void; reject(e: Error): void }>();
	let next = 0;
	const send = (m: object) => {
		child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", ...m })}\n`);
		void child.stdin.flush();
	};
	void (async () => {
		const cut = cutLines();
		for await (const chunk of child.stdout)
			for (const line of cut(chunk)) {
				let m: any;
				try {
					m = JSON.parse(line);
				} catch {
					continue; // a server that prints
				}
				if (m.method) {
					// It asks something: only a ping has an answer here.
					if (m.id !== undefined)
						send(m.method === "ping" ? { id: m.id, result: {} } : { id: m.id, error: { code: -32601, message: "not supported" } });
				} else {
					const w = waiting.get(m.id);
					waiting.delete(m.id);
					if (m.error) w?.reject(new Error(m.error.message ?? "the server answered an error"));
					else w?.resolve(m.result ?? {});
				}
			}
		for (const w of waiting.values()) w.reject(new Error("the server stopped"));
		waiting.clear();
	})();
	const ask: Ask = (method, params = {}, signal) =>
		new Promise((resolve, reject) => {
			if (child.exitCode !== null) return reject(new Error("the server stopped"));
			const id = ++next;
			waiting.set(id, { resolve, reject });
			signal?.addEventListener(
				"abort",
				() => {
					if (!waiting.delete(id)) return;
					send({ method: "notifications/cancelled", params: { requestId: id } });
					reject(new Error(signal.reason?.name === "TimeoutError" ? "the server did not answer in time" : "Stopped by the person"));
				},
				{ once: true },
			);
			send({ id, method, params });
		});
	return { ask, tell: async (method: string) => send({ method }), close: () => child.kill() };
}

function overHttp(config: ServerConfig, token: (url: string) => Promise<string | null>) {
	const url = config.url!;
	let session: string | null = null;
	let next = 0;
	const post = async (message: any, signal?: AbortSignal) => {
		// A token the person wrote in mcp.json wins.
		const own = Object.keys(config.headers ?? {}).some((h) => h.toLowerCase() === "authorization");
		const bearer = own ? null : await token(url);
		const response = await fetch(url, {
			method: "POST",
			signal,
			body: JSON.stringify({ jsonrpc: "2.0", ...message }),
			headers: {
				"content-type": "application/json",
				accept: "application/json, text/event-stream",
				"mcp-protocol-version": PROTOCOL,
				...(bearer && { authorization: `Bearer ${bearer}` }),
				...(session && { "mcp-session-id": session }),
				...config.headers,
			},
		});
		if (response.status === 401) throw new SignInNeeded();
		if (!response.ok) throw new Error(`the server answered ${response.status}`);
		session = response.headers.get("mcp-session-id") ?? session;
		return response;
	};
	const ask: Ask = async (method, params = {}, signal) => {
		const id = ++next;
		const response = await post({ id, method, params }, signal);
		let m: any;
		if (!response.headers.get("content-type")?.startsWith("text/event-stream")) m = await response.json();
		else {
			const decode = sse();
			for await (const chunk of response.body!) {
				m = decode
					.push(chunk)
					.map((e) => JSON.parse(e))
					.find((x) => x.id === id && !x.method);
				if (m) break;
			}
		}
		if (!m) throw new Error("the server did not answer");
		if (m.error) throw new Error(m.error.message ?? "the server answered an error");
		return m.result ?? {};
	};
	return { ask, tell: async (method: string) => void (await post({ method })), close: () => {} };
}
