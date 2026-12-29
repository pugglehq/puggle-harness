# Style

What the window is made of, so a plugin's parts look as if they were always there. There is one stylesheet,
[`page/styles.css`](../page/styles.css), and everything below comes from it. Nothing is written twice: a class of
yours that is not in it is a class only your plugin has.

## Parts before classes

[`puggle/page`](../page/api.tsx) has the pieces the window is drawn with. Take them first; a `div` of your own comes
after.

| You want | Use |
|---|---|
| A press | `Button` (`primary`, `danger`, `icon`, `wide`), `IconButton` (`icon`, `label`, `on`, `size`) |
| What opens on a press | `Menu` around a button; `Surface` places and closes it. Its rows are `MenuRow` (`icon`, `on`, `danger`, `detail`) |
| A dialog | `Modal` (`label`, `close`) |
| A setting | `Toggle` (a card with a `Switch`), `Choice`, `Levels`, `Switch` |
| Waiting, failing | `useLoad(load, [deps])` answers `{ value, error, loading, reload }`; `ErrorNote text={…}` shows a failure; `<span className="pulse" />` waits; `Boundary name="…"` keeps a part's crash in its place |
| Numbers, days | `short` by `Intl.NumberFormat("en", { notation: "compact" })`, money as `Intl.NumberFormat("en", { style: "currency", currency: "USD" })` |
| A picture | `Icon name="plus" size={13}`, or an SVG path on a 16-pixel grid |
| Texts | `t("key")` for the app's own; `texts({ … })` for yours; `plain(text)` for whatever a plugin or an old version put there |

## Classes

The window's own vocabulary. A part without a class of its own is built from these.

| For | Classes |
|---|---|
| Room and wrapping | `pad` (12 px around), `grow` (takes what a row has left), `center`, `scroll` (fills, then scrolls), `inline` (a row, 8 px apart), `muted`, `wrap` (lets a `.card-text` wrap), `hidden` |
| A box | `card` → `card-head` (a row: an `Icon`, a `card-text`, then controls), `card-text` (`b` over `small`), `card-body` (what a `card-head` opens), `cards` (a column of them) |
| What a person presses | `button` (`primary`, `danger`, `wide`), `icon-button` (`on` when it is in use), `pill` (a button in the prompt's bar), `chip`, `capsule`, `ghost`, `text-link` |
| Writing and values | `field` (an input), `note` (small, `--ink-3`), `note error`, `good`, `bad`, `code` with its `code-head` around a `pre`, `device-code`, `kbd` |
| A popup | `surface` is `Menu`'s own; `menu-row` with `on` for what is picked; `levels` (a row of choices); `models` (a searchable list of `menu-row`s) |
| Settings | `setting` (a label and its control, one per row), `cards`, `methods` → `method` (a card to press), `swatches` (a row of `space-dot`s with `on`) |
| The conversation | `column` (768 px, centred), `bubble`, `steps` → `step` → `step-head` (`b`, `.summary`, `.outcome`), `step-body` |

If a row of yours is a label and a value, pad it like the app does: 10–13 px across, 9–11 px up and down.

## The rules behind it

- **Colours are variables, never literals.** `--ink`, `--ink-2`, `--ink-3`, `--card`, `--card-dim`, `--raised`,
  `--bubble`, `--chrome`, `--line`, `--hover`, `--on`, `--on-line`, `--good`, `--bad`, `--work`, `--add`, `--del`,
  `--accent-solid`, `--on-accent`, `--shadow`, `--field-shadow`. A literal colour is one that has to be the same in
  both themes, and there are almost none. Themes, dark among them, change the variables and then everything follows.
- **Type.** The body is `var(--size)` (13 px unless the person says otherwise); `small` is 0.88 em and `--ink-2`; a
  label's weight is 550, a name's 500, a heading's 600. Monospace is `var(--mono)`, for values that line up.
- **Numbers line up.** Anything counted or measured carries `font-variant-numeric: tabular-nums`, so a figure that
  changes does not move its neighbours.
- **Radii.** 7 px for buttons and icon buttons, 8 px for fields and menu rows, 10–11 px for what sits inside a card,
  13 px for cards and popups, 99 px for what is round.
- **Space.** Gaps of 2, 6, 8, 12 or 14 px; a card's padding is 10–13 px; a popup's is 5 px around its rows.
- **What is under the pointer** turns `--hover` (`--ink` for the text); what is chosen is `--on`, with
  `box-shadow: 0 0 0 1px var(--on-line)`.
- **Movement** is 0.12 s, on colour and background only. The stylesheet turns every animation off for a person who
  asked for less motion.
- **Focus** is the app's `:focus-visible` outline. Do not remove it, and keep `aria-label` on anything only an icon
  shows.
- **Your own classes carry your name.** `ocq-…`, `meter-…`, `my-panel-…`: `page.css(…)` is in the whole window, and
  two plugins that both wrote `.row` would change each other. The styles a page adds leave with it on a reload.
- **`<button type="button">`**, always: a button without a type sends the form it is in.

## Two patterns

A button in the prompt's bar that opens a panel, as the model picker does:

```tsx
import { call, definePage, ErrorNote, Icon, Menu, useLoad, type Session } from "puggle/page";

function Weather({ session }: { session: Session }) {
	const { value, error, loading, reload } = useLoad(() => call<any>("weather.now", { session: session.id }), [session.id]);
	return (
		<div className="wthr">
			<div className="inline"><b>{value?.where ?? "…"}</b><span className="grow" />{loading && <span className="pulse" />}<button type="button" className="text-link" onClick={reload}>Refresh</button></div>
			<ErrorNote text={error} />
			{value && <span className="card-text"><small>Now</small><b>{value.temp}°</b></span>}
		</div>
	);
}

export default definePage((page) => {
	page.css(".wthr { display: grid; gap: 8px; width: 260px; padding: 6px; }");
	page.slot("composer.controls", { id: "weather", component: ({ session }: { session: Session }) => (
		<Menu className="pill" align="end" label={<><Icon name="spark" size={13} /><span>Weather</span></>}>{() => <Weather session={session} />}</Menu>
	) });
});
```

A list of things in a card, as Settings does it:

```tsx
<div className="cards">
	{rows.map((r) => (
		<div key={r.id} className="card">
			<div className="card-head"><Icon name="puzzle" /><span className="card-text wrap"><b>{r.name}</b><small>{r.where}</small></span><span className="bad">{r.problem}</span></div>
		</div>
	))}
</div>
```

The parts of the window a plugin may take the place of, and the places it may add to, are in
[Interface](interface.md).
