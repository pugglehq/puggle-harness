# Development

```bash
bun run dev       # the app from the sources, in build/home; plugins reload as you save them
bun run check     # types
bun run lint      # Biome: the format, and the rules that find bugs
bun run format    # writes the format: tabs, 140 columns
bun test          # engine, window (in WebKit, on macOS), SSH, examples and docs
bun run app       # the app, for the system you are on
```

After a change in `page/`, open a new window (`⇧⌘O`); after one in `engine/` or `app/`, start again.

The CI runs `bunx biome ci` beside the types and the tests: format before you push. Rules that would flag the
project's own ways — `any` at the plugins' edges, `!`, an assignment in an expression — are off in `biome.json`; an
exception to one that is on says why, in a `biome-ignore` comment beside it. Accessibility findings are warnings.

The tests run from anywhere, inside the app too: `tests/world.ts` drops the app's own variables, and the stand-in for
Claude Code runs with Bun.

`scripts/app.ts` writes `app/tauri.conf.json` from `app.config.json` and `package.json`: change those.

## Tests

- `tests/engine.test.ts`: a whole engine with a model server that answers from a script, a real MCP server and a stand-in
  for Claude Code. No account and no network.
- `tests/page.test.ts`: the real page in WebKit on a whole engine. Pictures are in `build/test/pictures`.
- `tests/speed.test.ts`: what must not grow slower with the length of a session.
- `tests/ssh.test.ts`: an `sshd` that runs on this device for the test alone.
- `tests/examples.test.ts`: the examples, the starter, and the code in these docs.
- `PUGGLE_SMOKE=<script.js>` runs a script in the real window.

## A method

Serve it in its plugin and add it to [the reference](reference/methods.md); a test fails while one is missing.

## Renaming the app

Change [`app.config.json`](../app.config.json) and build. `name` is what people see, `slug` names `~/.config/<slug>`
and a project's `.<slug>`, `identifier` names the data folder and the keychain entries. Changing the last two on an
installed app starts it empty: move the folders by hand.

## The helper for SSH hosts

`bun run helper` compiles it for four systems and needs Rust with their targets (`rustup target add
x86_64-unknown-linux-musl aarch64-unknown-linux-musl x86_64-apple-darwin`). The results are in git, so a build needs no
Rust; a test fails when they are older than the source. Change `MAGIC` on both ends with the protocol.

## The icon

It is drawn in `scripts/icon.ts`. `bun run icon` writes every form of it and needs Xcode, for the layered icon macOS
wants. The results are in git, so a build needs no Xcode.

## Other systems

Tauri builds for the system it runs on. On GitHub, Actions › build › Run workflow tests and builds the app for macOS,
Windows and Linux, or for one of them, and puts the files in a draft release of the version in `package.json`. Publish
the draft to give it to others, and raise the version before the next one.

`cargo check --target x86_64-pc-windows-msvc` in `app/` checks the Windows code from Linux with `clang` and `llvm`.

## Bun

The app carries the version named in `scripts/bun.ts`, downloaded from its makers and checked.

## Releasing

On macOS `bun run app` signs for your own device. To give the app to others you need an Apple Developer account:
`PUGGLE_SIGN="Developer ID Application: …" bun run app`, then notarize it with `xcrun notarytool`.
