# Sessions

A session is one agent in one folder. It is a **tree** of entries: going back never deletes anything.

- **Edit a message** (the pencil under it) goes back to before it, with its text in the field. The old branch stays.
- **Duplicate up to here** (under an answer) makes another session with the conversation so far.
- **Queue.** A message sent while the agent works waits for its next step, then steers it.

## Compaction

When the context is nearly full, or the provider says it is, the older part is summarized by the session's own model
and the newest messages stay as they are. `/compact` does it now; `/compact keep the API names` adds an instruction.
`/handoff` summarizes everything and goes on with that alone.
The marker in the conversation opens the summary. The full history stays in the session.

## The agent's tools

| Tool | |
|---|---|
| `read` `write` `edit` `bash` | Files and commands in the folder |
| `things` | Documents, boards, widgets and whatever kinds plugins add |
| `run_script` | [Code mode](#code-mode): a script that calls the other tools |
| `terminal` | [Terminals](#terminals) you see too: dev servers, REPLs |
| `subagent` | A task for another agent, in the same folder. Several run in parallel, or in the background |
| `sessions` | Lists, reads and writes to your other sessions |
| `history` | Finds earlier messages of the session, also summarized ones |
| `handoff` | A fresh context with only what it writes down, when you ask for it |
| `generate_image` | A picture, with a [provider that has them](models.md#pictures) |
| `widget` | Runs code in a widget the person has open, and answers what it returned |
| `docs` | This documentation |
| `plugins` | Lists, starts and reloads plugins |

A plugin's tool of the same name replaces one. The setting `disabledTools` takes some away:
[Configuration](configuration.md#settings).

A subagent has its own session: open it from its call, watch it, or write to it. It cannot start subagents.
One in the background answers later, with a message to the agent that started it. Stopping that agent leaves it at work;
stop it in its own session. It goes on when you quit the app, as every agent does.

## Mentions

`@` also names another session or a model. The agent gets its id, so "ask @Fix the login what is left" and "have
@GLM 5.4 review this" work.

## Terminals

They run on when you quit the app, and are there again, with what they printed, when you open it. A terminal ends when
you close it, when its session is archived or deleted, and when the computer restarts.

## Code mode

With `run_script` the agent writes JavaScript that calls its tools: read forty files, keep three lines of each, answer
those. It saves requests and context. The script runs in QuickJS, in WebAssembly: it reaches files, commands and the
network through tools alone, and your plugins' `tool_call` rules see each call.

## Things

What agents and people make beside the conversation are things. Each keeps every version (press "Version 3"), and lives
in a **place**: a session, a space or Everywhere (Settings › Everywhere). Things of a space or of Everywhere reach the
sessions below: that is how to give **instructions** to all agents of a space. A switch turns one off without losing it.


- **Markdown**: a plan or report you can edit. Two writers never overwrite each other: a change to an old version is
  refused.
- **Board**: boxes, arrows, text and drawing, for you and the agent. Scroll to move, `⌘`-scroll to zoom, Backspace
  deletes the selected shape.
- **Widget**: a page the agent wrote. It runs in a sandbox of its own, without the network or access to the app.
  Its script can call `pi.send(text)` to send a message into the conversation.

## Apps

Anything beside the conversation that talks is an app: a **widget**, a **board**, a **document**, or a plugin of
yours. An app sends into the conversation with `apps.send` (`call("apps.send", …)` in the window,
`host.call("apps.send", …)` in the engine): `{ sessionId, app: { id, name }, text, data?, requestId? }`. The person
reads it as the app's message (a card with the app's name, its words, and a chip for the thing it names), and the
agent reads it as an input that starts with `<sender kind="app" app="…" name="…"/>`, the words after it, and its data
as JSON in an `<app-data>` block. Who sent it is kept beside the words, not in them, and the tags are made from it:
written in what you type or in an app's words, they are taken apart. A `requestId` makes a retried send go in once, and an app sends 4 messages in 30 seconds into
a session at most, so a page that sends in a loop cannot keep the agent running. The agent answers in the conversation
as usual.

From the apps that come with Puggle:

- On a **board**, *Ask the agent* sends the board's shapes and your note.
- In a **document**, *Ask the agent* sends your note and the text you selected.
- In a **widget**, `pi.send(text)` sends from the page itself; text or a JSON value goes to the `text`.
- With the **things** tool, the agent can `open` a thing beside the conversation (a board, a document, a widget),
  and its `widget` tool runs code in a widget the person has open — one of its session, its space, or a global one. The page gets it as its own `pi`, may return a
  value or a promise, and what it returns is the tool's answer.

`apps.open` is how an app or the agent shows a thing or a panel beside the conversation; the `apps` plugin turns
that event into the window's side panel.

## Changes

The panel shows what differs from the last commit, or any recent commit. Click a line's number to comment; "Send" gives
all comments to the agent at once.
