import {
	age,
	app,
	Apps,
	attempt,
	call,
	closePane,
	component,
	currentId,
	currentSession,
	cx,
	deleteSession,
	Dots,
	Icon,
	IconButton,
	isScratch,
	keyLabel,
	plain,
	Menu,
	MenuRow,
	nameOf,
	openSession,
	renameSession,
	saveSettings,
	selectSpace,
	showSettings,
	Slot,
	startIn,
	statusOf,
	Surface,
	t,
	Tile,
	titleOf,
	toast,
	updateSession,
	useApp,
	useEffect,
	useRegistry,
	useState,
	type AppState,
	type Session,
	type Status,
} from "puggle/page";

export async function archiveSession(s: Session) {
	if (!(await updateSession(s.id, { archived: true }))) return;
	if (app.get().panes.includes(s.id)) closePane(s.id);
	toast(`${t("session.archive")}: ${titleOf(s)}`, "info", {
		label: t("action.undo"),
		run: () => void updateSession(s.id, { archived: false }),
	});
}

// What is listed, and in which order

const folderOf = (s: Session) => `${s.machine ?? ""}\n${isScratch(s.folder) ? "" : s.folder}`;
interface Project {
	key: string;
	folder: string | null;
	machine: string | null;
	name: string;
	sessions: Session[];
}
/** The sessions of a space by computer and folder. New ones come first, and nothing moves while agents work. */
function projectsOf(sessions: Session[]): { machine: string | null; projects: Project[] }[] {
	const projects = new Map<string, Project>();
	for (const s of [...sessions].sort((a, b) => Number(b.pinned) - Number(a.pinned) || b.createdAt - a.createdAt)) {
		const key = folderOf(s);
		const folder = isScratch(s.folder) ? null : s.folder;
		if (!projects.has(key))
			projects.set(key, { key, folder, machine: s.machine, name: folder ? nameOf(folder) : t("sidebar.scratch"), sessions: [] });
		projects.get(key)!.sessions.push(s);
	}
	const machines = Map.groupBy(projects.values(), (p) => p.machine);
	return [...machines]
		.sort(([a], [b]) => (a === null ? -1 : b === null ? 1 : a.localeCompare(b)))
		.map(([machine, list]) => ({ machine, projects: list.sort((a, b) => Number(!a.folder) - Number(!b.folder)) }));
}
const listed = (s: AppState) => s.sessions.filter((x) => x.spaceId === s.space && !x.parentId);
/** The tabs of the window without a sidebar: the sessions beside the one on screen. */
const beside = (s: AppState) => {
	const now = currentSession(s);
	const mine = listed(s);
	return now
		? (projectsOf(mine)
				.flatMap((m) => m.projects)
				.find((p) => p.key === folderOf(now))?.sessions ?? [now])
		: mine.toSorted((a, b) => b.updatedAt - a.updatedAt).slice(0, 8);
};

