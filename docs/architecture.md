# Architecture

```text
┌ the window (Rust, Tauri) ──────────────┐      ┌ the engine (TypeScript on Bun) ─────────────┐
│ window, menu, dialogs, notifications   │ JSON │ kernel: registries, services, hooks, SQLite │
│ ┌ the page (React) ──────────────────┐ │lines │ plugins/*/index.ts                          │──▶ models, claude,
│ │ registries, state, kit             │◀┼──────┼▶ agent · models · auth · machines · tools    │    MCP servers, ssh,
│ │ plugins/*/page.tsx                 │ │      │  files · git · things · prompt · mcp · …    │    shells
│ │ your page.tsx                      │ │      │  your index.ts                              │
│ └────────────────────────────────────┘ │      └─────────────────────────────────────────────┘
└────────────────────────────────────────┘
```

| Folder | |
|---|---|
| `app/` | The window, for three systems. It carries text between page and engine without reading it |
| `engine/` | `kernel.ts` loads plugins, `store.ts` is the database, `api.ts` is what plugins import, `main.ts` the process |
| `page/` | The base of the window: `registry.ts`, `store.ts`, `kit.tsx`, `api.tsx`. It draws nothing itself |
| `helper/` | The program for SSH hosts, in Rust. Compiled ones are in `plugins/machines/helper/` |
| `plugins/` | Every feature. `agent` is the loop, `shell` the window's frame, `conversation` the transcript |

## Processes

| Process | Runs | Ends |
|---|---|---|
| `Puggle` | The window | When you quit and no agent works any more: `app/src/quit.rs` |
| the engine | `engine/main.ts`: the kernel, all plugins, the window's calls | With the window |
| a session | The same file with `PUGGLE_SESSION`: all plugins, that session's agent | After ten idle minutes, or when it hangs and is told to stop |
| the terminals' keeper | `plugins/terminals/daemon.ts`: shells and their last megabyte | Five seconds after its last terminal |
| the helper on an SSH host | `helper/`: files and commands there | With the connection |

The main process compiles plugins; a session's loads what it made, so both run the same code. They talk over Bun's own
channel (`engine/workers.ts`) and share the database, which takes writers one at a time.

## The systems

The page and the engine are the same everywhere. What differs:

| | macOS | Windows | Linux |
|---|---|---|---|
| The page runs in | WebKit | WebView2 | WebKitGTK |
| The window's buttons | The system's | The page's | The page's |
| Commands run in | bash | The bash of Git | bash |
| Terminals | Bun's | ConPTY, by `app/src/pty.rs` | Bun's |
| The way to the terminals' keeper | A socket | A named pipe and a key | A socket |
| Sign-ins | Keychain | Credential Manager | Secret Service |

## Rules worth knowing

- **The kernel knows no agent and no model.** Its own methods are `plugins.list` and `plugins.reload`.
- **A plugin is one file when it runs.** The engine bundles `index.ts` and `page.tsx` with Bun, which takes a few
  milliseconds, names the results by their content and imports those. `puggle`, `puggle/page` and React are the app's
  own copies, so everyone shares one.
- **Contributions stack.** Registries keep every contribution of an id and use the top one, so taking a plugin away
  brings back what it covered.
- **Every call gets a result.** Results are stored as they come; `agent/context.ts` gives a call that lost its result to
  a crash a stand-in, since providers refuse one without.
- **A message is never lost.** Between a run's last look at its queue and its end there is no `await`, so a message is
  queued to the run or starts a new one.
- **Events come in bundles** of 16 ms, whatever a model's speed, and a session that streams draws its last block alone.
- **Only the page reaches the engine.** Each command needs a key that is in `index.html` alone, so a widget's frame has none.
- **The page holds no truth.** A window opened later, or loaded again, asks for everything.
- **Migrations are append-only**: add to `MIGRATIONS` in `store.ts`, never change one.
