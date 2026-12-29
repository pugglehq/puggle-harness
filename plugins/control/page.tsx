import {
	app,
	ask,
	attempt,
	Button,
	call,
	cx,
	definePage,
	Icon,
	IconButton,
	plain,
	native,
	sure,
	Switch,
	t,
	texts,
	toast,
	useApp,
	useState,
	worked,
} from "puggle/page";

const say = texts({
	new: "New plugin…",
	name: "Short name, such as my-panel",
	mine: "Installed",
	needs: "Requires {names}",
	types: "Types: {said}",
});

function Plugins() {
	const rows = useApp((s) => s.plugins);
	const [source, setSource] = useState("");
	const [busy, setBusy] = useState(false);
	const during = async (work: Promise<unknown>) => {
		setBusy(true);
		const done = await worked(work);
		setBusy(false);
		return done;
	};
	const folder = `${app.get().configFolder}/plugins`;
	const own = rows.filter((r) => r.layer !== "builtin");
	const builtin = rows.filter((r) => r.layer === "builtin");
	const card = (r: (typeof rows)[number]) => (
		<div key={r.name} className="card row-card">
			<Icon name={r.icon ?? "puzzle"} />
			<span className="card-text wrap">
				<b>{plain(r.title) || r.name}</b>
				<small className={cx(r.error && "bad")}>{r.error ?? (plain(r.description) || r.path)}</small>
				{!r.error &&
					r.types?.split("\n").map((line, i) => (
						<small key={i} className="bad">
							{i === 0 ? say("types", { said: line }) : line}
						</small>
					))}
			</span>
			{r.source && (
				<>
					<IconButton
						icon="refresh"
						disabled={busy}
						label={t("extensions.update")}
						onClick={() => during(call("plugins.update", { name: r.name }))}
					/>
					<IconButton
						icon="trash"
						disabled={busy}
						label={t("action.delete")}
						onClick={async () => {
							if (await sure(t("extensions.remove"), r.name)) await during(call("plugins.remove", { name: r.name }));
						}}
					/>
				</>
			)}
			<IconButton icon="folder" label={t("extensions.folder")} onClick={() => native("reveal", { path: r.path })} />
			<Switch
				label={r.name}
				on={r.enabled}
				disabled={busy}
				onChange={async (on) => {
					const users = rows.filter((x) => x.enabled && x.requires.includes(r.name)).map((x) => x.name);
					if (!on && users.length && !(await sure(r.name, say("needs", { names: users.join(", ") })))) return;
					await during(call("plugins.switch", { name: r.name, on }));
				}}
			/>
		</div>
	);
	return (
		<>
			<p className="muted">{t("extensions.intro")}</p>
			<form
				className="inline"
				onSubmit={async (e) => {
					e.preventDefault();
					if (await during(call("plugins.install", { source }))) setSource("");
				}}
			>
				<input
					className="field"
					value={source}
					placeholder={t("extensions.url")}
					aria-label={t("extensions.url")}
					spellCheck={false}
					onChange={(e) => setSource(e.currentTarget.value)}
				/>
				<Button primary type="submit" disabled={!source.trim() || busy}>
					{t("extensions.install")}
				</Button>
			</form>
			<div className="inline">
				<Button
					icon="plus"
					onClick={async () => {
						const name = await ask({ kind: "input", title: say("new"), placeholder: say("name") });
						const made = name && (await attempt(call("plugins.new", { name })));
						if (made) void native("reveal", { path: made.path });
					}}
				>
					{say("new")}
				</Button>
				<Button icon="folder" onClick={() => native("reveal", { path: folder })}>
					{t("extensions.folder")}
				</Button>
				<Button
					icon="refresh"
					onClick={async () => {
						if (await during(call("plugins.reload"))) toast(t("extensions.reloaded"));
					}}
				>
					{t("extensions.reload")}
				</Button>
			</div>
			{own.length > 0 && (
				<>
					<h3>{say("mine")}</h3>
					<div className="cards">{own.map(card)}</div>
				</>
			)}
			<h3>{t("extensions.builtin")}</h3>
			<div className="cards">{builtin.map(card)}</div>
		</>
	);
}
export default definePage((page) =>
	page.settings({ id: "plugins", title: t("settings.extensions"), icon: "puzzle", order: 20, component: Plugins }),
);
