import {
	Button,
	call,
	cx,
	definePage,
	ErrorNote,
	FileViewers,
	highlighted,
	Icon,
	IconButton,
	Markdown,
	sure,
	t,
	togglePanel,
	useHighlighter,
	useLoad,
	useRegistry,
	useState,
	useTarget,
	worked,
	type Session,
} from "puggle/page";

const pictures: Record<string, string> = {
	png: "image/png",
	jpg: "image/jpeg",
	jpeg: "image/jpeg",
	gif: "image/gif",
	webp: "image/webp",
	svg: "image/svg+xml",
};
const kinds: Record<string, string> = {
	ts: "typescript",
	tsx: "typescript",
	js: "javascript",
	mjs: "javascript",
	jsx: "javascript",
	rs: "rust",
	py: "python",
	md: "markdown",
	sh: "bash",
	yml: "yaml",
	toml: "ini",
	html: "xml",
	svg: "xml",
	h: "c",
	cc: "cpp",
	kt: "kotlin",
	rb: "ruby",
};
const ending = (path: string) => path.split(".").pop()!.toLowerCase();
interface File {
	path: string;
	text?: string;
	base64?: string;
}

function Files({ session }: { session: Session }) {
	const [path, setPath] = useState<string | null>(null);
	const [query, setQuery] = useState("");
	const { value: found = [] } = useLoad(
		() => (query.trim() ? call<string[]>("files.find", { sessionId: session.id, text: query.trim() }) : Promise.resolve([])),
		[query],
	);
	useTarget("files", setPath);
	if (path) return <OpenFile session={session} path={path} close={() => setPath(null)} />;
	return (
		<div className="panel-fill">
			<div className="panel-bar">
				<input
					className="field"
					value={query}
					placeholder={t("files.search")}
					aria-label={t("files.search")}
					onChange={(e) => setQuery(e.currentTarget.value)}
				/>
			</div>
			<div className="scroll tree">
				{query.trim() ? (
					found.length ? (
						found.map((f) => (
							<button key={f} type="button" className="tree-row" onClick={() => setPath(f)}>
								<Icon name="file" size={14} />
								{f}
							</button>
						))
					) : (
						<p className="empty">{t("palette.none")}</p>
					)
				) : (
					<Folder session={session} path="" open={setPath} />
				)}
			</div>
		</div>
	);
}
function Folder({ session, path, open }: { session: Session; path: string; open(path: string): void }) {
	const { value: rows = [], error } = useLoad(
		() => call<{ name: string; dir: boolean }[]>("files.list", { sessionId: session.id, path: path || "." }),
		[session.id, path],
	);
	const [shown, setShown] = useState<Record<string, boolean>>({});
	if (error) return <ErrorNote text={error} />;
	return (
		<>
			{rows.map((r) => {
				const full = path ? `${path}/${r.name}` : r.name;
				return (
					<div key={r.name}>
						<button
							type="button"
							className="tree-row"
							onClick={() => (r.dir ? setShown({ ...shown, [r.name]: !shown[r.name] }) : open(full))}
						>
							{r.dir ? (
								<span className={cx("chevron", shown[r.name] && "open")}>
									<Icon name="chevron" size={12} />
								</span>
							) : (
								<Icon name="file" size={14} />
							)}
							{r.name}
						</button>
						{shown[r.name] && (
							<div className="nested">
								<Folder session={session} path={full} open={open} />
							</div>
						)}
					</div>
				);
			})}
		</>
	);
}
function OpenFile({ session, path, close }: { session: Session; path: string; close(): void }) {
	const { value: file, error, reload } = useLoad(() => call<File>("files.read", { sessionId: session.id, path }), [session.id, path]);
	const [draft, setDraft] = useState<string | null>(null);
	const viewers = useRegistry(FileViewers);
	const Viewer = file && viewers.findLast((v) => v.value.matches({ ...file, path }))?.value.component;
	const leave = async () => {
		if (draft !== null && draft !== file?.text && !(await sure(t("files.unsaved"), path))) return;
		close();
	};
	const save = async () => {
		if (!(await worked(call("files.write", { sessionId: session.id, path, text: draft })))) return;
		reload();
		setDraft(null);
	};
	return (
		<div className="panel-fill">
			<div className="panel-bar">
				<button type="button" className="icon-button" aria-label={t("action.back")} onClick={leave}>
					<span className="flip">
						<Icon name="chevron" />
					</span>
				</button>
				<b className="path" title={path}>
					{path}
				</b>
				<span className="grow" />
				{draft === null ? (
					file?.text !== undefined && <IconButton icon="edit" label={t("documents.edit")} onClick={() => setDraft(file.text!)} />
				) : (
					<>
						<Button onClick={() => setDraft(null)}>{t("action.cancel")}</Button>
						<Button primary onClick={save}>
							{t("action.save")}
						</Button>
					</>
				)}
			</div>
			<ErrorNote text={error} />
			{draft !== null ? (
				<textarea
					className="editor"
					spellCheck={false}
					value={draft}
					onChange={(e) => setDraft(e.currentTarget.value)}
					onKeyDown={(e) => {
						if ((e.metaKey || e.ctrlKey) && e.key === "s") {
							e.preventDefault();
							e.stopPropagation();
							void save();
						}
					}}
				/>
			) : (
				<div className="scroll">{file && Viewer && <Viewer {...file} path={path} />}</div>
			)}
		</div>
	);
}

function Source({ path, text = "" }: File) {
	useHighlighter();
	const html = highlighted(text, kinds[ending(path)] ?? ending(path));
	// biome-ignore lint/security/noDangerouslySetInnerHtml: highlight.js escapes the text it colours
	return html ? <pre className="source" dangerouslySetInnerHTML={{ __html: html }} /> : <pre className="source">{text}</pre>;
}
const Picture = ({ path, text, base64 }: File) => (
	<img
		className="preview"
		src={`data:${pictures[ending(path)]};base64,${base64 ?? btoa(String.fromCharCode(...new TextEncoder().encode(text)))}`}
		alt={path}
	/>
);

export default definePage((page) => {
	page.panel({ id: "files", title: t("panel.files"), icon: "folder", order: 2, component: Files });
	page.command({ id: "files", title: t("panel.files"), keys: "mod+shift+e", run: () => togglePanel("files") });
	page.fileViewer({ id: "binary", order: 0, matches: () => true, component: () => <p className="empty">{t("files.binary")}</p> });
	page.fileViewer({ id: "source", order: 1, matches: (f) => f.text !== undefined, component: Source });
	page.fileViewer({
		id: "markdown",
		order: 2,
		matches: (f) => f.text !== undefined && /\.(md|markdown)$/i.test(f.path),
		component: ({ text }) => (
			<div className="pad">
				<Markdown text={text!} />
			</div>
		),
	});
	page.fileViewer({ id: "picture", order: 2, matches: (f) => ending(f.path) in pictures, component: Picture });
});
