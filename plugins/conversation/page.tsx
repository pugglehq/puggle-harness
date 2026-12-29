import {
	age,
	app,
	attempt,
	Button,
	call,
	closePane,
	component,
	definePage,
	findModel,
	focusPane,
	hidePanel,
	Icon,
	IconButton,
	isScratch,
	keyLabel,
	plain,
	Mascot,
	nameOf,
	openSession,
	Panels,
	renameSession,
	send,
	showPanel,
	signedIn,
	Slot,
	t,
	Tile,
	titleOf,
	updateSession,
	useApp,
	useRegistry,
	useSession,
	useState,
	useView,
	type ModelChoice,
	type Named,
	type Session,
} from "puggle/page";
import { Composer } from "./composer.tsx";
import { Transcript } from "./transcript.tsx";

const TranscriptPart = component("transcript", Transcript);
const ComposerPart = component("composer", Composer);
/** The cards to sign in with. The plugin `models` gives them. */
const SignInPart = component<object>("sign-in", () => null);
/** Where a new session works. The plugin `machines` gives it. */
const PlacePart = component<{
	folder: string | null;
	machine: string | null;
	onChange(folder: string | null, machine: string | null): void;
}>("place-picker", () => null);

const ClosePane = ({ id }: { id: string }) =>
	useApp((s) => s.panes.length > 1) ? (
		<IconButton icon="x" label={t("pane.close")} title={`${t("pane.close")} (${keyLabel("mod+shift+w")})`} onClick={() => closePane(id)} />
	) : null;
/** Where a session works, as a shell would say it. */
const Where = ({ folder, machine }: { folder: string | null; machine: string | null }) => {
	const home = useApp((s) => s.home);
	return (
		<span className="where" title={folder ?? ""}>
			{machine ? `${machine.replace(/^\w+:/, "")}:` : ""}
			{!folder || isScratch(folder) ? "" : folder.replace(home, "~")}
		</span>
	);
};

/** `id`: the session's, or "" on the start page, where fewer panels open. */
function PanelButtons({ id }: { id: string }) {
	const panels = useRegistry(Panels).filter((p) => id || p.value.anywhere);
	const [side, index] = useApp((x) => [x.panes[x.focus] === id ? x.side : [], x.panes.indexOf(id)] as const);
	return (
		<>
			{panels.map((p) => (
				<IconButton
					key={p.id}
					icon={p.value.icon ?? "puzzle"}
					label={plain(p.value.title)}
					on={side.includes(p.id)}
					onClick={() => {
						const mine = side.includes(p.id);
						focusPane(index);
						(mine ? hidePanel : showPanel)(p.id);
					}}
				/>
			))}
		</>
	);
}

function SessionView({ session: s }: { session: Session }) {
	const index = useApp((x) => x.panes.indexOf(s.id));
	const parent = useSession(s.parentId ?? "");
	const needsTrust = useView(s.id, (v) => v.hasProjectFiles && !v.trusted);
	return (
		<div className="card-surface">
			<header className="titlebar" data-drag>
				{parent && (
					<button type="button" className="chip" onClick={() => openSession(parent.id)}>
						<span className="flip">
							<Icon name="chevron" size={12} />
						</span>
						{t("session.parent")}
					</button>
				)}
				<button
					type="button"
					className="title"
					draggable
					onDragStart={(e) => e.dataTransfer.setData("text/x-session", s.id)}
					onClick={() => renameSession(s)}
				>
					{titleOf(s)}
				</button>
				<Where folder={s.folder} machine={s.machine} />
				<span className="grow" />
				<div className="titlebar-actions">
					<Slot name="session.header" session={s} />
					<PanelButtons id={s.id} />
					<IconButton
						icon="split"
						label={t("pane.new")}
						title={`${t("pane.new")} (${keyLabel("mod+shift+n")})`}
						onClick={() => openSession(null, index + 1)}
					/>
					<ClosePane id={s.id} />
				</div>
			</header>
			{needsTrust && (
				<div className="banner">
					<Icon name="warn" />
					<span>{t("session.trust")}</span>
					<Button
						onClick={async () => {
							await attempt(call("folder.trust", { folder: s.folder, trusted: true }));
							await attempt(call("plugins.reload"));
							await openSession(s.id);
						}}
					>
						{t("session.trustAction")}
					</Button>
				</div>
			)}
			<TranscriptPart session={s} />
			<div className="dock">
				<Slot name="composer.above" session={s} />
				<ComposerPart
					id={s.id}
					session={s}
					choice={s}
					onChoice={({ provider, model, thinking }) => updateSession(s.id, { provider, model, thinking })}
					onSend={(text, images, mentions) => send(s.id, text, images, mentions)}
				/>
			</div>
		</div>
	);
}

