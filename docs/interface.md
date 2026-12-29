# Interface

A plugin's `page.tsx` runs in the window, in React. What it imports from `puggle/page` is in
[`page/api.tsx`](../page/api.tsx); the built-in window is written with it alone.

```tsx
import { definePage, useEffect, useState, type Session } from "puggle/page";

function Clock({ session }: { session: Session }) {
	const [now, setNow] = useState(new Date());
	useEffect(() => {
		const timer = setInterval(() => setNow(new Date()), 1000);
		return () => clearInterval(timer);
	}, []);
	return <p className="pad">{session.title}: {now.toLocaleTimeString()}</p>;
}

export default definePage((page) => {
	page.panel({ id: "clock", title: "Clock", icon: "spark", component: Clock });
});
```

| | |
|---|---|
| `page.panel` | A panel beside the conversation, with a button in its title bar. With `anywhere: true` it opens on the start page too, without a `session` |
| `page.app` | A page of its own in place of the sessions, with a row in the sidebar. `bare: true` hides the sidebar |
| `page.command` | A command, with a key such as `mod+shift+k` |
| `page.slot(place, part)` | Adds to a [place](#places) |
| `page.replace(part, component)` | Takes a [part's](#parts) place |
| `page.toolCard(tool, component)` | Draws the opened card of a tool's calls |
| `page.entry(name, component)` | Draws entries made with the method `session.append` |
| `page.fileViewer` | Shows files in the Files panel. The last whose `matches` answers true |
| `page.thingView(kind, component)` | Shows and edits a kind of thing |
| `page.settings` | A page of Settings |
| `page.theme`, `page.css` | [Themes](#themes) |
| `page.on(type, handler)` | The app's [events](reference/events.md), and yours |

Icons are names of [`page/icons.tsx`](../page/icons.tsx) or an SVG path on a 16-pixel grid.

## Places

Contributions to a place are drawn one after the other, by `order`. Each gets the props its place gives.

| Place | Where | Props |
|---|---|---|
| `window` | Over everything, always there | |
| `sidebar.top`, `sidebar.sessions`, `sidebar.bottom` | The sidebar: above the sessions, after them, above the foot | |
| `session.menu` | A session's right-click menu | `session`, `close` |
| `session.header` | A session's title bar | `session` |
| `composer.above` | Above the message field | `session` |
| `composer.start`, `composer.controls` | In the message field's bar, left and right | `session`, `insert(text)` |
| `transcript.end` | After the last message | `session` |
| `answer.actions` | Under an answer | `text`, `entry`, `session` |
| `meter.panel` | In what the context ring opens, under the session's cost: the plugin Usage puts the month there | `session` |
| `start.below` | The page that starts a session | |
| `settings.appearance` | Settings › Appearance | |

`session` is missing in the field that starts a session.

## Parts

A replacement gets the same props as the part, and the part itself as `BuiltIn`: draw it inside yours, or not.

```tsx
import { definePage } from "puggle/page";

export default definePage((page) => {
	page.replace("answer", ({ BuiltIn, ...props }) => (
		<div style={{ borderLeft: "2px solid var(--accent-solid)", paddingLeft: 12 }}><BuiltIn {...props} /></div>
	));
});
```

| Part | What |
|---|---|
| `window` | The whole window |
| `sidebar`, `top-bar`, `session-row` | The sidebar, the tabs in its place when it is hidden, and one session in either |
| `session`, `start` | A session's pane, and the page that starts one |
| `transcript`, `message`, `answer`, `steps` | The conversation: whole, a person's message, a text of the agent, a run of its work |
| `composer`, `model-picker`, `context-meter`, `place-picker` | The message field and its pieces |
| `side-panel`, `palette`, `settings` | The side panel, the command bar, Settings |
| `sign-in` | The cards to sign in with |
| `place-things` | The things of a space or of Everywhere |

## State

`useApp(select)` reads the window's state, `useView(sessionId, select)` one session's: its entries, what streams, its
things. Select the least you need; a component draws again only when that changes. `call(method, params)` reaches the
engine, `useLoad(() => call(…), [deps])` loads and answers `{ value, error, loading, reload }`. `native(action)` asks the
Mac: `openUrl`, `reveal`, `pickFolder`, `pickFile`, `pickSave`, `newWindow`.

## Looking at home

[Style](style.md) has the window's classes and the rules behind them. Take the parts first: `Button`, `IconButton`,
`Menu`, `MenuRow`, `Modal`, `Switch`, `Markdown`, `useLoad`, `ErrorNote`. `t(key)` gives the app's own texts;
`texts({ hi: "Hi {name}" })` makes a set of yours.

Put text from a model or a file in elements or in `Markdown`, never in `dangerouslySetInnerHTML`: this page can run
commands on the device. The page has no network: fetch in `index.ts`.

A part that breaks shows its error in its own place, and the rest of the window goes on. What goes wrong in the
page — `console.warn`, `console.error`, an error nothing caught — is in `engine.log` too, marked `[page:…]`: a window
has no console to open. `console.log` stays in the window.

## Themes

```tsx
import { definePage } from "puggle/page";

export default definePage((page) => {
	page.theme({ id: "paper", name: "Paper", dark: false, vars: { "--card": "#fbf8f1", "--accent-solid": "#8a4b2a" } });
	page.css(".bubble { border-radius: 6px; }");
});
```

The variables are at the top of [`page/styles.css`](../page/styles.css): `--card` (surfaces),
`--raised` (fields and menus), `--ink`, `--ink-2`, `--ink-3` (text), `--line`, `--hover`, `--chrome` (the window
around them), `--card-dim` (a pane that is not in use), `--accent-solid`, `--font`, `--mono`, `--radius`.