/** What a session does now, in a few words. */
function useDoing(id: string): string {
	const doing = useApp((s) => s.doing[id]);
	if (!doing?.about) return doing?.tool ?? "";
	const tool = doing.tool.toLowerCase();
	const kind = /write|edit/.test(tool) ? "edit" : tool === "read" ? "read" : /bash|terminal/.test(tool) ? "run" : null;
	return kind ? t(`doing.${kind}`, { name: kind === "run" ? doing.about : nameOf(doing.about) }) : `${doing.tool} ${doing.about}`;
}
type Open = (menu: { session: Session; x: number; y: number }) => void;
function SessionRow({ session: s, menu, detailed }: { session: Session; menu: Open; detailed?: boolean }) {
	const [on, shown, status, layers] = useApp(
		(x) => [currentId(x) === s.id && !x.app, x.panes.includes(s.id), statusOf(s, x), x.sessions.some((c) => c.parentId === s.id)] as const,
	);
	const doing = useDoing(s.id);
	return (
		<div
			className={cx("tab", on && "on", shown && "shown", detailed && "detailed")}
			draggable
			onDragStart={(e) => e.dataTransfer.setData("text/x-session", s.id)}
			onContextMenu={(e) => {
				e.preventDefault();
				menu({ session: s, x: e.clientX, y: e.clientY });
			}}
		>
			<button
				type="button"
				className="tab-main"
				title={doing || s.folder}
				onClick={(e) => openSession(s.id, e.metaKey || e.ctrlKey ? app.get().focus + 1 : undefined)}
				onDoubleClick={() => renameSession(s)}
			>
				<Tile provider={s.provider} layers={layers} dot={status === "waiting" || status === "done"} />
				{detailed ? (
					<span className="tab-lines">
						<span className="tab-title">{titleOf(s)}</span>
						<small>{isScratch(s.folder) ? t("sidebar.scratch") : nameOf(s.folder)}</small>
						{doing && <span className="capsule">{doing}</span>}
					</span>
				) : (
					<span className="tab-title">{titleOf(s)}</span>
				)}
				{status === "waiting" && !detailed && <span className="capsule strong">{t("status.waiting")}</span>}
			</button>
			<span className="tab-end">
				{status === "working" && <Dots />}
				{detailed && <small>{age(s.updatedAt)}</small>}
			</span>
			<button
				type="button"
				className="tab-close"
				title={t("session.archive")}
				aria-label={t("session.archive")}
				onClick={() => archiveSession(s)}
			>
				<Icon name="x" size={12} />
			</button>
		</div>
	);
}
const RowPart = component("session-row", SessionRow);

const order: Status[] = ["waiting", "working", "done", "idle"];
function Activity({ menu }: { menu: Open }) {
	const groups = useApp((s) =>
		order.map((status) =>
			listed(s)
				.filter((x) => statusOf(x, s) === status)
				.sort((a, b) => b.updatedAt - a.updatedAt),
		),
	);
	return (
		<>
			{groups.map(
				(rows, i) =>
					rows.length > 0 && (
						<div key={order[i]} className="project">
							<div className="project-head">
								<span>{t(`status.${order[i]}`)}</span>
							</div>
							{rows.slice(0, i === 3 ? 12 : 99).map((s) => (
								<RowPart key={s.id} session={s} menu={menu} detailed />
							))}
						</div>
					),
			)}
		</>
	);
}

function Projects({ menu }: { menu: Open }) {
	const [sessions, folded, device, here] = useApp((s) => [listed(s), s.settings.collapsed ?? [], s.device, s.platform] as const);
	return (
		<>
			{projectsOf(sessions).map(({ machine, projects }) => (
				<section key={machine ?? ""} className="machine">
					<div className="machine-head">
						<Icon name={machine ? "server" : here === "darwin" ? "laptop" : "desk"} />
						<span>{machine?.replace(/^\w+:/, "") ?? device}</span>
					</div>
					{projects.map((p) => {
						const shut = folded.includes(p.key);
						return (
							<div key={p.key} className="project">
								<div className="project-head">
									<button
										type="button"
										title={p.folder ?? undefined}
										aria-expanded={!shut}
										onClick={() => saveSettings({ collapsed: shut ? folded.filter((k) => k !== p.key) : [...folded, p.key] })}
									>
										<span>{p.name}</span>
										<span className={cx("chevron", !shut && "open")}>
											<Icon name="chevron" size={11} />
										</span>
									</button>
									<IconButton
										icon="plus"
										size={13}
										label={t("sidebar.newIn", { name: p.name })}
										onClick={() => startIn(p.folder, p.machine)}
									/>
								</div>
								{!shut && p.sessions.map((s) => <RowPart key={s.id} session={s} menu={menu} />)}
							</div>
						);
					})}
				</section>
			))}
		</>
	);
}