/** The last sessions, a press away. */
function Recent({ spaceId }: { spaceId: string }) {
	const recent = useApp((s) =>
		s.sessions
			.filter((x) => x.spaceId === spaceId && !x.parentId)
			.toSorted((a, b) => b.updatedAt - a.updatedAt)
			.slice(0, 4),
	);
	if (!recent.length) return null;
	return (
		<div className="recent">
			<h3>{t("start.recent")}</h3>
			{recent.map((s) => (
				<button key={s.id} type="button" onClick={() => openSession(s.id)}>
					<Tile provider={s.provider} />
					<span className="tab-title">{titleOf(s)}</span>
					<small>{isScratch(s.folder) ? "" : nameOf(s.folder)}</small>
					<small className="age">{age(s.updatedAt)}</small>
				</button>
			))}
		</div>
	);
}

function Start() {
	const [spaceId, begin] = useApp((s) => [s.space, s.startIn] as const);
	return <StartOf key={`${spaceId} ${begin?.machine} ${begin?.folder}`} spaceId={spaceId} />;
}
function StartOf({ spaceId }: { spaceId: string }) {
	const [providers, wanted, home, given] = useApp(
		(s) => [signedIn(s), s.settings.model, s.spaces.find((x) => x.id === spaceId)?.folder ?? null, s.startIn] as const,
	);
	const [place, setPlace] = useState<{ folder: string | null; machine: string | null }>(given ?? { folder: home, machine: null });
	const [chosen, setChosen] = useState<ModelChoice | null>(null);
	const wish = chosen ?? wanted;
	const choice: ModelChoice | null =
		wish && providers.some((p) => p.id === wish.provider) && findModel(wish)
			? wish
			: providers[0]?.models[0]
				? { provider: providers[0].id, model: providers[0].models[0].id, thinking: "medium" }
				: null;
	const begin = async (text: string, images: any[], mentions: Named[]) => {
		const s = await call<Session>("session.create", { spaceId, ...place, ...choice });
		app.set({ startIn: null });
		await openSession(s.id);
		await send(s.id, text, images, mentions);
	};
	return (
		<div className="card-surface start">
			<header className="titlebar" data-drag>
				<b className="title">{t("session.untitled")}</b>
				<span className="grow" />
				<div className="titlebar-actions">
					<PanelButtons id="" />
					<ClosePane id="" />
				</div>
			</header>
			{providers.length ? (
				<div className="start-body">
					<div className="start-head">
						<Mascot />
						<h1>{t("start.title")}</h1>
					</div>
					<ComposerPart id={`new-${spaceId}`} choice={choice} onChoice={setChosen} onSend={begin}>
						<PlacePart {...place} onChange={(folder, machine) => setPlace({ folder, machine })} />
					</ComposerPart>
					<Slot name="start.below" />
					<Recent spaceId={spaceId} />
				</div>
			) : (
				<div className="start-login">
					<Mascot />
					<h1>{t("start.signIn")}</h1>
					<SignInPart />
				</div>
			)}
		</div>
	);
}

export default definePage((page) => {
	page.replace("session", SessionView);
	page.replace("start", Start);
});
