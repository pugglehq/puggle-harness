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

## Changes

The panel shows what differs from the last commit, or any recent commit. Click a line's number to comment; "Send" gives
all comments to the agent at once.