/** The eye: a dot says somebody needs the person, or is done. */
function useNews() {
	return useApp((s) => s.sessions.some((x) => !x.parentId && ["waiting", "done"].includes(statusOf(x, s))));
}
function Actions({ eye }: { eye: React.ReactNode }) {
	return (
		<>
			{eye}
			<IconButton
				icon="command"
				label={t("sidebar.search")}
				title={`${t("sidebar.search")} (${keyLabel("mod+k")})`}
				onClick={() => app.set({ dialog: "palette" })}
			/>
			<IconButton
				icon="plus"
				label={t("sidebar.new")}
				title={`${t("sidebar.new")} (${keyLabel("mod+t")})`}
				onClick={() => openSession(null)}
			/>
		</>
	);
}
const ShowSidebar = ({ on }: { on: boolean }) => (
	<IconButton
		icon="sidebar"
		label={t("sidebar.toggle")}
		title={`${t("sidebar.toggle")} (${keyLabel("mod+s")})`}
		onClick={() => saveSettings({ sidebar: on })}
	/>
);

function SpaceMenu() {
	const [spaces, now, by] = useApp((s) => [s.spaces, s.space, s.settings.sidebarBy ?? "project"] as const);
	return (
		<Menu className="icon-button" title={t("sidebar.view")} label={<Icon name="filter" />}>
			{(close) => {
				const then = (work: () => void) => () => {
					close();
					work();
				};
				return (
					<>
						<MenuRow icon="folder" on={by === "project"} onClick={then(() => saveSettings({ sidebarBy: "project" }))}>
							{t("sidebar.byProject")}
						</MenuRow>
						<MenuRow icon="eye" on={by === "activity"} onClick={then(() => saveSettings({ sidebarBy: "activity" }))}>
							{t("sidebar.byActivity")}
						</MenuRow>
						<hr />
						{spaces.map((s, i) => (
							<button key={s.id} type="button" className={cx("menu-row", s.id === now && "on")} onClick={then(() => selectSpace(s.id))}>
								<span className="space-dot" data-space={s.color} />
								<span>{s.name}</span>
								{i < 9 && (
									<kbd>
										{app.get().platform === "darwin" ? "⌃" : "Alt+"}
										{i + 1}
									</kbd>
								)}
							</button>
						))}
						<hr />
						<MenuRow icon="edit" onClick={then(() => app.set({ dialog: `space:${now}` }))}>
							{t("space.edit")}
						</MenuRow>
						<MenuRow icon="plus" onClick={then(() => app.set({ dialog: "space:" }))}>
							{t("sidebar.newSpace")}
						</MenuRow>
					</>
				);
			}}
		</Menu>
	);
}
function AppTiles() {
	const apps = useRegistry(Apps);
	const shown = useApp((s) => s.app);
	return apps.length > 0 ? (
		<div className="app-tiles">
			{apps.map((a) => (
				<button
					key={a.id}
					type="button"
					className={cx("tab", "app-tile", shown === a.id && "on")}
					onClick={() => app.set({ app: shown === a.id ? null : a.id })}
				>
					<Tile icon={a.value.icon ?? "grid"} />
					<span className="tab-title">{plain(a.value.title)}</span>
				</button>
			))}
		</div>
	) : null;
}

