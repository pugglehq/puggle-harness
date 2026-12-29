# Plugins

A plugin is a folder in `~/.config/puggle/plugins/` with an `index.ts` (its code in the engine), a
[`page.tsx`](interface.md) (its part of the window), or both. A single `.ts` file is one too. There is no build step:
TypeScript, JSX, several files and npm packages work as they are.

```ts
import { definePlugin } from "puggle";

export default definePlugin((host) => {
	host.tool<{ city: string }>({
		name: "weather",
		description: "The weather in a city now",
		parameters: { type: "object", properties: { city: { type: "string" } }, required: ["city"] },
		async run({ city }, { signal }) {
			return (await fetch(`https://wttr.in/${encodeURIComponent(city)}?format=3`, { signal })).text();
		},
	});
});
```

Everything `puggle` exports, with its comments, is in [`engine/api.ts`](../engine/api.ts); in the app, in
`Contents/Resources/types`. For completion in an editor, point `paths` of a `tsconfig.json` there.

## The manifest

`plugin.json` is optional:

```json
{ "title": "Weather", "description": "Tells the weather", "icon": "globe", "requires": ["tools"], "default": "on" }
```

`requires` names plugins it cannot work without: you are asked
before one of them is turned off. With `"default": "off"` it waits to be turned on. `name` replaces the folder's name.

## Where it runs

Plugins run in the engine, beside the window, in Bun and with your rights. The engine is several processes, and **each
loads every plugin**:

- the **main** process, one for the app: methods the window calls, sign-ins, terminals;
- one **per session**, while its agent works and ten minutes after: tools, events, drivers, prompts, wire formats.

So a tool that hangs or crashes takes its session's process down and nothing else; the next message starts another. It
also means that a variable in your plugin is not the same variable everywhere: share through `host.storage`, things or a
method. `host.process` says where a copy runs, for work to be done once:

```ts
import { definePlugin } from "puggle";

export default definePlugin((host) => {
	host.method("count", () => host.storage.set("count", (host.storage.get("count") ?? 0) + 1)); // in the main process
	host.on("agent_end", () => void host.call("plugins-example.count")); // in the session's
	if (host.process === "main") {
		const timer = setInterval(() => console.log("once a minute, once"), 60_000);
		host.onUnload(() => clearInterval(timer));
	}
});
```

`host.call` always reaches the main process. `host.inSession(id, method, params)` calls a method in a session's, and
`host.everywhere(method)` in all. `host.hold()` keeps a session's process from resting while something of yours goes on.

A **reload** replaces changed plugins alone. What a plugin contributed leaves with it, and running calls end with the
code they began with. One whose new code does not build keeps running as it was, and you are told. Keep state in
`host.storage`, not in variables.

For npm packages, give the folder a `package.json` and run `bun install` in it. `console.log` goes to
`engine.log` in the [data folder](configuration.md), and so do the warnings and errors of a [`page.tsx`](interface.md),
marked `[page:…]`.

## Types

A plugin of yours is type-checked as it loads, with the Bun the app carries, the way the app checks its own sources.
What the checker finds — a wrong argument to `host.call`, a prop the component does not take — is under the plugin in
Settings › Plugins, and in the `plugins` tool's list, a few seconds after it loaded. The plugin runs all the same, and
never waits for the check: it is a warning, not a wall.

Shapes that both sides use go in a `types.ts` beside `index.ts` and `page.tsx`, imported with `import type` in each.
The checker sees both sides agree, and nothing of it reaches the bundle.

## Tools

`run(input, call)` answers a text, or `{ content, isError, details }`. `content` is text or a list of
`{ type: "text", text }` and `{ type: "image", mime, data }`. `details` is for the window; no model sees it. An error you
throw becomes the call's result.

`call` has the session's fields, `session` whole, `callId`, `signal`, which aborts when the person stops the agent,
`output(text)` to show progress, `detail(details)` to show details early, and `place`: the session's folder and
**machine**. Work through `place.machine` and your tool works over SSH too:

```ts
import { definePlugin } from "puggle";

export default definePlugin((host) => {
	host.tool({
		name: "count_lines",
		description: "Lines of code by file type",
		parameters: { type: "object", properties: {} },
		when: (session) => !session.parentId, // not for subagents
		async run(_, { place, signal }) {
			const { output } = await place.machine.exec(place.folder, "git ls-files | xargs wc -l | tail -1", { signal, timeout: 20_000 });
			return output;
		},
	});
});
```

`description` may be a getter, for one that changes. For tools not known in advance, contribute to `ToolSources`.

## Events

`host.on(event, handler)`. A handler gets `(value, session)` and may change `value` or answer a new one. Built-in
handlers run first, then personal ones, then a project's.

| Event | Value | Use it to |
|---|---|---|
| `input` | `{ text, handled }` | Change a message, or set `handled` to keep it from the agent |
| `system_prompt` | `{ text }` | Change the system prompt |
| `context` | `{ messages }` | Change what one request sends. The session stays as it is |
| `before_request` | The request's body | Set a provider's own field |
| `tool_call` | `{ id, tool, input, block }` | Change the input, or set `block` to a reason |
| `tool_result` | `{ id, tool, input, result }` | Change the result |
| `agent_end` | `{ text, continue }` | Set `continue` to a message that sends the agent back to work |
| `entry` | The stored entry | Observe |
| `idle` | `{}` | Observe that the agent stopped |

If a `tool_call` handler fails, the call is refused, so a broken guard never lets one through. If any other fails, its
change is skipped and you are told.

Keep the system prompt the same from one request to the next: a change makes the provider read the whole conversation
again, at full price. An `agent_end` that always continues never ends: count, and stop.

## Commands, questions, storage

```ts
import { definePlugin } from "puggle";

