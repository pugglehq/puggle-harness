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
| `notice` | `level, text` | Something to tell the person |
| `question` | `id, question` | A plugin asks: answer with `question.answer` |
| `answered` | `id` | It was answered |
| `openSession` | `sessionId` | Shows a session |

An entry is `{ id, parentId, createdAt, kind }` with `message`, or `summary` and `tokensBefore` (`compaction`), or
`name` and `data` (`custom`, made with `session.append`). A message is one of:

```ts
{ role: "user", content }
{ role: "assistant", content, provider, model, usage, stop: "end" | "tools" | "length" | "aborted" | "error", error? }
{ role: "toolResult", callId, name, content, isError, details? }
```

`content` is a list of `{ type: "text", text }`, `{ type: "thinking", text }`, `{ type: "image", mime, data }` and
`{ type: "toolCall", id, name, arguments }`.
