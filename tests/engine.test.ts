import { expect, test } from "bun:test";
import { cpSync, existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { windows } from "../engine/util.ts";
import type { EntryData } from "../engine/api.ts";
import { fixtures, said, world } from "./world.ts";

test("every built-in plugin loads", async () => {
	await using w = await world();
	expect(w.kernel.rows.filter((r) => r.error)).toEqual([]);
	expect(w.kernel.rows.length).toBeGreaterThan(20);
});

test("tools run and their results go back", async () => {
	await using w = await world((b) =>
		b.messages.at(-1).role === "user" ? { tool: "write", input: { path: "a/b.txt", content: "hi" } } : "done",
	);
	const s = await w.session();
	expect((await w.ask(s, "write it")).text).toBe("done");
	expect(readFileSync(join(w.folder, "a/b.txt"), "utf8")).toBe("hi");
	expect(w.kernel.store.session(s).title).toBe("write it");
});

test("a busy server is asked again, a refusal is not", async () => {
	await using w = await world((b) => (said(b) === "bad" ? { status: 400 } : w.requests.length === 1 ? { status: 503 } : "ok"));
	const s = await w.session();
	expect((await w.ask(s, "hello")).text).toBe("ok");
	expect(w.requests.length).toBe(2);
	expect(await w.ask(s, "bad")).toMatchObject({ stop: "error", error: "400 scripted no" });
	expect(w.requests.length).toBe(3);
});

test("stopping keeps the text and gives waiting messages back", async () => {
	await using w = await world(() => ({ hang: true }));
	const s = await w.session();
	const streamed = w.until((e) => e.type === "stream");
	const ended = w.until((e) => e.type === "run" && !e.running);
	await w.call("session.prompt", { sessionId: s, text: "go" });
	await streamed;
	await w.call("session.prompt", { sessionId: s, text: "later" });
	await w.call("session.stop", { sessionId: s });
	expect((await ended).returned).toEqual([[{ type: "text", text: "later" }]]);
	expect(w.kernel.store.branch(s).at(-1)).toMatchObject({ message: { stop: "aborted", content: [{ text: "partial" }] } });
});

test("a message sent while it works reaches the next step", async () => {
	await using w = await world((b) =>
		said(b) === "start" ? { tool: "bash", input: { command: "sleep 0.4; echo ok" } } : said(b) === "also this" ? "both" : "only one",
	);
	const s = await w.session();
	const started = w.until((e) => e.type === "toolStart");
	const end = w.ask(s, "start");
	await started;
	await w.call("session.prompt", { sessionId: s, text: "also this" });
	expect((await end).text).toBe("both");
});

test("bash ends its whole group on a timeout, and does not wait for a background process", async () => {
	await using w = await world((b) =>
		said(b) === "slow"
			? { tool: "bash", input: { command: "(sleep 1.5; touch late) & wait", timeout: 0.2 } }
			: said(b) === "back"
				? { tool: "bash", input: { command: "echo hi; sleep 9 &" } }
				: "x",
	);
	const s = await w.session();
	await w.ask(s, "slow");
	const at = Date.now();
	await w.ask(s, "back");
	expect(Date.now() - at).toBeLessThan(3000);
	await Bun.sleep(1600);
	expect(existsSync(join(w.folder, "late"))).toBe(false);
	expect(w.results(s)).toEqual([
		["[Stopped after 0.2 seconds]", true],
		["hi", false],
	]);
});

test("a personal plugin blocks, changes and adds, a broken one leaves nothing", async () => {
	await using w = await world(
		(b) =>
			(({ block: { tool: "bash", input: { command: "echo forbidden" } }, shout: { tool: "shout", input: { text: "hey" } } }) as any)[
				said(b)
			] ?? "done",
		{ plugins: (f) => cpSync(join(fixtures, "plugins"), f, { recursive: true }) },
	);
	const row = (name: string) => w.kernel.rows.find((r) => r.name === name)!;
	expect(row("guard").error).toBeUndefined();
	expect(row("broken").error).toBe("I am broken");
	const s = await w.session();
	await w.ask(s, "block");
	await w.ask(s, "shout");
	expect(w.results(s)).toEqual([
		["Blocked: not here", true],
		["HEY", false],
	]);
	expect(w.requests[0].messages[0].content).toEndWith("guard level 1");
	expect(w.requests[0].tools.map((t: any) => t.function.name)).not.toContain("half");
	await w.call("commands.run", { id: "remember", args: "milk" });
	expect(await w.call("guard.recall")).toBe("milk");
});

test("a plugin of yours is type-checked as it loads, and runs all the same", async () => {
	await using w = await world();
	const folder = join(w.root, "config/plugins");
	writeFileSync(
		join(folder, "typed.ts"),
		`import { definePlugin } from "puggle";\nexport default definePlugin((host) => {\n\thost.method("add", (n: number) => n + 1);\n\thost.method("wrong", () => { const n: number = "no"; return n; });\n});\n`,
	);
	writeFileSync(
		join(folder, "fine.ts"),
		`import { definePlugin } from "puggle";\nexport default definePlugin((host) => host.method("ok", () => 2));\n`,
	);
	// The check comes after the plugins run, and the window hears of it.
	const checked = w.until((e) => e.type === "pluginTypes");
	await w.call("plugins.reload");
	const row = (name: string) => w.kernel.rows.find((r) => r.name === name)!;
	expect(await w.call("typed.add", 1)).toBe(2);
	await checked;
	expect(row("typed").error).toBeUndefined();
	expect(row("typed").types).toMatch(/^typed\.ts\(4,\d+\): error TS2322: Type 'string' is not assignable to type 'number'\.$/);
	expect(row("fine").types).toBeUndefined();
	// Still runs, with the code it has.
	expect(await w.call("typed.add", 1)).toBe(2);
	expect(await w.call("typed.wrong")).toBe("no");
});

test("what the month cost is counted on every provider", async () => {
	await using w = await world();
	const s = await w.session();
	const answer = (provider: string, cost: number): EntryData => ({
		kind: "message",
		message: {
			role: "assistant",
			content: [{ type: "text", text: "hi" }],
			provider,
			model: "m",
			usage: { input: 100, output: 10, cacheRead: 0, cacheWrite: 0, cost },
			stop: "end",
		},
	});
	w.kernel.store.append(s, answer("anthropic", 0.2));
	w.kernel.store.append(s, answer("opencode-go", 0.5));
	const month = await w.call("usage.month");
	const now = new Date();
	expect(month.since).toBe(new Date(now.getFullYear(), now.getMonth(), 1).getTime());
	expect(month).toMatchObject({ answers: 2, input: 200, output: 20 });
	expect(month.cost).toBeCloseTo(0.7);
	expect(month.providers).toEqual([
		{ provider: "opencode-go", cost: 0.5, answers: 1, input: 100, output: 10, cacheRead: 0, cacheWrite: 0 },
		{ provider: "anthropic", cost: 0.2, answers: 1, input: 100, output: 10, cacheRead: 0, cacheWrite: 0 },
	]);
	// Since a moment of one's own: what came after it only.
	expect(await w.call("usage.month", { since: Date.now() + 60_000 })).toMatchObject({ answers: 0, cost: 0, providers: [] });
});

test("usage: this month on every provider, and the limits of the conversation's", async () => {
	await using w = await world();
	const s = await w.session();
	const answer = (provider: string, cost: number): EntryData => ({
		kind: "message",
		message: {
			role: "assistant",
			content: [{ type: "text", text: "hi" }],
			provider,
			model: "m",
			usage: { input: 100, output: 10, cacheRead: 0, cacheWrite: 0, cost },
			stop: "end",
		},
	});
	w.kernel.store.append(s, answer("anthropic", 0.2));
	w.kernel.store.append(s, answer("opencode-go", 0.1));
	// A plugin of one's own that says what a provider's limits are: one that answers, one that fails.
	writeFileSync(
		join(w.root, "config/plugins/plans.ts"),
		`import { definePlugin, UsageSources } from "puggle";
export default definePlugin((host) => {
	host.contribute(UsageSources, "test", { limits: () => ({ at: 5, limits: [{ id: "five_hour", title: "5-hour limit", percent: 40, resetsAt: "2026-12-30T00:00:00.000Z" }] }) });
	host.contribute(UsageSources, "anthropic", { limits: async () => { throw new Error("no plan there"); } });
});\n`,
	);
	await w.call("plugins.reload");
	// The conversation's provider is in it even before it answered anything this month, with its limits.
	const usage = await w.call("usage.report", { provider: "test" });
	const row = (id: string) => usage.providers.find((p: any) => p.provider === id);
	expect(usage.providers.map((p: any) => p.provider)).toEqual(["anthropic", "opencode-go", "test"]);
	expect(usage).toMatchObject({ cost: expect.closeTo(0.3, 5), answers: 2 });
	expect(row("test")).toMatchObject({
		name: "test",
		cost: 0,
		answers: 0,
		limits: { at: 5, limits: [{ id: "five_hour", title: "5-hour limit", percent: 40 }] },
	});
	// Only the one asked about is asked for its limits.
	expect(row("anthropic")).toEqual({
		provider: "anthropic",
		name: "Anthropic API",
		cost: 0.2,
		answers: 1,
		input: 100,
		output: 10,
		cacheRead: 0,
		cacheWrite: 0,
	});
	expect((await w.call("usage.report", { provider: "anthropic" })).providers[0]).toMatchObject({
		provider: "anthropic",
		limitsError: "no plan there",
	});
	// A provider without a source shows what it cost, and nothing of limits.
	const plain = (await w.call("usage.report", { provider: "opencode-go" })).providers.find((p: any) => p.provider === "opencode-go");
	expect(plain.cost).toBe(0.1);
	// OpenCode Go's own source, in the Models plugin: not signed in here.
	const { UsageSources } = await import("../engine/api.ts");
	await expect(Promise.resolve(w.kernel.get(UsageSources, "opencode-go")!.limits(true))).rejects.toThrow("OpenCode Go is not signed in");
});

test("Fireworks Nexus offers its router first, signs in with its key, and has no limits to show", async () => {
	await using w = await world();
	process.env.FIREWORKS_API_KEY = "fw_test";
	try {
		const nexus = (await w.call("providers.list")).find((p: any) => p.id === "fireworks-nexus");
		expect(nexus).toMatchObject({ name: "Fireworks Nexus", methods: ["api-key"], signedIn: "environment" });
		expect(nexus.url).toBe("https://nexus.fireworks.ai/settings/api-keys");
		expect(nexus.models[0]).toMatchObject({ id: "auto", name: "Nexus Auto", api: "openai-completions" });
		expect(nexus.models.some((m: any) => m.id === "accounts/fireworks/routers/kimi-latest")).toBe(true);
		expect(new Set(nexus.models.map((m: any) => m.baseUrl))).toEqual(new Set(["https://api.fireworks.ai/inference/v1"]));
		const { UsageSources } = await import("../engine/api.ts");
		expect(w.kernel.get(UsageSources, "fireworks-nexus")).toBeUndefined();
	} finally {
		delete process.env.FIREWORKS_API_KEY;
	}
});

test("Claude Code's models carry their version, and its limits are the ones it last told", async () => {
	await using w = await world();
	const models = () => w.call("providers.list").then((list: any[]) => list.find((p) => p.id === "claude-code").models);
	// Until it answered, the newest of each family the catalog knows.
	expect((await models()).map((m: any) => [m.id, m.name, m.contextWindow])).toEqual([
		["opus", "Claude Opus 5.6", 1_000_000],
		["sonnet", "Claude Sonnet 5.6", 1_000_000],
		["haiku", "Claude Haiku 5.5", 1_000_000],
	]);
	// Then what it said a name stands for, also a model newer than the catalog.
	w.kernel.store.set("claude-code", "models", { opus: "claude-opus-5-7" });
	expect((await models())[0]).toMatchObject({ id: "opus", name: "Claude Opus 5.7", cost: { input: 4, output: 20 } });
	const { UsageSources } = await import("../engine/api.ts");
	const source = w.kernel.get(UsageSources, "claude-code")!;
	expect(await source.limits(false)).toBeNull();
	w.kernel.store.set("claude-code", "limits", {
		at: 7,
		windows: {
			seven_day: { utilization: 0.27, resetsAt: 1798822800, status: "allowed" },
			five_hour: { utilization: 1, resetsAt: 1798591800, status: "rejected" },
		},
	});
	expect(await source.limits(true)).toEqual({
		at: 7,
		limits: [
			{ id: "five_hour", title: "5-hour limit", percent: 100, resetsAt: new Date(1798591800_000).toISOString(), full: true },
			{ id: "seven_day", title: "Weekly limit", percent: 27, resetsAt: new Date(1798822800_000).toISOString(), full: false },
		],
	});
});

test("what the window prints lands in the engine's log", async () => {
	await using w = await world();
	const said: string[] = [];
	const own = console.error;
	console.error = (...args: unknown[]) => void said.push(args.join(" "));
	try {
		await w.call("app.log", { level: "error", text: "boom" });
	} finally {
		console.error = own;
	}
	expect(said).toContain("[page:error] boom");
});

test("a plugin replaces a built-in tool, a service and a whole plugin, and gives them back", async () => {
	await using w = await world((b) => (b.messages.at(-1).role === "user" ? { tool: "read", input: { path: "x" } } : "done"));
	const s = await w.session();
	const file = join(w.root, "config/plugins/mine.ts");
	writeFileSync(
		file,
		`import { definePlugin, Prompt } from "puggle";
export default definePlugin((host) => {
	host.tool({ name: "read", description: "", parameters: {}, run: () => "mine" });
	host.provide(Prompt, { build: async () => "ONLY THIS", expand: async (_, t) => t });
});`,
	);
	await w.call("plugins.reload");
	await w.ask(s, "go");
	expect(w.results(s)).toEqual([["mine", false]]);
	expect(w.requests[0].messages[0].content).toBe("ONLY THIS");
	// Changed while it runs: the new code counts at once.
	writeFileSync(file, readFileSync(file, "utf8").replace('"mine"', '"changed"'));
	await w.call("plugins.reload");
	await w.ask(s, "go");
	expect(w.results(s).at(-1)).toEqual(["changed", false]);
	// Code that does not build leaves the running one.
	writeFileSync(file, "export default ((");
	await w.call("plugins.reload");
	await w.ask(s, "go");
	expect(w.results(s).at(-1)).toEqual(["changed", false]);
	await w.call("plugins.switch", { name: "mine", on: false });
	await w.ask(s, "go");
	expect(w.results(s).at(-1)![1]).toBe(true); // the built-in's again: there is no file x
	// A folder of a built-in's name takes its whole place.
	await Bun.write(
		join(w.root, "config/plugins/search/index.ts"),
		`import { definePlugin } from "puggle"; export default definePlugin((host) => host.method("app.search", () => "other"));`,
	);
	await w.call("plugins.reload");
	expect(await w.call("app.search", { text: "go" })).toBe("other");
	// A copy still finds what its original took from the plugins beside it.
	cpSync(join(import.meta.dir, "../plugins/mcp"), join(w.root, "config/plugins/mcp"), { recursive: true });
	await w.call("plugins.reload");
	const copy = w.kernel.rows.find((r) => r.name === "mcp")!;
	expect([copy.layer, copy.error]).toEqual(["personal", undefined]);
});

test("a provider, a wire format and a driver of a plugin's own", async () => {
	await using w = await world(undefined, {
		plugins: (f) =>
			writeFileSync(
				join(f, "echo.ts"),
				`import { definePlugin, Drivers } from "puggle";
export default definePlugin((host) => {
	host.provider("echo", { name: "Echo", models: [{ id: "e", api: "echo" }] });
	host.contribute(Drivers, "echo", { async run(s, run) {
		run.take();
		const last = host.store.branch(s.id).at(-1).message.content[0].text;
		host.store.append(s.id, { kind: "message", message: { role: "assistant", content: [{ type: "text", text: last + "!" }], provider: "echo", model: "e", usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, cost: 0 }, stop: "end" } });
	} });
});`,
			),
	});
	expect((await w.ask(await w.session("echo", "e"), "hey")).text).toBe("hey!");
});

test("things keep versions, refuse stale writes and reach the places below", async () => {
	await using w = await world((b) =>
		said(b) === "make"
			? { tool: "things", input: { action: "make", kind: "board", title: "B", data: { shapes: [{ type: "rect" }, { type: "bad" }] } } }
			: "ok",
	);
	const s = await w.session();
	await w.ask(s, "make");
	const [board] = await w.call("things.list", { place: `session:${s}` });
	expect(board.data.shapes.length).toBe(1);
	await w.call("things.write", { id: board.id, version: 1, data: { shapes: [] } });
	expect(w.call("things.write", { id: board.id, version: 1, data: { shapes: [] } })).rejects.toThrow("changed since");
	await w.call("things.restore", { id: board.id, version: 1 });
	expect((await w.call("things.read", { id: board.id })).data.shapes.length).toBe(1);
	expect((await w.call("things.versions", { id: board.id })).length).toBe(3);

	const { spaceId } = w.kernel.store.session(s);
	await w.call("things.make", { kind: "instructions", place: "global", title: "G", data: { text: "Rule for all" } });
	const rule = await w.call("things.make", {
		kind: "instructions",
		place: `space:${spaceId}`,
		title: "S",
		data: { text: "Rule of the space" },
	});
	await w.ask(s, "x");
	expect(w.requests.at(-1).messages[0].content).toMatch(/Rule for all[\s\S]*Rule of the space/);
	await w.call("things.write", { id: rule.id, disabled: true });
	await w.ask(s, "x");
	expect(w.requests.at(-1).messages[0].content).not.toContain("Rule of the space");
	await w.call("session.delete", { sessionId: s });
	expect(await w.call("things.list", { place: `session:${s}` })).toEqual([]);
});

test("a script calls tools, and cannot reach anything else", async () => {
	await using w = await world(
		(b) =>
			(
				({
					sum: {
						tool: "run_script",
						input: {
							code: 'const names = ["a", "b"]; const all = await Promise.all(names.map((path) => tools.read({ path }))); print("read", all.length); return all.map(Number).reduce((x, y) => x + y);',
						},
					},
					escape: { tool: "run_script", input: { code: "return [typeof process, typeof require, typeof fetch, typeof Bun].join()" } },
					fails: { tool: "run_script", input: { code: 'try { await tools.read({ path: "no" }) } catch (e) { return "caught" }' } },
					loop: { tool: "run_script", input: { code: "throw new Error('mine')" } },
				}) as any
			)[said(b)] ?? "ok",
	);
	writeFileSync(join(w.folder, "a"), "20\n");
	writeFileSync(join(w.folder, "b"), "22\n");
	const s = await w.session();
	for (const t of ["sum", "escape", "fails", "loop"]) await w.ask(s, t);
	const r = w.results(s);
	expect(r[0]).toEqual(["read 2\n42", false]);
	expect(r[1]).toEqual(["undefined,undefined,undefined,undefined", false]);
	expect(r[2]).toEqual(["caught", false]);
	expect(r[3][0]).toContain("mine");
	expect(r[3][1]).toBe(true);
});

test("MCP tools work and a broken server is left out", async () => {
	await using w = await world((b) => (b.messages.at(-1).role === "user" ? { tool: "sums_add", input: { a: 2, b: 3 } } : "done"));
	writeFileSync(
		join(w.root, "config/mcp.json"),
		JSON.stringify({
			mcpServers: { sums: { command: process.execPath, args: [join(fixtures, "mcp.mjs")] }, gone: { command: "/no/such" } },
		}),
	);
	const s = await w.session();
	expect((await w.ask(s, "add")).text).toBe("done");
	expect(w.results(s)).toEqual([["5", false]]);
});

test("signing in to an MCP server, and renewing it", async () => {
	await using w = await world((b) => (b.messages.at(-1).role === "user" ? { tool: "safe_whoami", input: {} } : "done"));
	const server = Bun.spawn([process.execPath, join(fixtures, "oauth.mjs")], { stdout: "pipe" });
	const url = new TextDecoder().decode((await server.stdout.getReader().read()).value).trim();
	writeFileSync(join(w.root, "config/mcp.json"), JSON.stringify({ mcpServers: { safe: { url } } }));
	const row = async () => (await w.call("mcp.list"))[0];
	expect((await row()).needsSignIn).toBe(true);
	await w.call("mcp.reset");
	const ended = w.until((e) => e.type === "login");
	const shown = await w.call("mcp.login", { url });
	expect((await fetch(shown.url)).ok).toBe(true); // the person's browser follows the server back
	expect((await ended).error).toBeUndefined();
	expect(await row()).toMatchObject({ needsSignIn: false, tools: 1 });
	const s = await w.session();
	await w.ask(s, "who");
	expect(w.results(s)).toEqual([["renewed", false]]);
	await w.call("mcp.signOut", { url });
	expect((await row()).needsSignIn).toBe(true);
	server.kill();
});

test("subagents answer their parent, at once or later", async () => {
	await using w = await world((b) => {
		const t = said(b);
		if (t === "delegate") return { tool: "subagent", input: { name: "Helper", task: "the task" } };
		if (t === "later") return { tool: "subagent", input: { name: 'Slow "one"', task: "slow task", background: true } };
		if (t === "the task") return "from the child";
		if (t === "from the child") return "got it";
		if (t === "slow task") return { tool: "bash", input: { command: "sleep 0.4" } };
		if (t === "(no output)") return "slow result";
		if (t.startsWith("Started as")) return "going on";
		return t.startsWith("<agent-message") && t.includes("slow result") ? "heard it" : "?";
	});
	const s = await w.session();
	expect((await w.ask(s, "delegate")).text).toBe("got it");
	expect(w.requests[1].tools.map((t: any) => t.function.name)).not.toContain("subagent");
	expect((await w.ask(s, "later")).text).toBe("going on");
	await w.until((e) => e.type === "run" && e.sessionId === s && !e.running);
	expect(w.kernel.store.branch(s).at(-1)).toMatchObject({ message: { content: [{ text: "heard it" }] } });
});

test("Claude Code streams, resumes and gets the app's tools", async () => {
	await using w = await world();
	const s = await w.session("claude-code", "opus");
	expect((await w.ask(s, "one")).text).toBe("resumed=false got=one");
	expect(w.results(s)).toEqual([["a.txt", false]]);
	expect(w.kernel.store.branch(s).map((e: any) => [e.message.role, e.message.name])).toEqual([
		["user", undefined],
		["assistant", undefined],
		["toolResult", "Bash"],
		["assistant", undefined],
	]);
	// It said which model "opus" is: the app names it so, counts its answers at that model's prices, and keeps its limits.
	expect((await w.call("providers.list")).find((p: any) => p.id === "claude-code").models[0].name).toBe("Claude Opus 5.7");
	const last = w.kernel.store.branch(s).at(-1) as any;
	expect(last.message.usage.cost).toBeCloseTo((9 * 4 + 7 * 20) / 1e6, 10);
	expect(
		(await w.call("usage.report", { provider: "claude-code" })).providers.find((p: any) => p.provider === "claude-code").limits.limits,
	).toEqual([{ id: "five_hour", title: "5-hour limit", percent: 3, resetsAt: new Date(1798591800_000).toISOString(), full: false }]);
	expect((await w.ask(s, "two")).text).toBe("resumed=true got=two");
	expect((await w.ask(s, "bridge")).text).toBe("resumed=true got=bridge 401 bash:false things:true false");
	expect((await w.call("things.list", { place: `session:${s}` }))[0].title).toBe("Plan");
	expect(readdirSync(join(w.root, "data")).filter((f) => f.startsWith("bridge-"))).toEqual([]);
});

test("Claude Code does not take up what another model was stopped at", async () => {
	await using w = await world((b) => (said(b) === "sleep" ? { tool: "bash", input: { command: "sleep 20" } } : "fine"));
	const s = await w.session();
	const begun = w.until((e) => e.type === "toolStart");
	const ended = w.until((e) => e.type === "run" && !e.running);
	await w.call("session.prompt", { sessionId: s, text: "sleep" });
	await begun;
	await w.call("session.stop", { sessionId: s });
	await ended;
	await w.call("session.update", { sessionId: s, provider: "claude-code", model: "opus" });
	const { text } = await w.ask(s, "hello");
	expect(text).toMatch(
		/^resumed=false got=<earlier_conversation>\nPerson: sleep\n[\s\S]*stopped this[\s\S]*<\/earlier_conversation>\|hello$/,
	);
});

test("compaction and hand-off shorten what the model gets, and history finds the rest", async () => {
	await using w = await world((b) => {
		const t = said(b);
		if (t.includes("Summarize this conversation")) return "SUMMARY";
		if (t === "find") return { tool: "history", input: { text: "mandar" } };
		if (t === "hand off") return { tool: "handoff", input: { text: "ONLY THIS" } };
		return "fine";
	});
	const s = await w.session();
	await w.ask(s, "the word is mandarine");
	await w.ask(s, "second");
	await w.call("session.compact", { sessionId: s });
	await w.ask(s, "third");
	const sent = JSON.stringify(w.requests.at(-1).messages);
	expect(sent).toContain("SUMMARY");
	expect(sent).not.toContain("mandarine");
	await w.ask(s, "find");
	expect(w.results(s)[0][0]).toContain("the word is mandarine");
	await w.ask(s, "hand off");
	expect(JSON.stringify(w.requests.at(-1).messages)).not.toContain("third");
});

test("branches: rewinding keeps the old one, a copy is its own", async () => {
	await using w = await world((b) => `re: ${said(b)}`);
	const s = await w.session();
	await w.ask(s, "one");
	await w.ask(s, "two");
	const all = w.kernel.store.branch(s);
	const copy = await w.call("session.fork", { sessionId: s, entryId: all[1].id });
	await w.call("session.rewind", { sessionId: s, entryId: all[1].id });
	await w.ask(s, "three");
	expect(w.kernel.store.branch(s).map((e: any) => e.message.content[0].text)).toEqual(["one", "re: one", "three", "re: three"]);
	expect(w.kernel.store.branch(copy.id).length).toBe(2);
	expect(w.kernel.store.search("two").length).toBe(2);
	expect(w.kernel.store.search('AND ( "')).toEqual([]);
});

test("a picture is made, fitted and named in a message", async () => {
	const big = Buffer.from(await Bun.file(join(import.meta.dir, "fixtures/big.png")).bytes());
	await using w = await world((b) =>
		b.prompt === "a cat"
			? { json: { data: [{ b64_json: big.toString("base64") }] } }
			: said(b).includes?.("draw")
				? { tool: "generate_image", input: { prompt: "a cat", path: "cat.png" } }
				: "done",
	);
	const s = await w.session();
	const other = await w.session();
	await w.ask(s, "draw", { mentions: [{ kind: "session", id: other }] });
	expect(readFileSync(join(w.folder, "cat.png")).equals(big)).toBe(true);
	const entry: any = w.kernel.store.branch(s).find((e: any) => e.message.role === "toolResult");
	const png = Buffer.from(entry.message.content[1].data, "base64");
	expect([png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual([2000, 1000]);
	expect(JSON.stringify(w.requests[0].messages)).toContain(other);
});

test("a terminal prints, resizes and ends", async () => {
	await using w = await world();
	const s = await w.session();
	const id = await w.call("terminal.open", { sessionId: s, rows: 24, cols: 80 });
	const ended = w.until((e) => e.type === "terminal" && e.data === null);
	await w.call("terminal.resize", { id, rows: 30, cols: 100 });
	await w.call("terminal.write", {
		id,
		text: windows ? '"$([Console]::WindowHeight) $([Console]::WindowWidth)"; "$(40+2)x"; exit\r' : "stty size; echo $((40+2))x; exit\n",
	});
	await Promise.race([ended, Bun.sleep(14_000)]);
	const text = w.events
		.filter((e) => e.type === "terminal" && e.data)
		.map((e) => Buffer.from(e.data, "base64").toString())
		.join("");
	expect(text).toContain("30 100");
	expect(text).toContain("42x");
	await ended;
}, 30_000);

test("backups come back, and what they replace is kept", async () => {
	await using w = await world();
	const s = await w.session();
	await w.ask(s, "before");
	await w.call("backup.now");
	await w.ask(s, "after");
	const [{ path }] = await w.call("app.backups");
	writeFileSync(join(w.root, "junk.db"), "not a database");
	expect(w.call("app.restore", { path: join(w.root, "junk.db") })).rejects.toThrow();
	await w.call("app.restore", { path });
	await w.kernel.close(); // the app quits
	w.kernel.store.sql.close();
	const again = await w.start();
	expect(again.store.branch(s).length).toBe(2);
	expect((await again.call("app.backups")).length).toBe(2);
	await again.close();
});

const naughty = (f: string) =>
	writeFileSync(
		join(f, "naughty.ts"),
		`import { definePlugin } from "puggle";
export default definePlugin((host) => {
	host.tool({ name: "spin", description: "", parameters: {}, run: () => { for (;;); } });
	host.tool({ name: "crash", description: "", parameters: {}, run: () => process.kill(process.pid, "SIGKILL") });
	host.tool({ name: "pid", description: "", parameters: {}, run: () => String(process.pid) });
});`,
	);
const byName = (b: any) => (["spin", "crash", "pid"].includes(said(b)) ? { tool: said(b), input: {} } : `re ${said(b)}`);

test("each session has a process: one that hangs or crashes takes no other with it", async () => {
	await using w = await world(byName, { plugins: naughty });
	const [a, b] = [await w.session(), await w.session()];
	await w.ask(a, "pid");
	await w.ask(b, "pid");
	const pids = [a, b].map((s) => w.results(s)[0][0]);
	expect(new Set([...pids, String(process.pid)]).size).toBe(3);

	const spinning = w.until((e) => e.type === "toolStart" && e.tool === "spin");
	const over = w.until((e) => e.type === "run" && e.sessionId === a && !e.running);
	await w.call("session.prompt", { sessionId: a, text: "spin" });
	await spinning;
	const at = Date.now();
	expect((await w.ask(b, "hello")).text).toBe("re hello");
	expect(Date.now() - at).toBeLessThan(1000);
	// It hears no stop: its process is ended, and the session goes on with another.
	await w.call("session.stop", { sessionId: a });
	await over;
	expect(w.kernel.store.branch(a).at(-1)).toMatchObject({ message: { stop: "error", error: expect.stringContaining("hung") } });
	expect((await w.ask(a, "again")).text).toBe("re again");
	expect((await w.ask(b, "crash")).error).toContain("process ended");
	expect((await w.ask(b, "after")).text).toBe("re after");
	expect((await w.call("app.state")).running).toEqual([]);
}, 20_000);

test("who looks elsewhere hears of an agent that is done or asks, and of no subagent", async () => {
	await using w = await world(
		(b) =>
			said(b) === "ask"
				? { tool: "gate", input: {} }
				: said(b) === "delegate"
					? { tool: "subagent", input: { name: "Helper", task: "t" } }
					: "ok",
		{
			plugins: (f) =>
				writeFileSync(
					join(f, "gate.ts"),
					`import { definePlugin } from "puggle"; export default definePlugin((host) => host.tool({ name: "gate", description: "", parameters: {}, run: async () => String(await host.confirm("Sure?")) }));`,
				),
		},
	);
	const s = await w.session();
	const asked = w.until((e) => e.type === "attention" && e.waits);
	const end = w.ask(s, "ask");
	expect(await asked).toMatchObject({ sessionId: s, title: "ask" });
	expect(await w.call("session.running")).toEqual([s]);
	await w.call("question.answer", { id: w.events.find((e) => e.type === "question").id, answer: true });
	await end;
	await w.ask(s, "delegate");
	expect(w.events.filter((e) => e.type === "attention").map((e) => [e.sessionId, e.waits])).toEqual([
		[s, true],
		[s, false],
		[s, false],
	]);
	expect(await w.call("session.running")).toEqual([]);
});

test("many sessions at once", async () => {
	await using w = await world((b) =>
		b.messages.at(-1).role === "user" ? { tool: "bash", input: { command: "echo $RANDOM > f$$; sleep 0.2; echo hi" } } : "done",
	);
	const ids = await Promise.all(Array.from({ length: 12 }, () => w.session()));
	const answers = await Promise.all(ids.map((s) => w.ask(s, "go")));
	expect(answers.map((a) => a.text)).toEqual(ids.map(() => "done"));
	expect(ids.map((s) => w.kernel.store.branch(s).length)).toEqual(ids.map(() => 4));
}, 30_000);

test("terminals outlive the app, and go with their session", async () => {
	await using w = await world();
	const [s, other] = [await w.session(), await w.session()];
	const id = await w.call("terminal.open", { sessionId: s, rows: 24, cols: 80 });
	const second = await w.call("terminal.open", { sessionId: other, rows: 24, cols: 80 });
	const read = async (k: any) => Buffer.from(await k.call("terminal.scrollback", { id }), "base64").toString();
	const holds = async (k: any, text: string) => {
		for (let i = 0; i < 300; i++) {
			if ((await read(k)).includes(text)) return true;
			await Bun.sleep(50);
		}
		return read(k);
	};
	await w.call("terminal.write", { id, text: windows ? '$X=4; "before$($X+1)"\r' : "X=4; echo before$((X+1))\n" });
	expect(await holds(w.kernel, "before5")).toBe(true);
	await w.kernel.close(); // the app quits
	await Bun.sleep(300);
	const again = await w.start();
	expect(await again.call("terminal.list", { sessionId: s })).toMatchObject([{ id }]);
	expect(await read(again)).toContain("before5");
	// The same shell: it remembers.
	await again.call("terminal.write", { id, text: windows ? '"after$($X+3)"\r' : "echo after$((X+3))\n" });
	expect(await holds(again, "after7")).toBe(true);
	const ended = w.until((e) => e.type === "terminal" && e.id === second && e.data === null);
	await again.call("session.update", { sessionId: other, archived: true });
	await ended;
	expect(await again.call("terminal.list", { sessionId: other })).toEqual([]);
	await again.call("terminal.closeAll");
	await again.close();
}, 60_000);

test("project files wait for trust", async () => {
	await using w = await world(() => "ok");
	await Bun.write(join(w.folder, ".puggle/skills/deploy/SKILL.md"), '---\nname: deploy\ndescription: "Ships it"\n---\nSteps');
	await Bun.write(join(w.folder, ".puggle/prompts/fix.md"), "Fix $ARGUMENTS now");
	const s = await w.session();
	await w.ask(s, "/fix it");
	expect(said(w.requests.at(-1))).toBe("/fix it");
	await w.call("folder.trust", { folder: w.folder, trusted: true });
	await w.ask(s, "/fix it");
	expect(said(w.requests.at(-1))).toBe("Fix it now");
	expect(w.requests.at(-1).messages[0].content).toContain("deploy: Ships it");
});

test("a database of version 0.1 is brought along", async () => {
	const { Database } = await import("bun:sqlite");
	const { mkdtempSync } = await import("node:fs");
	const { tmpdir } = await import("node:os");
	const { openStore } = await import("../engine/store.ts");
	const file = join(mkdtempSync(join(tmpdir(), "old-")), "data.db");
	const now = openStore(file);
	now.close();
	// Back to what version 0.1 wrote.
	const db = new Database(file);
	for (const q of [
		"DROP TRIGGER entries_gone",
		"ALTER TABLE entries DROP COLUMN text_id",
		"CREATE TRIGGER entries_gone AFTER DELETE ON entries BEGIN DELETE FROM entries_text WHERE entry_id = old.id; END",
		"DROP TRIGGER session_things",
		"DROP TRIGGER space_things",
		"DROP TABLE thing_versions",
		"DROP TABLE things",
		"CREATE TABLE documents (id TEXT PRIMARY KEY, session_id TEXT, kind TEXT, title TEXT, content TEXT, version INTEGER, created_at INTEGER, updated_at INTEGER)",
		"CREATE TABLE document_versions (document_id TEXT, version INTEGER, content TEXT, author TEXT, created_at INTEGER)",
		"INSERT INTO spaces VALUES ('p','P','dusk','',NULL,0)",
		"INSERT INTO sessions VALUES ('s','p',NULL,'T','/x','box','a','b','high',NULL,NULL,0,0,0,1,1)",
		"INSERT INTO documents VALUES ('d','s','markdown','Doc','# Hi',1,1,1), ('b','s','board','Board','{\"shapes\":[]}',1,1,1)",
		"INSERT INTO document_versions VALUES ('d',1,'# Hi','agent',1)",
		"PRAGMA user_version = 1",
	])
		db.run(q);
	db.close();
	const store = openStore(file);
	expect(store.session("s")).toMatchObject({ machine: "ssh:box", thinking: "high" });
	expect(
		store
			.things({ place: "session:s" })
			.map((t) => [t.kind, t.data])
			.sort(),
	).toEqual([
		["board", { shapes: [] }],
		["markdown", { text: "# Hi" }],
	]);
	expect(store.thingVersions("d").length).toBe(1);
	store.close();
});
