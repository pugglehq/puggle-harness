<div align="center">
<img src="app/icon/128x128@2x.png" width="112" alt="">

# Puggle Harness

**A fast desktop app for coding agents, made to be taken apart.**

macOS · Windows · Linux
</div>

<picture>
<source media="(prefers-color-scheme: dark)" srcset="docs/images/dark.png">
<img src="docs/images/light.png" alt="A session in Puggle: the agent wrote a file, and its answer is below the change">
</picture>

Puggle runs a coding agent in your folders, with the models you already pay for. Every feature is a plugin, and your own
plugins can add to, change or replace any of them while the app runs.

- **Fast.** The window opens in about a third of a second, and a session in under 0.1 s, however long it is.
- **Yours.** Sessions are in one SQLite file on your device. Credentials are in the system's keychain.
- **Hackable.** Plugins are TypeScript and React, with no build step. The agent can read the docs and write them for you.

## Features

- **Your models.** Claude through your own Claude Code, a ChatGPT plan, OpenCode Go, an Anthropic key, or any endpoint you
  add, local ones too.
- **Many sessions at once**, side by side, with subagents, branches, compaction and a queue for messages.
- **Beside the conversation:** changes, files, terminals, and documents and boards you edit with the agent.
- **Apps that talk to the agent.** Boards, documents and widgets send into the conversation, and the agent opens them
  and runs code in a widget you have open.
- **SSH hosts.** The agent works on another computer, and its ports can be forwarded to yours.
- **MCP servers, skills, prompt templates and `AGENTS.md`.**

> [!WARNING]
> Agents run commands and change files **without asking**, with your rights. Keep your work in git, and read
> [Security](docs/security.md) first. The [permission gate](examples/permission-gate/index.ts) makes them ask.

## Install

There are no downloads yet, so build it. You need [Bun](https://bun.sh) 1.5, [Rust](https://rustup.rs) and
[what Tauri needs](https://tauri.app/start/prerequisites/) on your system.

```bash
git clone https://github.com/pugglehq/puggle-harness.git
cd puggle-harness
bun install
bun run app
```

The app, or its installer, is then in `build/window/release/bundle`. It needs neither Bun nor Rust to run. On Windows,
agents run commands in the bash of [Git](https://git-scm.com/download/win).

| System | State |
|---|---|
| macOS 14 and later | Where it is developed |
| Linux | Builds as `.deb` and `.rpm` |
| Windows | Builds, and its engine and terminals are tested. The window needs people to try it |

Then follow [Getting started](docs/getting-started.md).

## Write a plugin

Put this in `~/.config/puggle/plugins/weather/index.ts` and press `⇧⌘R`. The agent has a new tool:

```ts
import { definePlugin } from "puggle";

export default definePlugin((host) => {
	host.tool<{ city: string }>({
		name: "weather",
		description: "The weather in a city now",
		parameters: { type: "object", properties: { city: { type: "string" } }, required: ["city"] },
		run: async ({ city }) => (await fetch(`https://wttr.in/${encodeURIComponent(city)}?format=3`)).text(),
	});
});
```

A plugin can also add panels, themes, commands, model providers and whole apps. [Extending](docs/extending.md) shows which
part to change for what you want, and [`examples/`](examples) has some to copy.

## Documentation

| Use it | Extend it | Understand it |
|---|---|---|
| [Getting started](docs/getting-started.md) | [Extending](docs/extending.md) | [Architecture](docs/architecture.md) |
| [Models and sign-ins](docs/models.md) | [Plugins](docs/plugins.md) | [Security](docs/security.md) |
| [Sessions](docs/sessions.md) | [Interface](docs/interface.md) | [Development](docs/development.md) |
| [Machines](docs/machines.md) | [Recipes](docs/recipes.md) | [Methods](docs/reference/methods.md) |
| [MCP servers](docs/mcp.md) | [Skills, prompts, instructions](docs/prompts.md) | [Events](docs/reference/events.md) |
| [Configuration](docs/configuration.md) | [Style](docs/style.md) | [Roadmap](docs/roadmap.md) |

## Contribute

Issues and pull requests are welcome. For a large change, open an issue first.

```bash
bun run dev      # the app from the sources, with its own data; plugins reload as you save
bun run check    # types
bun run lint     # format and rules (Biome)
bun test
```

[Development](docs/development.md) has the rest.

## Built with

[Tauri](https://tauri.app) for the window, [Bun](https://bun.sh) for the engine, [React](https://react.dev),
[Ghostty](https://ghostty.org) for the terminal and [QuickJS](https://bellard.org/quickjs/) for code mode, both in
WebAssembly.

## License

[MIT](LICENSE)

Puggle is an independent project. It is not affiliated with Anthropic, OpenAI or the other providers it works with.
