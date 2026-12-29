# Extending

Choose the smallest thing that does it:

| You want to | Use | Where |
|---|---|---|
| Tell agents how to work | Instructions | [Prompts](prompts.md) |
| Reuse a text | A prompt template | [Prompts](prompts.md#prompt-templates) |
| Teach a procedure, read only when needed | A skill | [Prompts](prompts.md#skills) |
| Connect an existing tool server | `mcp.json` | [MCP](mcp.md) |
| Add a model or an endpoint | `models.json` | [Models](models.md#your-own-provider-modelsjson) |
| Add a tool, a command, a rule | A plugin's `index.ts` | [Plugins](plugins.md) |
| Add or replace a part of the window | A plugin's `page.tsx` | [Interface](interface.md) |
| Make a part look like the app's own | Its classes and parts | [Style](style.md) |
| Change how a built-in feature works | Your own copy of its plugin | [Below](#change-a-built-in-feature) |

Personal files are in `~/.config/puggle/`, a project's in its `.puggle/` folder. Those load once you trust the folder:

```text
~/.config/puggle/          <project>/.puggle/
  AGENTS.md                   (AGENTS.md is at the project's root)
  plugins/                    plugins/
  skills/                     skills/
  prompts/                    prompts/
  mcp.json                    mcp.json
  models.json
  keybindings.json
```

After a change press `⇧⌘R`; an agent uses its `plugins` tool with `reload`. Project plugins load for folders that are the
folder of a space; skills, prompts and MCP servers for any trusted folder.

## Ask the agent

It knows where these docs are. "Make a plugin that shows my open pull requests in a panel" is enough.

## Start one

Settings › Plugins › New plugin writes a small one that works. By hand, `plugins/hello/index.ts`:

```ts
import { definePlugin } from "puggle";

export default definePlugin((host) => {
	host.command("hello", { title: "Say hello", run: () => host.notify("Hello") });
});
```

Press `⇧⌘R`, then `⌘K` and "hello".

## Change a built-in feature

Each feature is a folder in the app: Settings › Plugins, the folder button. Three ways, from small to large:

1. **Contribute under its name.** A tool, method, provider or kind of yours with a built-in's id takes its place. Turn
   your plugin off and the built-in is back.
2. **Replace a service or a part.** [`host.provide`](plugins.md#services) swaps how something works for everyone;
   [`page.replace`](interface.md#parts) swaps what it looks like.
3. **Copy the whole plugin.** Put a copy of its folder in `~/.config/puggle/plugins/`, without its `dist`, and change
   it. A plugin of a built-in's name is loaded instead of it. Your copy does not get the app's later fixes: prefer 1
   and 2.

If a plugin breaks the app, it offers to start "Without my plugins".
