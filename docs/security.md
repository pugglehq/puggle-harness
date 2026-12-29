# Security

**An agent has your rights.** It runs commands and changes files without asking, and can leave its folder. Keep work in
git, and use a container, a virtual machine or an [SSH host](machines.md) for what you do not trust.

**So has a plugin**, in the engine and in the window. Read one before you install it.

What the app does protect:

- **Sign-ins** are in the system's keychain. The window and the logs never carry them. A plugin can read them, and a
  program with your rights may ask the keychain; macOS then asks you.
- **A folder's own code** (`.puggle/`: plugins, MCP servers, skills) waits until you trust the folder.
- **Text from models** is shown as text: HTML in it does not run.
- **The window** loads scripts from the app and its plugins alone and has no network of its own.
- **The helper on an SSH host** talks over your `ssh` connection alone and has your user's rights there, no more.
- **The terminals' keeper** listens on a socket only you can open.
- **Widgets** run on an origin of their own, without the network, the engine or your files. A widget can send text into its session's conversation (`pi.send`, a few messages a minute at most), and the agent may run code in a widget of its session you have open, as a script of the page's own: the frame has no `eval`, and neither gives the page the app's or the engine's own reach.
- **Scripts of code mode** run in QuickJS in WebAssembly and reach the world through tools alone, each call under the
  same rules as any other.
- **MCP sign-ins** go over https only, are kept per address, and use PKCE.
- **The callback of a sign-in** listens on this device only and accepts only the answer to that sign-in.

What it does not:

- **The permission gate** example matches command text. It catches accidents, not an agent set on getting around it.
- **Prompt injection.** A page, file or issue the agent reads can try to give it orders.
- Sessions in `data.db` are not encrypted, and hold whatever tools printed.

Claude Code sessions: the app never reads Claude Code's credentials. See [Models](models.md#claude-code).