/** A session's right-click menu, wherever the session shows. */
function useSessionMenu(): [Open, React.ReactNode] {
	const [menu, setMenu] = useState<{ session: Session; x: number; y: number } | null>(null);
	const [spaces, spaceId] = useApp((s) => [s.spaces, s.space] as const);
	const act = (work: (s: Session) => unknown) => () => {
		const s = menu!.session;
		setMenu(null);
		void work(s);
	};
	return [
		setMenu,
		menu && (
			<Surface anchor={{ left: menu.x, right: menu.x, top: menu.y, bottom: menu.y }} close={() => setMenu(null)}>
				<MenuRow icon="split" onClick={act((s) => openSession(s.id, app.get().focus + 1))}>
					{t("session.beside")}
				</MenuRow>
				<MenuRow icon="pin" onClick={act((s) => updateSession(s.id, { pinned: !s.pinned }))}>
					{t(menu.session.pinned ? "session.unpin" : "session.pin")}
				</MenuRow>
				<MenuRow icon="edit" onClick={act(renameSession)}>
					{t("session.rename")}
				</MenuRow>
				<MenuRow
					icon="branch"
					onClick={act(async (s) => {
						const copy = await attempt(call("session.fork", { sessionId: s.id }));
						if (copy) await openSession(copy.id);
					})}
				>
					{t("session.fork")}
				</MenuRow>
				{spaces
					.filter((s) => s.id !== spaceId)
					.map((to) => (
						<button key={to.id} type="button" className="menu-row" onClick={act((s) => updateSession(s.id, { spaceId: to.id }))}>
							<span className="space-dot" data-space={to.color} />
							{to.name}
						</button>
					))}
				<Slot name="session.menu" session={menu.session} close={() => setMenu(null)} />
				<hr />
				<MenuRow icon="archive" onClick={act(archiveSession)}>
					{t("session.archive")}
				</MenuRow>
				<MenuRow icon="trash" danger onClick={act(deleteSession)}>
					{t("session.delete")}
				</MenuRow>
			</Surface>
		),
	];
}

export function Sidebar() {
	const [by, any, space, several] = useApp(
		(s) =>
			[s.settings.sidebarBy ?? "project", listed(s).length > 0, s.spaces.find((x) => x.id === s.space)?.name, s.spaces.length > 1] as const,
	);
	const [menu, surface] = useSessionMenu();
	const news = useNews();
	return (
		<nav className="sidebar">
			<div className="sidebar-top" data-drag>
				<ShowSidebar on={false} />
				<span className="grow" />
				<Actions
					eye={
						<IconButton
							icon="eye"
							className={cx(news && "news")}
							on={by === "activity"}
							label={t("sidebar.activity")}
							onClick={() => saveSettings({ sidebarBy: by === "activity" ? "project" : "activity" })}
						/>
					}
				/>
			</div>
			<Slot name="sidebar.top" />
			<div className="tabs">
				<AppTiles />
				{by === "activity" ? <Activity menu={menu} /> : <Projects menu={menu} />}
				{!any && <p className="muted pad">{t("sidebar.empty")}</p>}
				<Slot name="sidebar.sessions" />
			</div>
			<Slot name="sidebar.bottom" />
			<div className="sidebar-foot">
				<SpaceMenu />
				{several && <span className="space-name">{space}</span>}
				<span className="grow" />
				<IconButton
					icon="gear"
					label={t("sidebar.settings")}
					title={`${t("sidebar.settings")} (${keyLabel("mod+,")})`}
					onClick={() => showSettings()}
				/>
			</div>
			{surface}
		</nav>
	);
}

/** The window without a sidebar: the project's sessions as tabs. */
export function TopBar() {
	const [tabs, now] = useApp((s) => [beside(s), currentSession(s)] as const);
	const [menu, surface] = useSessionMenu();
	const news = useNews();
	useEffect(() => document.querySelector(".strip .on")?.scrollIntoView({ inline: "nearest", block: "nearest" }), [now?.id]);
	return (
		<header className="topbar" data-drag>
			<ShowSidebar on />
			<div className="topbar-name" data-drag>
				<b>{now ? (isScratch(now.folder) ? t("sidebar.scratch") : nameOf(now.folder)) : t("sidebar.recent")}</b>
				<small>{now?.machine?.replace(/^\w+:/, "") ?? app.get().device}</small>
			</div>
			<div className="strip">
				{tabs.map((s) => (
					<RowPart key={s.id} session={s} menu={menu} />
				))}
			</div>
			<Actions
				eye={
					<Menu className={cx("icon-button", news && "news")} title={t("sidebar.activity")} align="end" label={<Icon name="eye" />}>
						{(close) => (
							<div className="activity" onClick={(e) => (e.target as Element).closest(".tab-main") && close()}>
								<Activity menu={menu} />
							</div>
						)}
					</Menu>
				}
			/>
			{surface}
		</header>
	);
}
