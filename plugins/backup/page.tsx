import {
	app,
	Button,
	call,
	definePage,
	deleteSession,
	IconButton,
	native,
	sure,
	t,
	titleOf,
	toast,
	updateSession,
	useLoad,
	worked,
	type Session,
} from "puggle/page";

function Data() {
	const { value: archived = [], reload } = useLoad(() => call<Session[]>("session.archived"), []);
	const { value: backups = [] } = useLoad(() => call<{ path: string; createdAt: number }[]>("app.backups"), []);
	const restore = async (path: string) => {
		if (!(await sure(t("data.restore"), t("data.restoreText")))) return;
		if (await worked(call("app.restore", { path }))) await native("restart");
	};
	const sessions = archived.filter((s) => !s.parentId);
	return (
		<>
			<p className="muted">{t("data.backupText")}</p>
			<div className="inline">
				<Button
					onClick={async () => {
						const path = await native<string | null>("pickSave", {
							name: `${app.get().brand.slug}-${new Date().toISOString().slice(0, 10)}.db`,
						});
						if (path && (await worked(call("app.backup", { path })))) toast(t("data.backupDone"));
					}}
				>
					{t("data.backup")}
				</Button>
				<Button icon="folder" onClick={() => native("reveal", { path: app.get().configFolder })}>
					{t("data.config")}
				</Button>
			</div>
			<h3>{t("data.backups")}</h3>
			<p className="muted">{t("data.backupsText")}</p>
			<div className="cards">
				{backups.map((b) => (
					<div key={b.path} className="card row-card">
						<span className="grow">{new Intl.DateTimeFormat("en", { dateStyle: "full", timeStyle: "short" }).format(b.createdAt)}</span>
						<Button onClick={() => restore(b.path)}>{t("session.restore")}</Button>
					</div>
				))}
			</div>
			<Button
				className="start-self"
				onClick={async () => {
					const path = await native<string | null>("pickFile");
					if (path) await restore(path);
				}}
			>
				{t("data.restoreFile")}
			</Button>
			<h3>{t("data.archived")}</h3>
			<div className="cards">
				{!sessions.length && <p className="muted">{t("data.noArchived")}</p>}
				{sessions.map((s) => (
					<div key={s.id} className="card row-card">
						<span className="card-text">
							<b>{titleOf(s)}</b>
							<small>{s.folder.replace(app.get().home, "~")}</small>
						</span>
						<Button
							onClick={async () => {
								await updateSession(s.id, { archived: false });
								reload();
							}}
						>
							{t("session.restore")}
						</Button>
						<IconButton icon="trash" label={t("action.delete")} onClick={() => deleteSession(s).then(reload)} />
					</div>
				))}
			</div>
		</>
	);
}
export default definePage((page) => page.settings({ id: "data", title: t("settings.data"), icon: "archive", order: 50, component: Data }));
