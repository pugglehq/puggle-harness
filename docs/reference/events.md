# Events

What the engine tells its window. `onEvent(handler)` of `puggle/page` receives them, and `page.on(type, handler)`; `host.emit(event)` sends one. Each has a
`type`.

| Type | Fields | |
|---|---|---|
| `run` | `sessionId, running, returned?` | The agent started or stopped. `returned`: messages it never took |
| `attention` | `sessionId, title, waits` | Worth telling a person who looks elsewhere: an agent is done, or `waits` for an answer |
| `stream` | `sessionId, deltas` | Parts of the answer: `text`, `thinking`, `toolStart`, `toolInput`, or `reset` (drop what came) |
| `entry` | `sessionId, entry` | An entry was stored. It replaces what streamed |
| `toolStart` | `sessionId, callId, tool, about` | A tool runs, on what `about` says: a command, a file |
| `toolOutput` | `sessionId, callId, text` | It printed something |
| `toolDetails` | `sessionId, callId, details` | Known before it ends, such as a subagent's session |
| `queue` | `sessionId, queue` | Messages waiting |
| `compaction` | `sessionId, running` | A summary is being written |
| `session` | `session` | A session is new or changed |
| `sessionDeleted` | `sessionId` | |
| `spaces` | `spaces` | |
| `thing` | `thing` | A thing is new or changed |
| `thingDeleted` | `id, place` | |
| `setting` | `key, value` | |
| `terminal` | `sessionId, id, data` | Output in base64; null once it ended |
| `terminals` | `sessionId` | One was opened |
| `providers` | | A sign-in changed: ask `providers.list` |
| `login` | `attempt, done, error?` | A sign-in ended |
| `reloaded` | | Plugins were loaded again |
| `pluginTypes` | | The type checker said what it found of the plugins of one's own, after they loaded: `plugins.list` has it as `types` |
| `notice` | `level, text` | Something to tell the person |
| `question` | `id, question` | A plugin asks: answer with `question.answer` |
| `answered` | `id` | It was answered |
| `openSession` | `sessionId` | Shows a session |
| `apps.open` | `sessionId, panel, value` | An app or the agent asks to show a thing or a panel beside the conversation |
| `apps.runWidget` | `id, sessionId, thingId, code` | Run code in the widget's open frame; answer with `apps.widgetResult` |

An entry is `{ id, parentId, createdAt, kind }` with `message`, or `summary` and `tokensBefore` (`compaction`), or
`name` and `data` (`custom`, made with `session.append`). A message is one of:

```ts
{ role: "user", content, from? }
{ role: "assistant", content, provider, model, usage, stop: "end" | "tools" | "length" | "aborted" | "error", error? }
{ role: "toolResult", callId, name, content, isError, details? }
```

`from` is set when the message is not the person's: `{ kind: "agent", via: "session" | "subagent", session, title }`
or `{ kind: "app", app, name, data? }`. The model reads it as tags around the words — `<agent-message …>` or
`<sender kind="app" …/>` and `<app-data>` — made when the request is, so nothing written in the words passes for it.
`Runs.prompt(session, content, { from })` sends one.

`content` is a list of `{ type: "text", text }`, `{ type: "thinking", text }`, `{ type: "image", mime, data }` and
`{ type: "toolCall", id, name, arguments }`.
