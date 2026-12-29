/** The window's page in WebKit, without a screen, on a whole engine: `await using p = await page(...)`. */
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { buildPage } from "../scripts/page.ts";
import { world, type Answer } from "./world.ts";

const root = join(import.meta.dir, "..");
const out = join(root, "build/test");
export const pictures = join(out, "pictures");
let ready: Promise<string> | undefined;
const prepare = () =>
	(ready ??= (async () => {
		mkdirSync(pictures, { recursive: true });
		await buildPage(join(out, "page"));
		const program = join(out, "snapshot");
		const source = join(import.meta.dir, "snapshot.swift");
		if (!existsSync(program) || Bun.file(source).lastModified > Bun.file(program).lastModified) {
			const r = Bun.spawnSync(["swiftc", "-O", source, "-o", program]);
			if (r.exitCode) throw new Error(r.stderr.toString());
		}
		return program;
	})());

/** In the page before anything else: the way to the engine, and hands for the test. */
const client = `
globalThis.__PLUGIN_BASE__ = location.origin + "/plugins/";
globalThis.__NATIVE__ = [];
globalThis.__TRANSPORT__ = {
	call: async (method, params) => { const r = await (await fetch("/call", { method: "POST", body: JSON.stringify({ method, params }) })).json(); if (r.error !== undefined) throw r.error; return r.result; },
	native: async (action, params) => { __NATIVE__.push([action, params]); return globalThis.__ANSWER__?.(action) ?? null; },
	listen: (handler) => { const s = new EventSource("/events"); s.onmessage = (e) => handler([JSON.parse(e.data)]); globalThis.__EMIT__ = (e) => handler([e]); },
};
// The server keeps the time: WebKit slows the timers of a page nobody sees.
const wait = (ms) => fetch("/wait?" + ms);
const set = (e, value) => { Object.getOwnPropertyDescriptor(Object.getPrototypeOf(e), "value").set.call(e, value); e.dispatchEvent(new InputEvent("input", { bubbles: true })); };
const u = {
	wait,
	async find(selector, text = "") { for (let i = 0; i < 200; i++) { const e = [...document.querySelectorAll(selector)].find((x) => x.textContent.includes(text)); if (e) return e; await wait(25); } throw new Error("no " + selector + " " + text + " in: " + document.body.innerText.slice(0, 700)); },
	async gone(selector) { for (let i = 0; i < 200; i++) { if (!document.querySelector(selector)) return; await wait(25); } throw new Error("still " + selector); },
	async until(what) { for (let i = 0; i < 400; i++) { const v = await what(); if (v) return v; await wait(25); } throw new Error("never: " + what); },
	async click(selector, text, options) { (await this.find(selector, text)).dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, ...options })); await wait(40); },
	async type(selector, text) { const e = await this.find(selector); e.focus(); set(e, text); await wait(40); },
	async key(key, options = {}) { (document.activeElement ?? document.body).dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...options })); await wait(60); },
	texts: (selector) => [...document.querySelectorAll(selector)].map((x) => x.textContent),
	call: (method, params) => __TRANSPORT__.call(method, params),
};
addEventListener("load", async () => {
	// Without a screen WebKit does not run animations: show their end.
	document.head.append(Object.assign(document.createElement("style"), { textContent: "*{animation:none!important;transition:none!important}" }));
	try { await u.find(".window"); const out = await __STEPS__(u); await wait(150); webkit.messageHandlers.done.postMessage(JSON.stringify(out ?? null)); }
	catch (e) { webkit.messageHandlers.done.postMessage("FAILED " + e + (e.stack ?? "")); }
});`;

export async function page(reply?: (body: any) => Answer, options?: Parameters<typeof world>[1]) {
	const program = await prepare();
	const w = await world(reply, options);
	const listeners = new Set<ReadableStreamDefaultController>();
	const send = (e: any) => {
		for (const c of listeners) c.enqueue(`data: ${JSON.stringify(e)}\n\n`);
	};
	w.onEvent(send);
	const types: Record<string, string> = { html: "text/html", js: "text/javascript", css: "text/css" };
	const server = Bun.serve({
		port: 0,
		idleTimeout: 0,
		async fetch(request) {
			const { pathname } = new URL(request.url);
			if (pathname === "/call") {
				const { method, params } = (await request.json()) as any;
				return w.call(method, params).then(
					(result) => Response.json({ result: result ?? null }),
					(e) => Response.json({ error: e instanceof Error ? e.message : String(e) }),
				);
			}
			if (pathname === "/wait") return Bun.sleep(Number(new URL(request.url).search.slice(1))).then(() => new Response());
			if (pathname === "/events") {
				let mine: ReadableStreamDefaultController;
				return new Response(
					new ReadableStream({
						start: (c) => (listeners.add((mine = c)), c.enqueue(": hi\n\n")),
						cancel: () => void listeners.delete(mine),
					}),
					{ headers: { "content-type": "text/event-stream" } },
				);
			}
			const file = pathname.startsWith("/plugins/")
				? join(w.root, "data/build", pathname.slice(9))
				: join(out, "page", pathname === "/" ? "index.html" : pathname);
			return new Response(Bun.file(file), { headers: { "content-type": types[file.split(".").pop()!] ?? "application/octet-stream" } });
		},
	});
	return {
		...w,
		/** Runs steps in the page and answers what they return. The picture is kept in build/test/pictures. */
		async run(
			name: string,
			steps: (u: any) => Promise<any>,
			{ settings = { theme: "light" } as object, before = "", size = undefined as [number, number] | undefined } = {},
		) {
			await w.call("settings.set", { key: "ui", value: settings });
			const script = join(out, `${name}.js`);
			writeFileSync(script, `${before}\nglobalThis.__STEPS__ = ${steps};\n${client}`);
			const p = Bun.spawn([program, server.url.href, script, join(pictures, `${name}.png`), ...(size?.map(String) ?? [])], {
				stdout: "pipe",
				stderr: "pipe",
			});
			const [text, errors] = await Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text()]);
			if (/^(FAILED|timed out|no image)/.test(text) || /page: error/.test(errors)) throw new Error(`${text}\n${errors}`);
			return JSON.parse(text);
		},
		async [Symbol.asyncDispose]() {
			await server.stop(true);
			await w[Symbol.asyncDispose]();
		},
	};
}
