/** A whole engine in a folder of its own, with a model server that answers from a script. */
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Assistant } from "../engine/api.ts";

export const fixtures = join(import.meta.dir, "fixtures");
export type Answer = string | { tool: string; input: any } | { status: number } | { hang: true } | { json: any };
// Run from inside the app, its own settings would leak in: its plugins, its config, its session. Each test sets its own.
// PUGGLE_WINDOW stays: it is the built window program, which the terminals of Windows need, given on purpose.
for (const name of [
	"PUGGLE_PLUGINS",
	"PUGGLE_APP_CONFIG",
	"PUGGLE_SESSION",
	"PUGGLE_HOME",
	"PUGGLE_SAFE",
	"PUGGLE_WATCH",
	"PUGGLE_TRACE",
	"PUGGLE_VERSION",
	"PUGGLE_BASH",
])
	delete process.env[name];
process.env.PUGGLE_VAULT = "file";
process.env.PUGGLE_CLAUDE = join(fixtures, process.platform === "win32" ? "claude.cmd" : "claude.mjs");
process.env.PUGGLE_PATH = process.env.PATH;

export async function world(reply: (body: any) => Answer = () => "ok", { plugins }: { plugins?: (folder: string) => void } = {}) {
	const root = realpathSync(mkdtempSync(join(tmpdir(), "hns-test-")));
	const folder = join(root, "project");
	mkdirSync(folder);
	mkdirSync(join(root, "config/plugins"), { recursive: true });
	const requests: any[] = [];
	const server = Bun.serve({
		port: 0,
		idleTimeout: 0,
		async fetch(request) {
			const body: any = await request.json();
			requests.push(body);
			const answer = reply(body);
			if (typeof answer === "object" && "status" in answer)
				return Response.json({ error: { message: "scripted no" } }, { status: answer.status });
			if (typeof answer === "object" && "json" in answer) return Response.json(answer.json);
			const chunk = (delta: any, finish: string | null) =>
				`data: ${JSON.stringify({ choices: [{ delta, finish_reason: finish }], usage: { prompt_tokens: 10, completion_tokens: 2 } })}\n\n`;
			const headers = { "content-type": "text/event-stream" };
			if (typeof answer === "object" && "hang" in answer)
				return new Response(
					new ReadableStream({ start: (c) => c.enqueue(new TextEncoder().encode(chunk({ content: "partial" }, null))) }),
					{ headers },
				);
			const text =
				typeof answer === "string"
					? chunk({ content: answer }, "stop")
					: chunk(
							{
								tool_calls: [
									{ index: 0, id: `c${Bun.randomUUIDv7()}`, function: { name: answer.tool, arguments: JSON.stringify(answer.input) } },
								],
							},
							"tool_calls",
						);
			return new Response(`${text}data: [DONE]\n\n`, { headers });
		},
	});
	const provider = { baseUrl: `http://127.0.0.1:${server.port}`, api: "openai-completions", models: [{ id: "m" }], imageModels: ["paint"] };
	writeFileSync(join(root, "config/models.json"), JSON.stringify({ providers: { test: provider } }));
	plugins?.(join(root, "config/plugins"));
	process.env.PUGGLE_HOME = root;
	const { start } = await import("../engine/main.ts");
	const events: any[] = [];
	const listeners = new Set<(e: any) => void>();
	const emit = (e: any) => {
		events.push(structuredClone(e));
		for (const l of [...listeners]) l(e);
	};
	const kernel = await start(emit);
	const call = (method: string, params: any = {}) => kernel.call(method, params);
	const until = (what: (e: any) => boolean) =>
		new Promise<any>((resolve, reject) => {
			const timer = setTimeout(() => reject(new Error(`never came: ${what}`)), 15_000);
			const l = (e: any) => {
				if (!what(e)) return;
				clearTimeout(timer);
				listeners.delete(l);
				resolve(e);
			};
			listeners.add(l);
		});
	const last = (id: string) =>
		kernel.store
			.branch(id)
			.flatMap((e) => (e.kind === "message" && e.message.role === "assistant" ? [e.message] : []))
			.at(-1) as Assistant;
	return {
		root,
		folder,
		kernel,
		call,
		until,
		onEvent: (l: (e: any) => void) => void listeners.add(l),
		requests,
		events,
		start: () => start(emit),
		async session(provider = "test", model = "m") {
			return (await call("session.create", { spaceId: kernel.store.spaces()[0].id, folder, provider, model })).id as string;
		},
		async ask(sessionId: string, text: string, more: object = {}): Promise<Assistant & { text: string }> {
			const end = until((e) => e.type === "run" && e.sessionId === sessionId && !e.running);
			await call("session.prompt", { sessionId, text, ...more });
			await end;
			const m = last(sessionId);
			return { ...m, text: m.content.map((b) => (b.type === "text" ? b.text : "")).join("") };
		},
		results: (id: string) =>
			kernel.store
				.branch(id)
				.flatMap((e) =>
					e.kind === "message" && e.message.role === "toolResult"
						? [[e.message.content.map((b) => (b.type === "text" ? b.text : `(${b.type})`)).join(""), e.message.isError] as const]
						: [],
				),
		async [Symbol.asyncDispose]() {
			await call("terminal.closeAll").catch(() => {});
			await kernel.close();
			await server.stop(true);
			kernel.store.sql.close();
			try {
				rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
			} catch (error) {
				// Windows holds a file as long as anyone has it open.
				if (process.platform !== "win32") throw error;
			}
		},
	};
}
/** What the last message of a request says. */
export const said = (body: any): string => body.messages?.at(-1)?.content ?? "";
