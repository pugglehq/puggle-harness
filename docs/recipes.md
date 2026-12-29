# Recipes

Whole plugins to copy. The code here is built by the app's tests. More are in [`examples/`](../examples): a
[permission gate](../examples/permission-gate/index.ts), a [to-do list](../examples/todo/index.ts) for agent and person,
a [theme](../examples/midnight-theme/page.tsx) and [Docker containers](../examples/docker/index.ts) as machines.

## Run the tests after each answer

```ts
import { definePlugin, Machines } from "puggle";

export default definePlugin((host) => {
	const tries = new Map<string, number>();
	host.on("agent_end", async (value, { sessionId }) => {
		const { machine, folder } = await host.use(Machines).place(host.store.session(sessionId));
		const test = await machine.exec(folder, "npm test", { timeout: 300_000 });
		const n = tries.get(sessionId) ?? 0;
		if (test.code === 0 || n >= 2) return void tries.delete(sessionId);
		tries.set(sessionId, n + 1);
		value.continue = `The tests fail:\n${test.output.slice(-4000)}`;
	});
});
```

## Bash in a container

A tool of a built-in's name takes its place, and may still use it:

```ts
import { definePlugin, quote } from "puggle";

export default definePlugin((host) => {
	host.tool<{ command: string }>({
		name: "bash",
		description: "Run a command line in the project's container.",
		parameters: { type: "object", properties: { command: { type: "string" } }, required: ["command"] },
		async run({ command }, { place, signal, output }) {
			const r = await place.machine.exec(place.folder, `docker compose exec -T app sh -c ${quote(command)}`, { signal, onOutput: output });
			return { content: r.output || "(no output)", isError: r.code !== 0 };
		},
	});
});
```

## A kind of thing

The engine's half, `index.ts`: agents may make and change them, since it has an `agent` text.

```ts
import { definePlugin } from "puggle";

export default definePlugin((host) => {
	host.kind<{ days: string[] }>({
		id: "habit",
		title: "Habit",
		icon: "check",
		places: ["global", "space"],
		agent: 'A habit the person keeps. data: {"days": ["2026-12-24"]}',
		blank: () => ({ days: [] }),
		check(data) {
			if (!Array.isArray(data?.days)) throw new Error("data is { days: [...] }");
			return { days: [...new Set(data.days.map(String))].sort() as string[] };
		},
	});
});
```

The window's half, `page.tsx`. `version` keeps two writers from undoing each other:

```tsx
import { attempt, Button, call, definePage, type Thing } from "puggle/page";

function Habit({ thing }: { thing: Thing<{ days: string[] }> }) {
	const today = new Date().toISOString().slice(0, 10);
	const { days } = thing.data;
	const mark = () => attempt(call("things.write", { id: thing.id, version: thing.version, data: { days: [...days, today] } }));
	return <div className="pad"><p>{days.length} days</p><Button primary disabled={days.includes(today)} onClick={mark}>Done today</Button></div>;
}
export default definePage((page) => page.thingView("habit", Habit));
```

When its data changes shape, raise `version` in the kind and bring old data along in `migrate(data, from)`.

## An app

```tsx
import { definePage, openSession, useApp } from "puggle/page";

function Board() {
	const [sessions, running] = useApp((s) => [s.sessions.filter((x) => !x.parentId), s.running] as const);
	return (
		<div className="scroll pad cards">
			{sessions.map((s) => <button key={s.id} type="button" className="card row-card" onClick={() => openSession(s.id)}>{running[s.id] ? <span className="pulse" /> : null}<b>{s.title}</b></button>)}
		</div>
	);
}
export default definePage((page) => page.app({ id: "board", title: "Board", icon: "grid", component: Board }));
```

## A provider with its own sign-in

```ts
import { definePlugin, SignIns } from "puggle";

export default definePlugin((host) => {
	host.contribute(SignIns, "acme-token", {
		title: "Acme token",
		form: "key",
		async start({ key }) {
			const r = await fetch("https://api.acme.example/session", { method: "POST", headers: { authorization: `Bearer ${key}` } });
			if (!r.ok) throw new Error(`Acme refused the token (${r.status})`);
			const { token, expires } = (await r.json()) as { token: string; expires: number };
			return { method: "acme-token", key, token, expires };
		},
		// Asked shortly before `expires`.
		refresh: async (old) => ({ ...old }),
		credential: ({ token }) => ({ token }),
	});
	host.provider("acme", { name: "Acme", signIn: ["acme-token"], baseUrl: "https://api.acme.example/v1", api: "openai-completions", models: [{ id: "acme-large", contextWindow: 200_000 }] });
});
```

## Another agent

A driver runs a session in place of the app's loop: another program, a service, a script.

```ts
import { definePlugin, Drivers, run, textOf } from "puggle";

export default definePlugin((host) => {
	host.provider("shell", { name: "Shell", models: [{ id: "sh", name: "sh", api: "shell" }] });
	host.contribute(Drivers, "shell", {
		ownContext: true,
		async run(session, turn) {
			turn.take();
			const last = host.store.branch(session.id).at(-1);
			const command = last?.kind === "message" ? textOf(last.message.content) : "";
			const text = new TextDecoder().decode(await run(["sh", "-c", command], { cwd: session.folder, signal: turn.signal }));
			const entry = host.store.append(session.id, { kind: "message", message: { role: "assistant", content: [{ type: "text", text }], provider: "shell", model: "sh", stop: "end", usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, cost: 0 } } });
			host.emit({ type: "entry", sessionId: session.id, entry });
		},
	});
});
```

## A mention

`@#12` for an issue. What `expand` answers is what the agent reads:

```ts
import { definePlugin, Machines, Mentions } from "puggle";

export default definePlugin((host) => {
	host.contribute(Mentions, "issue", {
		title: "Issues",
		icon: "doc",
		async find(query, session) {
			if (!session || !query.startsWith("#")) return [];
			const { machine, folder } = await host.use(Machines).place(session);
			const list = JSON.parse(new TextDecoder().decode(await machine.run(folder, "gh issue list --json number,title,url --limit 50")));
			return list.filter((i: any) => `#${i.number}`.startsWith(query)).map((i: any) => ({ id: i.url, label: `#${i.number}`, detail: i.title }));
		},
		expand: (id) => ({ title: `Issue ${id.split("/").pop()}`, url: id, hint: "gh issue view reads it" }),
	});
});
```

## An app that sends into the chat

The engine's half sends a message into the session's conversation with `apps.send`; the person reads it as the app's
message, and the agent reads a `<sender kind="app" …/>` block before the words and `<app-data>` around its data.

```ts
import { definePlugin } from "puggle";

export default definePlugin((host) => {
	host.command("weather", {
		title: "Send the weather to the agent",
		async run(args, session) {
			if (!session) return host.notify("Open a session first.");
			await host.call("apps.send", { sessionId: session.sessionId, app: { id: "weather", name: "Weather" }, text: `It rains in ${args || "Paris"}`, data: { mm: 12 } });
		},
	});
});
```

The window's half sends from a button in the message field's bar.

```tsx
import { Button, call, definePage } from "puggle/page";

export default definePage((page) => {
	page.slot("composer.controls", {
		id: "weather-note",
		component: ({ session }: { session?: { id: string } }) => session && (
			<Button icon="send" onClick={() => void call("apps.send", { sessionId: session.id, app: { id: "weather", name: "Weather" }, text: "It rains in Paris" })}>Weather</Button>
		),
	});
});
```
