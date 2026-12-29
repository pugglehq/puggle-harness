import {
	app,
	attempt,
	Button,
	call,
	currentId,
	cx,
	definePage,
	native,
	onEvent,
	openUrl,
	t,
	toast,
	useEffect,
	useLoad,
	useState,
} from "puggle/page";

function Servers() {
	const { value: servers = [], loading, reload } = useLoad(() => call<any[]>("mcp.list", { sessionId: currentId() }), []);
	const [waiting, setWaiting] = useState<string | null>(null);
	useEffect(
		() =>
			onEvent((e) => {
				if (e.type !== "login" || e.attempt !== waiting) return;
				setWaiting(null);
				if (!e.done) toast(t("login.failed", { error: e.error }), "error");
				reload();
			}),
		[waiting],
	);
	const again = async () => {
		await attempt(call("mcp.reset"));
		reload();
	};
	return (
		<>
			<p className="muted">{t("mcp.intro")}</p>
			<div className="inline">
				<Button icon="folder" onClick={() => native("reveal", { path: app.get().configFolder })}>
					{t("data.config")}
				</Button>
				<Button icon="refresh" onClick={again}>
					{t("extensions.reload")}
				</Button>
			</div>
			{waiting && (
				<p>
					<span className="pulse" />
					{t("login.waiting")}
				</p>
			)}
			{loading ? (
				<span className="pulse" />
			) : (
				<div className="cards">
					{!servers.length && <p className="muted">{t("mcp.none")}</p>}
					{servers.map((s) => (
						<div key={s.name} className="card row-card">
							<span className="card-text">
								<b>{s.name}</b>
								<small className={cx(s.problem && !s.needsSignIn && "bad", !s.problem && !s.disabled && "good")}>
									{s.disabled ? t("mcp.off") : s.needsSignIn ? t("login.state.none") : (s.problem ?? t("mcp.tools", { count: s.tools }))}
								</small>
							</span>
							{s.needsSignIn && (
								<Button
									primary
									onClick={async () => {
										const r = await attempt(call("mcp.login", { url: s.url }));
										if (r) {
											setWaiting(r.attempt);
											await openUrl(r.url);
										}
									}}
								>
									{t("login.signIn")}
								</Button>
							)}
							{s.url && !s.needsSignIn && !s.disabled && (
								<Button
									onClick={async () => {
										await attempt(call("mcp.signOut", { url: s.url }));
										reload();
									}}
								>
									{t("login.signOut")}
								</Button>
							)}
						</div>
					))}
				</div>
			)}
		</>
	);
}
export default definePage((page) => page.settings({ id: "mcp", title: t("settings.mcp"), icon: "link", order: 30, component: Servers }));
