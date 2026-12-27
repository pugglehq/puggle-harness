# MCP servers

`~/.config/puggle/mcp.json`, and `.puggle/mcp.json` in a trusted folder:

```json
{
	"mcpServers": {
		"github": { "command": "npx", "args": ["-y", "@modelcontextprotocol/server-github"], "env": { "GITHUB_TOKEN": "…" } },
		"docs": { "url": "https://example.com/mcp", "headers": { "Authorization": "Bearer …" } },
		"old": { "command": "x", "disabled": true }
	}
}
```

- A server starts with the first message that may use it, and once per folder.
- The agent sees its tools as `server_tool`.
- A server that fails is left out and you are told why. Settings › MCP servers shows each one; `⇧⌘R` tries again.
- A server over HTTP that wants a sign-in has a Sign in button there. It opens your browser; the sign-in is kept in the
  system's keychain and renewed by itself. The server must let apps register by themselves (dynamic registration). For
  one that does not, put a token under `headers`.
- Tools are supported; resources, prompts and sampling are not.
- Programs of `mcp.json` run on this device, also in a session on an SSH host.
