import {
	attempt,
	Button,
	call,
	cx,
	definePage,
	ErrorNote,
	errorText,
	findModel,
	Icon,
	Levels,
	plain,
	Menu,
	onEvent,
	openUrl,
	saveSettings,
	showSettings,
	signedIn,
	t,
	toast,
	Toggle,
	useApp,
	useEffect,
	useLoad,
	useMemo,
	useState,
	type Key,
	type ModelChoice,
	type Provider,
	type Thinking,
} from "puggle/page";

const levels: Thinking[] = ["off", "low", "medium", "high", "max"];

function ModelPicker({
	choice,
	onChoice,
	button,
}: {
	choice: ModelChoice | null;
	onChoice(choice: ModelChoice): void;
	button: React.RefObject<HTMLButtonElement | null>;
}) {
	useApp((s) => s.providers);
	const model = findModel(choice);
	return (
		<Menu
			button={button}
			className="pill"
			align="end"
			title={t("composer.model")}
			label={
				<>
					<span>{model?.name ?? t("composer.noModel")}</span>
					{model?.reasoning && <em>{t(`thinking.${choice!.thinking}` as Key)}</em>}
				</>
			}
		>
			{(close) => <Models choice={choice} onChoice={onChoice} close={close} />}
		</Menu>
	);
}
function Models({ choice, onChoice, close }: { choice: ModelChoice | null; onChoice(choice: ModelChoice): void; close(): void }) {
	const [query, setQuery] = useState("");
	const [providers, recent] = useApp((s) => [signedIn(s), s.settings.recent ?? []] as const);
	const model = findModel(choice);
	const rows = useMemo(() => {
		const wanted = query.toLowerCase().split(/\s+/).filter(Boolean);
		const rank = (key: string) => (recent.includes(key) ? recent.indexOf(key) : 99);
		return providers
			.flatMap((p) => p.models.map((m) => ({ p, m, key: `${p.id}/${m.id}` })))
			.filter(({ p, m, key }) => wanted.every((w) => `${p.name} ${key} ${m.name}`.toLowerCase().includes(w)))
			.sort((a, b) => rank(a.key) - rank(b.key));
	}, [query, providers, recent]);
	const choose = ({ p, m, key }: (typeof rows)[number]) => {
		const next = { provider: p.id, model: m.id, thinking: choice?.thinking ?? "medium" };
		saveSettings({ recent: [key, ...recent.filter((k) => k !== key)].slice(0, 6), model: next });
		onChoice(next);
		close();
	};
	return (
		<div className="models">
			<input
				className="field"
				data-autofocus
				value={query}
				placeholder={t("models.search")}
				onChange={(e) => setQuery(e.currentTarget.value)}
				onKeyDown={(e) => e.key === "Enter" && rows[0] && choose(rows[0])}
			/>
			<div className="scroll">
				{!rows.length && <p className="muted pad">{t("models.none")}</p>}
				{rows.map((r) => (
					<button
						key={r.key}
						type="button"
						className={cx("menu-row", r.p.id === choice?.provider && r.m.id === choice.model && "on")}
						onClick={() => choose(r)}
					>
						<span>{r.m.name}</span>
						<small>{r.p.name}</small>
					</button>
				))}
			</div>
			{model?.reasoning && (
				<Levels
					label={t("composer.thinking")}
					value={choice?.thinking}
					options={levels.map((l) => [l, t(`thinking.${l}` as Key)])}
					onChange={(thinking) => {
						const next = { provider: choice!.provider, model: choice!.model, thinking };
						onChoice(next);
						saveSettings({ model: next });
					}}
				/>
			)}
			<button
				type="button"
				className="menu-row muted"
				onClick={() => {
					close();
					showSettings("models");
				}}
			>
				{t("models.manage")}
			</button>
		</div>
	);
}

/** A card per provider, which opens on its ways to sign in. */
function SignInCards() {
	const providers = useApp((s) => s.providers);
	const [open, setOpen] = useState<string | null>(null);
	const { value: methods = [] } = useLoad(() => call<any[]>("login.methods"), []);
	return (
		<>
			<p className="muted">{t("login.intro")}</p>
			<div className="cards">
				{providers.map((p) => {
					const shown = open === p.id;
					const state =
						p.signedIn === "api-key" || p.signedIn === "environment" || p.signedIn === "config"
							? p.signedIn
							: p.signedIn === "claude-code"
								? "program"
								: p.signedIn
									? "subscription"
									: "none";
					return (
						<div key={p.id} className={cx("card", shown && "open")}>
							<button type="button" className="card-head" aria-expanded={shown} onClick={() => setOpen(shown ? null : p.id)}>
								<span className="provider-mark">{p.mark ?? p.name.slice(0, 2).toUpperCase()}</span>
								<span className="card-text">
									<b>{p.name}</b>
									<small className={cx(p.signedIn && "good")}>{t(`login.state.${state}` as Key)}</small>
								</span>
								<small>{t("login.models", { count: p.models.length })}</small>
								<span className={cx("chevron", shown && "open")}>
									<Icon name="chevron" size={12} />
								</span>
							</button>
							{shown && (
								<div className="card-body">
									{p.methods.length > 0 && (
										<SignIn
											provider={p}
											methods={methods
												.filter((m) => p.methods.includes(m.id))
												.sort((a, b) => p.methods.indexOf(a.id) - p.methods.indexOf(b.id))}
										/>
									)}
									{p.signedIn && !["environment", "config"].includes(p.signedIn) && (
										<Button danger onClick={() => attempt(call("login.signOut", { provider: p.id }))}>
											{t("login.signOut")}
										</Button>
									)}
								</div>
							)}
						</div>
					);
				})}
			</div>
		</>
	);
}

