# Configuration

`puggle` in these paths is `slug`, and `dev.puggle.harness` is `identifier`, both from
[`app.config.json`](../app.config.json).

- Your files: `~/.config/puggle/` (or `$XDG_CONFIG_HOME/puggle/`)
- Data: `~/Library/Application Support/dev.puggle.harness/`; on Windows in `%APPDATA%`, on Linux in
  `~/.local/share` (or `$XDG_DATA_HOME`)

## Your files

| | |
|---|---|
| `AGENTS.md`, `skills/`, `prompts/` | [Prompts](prompts.md) |
| `plugins/` | [Plugins](plugins.md) |
| `models.json` | [Models](models.md#your-own-provider-modelsjson) |
| `mcp.json` | [MCP servers](mcp.md) |
| `keybindings.json` | [Keys](#keys) |

The app reads these. It writes only in `plugins/`, for plugins you install or start there. `⇧⌘R` reads them again.

## Keys

`keybindings.json` gives commands other keys; `null` takes them away. Point at a command in Settings › Shortcuts for its
id. `mod` is `⌘`, or Ctrl on Windows and Linux.

```json
{ "new": "mod+n", "archive": null, "clock": "mod+shift+k" }
```

## Data

- `data.db`: everything, in SQLite. Settings › Data saves a copy while the app runs, and restores one.
- `backups/`: a copy for each of the last seven days the app was used, and what a restore replaced.
- `scratch/`: the empty folders made for sessions without a folder. They are never deleted for you.
- `engine.log`: what the engine and plugins printed since the last start.
- `build/`: plugins as they run, made again when missing.

## Settings

Most are in the Settings window. `disabledTools`, names of tools no agent gets, has no control: set it from a plugin with
`host.call("settings.set", { key: "disabledTools", value: ["terminal"] })`.

## Variables

For starting the app from a terminal: `Puggle Harness.app/Contents/MacOS/puggle`, or `puggle` on Linux.

| | |
|---|---|
| `PUGGLE_HOME` | Keeps config and data in this one folder |
| `PUGGLE_VAULT=file` | Keeps sign-ins in `auth.json` in the data folder, readable by you alone, instead of the keychain |
| `PUGGLE_BASH` | Windows: the bash that runs commands, if not the one of Git |
| `PUGGLE_CLAUDE` | The Claude Code program to run |
| `PUGGLE_SAFE=1` | Leaves your plugins out |
| `PUGGLE_IDLE` | Milliseconds an idle session keeps its process (600000) |
| `PUGGLE_WATCH=1` | Reloads plugins as you save them |
| `PUGGLE_INSPECT=1` | Lets Safari's Web Inspector look into the window |
| `PUGGLE_TRACE=1` | Prints how long the start takes |
| `OPENCODE_API_KEY`, `FIREWORKS_API_KEY`, `ANTHROPIC_API_KEY` | Keys used when nothing is signed in |