export default definePlugin((host) => {
	host.command("standup", {
		title: "Write my standup",
		async run(args, session) {
			const team = host.storage.get("team") ?? (await host.input("Which team?"));
			host.storage.set("team", team);
			if (session) await host.call("session.prompt", { sessionId: session.sessionId, text: `Write my standup for ${team}. ${args}` });
		},
	});
});
```

A command is in the command bar (`⌘K`), without a session, and in the message field as `/standup`, with one. `confirm`,
`select` and `input` ask the person; closing the question answers `false` or `null`. `notify(text, "error")` shows a
message. `storage` keeps JSON for this plugin alone; it is not encrypted. For tables of your own, `host.store.sql` is the
database: name them after your plugin.

## Methods

`host.method("total", handler)` serves `<plugin>.total` to the page and to other plugins, who call
`call("<plugin>.total", params)`. `host.call(name, params)` calls [any method of the app](reference/methods.md). A name
with a dot is taken as it is: serve `app.search` and search is yours.

`host.emit({ type: "my-event", … })` tells every window something.

## Apps and the conversation

An app of yours — a panel, a thing's view, a widget — can send into a session's conversation and have the agent
answer it. Call `apps.send` from the window or the engine:

```ts
await host.call("apps.send", { sessionId, app: { id: "weather", name: "Weather" }, text: "It rains in Paris", data: { mm: 12 }, requestId });
```

The person sees it as the app's message (the transcript draws it, with the app's name and a chip for `data.thingId`);
the agent reads `<sender kind="app" app="weather" name="Weather"/>`, the words, and `<app-data>…</app-data>`. The
sender is the message's own `from`, and the tags are made from it when the request is: the same tags written in a
person's or an app's words are taken apart. A `requestId` keeps a retried
send from being placed twice, and an app sends 4 messages in 30 seconds into a session at most. `apps.open` shows a thing (`panel: "things"`, `value`: its
id) or a panel beside the conversation; the agent gets the same through the `things` tool's `open`. The agent reaches
an app through your tools as always (`host.tool`), and `widget` runs code in an open widget (`apps.runWidget`).

## Registries

A registry is a named list plugins add to: `host.contribute(Registry, id, value, { order })`. The last to contribute an
id has it, a personal plugin before a built-in one. `host.get(Registry, id)` and `host.all(Registry)` read it.

| Registry | What |
|---|---|
| `Tools`, `Commands`, `Providers`, `Kinds`, `Skills`, `Methods` | What `host.tool`, `command`, `provider`, `kind`, `skill` and `method` add to |
| `Wires` | A provider's wire format: address, headers, body, and a reader of its stream |
| `SignIns` | A way to sign in: a key, a browser, a code |
| `Drivers` | What runs a session's agent. `loop` is the app's own; a model's `api` may name another |
| `MachineTypes` | A kind of machine: files, commands, terminals |
| `VersionControl` | What the Changes panel asks |
| `Mentions` | What `@` finds, and what the agent reads for it |
| `PromptParts` | Pieces of the system prompt, by `order`: `role` 0, `instructions` 10, `skills` 20, `docs` 30, `apps` 35, `place` 90 |
| `ToolSources` | Tools found out per session, such as an MCP server's |
| `UsageSources` | By a provider's id: where it says how much of its plan's limits is used. `{ limits(refresh) }` answers `{ at, limits: [{ id, title, percent, resetsAt?, full?, note? }] }`, or null while nothing is known. The provider's own plugin gives it: Models for OpenCode Go, Claude Code for Claude Code |

Your plugin may have registries too: `export const Reports = registry<Report>("acme.reports")`.

## Services

A service is one object everybody uses: `host.use(Models)`. `host.provide(Models, mine)` replaces it. Ask with `use` each
time rather than keep the object.

| Service | What |
|---|---|
| `Runs`* | Which agents work: giving one a message, waiting for it, stopping it |
| `Agent` | In a session's process: its tools, and one call with every hook |
| `Models` | Providers and models, and sending one request |
| `Auth`* | Credentials, the keychain, sign-ins that go through the browser |
| `Machines` | A machine by its id, and a session's folder on it |
| `Prompt` | The system prompt, and `/name` in a message |
| `Images` | Fitting a picture to what models take |
| `Terminals`* | Terminals people and agents share |

\* There is one, in the main process. From a session's process `use` answers a stand-in whose methods all return promises.
Make such a one with `service<T>("acme.name", { main: true })`.

## Things

`host.kind(kind)` makes a kind of thing, like documents and boards: with a name, versions, a [place](sessions.md#things),
a view of [yours](interface.md), and, if you give it an `agent` text, access for agents. The
[habits recipe](recipes.md#a-kind-of-thing) is a whole one.

## Cleaning up

What you contribute leaves by itself. For the rest, a timer or a process, `host.onUnload(handler)`. It has two seconds.

## Sharing

Put the folder in a git repository or publish it to npm. Settings › Plugins installs from a git address or
`npm:package`, updates and removes. The packages of its `package.json` are installed too, without their install scripts.
