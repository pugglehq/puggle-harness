import {
	ask,
	attempt,
	call,
	cx,
	definePage,
	Icon,
	IconButton,
	plain,
	Menu,
	MenuRow,
	Modal,
	onEvent,
	sure,
	Switch,
	t,
	texts,
	ThingViews,
	togglePanel,
	useEffect,
	useLoad,
	useRegistry,
	useState,
	useTarget,
	useView,
	worked,
	type Session,
	type Thing,
} from "puggle/page";

const say = texts({
	new: "New",
	versions: "Versions",
	global: "Everywhere",
	globalText: "These apply to every space and session. Each space can add its own.",
	none: "Nothing here",
	noView: "No plugin can display this item",
});
interface KindRow {
	id: string;
	title: any;
	icon: string;
	places: string[];
}
const useKinds = (place: string) =>
	(useLoad(() => call<KindRow[]>("things.kinds"), []).value ?? []).filter((k) => k.places.includes(place));

function NewThing({ place, kinds, made }: { place: string; kinds: KindRow[]; made(t: Thing): void }) {
	const make = async (k: KindRow) => {
		const title = await ask({ kind: "input", title: plain(k.title), placeholder: t("space.name") });
		const thing = title && (await attempt(call<Thing>("things.make", { kind: k.id, place, title })));
		if (thing) made(thing);
	};
	return (
		<Menu
			className="button"
			label={
				<>
					<Icon name="plus" size={13} />
					{say("new")}
				</>
			}
		>
			{(close) =>
				kinds.map((k) => (
					<MenuRow
						key={k.id}
						icon={k.icon}
						onClick={() => {
							close();
							void make(k);
						}}
					>
						{plain(k.title)}
					</MenuRow>
				))
			}
		</Menu>
	);
}
const iconOf = (kinds: KindRow[], kind: string) => kinds.find((k) => k.id === kind)?.icon ?? "doc";

function ThingsPanel({ session }: { session: Session }) {
	const [open, setOpen] = useState<string | null>(null);
	const things = useView(session.id, (v) => v.things);
	const kinds = useKinds("session");
	useTarget("things", setOpen);
	const current = things.find((x) => x.id === open);
	if (current) return <OpenThing key={current.id} thing={current} close={() => setOpen(null)} />;
	return (
		<div className="panel-fill">
			<div className="panel-bar">
				<NewThing place={`session:${session.id}`} kinds={kinds} made={(x) => setOpen(x.id)} />
			</div>
			<div className="scroll">
				{things.length ? (
					things.map((x) => (
						<button key={x.id} type="button" className="doc-row" onClick={() => setOpen(x.id)}>
							<Icon name={iconOf(kinds, x.kind)} />
							<span className="card-text">
								<b>{x.title}</b>
								<small>{t("documents.version", { version: x.version })}</small>
							</span>
						</button>
					))
				) : (
					<p className="empty">{t("documents.empty")}</p>
				)}
			</div>
		</div>
	);
}

/** One thing: its name, versions and the view of its kind. */
export function OpenThing({ thing, close }: { thing: Thing; close(): void }) {
	const View = useRegistry(ThingViews).find((v) => v.id === thing.kind)?.value;
	return (
		<div className="panel-fill">
			<div className="panel-bar">
				<button type="button" className="icon-button" aria-label={t("action.back")} onClick={close}>
					<span className="flip">
						<Icon name="chevron" />
					</span>
				</button>
				<button
					type="button"
					className="path"
					onClick={async () => {
						const title = await ask({ kind: "input", title: t("session.rename"), placeholder: thing.title });
						if (title) await attempt(call("things.write", { id: thing.id, title }));
					}}
				>
					<b>{thing.title}</b>
				</button>
				<Menu className="chip" title={say("versions")} label={t("documents.version", { version: thing.version })}>
					{(done) => <Versions thing={thing} close={done} />}
				</Menu>
				<span className="grow" />
				<IconButton
					icon="trash"
					label={t("action.delete")}
					onClick={async () => {
						if ((await sure(t("action.delete"), thing.title)) && (await worked(call("things.delete", { id: thing.id })))) close();
					}}
				/>
			</div>
			{View ? <View thing={thing} close={close} /> : <p className="empty">{say("noView")}</p>}
		</div>
	);
}
function Versions({ thing, close }: { thing: Thing; close(): void }) {
	const { value: rows = [] } = useLoad(() => call<any[]>("things.versions", { id: thing.id }), []);
	return (
		<>
			{rows.map((v) => (
				<MenuRow
					key={v.version}
					on={v.version === thing.version}
					detail={new Date(v.createdAt).toLocaleString("en")}
					onClick={async () => {
						close();
						if (v.version !== thing.version) await attempt(call("things.restore", { id: thing.id, version: v.version }));
					}}
				>
					{t("documents.version", { version: v.version })}
				</MenuRow>
			))}
		</>
	);
}

/** The things of a space or of Global: what counts in every session below. */
function PlaceThings({ place }: { place: string }) {
	const kinds = useKinds(place.split(":")[0]);
	const { value: things = [], reload } = useLoad(() => call<Thing[]>("things.list", { place }), [place]);
	const [open, setOpen] = useState<string | null>(null);
	useEffect(() => onEvent((e) => (e.type === "thing" || e.type === "thingDeleted") && reload()), []);
	const current = things.find((x) => x.id === open);
	return (
		<div className="place-things">
			{!things.length && <p className="muted">{say("none")}</p>}
			{things.map((x) => (
				<div key={x.id} className={cx("card row-card", x.disabled && "off")}>
					<Icon name={iconOf(kinds, x.kind)} />
					<button type="button" className="card-text" onClick={() => setOpen(x.id)}>
						<b>{x.title}</b>
						<small>{plain(kinds.find((k) => k.id === x.kind)?.title ?? x.kind)}</small>
					</button>
					<Switch label={x.title} on={!x.disabled} onChange={(on) => attempt(call("things.write", { id: x.id, disabled: !on }))} />
				</div>
			))}
			<NewThing place={place} kinds={kinds} made={(x) => setOpen(x.id)} />
			{current && (
				<Modal className="thing-dialog" label={current.title} close={() => setOpen(null)}>
					<OpenThing key={current.id} thing={current} close={() => setOpen(null)} />
				</Modal>
			)}
		</div>
	);
}
const Global = () => (
	<>
		<p className="muted">{say("globalText")}</p>
		<PlaceThings place="global" />
	</>
);

export default definePage((page) => {
	page.panel({ id: "things", title: t("panel.documents"), icon: "doc", order: 4, component: ThingsPanel });
	page.command({ id: "things", title: t("panel.documents"), keys: "mod+shift+d", run: () => togglePanel("things") });
	page.replace("place-things", PlaceThings);
	page.settings({ id: "global", title: say("global"), icon: "globe", order: 10, component: Global });
});
