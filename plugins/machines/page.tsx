import {
	app,
	ask,
	attempt,
	Button,
	call,
	definePage,
	Icon,
	IconButton,
	isScratch,
	Menu,
	MenuRow,
	nameOf,
	native,
	openUrl,
	saveSettings,
	t,
	toast,
	Toggle,
	useApp,
	useLoad,
	useState,
} from "puggle/page";

/** Where a new session works: a new folder, one of the person's, or one on a machine. */
function PlacePicker({
	folder,
	machine,
	onChange,
}: {
	folder: string | null;
	machine: string | null;
	onChange(folder: string | null, machine: string | null): void;
}) {
	const [sessions, machines, home] = useApp((s) => [s.sessions, s.settings.machines ?? [], s.home] as const);
	const folders = [...new Set(sessions.filter((s) => !s.machine && !isScratch(s.folder)).map((s) => s.folder))].slice(0, 6);
	return (
		<Menu
			className="pill"
			title={folder ?? ""}
			label={
				<>
					<Icon name={machine ? "server" : "folder"} size={13} />
					<span>{machine ? `${machine.replace(/^ssh:/, "")}: ${folder}` : ((folder && nameOf(folder)) ?? t("start.newFolder"))}</span>
				</>
			}
		>
			{(close) => {
				const pick = (f: string | null, m: string | null = null) => {
					onChange(f, m);
					close();
				};
				return (
					<>
						<MenuRow icon="plus" onClick={() => pick(null)}>
							{t("start.newFolder")}
						</MenuRow>
						<MenuRow
							icon="folder"
							onClick={async () => {
								const f = await native<string | null>("pickFolder");
								if (f) pick(f);
							}}
						>
							{t("start.chooseFolder")}
						</MenuRow>
						{folders.length > 0 && <hr />}
						{folders.map((f) => (
							<MenuRow key={f} icon="folder" title={f} detail={f.replace(home, "~")} onClick={() => pick(f)}>
								{nameOf(f)}
							</MenuRow>
						))}
						{machines.length > 0 && <hr />}
						{machines.map((m) => (
							<MenuRow
								key={m}
								icon="server"
								onClick={async () => {
									close();
									const f = await ask({ kind: "input", title: t("start.sshFolder", { host: m }), placeholder: "/home/me/project" });
									if (f) onChange(f, m.includes(":") ? m : `ssh:${m}`);
								}}
							>
								{m.replace(/^ssh:/, "")}
							</MenuRow>
						))}
					</>
				);
			}}
		</Menu>
	);
}

function Machines() {
	const machines = useApp((s) => s.settings.machines ?? []);
	const [box, setBox] = useState("");
	const [type, setType] = useState("ssh");
	const [busy, setBusy] = useState(false);
	const { value: types = [] } = useLoad(() => call<any[]>("machine.types"), []);
	const { value: forwards = [], reload } = useLoad(() => call<any[]>("forward.list"), []);
	const { value: helper, reload: again } = useLoad(() => call("settings.get", { key: "sshHelper" }), []);
	const add = async (e: React.FormEvent) => {
		e.preventDefault();
		setBusy(true);
		const id = `${type}:${box.trim()}`;
		const r = await attempt(call("machine.check", { machine: id }));
		setBusy(false);
		if (!r) return;
		toast(t("machines.ok", { system: r.system ?? "" }));
		saveSettings({ machines: [...new Set([...machines, id])] });
		setBox("");
	};
	return (
		<>
			<p className="muted">{t("machines.intro")}</p>
			<form className="inline" onSubmit={add}>
				{types.length > 1 && (
					<select className="field short" value={type} onChange={(e) => setType(e.currentTarget.value)}>
						{types.map((x) => (
							<option key={x.id} value={x.id}>
								{x.id}
							</option>
						))}
					</select>
				)}
				<input
					className="field"
					value={box}
					placeholder={t("machines.host")}
					aria-label={t("machines.host")}
					spellCheck={false}
					onChange={(e) => setBox(e.currentTarget.value)}
				/>
				<Button primary type="submit" disabled={!box.trim() || busy}>
					{t("action.add")}
				</Button>
			</form>
			<div className="cards">
				{machines.map((m) => (
					<Machine key={m} id={m} opened={reload} />
				))}
			</div>
			<Toggle
				label={t("machines.helper")}
				text={t("machines.helperText")}
				on={helper !== false}
				onChange={async (value) => {
					await attempt(call("settings.set", { key: "sshHelper", value }));
					again();
				}}
			/>
			{forwards.length > 0 && (
				<>
					<h3>{t("machines.forwards")}</h3>
					<div className="cards">
						{forwards.map((f) => (
							<div key={f.id} className="card row-card">
								<button type="button" className="text-link" onClick={() => openUrl(f.url)}>
									{f.url}
								</button>
								<small className="grow">
									{f.host}:{f.port}
								</small>
								<IconButton
									icon="x"
									label={t("action.close")}
									onClick={async () => {
										await attempt(call("forward.close", { id: f.id }));
										reload();
									}}
								/>
							</div>
						))}
					</div>
				</>
			)}
		</>
	);
}
function Machine({ id, opened }: { id: string; opened(): void }) {
	const [port, setPort] = useState("");
	const box = id.replace(/^ssh:/, "");
	const ssh = !id.includes(":") || id.startsWith("ssh:");
	return (
		<div className="card row-card">
			<Icon name="server" />
			<span className="card-text">
				<b>{box}</b>
			</span>
			{ssh && (
				<form
					className="inline"
					onSubmit={async (e) => {
						e.preventDefault();
						const r = await attempt(call("forward.open", { host: box, port: Number(port) }));
						if (r) {
							opened();
							void openUrl(r.url);
						}
					}}
				>
					<input
						className="field short"
						inputMode="numeric"
						value={port}
						placeholder={t("machines.port")}
						aria-label={t("machines.port")}
						onChange={(e) => setPort(e.currentTarget.value)}
					/>
					<Button type="submit">{t("machines.forward")}</Button>
				</form>
			)}
			<IconButton
				icon="trash"
				label={t("action.delete")}
				onClick={() => saveSettings({ machines: (app.get().settings.machines ?? []).filter((x) => x !== id) })}
			/>
		</div>
	);
}

export default definePage((page) => {
	page.replace("place-picker", PlacePicker);
	page.settings({ id: "machines", title: t("settings.machines"), icon: "server", order: 40, component: Machines });
});
