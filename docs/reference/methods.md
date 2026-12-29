# Methods

Call these with `host.call(method, params)` in the engine and `call(method, params)` in the window. `?` marks a
parameter you may leave out. A failure is an error with a sentence for the person. Each is served by the plugin of its
feature: serve one of the same name and it is yours.

| Method | Parameters | |
|---|---|---|
| `app.state` |  | What a window needs at its start: spaces, sessions, running agents, the window's settings |
| `app.log` | `text, level?` | Writes a line of the window's into `engine.log`, marked `[page:…]`. The window sends its warnings, errors and crashes, a few a second at most |
| `usage.month` | `since?` | What the answers cost since a moment — the month so far — on every provider, at the models' listed prices: `{ since, cost, answers, input, output, cacheRead, cacheWrite, providers }` |
| `usage.report` | `provider?, refresh?` | This month on every provider, and the limits `provider` — a conversation's — says it has (`UsageSources`): `{ since, at, cost, answers, input, output, cacheRead, cacheWrite, providers: [{ provider, name, cost, answers, input, output, cacheRead, cacheWrite, limits?, limitsError? }] }`. `limits` is `{ at, limits }`, or null while nothing is known |
| `app.search` | `text` | Messages with these words, best first. The last word may be a beginning |
| `app.keys` |  | `keybindings.json` |
| `app.backup` | `path` | Writes a copy of the database to a new file |
| `app.backups` |  | Copies the app made: `[{ path, createdAt }]`, newest first |
| `app.restore` | `path` | Checks a copy and puts it in place at the next start |
| `backup.now` |  | Makes today's copy, unless there is one |
| `settings.get` | `key` | A setting, or null |
| `settings.set` | `key, value` | Changes a setting; null removes it |
| `plugins.list` |  | Every plugin: where it is, whether it is on, its error |
| `plugins.reload` |  | Loads new and changed plugins. Answers the list |
| `plugins.install` | `source` | Installs from a git address or `npm:package` |
| `plugins.update` | `name` | Gets an installed one again from where it came |
| `plugins.remove` | `name` | Deletes an installed one |
| `plugins.switch` | `name, on` | Turns one on or off |
| `plugins.new` | `name, title?` | Writes a starter into your plugins folder |
| `commands.list` |  | Commands of the engine's plugins |
| `commands.run` | `id, args?, session?` | Runs one |
| `question.answer` | `id, answer` | Answers a plugin's question |
| `providers.list` |  | Providers, their models and `signedIn`: how, or null. Never a key |
| `login.methods` |  | The ways to sign in |
| `login.start` | `provider, method, key?` | Signs in: `{ done }`, or `{ attempt, url?, code? }` and later a `login` event |
| `login.cancel` |  | Gives up the sign-in under way |
| `login.signOut` | `provider` | Forgets a sign-in on this device |
| `claude.status` |  | `{ installed, version, signedIn, plan }` of Claude Code |
| `spaces.save` | `id, name, color, icon, folder, position` | Changes a space; an empty `id` makes one |
| `spaces.delete` | `id` | Deletes a space with its sessions |
| `session.create` | `spaceId, provider, model, thinking?, folder?, machine?, title?` | Makes a session. Without `folder`, in a new empty one |
| `session.open` | `sessionId` | The session, the end of its branch as `entries`, whether there is `more`, its queue and things. Marks it read |
| `session.earlier` | `sessionId, before, all?` | The entries before one: `{ entries, more }` |
| `session.cost` | `sessionId, before?` | What the answers before an entry cost, in dollars |
| `session.update` | `sessionId, title?, spaceId?, folder?, provider?, model?, thinking?, pinned?, archived?, unread?` | Changes the fields given |
| `session.delete` | `sessionId` | Deletes a session, its subagents and things |
| `session.archived` |  | Archived sessions |
| `session.prompt` | `sessionId, text, images?, mentions?` | A message to the agent: starts it, or waits for its next step. `images`: `[{ mime, data }]` in base64. `mentions`: `[{ kind, id }]` |
| `session.running` |  | The sessions whose agents work: their ids |
| `session.stop` | `sessionId` | Stops the agent. One that does not hear loses its process |
| `session.unqueue` | `sessionId, id` | Takes back a waiting message |
| `session.compact` | `sessionId, instructions?, all?` | Summarizes the older messages; with `all`, every message |
| `session.rewind` | `sessionId, entryId` | Makes an entry the end of the branch; null empties it. Answers its end: `{ entries, more }` |
| `session.fork` | `sessionId, entryId?` | A copy of the session, up to an entry |
| `session.append` | `sessionId, name, data` | Puts an entry of a plugin's own into the conversation. No model gets it |
| `apps.send` | `sessionId, app, text?, data?, images?, requestId?` | An app sends a message into the conversation: the person reads it as the app's, and the agent reads a `<sender kind="app" …/>` block, the words and its `<app-data>`. Only an app's message starts so: the tags in anyone's words are taken apart. An app sends 4 messages in 30 seconds into a session at most. `app`: `{ id, name? }`, `images`: `[{ mime, data }]`. With `requestId`, a retried send is placed once. Answers `{ ok, queued, duplicate }` |
| `apps.open` | `sessionId?, panel?, value?` | Shows a thing or a panel beside the conversation: the panel `things` with the thing's id by default |
| `apps.runWidget` | `sessionId?, thingId, code` | Runs code in a widget a person has open in the window, with its `pi`: `{ ok, value?, error? }`. With `sessionId`, only a widget that session sees: its own, its space's or a global one |
| `apps.widgetResult` | `id, ok, value?, error?` | The window's answer to a widget run |
| `session.resources` | `sessionId` | The skills and prompt templates its agent has |
| `folder.trust` | `folder, trusted` | Allows a folder's own plugins, skills, prompts and MCP servers |
| `things.kinds` |  | Kinds of things |
| `things.list` | `place?, kind?` | Things of a place: `global`, `space:<id>` or `session:<id>` |
| `things.read` | `id` | One thing |
| `things.inEffect` | `sessionId, kind` | What counts in a session, nearest first |
| `things.make` | `kind, place, title, data?` | Makes one |
| `things.write` | `id, data?, title?, disabled?, version?` | Changes one. Refused when `version` is not the newest |
| `things.delete` | `id` | Deletes one with its versions |
| `things.versions` | `id` | Its versions, newest first |
| `things.restore` | `id, version` | Makes an old version the newest |
| `widget.page` | `id` | A widget's HTML |
| `mentions.find` | `text, sessionId?` | What `@` suggests |
| `files.list` | `sessionId, path` | A folder's entries: `[{ name, dir }]` |
| `files.read` | `sessionId, path` | `{ path, text }`, or `{ path, base64 }` for a binary file |
| `files.write` | `sessionId, path, text` | Writes a whole file |
| `files.find` | `sessionId, text` | Files whose path matches, best first |
| `vcs.changes` | `sessionId` | Branch, changed files, the diff against the last commit, and recent commits |
| `vcs.commit` | `sessionId, vcs?, id` | A commit's diff |
| `terminal.open` | `sessionId, rows, cols` | Opens a terminal, which runs on when the app is closed. Answers its id |
| `terminal.list` | `sessionId` | A session's terminals |
| `terminal.write` | `id, text` | Types into one |
| `terminal.resize` | `id, rows, cols` | Changes its size |
| `terminal.scrollback` | `id` | The end of its output, in base64 |
| `terminal.close` | `id` | Ends it |
| `terminal.closeAll` |  | Ends every terminal |
| `machine.types` |  | Kinds of machines beside this device |
| `machine.check` | `machine` | Connects to one, such as `ssh:box`: `{ home, system }` |
| `forward.open` | `host, port` | Forwards a port of an SSH host: `{ id, url }` |
| `forward.list` |  | Open forwards |
| `forward.close` | `id` | Closes one |
| `mcp.list` | `sessionId?` | MCP servers with their tools' count, or their problem. Starts them |
| `mcp.login` | `url` | Signs in to one: `{ attempt, url }`, then a `login` event |
| `mcp.signOut` | `url` | Forgets that sign-in |
| `mcp.reset` |  | Ends all servers: the next use starts them again |