function SignIn({ provider: p, methods }: { provider: Provider; methods: { id: string; title: any; text?: any; form: string }[] }) {
	const [busy, setBusy] = useState(false);
	const [waiting, setWaiting] = useState<{ attempt: string; url?: string; code?: string } | null>(null);
	const [error, setError] = useState("");
	const [key, setKey] = useState("");
	useEffect(() => {
		if (!waiting) return;
		return onEvent((e) => {
			if (e.type !== "login" || e.attempt !== waiting.attempt) return;
			setWaiting(null);
			if (e.done) toast(`${p.name}: ${t("login.state.subscription")}`);
			else setError(e.error);
		});
	}, [waiting]);
	// Leaving the card gives the callback's port back.
	useEffect(() => () => void call("login.cancel").catch(() => {}), []);
	const begin = async (method: string) => {
		setBusy(true);
		setError("");
		try {
			const r = await call("login.start", { provider: p.id, method, key });
			if (r.done) setKey("");
			else setWaiting(r);
			if (r.url) await openUrl(r.url);
		} catch (e) {
			setError(errorText(e));
		} finally {
			setBusy(false);
		}
	};
	const keyed = methods.find((m) => m.form === "key");
	const pressed = methods.filter((m) => m.form !== "key");
	return (
		<>
			<ErrorNote text={error && t("login.failed", { error })} />
			{waiting ? (
				<div className="waiting">
					{waiting.code ? (
						<>
							<p>{t("login.code")}</p>
							<button
								type="button"
								className="device-code"
								title={t("action.copy")}
								onClick={() => {
									void navigator.clipboard.writeText(waiting.code!);
									toast(t("action.copied"));
								}}
							>
								{waiting.code}
							</button>
						</>
					) : (
						<p>
							<span className="pulse" />
							{t("login.waiting")}
						</p>
					)}
					<div className="inline">
						{waiting.url && <Button onClick={() => openUrl(waiting.url!)}>{t("login.openAgain")}</Button>}
						<Button
							onClick={() => {
								void call("login.cancel");
								setWaiting(null);
							}}
						>
							{t("action.cancel")}
						</Button>
					</div>
				</div>
			) : (
				<>
					{p.id === "claude-code" ? (
						<ClaudeCode provider={p} connect={() => begin("claude-code")} />
					) : (
						pressed.length > 0 && (
							<div className="methods">
								{pressed.map((m) => (
									<button key={m.id} type="button" className="method" disabled={busy} onClick={() => begin(m.id)}>
										<b>{plain(m.title)}</b>
										<small>{plain(m.text)}</small>
									</button>
								))}
							</div>
						)
					)}
					{keyed && (
						<form
							className="inline"
							onSubmit={(e) => {
								e.preventDefault();
								void begin(keyed.id);
							}}
						>
							<input
								className="field"
								type="password"
								autoComplete="off"
								value={key}
								placeholder={plain(keyed.title)}
								aria-label={plain(keyed.title)}
								onChange={(e) => setKey(e.currentTarget.value)}
							/>
							<Button primary type="submit" disabled={!key.trim() || busy}>
								{t(p.signedIn ? "login.signInAgain" : "login.signIn")}
							</Button>
						</form>
					)}
					{keyed && p.url && (
						<button type="button" className="text-link" onClick={() => openUrl(p.url!)}>
							{t("login.getKey")}
						</button>
					)}
				</>
			)}
		</>
	);
}
function ClaudeCode({ provider, connect }: { provider: Provider; connect(): Promise<void> }) {
	const { value: s, reload } = useLoad(() => call("claude.status"), []);
	return (
		<>
			<p className="muted">{t("login.claude")}</p>
			{!s ? (
				<span className="pulse" />
			) : !s.installed ? (
				<>
					<p>{t("login.claudeMissing")}</p>
					<div className="inline">
						<Button onClick={() => openUrl(provider.url!)}>{t("login.claudeInstall")}</Button>
						<Button onClick={reload}>{t("login.claudeCheck")}</Button>
					</div>
				</>
			) : !s.signedIn ? (
				<>
					<p>{t("login.claudeSignedOut")}</p>
					<pre>claude auth login</pre>
					<Button onClick={reload}>{t("login.claudeCheck")}</Button>
				</>
			) : (
				<div className="inline">
					<small>
						{s.version}
						{s.plan ? ` · ${s.plan}` : ""}
					</small>
					<span className="grow" />
					{!provider.signedIn && (
						<Button primary onClick={connect}>
							{t("login.claudeConnect")}
						</Button>
					)}
				</div>
			)}
		</>
	);
}

/** A setting the engine reads itself. */
function Stored({ name, label, text }: { name: string; label: string; text: string }) {
	const { value, reload } = useLoad(() => call("settings.get", { key: name }), [name]);
	return (
		<Toggle
			label={label}
			text={text}
			on={value === true}
			onChange={async (on) => {
				await attempt(call("settings.set", { key: name, value: on }));
				reload();
			}}
		/>
	);
}
const Page = () => (
	<>
		<SignInCards />
		<h3>{t("cache.title")}</h3>
		<Stored name="longCache" label={t("cache.long")} text={t("cache.longText")} />
		<Stored name="keepCacheWarm" label={t("cache.warm")} text={t("cache.warmText")} />
	</>
);

export default definePage((page) => {
	page.replace("model-picker", ModelPicker);
	page.replace("sign-in", SignInCards);
	page.settings({ id: "models", title: t("settings.models"), icon: "spark", order: 1, component: Page });
});
