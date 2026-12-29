# Getting started

1. **Sign in to a model.** The first screen lists the providers; see [Models and sign-ins](models.md).
2. **Choose a folder.** The button under the message field: a new empty folder, one of yours, or one on an
   [SSH host](machines.md).
3. **Say what you want** and press Enter.

The agent reads, writes and runs commands in that folder **without asking**. If you want to be asked, install the
[permission gate](../examples/permission-gate/index.ts); read [Security](security.md) for what it can and
cannot do.

## The window

- **Sessions** are the rows, under their computer and folder. The tile has its provider's sign. Three dots: it works. A
  dot: it has an answer you have not seen, or needs you. Layers: it has subagents. Right-click for more. The cross
  archives a session: it comes back from Settings › Data.
- **The eye** sorts them by who needs you, who works and who is done. Its own dot says there is news.
- **Without the sidebar** (`⌘S`) the folder's sessions are tabs at the top.
- **Spaces** keep sessions apart, such as work and home. They are in the menu at the bottom left. A space can have a
  folder for its new sessions.
- **Panes.** Up to four sessions side by side: `⌘`-click a session, or drag it onto a pane's left or right half. Drag a
  pane's title to move it, and the gap between two to resize them.
- **Panels** beside the conversation show changes, files, terminals and documents, and what your plugins add. Two fit one
  above the other; drag the gap between them.
- **Apps** that plugins add are rows above your sessions.
- Settings › Appearance has light and dark, the text size and the themes of your plugins.

## The message field

| | |
|---|---|
| `Enter` | Sends. While the agent works, your message reaches it at its next step |
| `Shift+Enter` | A new line |
| `Esc` | Stops the agent. Messages still waiting go back into the field |
| `@` | A file of the folder, another session, or a model |
| `/` | A command, a prompt template or a skill |
| Paste or drop | An image |

The ring shows how full the model's context is. A press opens it: the tokens used, what this session cost, what the
month cost on the conversation's provider — with the limits of its plan when it tells them, such as Claude Code's
5 hours and week or OpenCode Go's 5 hours, week and month — and what it cost on all of them.

## Quitting while agents work

The windows close at once and the agents finish in the background; then the app ends by itself. You get a notification
when one is done or asks you something. Opening the app meanwhile brings it back as it was. To end an agent, stop it
before you quit. Shutting the computer down ends everything.

## Keys

On Windows and Linux `⌘` is Ctrl and `⌥` is Alt.

| Key | |
|---|---|
| `⌘K` | Search sessions, messages and commands |
| `⌘F` | Find in the conversation, also in what is folded away. `Enter` goes to older matches, `⇧Enter` to newer |
| `⌘T` | New session |
| `⌘W` | Archive |
| `⌘D` | Pin |
| `⇧⌘N` | New session beside |
| `⇧⌘W` | Close the pane |
| `⌥⌘←` `⌥⌘→` | Previous and next pane |
| `⌘S` | Sidebar |
| `⌘J` | Panels |
| `⇧⌘G` `⇧⌘E` `⇧⌘J` `⇧⌘D` | Changes, files, terminal, documents |
| `⌘,` | Settings |
| `⇧⌘O` | New window |
| `⇧⌘R` | Reload plugins and configuration |
| `⌃1` to `⌃9` | Spaces (`Alt` on Windows and Linux) |
