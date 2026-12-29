# Models and sign-ins

Settings › Models has a card per provider. Several can be signed in at once, and a session may change model at any
time. Keys and sign-ins are in the system's keychain, never in the app's files.

| Provider | Sign in with |
|---|---|
| **Claude Code** | The Claude Code program on this device, signed in to your Claude plan |
| **ChatGPT** | Your ChatGPT plan, in the browser or with a code |
| **OpenCode Go** | A key from opencode.ai, or `OPENCODE_API_KEY` |
| **Fireworks Nexus** | A key from nexus.fireworks.ai, or `FIREWORKS_API_KEY` |
| **Anthropic API** | A key from the Claude Console, or `ANTHROPIC_API_KEY` |

A variable counts only when nothing is signed in, and only if the app was started from a shell that has it.

## Claude Code

Anthropic does not let other apps offer the Claude.ai sign-in or send requests with a plan's credentials
([its rules](https://code.claude.com/docs/en/legal-and-compliance)). So this app does neither. It runs **your own,
unmodified `claude`**, which you sign in to yourself:

1. [Install Claude Code](https://code.claude.com/docs/en/setup).
2. Run `claude auth login`.
3. Press Connect on the card.

Claude Code brings its own agent loop. In its sessions:

- its own tools, `CLAUDE.md`, skills, MCP servers and compaction apply, not this app's;
- it also gets this app's `things`, `terminal`, `subagent`, `sessions`, `history`, `docs` and `plugins` tools and those
  of your plugins, over a private MCP server that lives as long as the answer. `tool_call` and `tool_result` hooks run for
  these, not for Claude Code's own tools;
- the hooks `context`, `system_prompt` and `before_request` do not run;
- it works on this device only, not on SSH hosts;
- it runs with `--dangerously-skip-permissions`, as every agent here works without asking.

With an **Anthropic API** key, Claude runs in this app's own loop, with everything.

If you distribute an app that runs Claude Code, read Anthropic's conditions first.

## Fireworks Nexus

A [Nexus](https://nexus.fireworks.ai) key (`fw_…`) gives **Nexus Auto**, which picks a model for each request, and the
open models Fireworks serves, under their full IDs. Requests carry the app's own name, and a key is for its owner only:
[Fireworks' terms](https://fireworks.ai/terms-of-service) do not allow sharing a plan. Fireworks publishes no API for a
plan's usage, so the meter shows the session's cost at Fireworks' listed prices (none for Nexus Auto), and the plan's
own usage stays on [nexus.fireworks.ai](https://nexus.fireworks.ai/home).

## Your own provider: models.json

`~/.config/puggle/models.json` adds providers and changes the shipped ones. Press `⇧⌘R` after a change.

```json
{
	"providers": {
		"ollama": {
			"name": "Ollama",
			"baseUrl": "http://localhost:11434/v1",
			"api": "openai-completions",
			"models": [{ "id": "qwen3-coder:30b", "contextWindow": 65536, "maxOutput": 8192 }]
		},
		"gateway": {
			"baseUrl": "https://llm.example.com",
			"api": "anthropic-messages",
			"apiKey": "!op read op://work/gateway/key",
			"headers": { "x-team": "tools" },
			"models": [{ "id": "claude-opus-5-5", "reasoning": true, "adaptive": true, "images": true }]
		},
		"anthropic": { "modelOverrides": { "claude-opus-5-5": { "contextWindow": 400000 } } }
	}
}
```

- `api`: `anthropic-messages`, `openai-completions`, `openai-responses`, `google-generative-ai`, or one a plugin adds.
- `apiKey` and header values: the value itself, `$NAME` for a variable, or `!command` for what a command prints. They
  are read again for each request.
- A model's fields: `id`, `name`, `api`, `baseUrl`, `reasoning`, `adaptive` (Claude models that take an effort rather
  than a token budget), `images`, `contextWindow` (128000), `maxOutput` (16384), `efforts`, `echoReasoning` (servers
  that want `reasoning_content` back) and `cost` per million tokens (`input`, `output`, `cacheRead`, `cacheWrite`).

### Pictures

A provider with `imageModels` gives agents the `generate_image` tool, which saves a picture in the folder. It calls
`<baseUrl>/images/generations`, as OpenAI's API and many others have it:

```json
{ "providers": { "openai": { "baseUrl": "https://api.openai.com/v1", "apiKey": "$OPENAI_API_KEY", "imageModels": ["<a picture model>"] } } }
```

## Prompt cache

Settings › Models, at the bottom. Both are off at first, since both can cost money:

- **One-hour cache** asks Anthropic's API and OpenAI's own for their longer cache.
- **Keep cache warm** sends Anthropic-style models the last request again every 4½ minutes, asking for one token,
  for up to half an hour. It is skipped with the first option on, and for models with a fixed thinking budget.

## From a plugin

`host.provider(id, config)` takes the same fields. A plugin can also add a [wire format, a way to sign in or an agent of
another kind](recipes.md).

The shipped list comes from [models.dev](https://models.dev): `bun run catalog` updates it.
