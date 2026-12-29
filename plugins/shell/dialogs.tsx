import {
	app,
	attempt,
	Button,
	call,
	Commands,
	component,
	cx,
	Icon,
	IconButton,
	keyLabel,
	plain,
	Modal,
	nameOf,
	native,
	openSession,
	selectSpace,
	sure,
	t,
	titleOf,
	useApp,
	useEffect,
	useMemo,
	useRef,
	useRegistry,
	useState,
} from "puggle/page";

/** Things of a place, edited where the place is. The plugin `things` gives it. */
export const PlaceThings = component<{ place: string }>("place-things", () => null);

interface Item {
	id: string;
	group: string;
	title: string;
	detail?: string;
	keys?: string;
	run(): unknown;
}

/** Without case and accents, as the index of messages reads them. */
const fold = (text: string) => text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();

export function Palette() {
	const [query, setQuery] = useState("");
	const [hits, setHits] = useState<any[]>([]);
	const [active, setActive] = useState(0);
	const list = useRef<HTMLDivElement>(null);
	const commands = useRegistry(Commands);
	const [sessions, engine, keys] = useApp((s) => [s.sessions, s.commands, s.keys] as const);
	const close = () => app.set({ dialog: null });
	useEffect(() => {
		let current = true;
		const timer = setTimeout(async () => {
			const found = query.trim().length > 1 ? await call<any[]>("app.search", { text: query }).catch(() => []) : [];
			if (current) setHits(found);
		}, 80);
		return () => {
			current = false;
			clearTimeout(timer);
		};
	}, [query]);
	const items = useMemo<Item[]>(() => {
		const wanted = fold(query).split(/\s+/).filter(Boolean);
		const match = (text: string) => {
			const folded = fold(text);
			return wanted.every((w) => folded.includes(w));
		};
		return [
			...sessions
				.filter((s) => !s.parentId && match(`${s.title} ${s.folder}`))
				.slice(0, wanted.length ? 8 : 5)
				.map((s) => ({
					id: s.id,
					group: t("palette.sessions"),
					title: titleOf(s),
					detail: nameOf(s.folder),
					run: () => openSession(s.id),
				})),
			...commands
				.filter((c) => match(plain(c.value.title)))
				.map((c) => ({
					id: c.id,
					group: c.value.group ? plain(c.value.group) : t("palette.commands"),
					title: plain(c.value.title),
					keys: (c.id in keys ? keys[c.id] : c.value.keys) || undefined,
					run: c.value.run,
				})),
			...engine
				.filter((c) => match(plain(c.title)))
				.map((c) => ({
					id: `engine:${c.id}`,
					group: t("palette.commands"),
					title: plain(c.title),
					run: () => attempt(call("commands.run", { id: c.id })),
				})),
			...hits.map((h) => ({
				id: h.entryId,
				group: t("palette.messages"),
				title: h.snippet,
				detail: h.title,
				run: () => openSession(h.sessionId),
			})),
		];
	}, [query, hits, sessions, commands, engine, keys]);
	const run = (item?: Item) => {
		if (!item) return;
		close();
		void item.run();
	};
	const move = (by: number) => {
		const next = (active + by + items.length) % items.length;
		setActive(next);
		list.current!.querySelectorAll(".palette-row")[next]?.scrollIntoView({ block: "nearest" });
	};
	return (
		<Modal className="palette" label={t("palette.placeholder")} close={close}>
			<div className="palette-field">
				<Icon name="search" />
				<input
					data-autofocus
					value={query}
					placeholder={t("palette.placeholder")}
					onChange={(e) => {
						setQuery(e.currentTarget.value);
						setActive(0);
					}}
					onKeyDown={(e) => {
						if ((e.key === "ArrowDown" || e.key === "ArrowUp") && items.length) {
							e.preventDefault();
							move(e.key === "ArrowDown" ? 1 : -1);
						}
						if (e.key === "Enter" && !e.nativeEvent.isComposing) run(items[active]);
					}}
				/>
			</div>
			<div className="palette-list" ref={list}>
				{!items.length && <p className="muted pad">{t("palette.none")}</p>}
				{items.map((item, i) => (
					<div key={item.id}>
						{items[i - 1]?.group !== item.group && <div className="group">{item.group}</div>}
						<button
							type="button"
							className={cx("palette-row", i === active && "on")}
							onPointerMove={() => i !== active && setActive(i)}
							onClick={() => run(item)}
						>
							<span>{item.title}</span>
							<small>{item.detail}</small>
							{item.keys && <kbd>{keyLabel(item.keys)}</kbd>}
						</button>
					</div>
				))}
			</div>
		</Modal>
	);
}

const colors = ["dusk", "ember", "moss", "tide", "iris", "rose", "stone"];

export function SpaceDialog({ id }: { id: string }) {
	const { spaces } = app.get();
	const old = spaces.find((s) => s.id === id);
	const [name, setName] = useState(old?.name ?? "");
	const [color, setColor] = useState(old?.color ?? colors[spaces.length % colors.length]);
	const [folder, setFolder] = useState(old?.folder ?? null);
	const close = () => app.set({ dialog: null });
	const save = async (e: React.FormEvent) => {
		e.preventDefault();
		if (!name.trim()) return;
		const saved = await attempt(
			call("spaces.save", {
				id: old?.id ?? "",
				name: name.trim(),
				color,
				icon: old?.icon ?? "",
				folder,
				position: old?.position ?? spaces.length,
			}),
		);
		if (!saved) return;
		close();
		if (!old) selectSpace(saved.id);
	};
	const remove = async () => {
		if (!(await sure(t("space.delete"), t("space.deleteConfirm", { name: old!.name })))) return;
		await attempt(call("spaces.delete", { id: old!.id }));
		close();
	};
	const title = t(old ? "space.edit" : "sidebar.newSpace");
	return (
		<Modal className="question" label={title} close={close}>
			<h2>{title}</h2>
			<form onSubmit={save}>
				<label>
					{t("space.name")}
					<input className="field" data-autofocus value={name} onChange={(e) => setName(e.currentTarget.value)} />
				</label>
				<div className="label">
					{t("space.color")}
					<div className="swatches">
						{colors.map((c) => (
							<button
								key={c}
								type="button"
								className={cx("space-dot", c === color && "on")}
								data-space={c}
								aria-label={c}
								aria-pressed={c === color}
								onClick={() => setColor(c)}
							/>
						))}
					</div>
				</div>
				<div className="label">
					{t("space.folder")}
					<div className="inline">
						<Button
							className="wide"
							icon="folder"
							onClick={async () => {
								const f = await native<string | null>("pickFolder");
								if (f) setFolder(f);
							}}
						>
							{folder ?? t("space.noFolder")}
						</Button>
						{folder && <IconButton icon="x" label={t("action.delete")} onClick={() => setFolder(null)} />}
					</div>
				</div>
				{old && <PlaceThings place={`space:${old.id}`} />}
				<div className="buttons">
					{old && spaces.length > 1 && (
						<>
							<Button danger onClick={remove}>
								{t("action.delete")}
							</Button>
							<span className="grow" />
						</>
					)}
					<Button onClick={close}>{t("action.cancel")}</Button>
					<Button primary type="submit">
						{t("action.save")}
					</Button>
				</div>
			</form>
		</Modal>
	);
}
