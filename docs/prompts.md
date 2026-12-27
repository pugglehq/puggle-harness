# Skills, prompts and instructions

## Instructions

In the app: Settings › Everywhere, or a space's name, then New › Instructions. In files:
`~/.config/puggle/AGENTS.md` reaches every agent. In a folder, the agent gets the `AGENTS.md` (or, without one,
`CLAUDE.md`) of each folder from the repository's root down to the session's. They load without trust: they are text,
but a stranger's repository can still try to mislead an agent with them.

## Skills

A skill is a Markdown file the agent reads when its description fits the task:
`skills/<name>/SKILL.md`, with any files it needs beside it, or `skills/<name>.md`.

```markdown
---
name: release
description: How to publish a release of this project
---
1. Run `npm test`.
2. …
```

Only names and descriptions are in the prompt, so many skills cost little. `/skill:release` gives one to the agent at
once.

## Prompt templates

`prompts/review.md` becomes `/review`. `$ARGUMENTS` in it is what you typed after the name.

```markdown
---
description: Review a branch
---
Review the changes of $ARGUMENTS. List bugs first, with file and line.
```

Each of these is read from `~/.config/puggle/` and, in a trusted folder, from its `.puggle/`. The project's wins when
two have one name.
