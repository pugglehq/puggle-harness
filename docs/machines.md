# Machines

An agent can work on any host your `ssh` reaches **without asking for a password**: set up a key and, if you like, an
alias in `~/.ssh/config`.

1. Settings › Machines: enter the alias or `user@host`, then Add. The app connects once to check.
2. On a new session, open the folder button, pick the host and enter a folder.

The agent's files, commands and terminals, and the Files and Changes panels, then work there. The host needs `bash`,
and `git` for changes. 

## The helper

The first connection puts a program of half a megabyte into the host's `~/.cache/puggle/` and starts it over `ssh`. A
file then costs one trip and no new shell, and **stopping an agent ends its command on the host too**. It opens no port,
has the rights of your user there, and ends with the connection, with every command it still ran.

It is there for Linux and macOS, on Intel and ARM. Elsewhere, or with Settings › Machines › Fast connections off, plain
`ssh` commands do the same, except that a stopped command may run on there. To remove it, delete that folder. Its source
is in [`helper/`](../helper/src/main.rs).

A plugin can add other kinds of machines: [docker](../examples/docker/index.ts) is an example.

Not on a host: Claude Code sessions, project skills, plugins and MCP servers, which stay on this device.

## Port forwards

Beside a machine, enter a port and press Forward. A program on that port of the host opens at an address of this device
until you close it or quit. Only this device can reach it.
