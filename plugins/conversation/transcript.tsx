import { parseAppMessage } from "../apps/types.ts";
import { FindBar, holds, stepHolds, useFind, useMarks } from "./find.tsx";
import {
	attempt,
	call,
	component,
	CopyButton,
	cx,
	EntryViews,
	Icon,
	IconButton,
	loadEarlier,
	Markdown,
	memo,
	openSession,
	plainText,
	setDraft,
	showPanel,
	Slot,
	t,
	ToolCards,
	useApp,
	useEffect,
	useLayoutEffect,
	useMemo,
	useRef,
	useRegistry,
	useState,
	useView,
	viewOf,
	type Block,
	type Entry,
	type Key,
	type Message,
	type Session,
} from "puggle/page";

type Result = Extract<Message, { role: "toolResult" }>;
type Call = Extract<Block, { type: "toolCall" }>;
export type Row =
	| { kind: "user"; id: string; entry: Entry; content: Block[] }
	| { kind: "text"; id: string; text: string; entry: Entry }
	| { kind: "steps"; id: string; steps: Block[]; results: Record<string, Result> }
	| { kind: "note"; id: string; text: string; error?: boolean; detail?: string }
	| { kind: "custom"; id: string; name: string; data: any };

/** Entries as rows: runs of thoughts and calls become one row of steps. Rows of `old` that did not change stay the same objects. */
function rowsOf(entries: Entry[], old: Map<string, Row>): Row[] {
	const rows: Row[] = [];
	const owner = new Map<string, Extract<Row, { kind: "steps" }>>();
	const step = (id: string, block: Block) => {
		let last = rows.at(-1);
		if (last?.kind !== "steps") rows.push((last = { kind: "steps", id: `${id}-steps`, steps: [], results: {} }));
		(last as any).steps.push(block);
		if (block.type === "toolCall") owner.set(block.id, last as any);
	};
	for (const entry of entries) {
		if (entry.kind === "compaction") rows.push({ kind: "note", id: entry.id, text: t("transcript.compacted"), detail: entry.summary });
		else if (entry.kind === "custom") rows.push({ kind: "custom", id: entry.id, name: entry.name, data: entry.data });
		else if (entry.message.role === "toolResult") {
			const row = owner.get(entry.message.callId);
			if (row) row.results[entry.message.callId] = entry.message;
		} else if (entry.message.role === "user") rows.push({ kind: "user", id: entry.id, entry, content: entry.message.content });
		else {
			const m = entry.message;
			m.content.forEach((block, i) => {
				if (block.type === "text") {
					if (block.text.trim()) rows.push({ kind: "text", id: `${entry.id}-${i}`, text: block.text, entry });
				} else if (block.type === "toolCall" || (block.type === "thinking" && block.text.trim())) step(`${entry.id}-${i}`, block);
			});
			if (m.stop === "error") rows.push({ kind: "note", id: `${entry.id}-e`, text: m.error ?? t("error.title"), error: true });
			if (m.stop === "aborted") rows.push({ kind: "note", id: `${entry.id}-a`, text: t("transcript.stopped") });
			if (m.stop === "length") rows.push({ kind: "note", id: `${entry.id}-l`, text: t("transcript.cut") });
		}
	}
	return rows.map((row) => {
		const before = old.get(row.id);
		const same =
			before?.kind === row.kind &&
			(row.kind !== "steps" ||
				((before as typeof row).steps.length === row.steps.length &&
					Object.keys((before as typeof row).results).length === Object.keys(row.results).length));
		return same ? before : row;
	});
}

const PAGE = 120;

export function Transcript({ session }: { session: Session }) {
	const scroller = useRef<HTMLDivElement>(null);
	const content = useRef<HTMLDivElement>(null);
	const [shown, setShown] = useState(PAGE);
	const [atEnd, setAtEnd] = useState(true);
	const follow = useRef(true);
	const [entries, more, compacting, live] = useView(session.id, (v) => [v.entries, v.more, v.compacting, !!v.live] as const);
	const running = useApp((s) => !!s.running[session.id]);
	const searching = useApp((s) => s.find === session.id);
	const cache = useRef(new Map<string, Row>());
	const rows = useMemo(() => {
		const next = rowsOf(entries, cache.current);
		cache.current = new Map(next.map((r) => [r.id, r]));
		return next;
	}, [entries]);
	const toEnd = () => scroller.current?.scrollTo({ top: scroller.current.scrollHeight });
	useLayoutEffect(() => {
		toEnd();
		const observer = new ResizeObserver(() => follow.current && toEnd());
		observer.observe(content.current!);
		observer.observe(scroller.current!);
		return () => observer.disconnect();
	}, []);
	const earlier = async () => {
		const e = scroller.current!;
		const before = e.scrollHeight - e.scrollTop;
		if (more && rows.length < shown + PAGE) await loadEarlier(session.id);
		setShown((n) => n + PAGE);
		requestAnimationFrame(() => (e.scrollTop = e.scrollHeight - before));
	};
	// All of it is searched. And many steps are few rows: they may not fill the screen.
	useEffect(() => {
		if (more && (searching || scroller.current!.scrollHeight <= scroller.current!.clientHeight)) void loadEarlier(session.id, searching);
	}, [more, searching, entries]);
	const find = useFind(rows, searching);
	const index = find.active ? rows.findIndex((r) => r.id === find.active) : -1;
	// What was found may be older than what is drawn.
	const from = Math.max(0, Math.min(rows.length - shown, index < 0 ? Infinity : index - 5));
	const visible = rows.slice(from);
	useMarks(content, find, from >= 0 && index >= from);
	useEffect(() => void (find.active && (follow.current = false)), [find.active, find.wanted]);
	return (
		<>
			{searching && <FindBar find={find} />}
			<div
				className="transcript"
				ref={scroller}
				onScroll={(e) => {
					const { scrollHeight, scrollTop, clientHeight } = e.currentTarget;
					follow.current = scrollHeight - scrollTop - clientHeight < 60;
					if (follow.current !== atEnd) setAtEnd(follow.current);
				}}
			>
				<div className="column" ref={content}>
					{(from > 0 || more) && (
						<button type="button" className="ghost center" onClick={earlier}>
							{t("transcript.earlier")}
						</button>
					)}
					{visible.map((row) => (
						<RowView key={row.id} row={row} session={session.id} running={running} wanted={row.id === find.active ? find.wanted : ""} />
					))}
					{live && <Live session={session.id} />}
					{compacting && (
						<div className="note">
							<span className="pulse" />
							{t("transcript.compacting")}
						</div>
					)}
					{running && !compacting && <Working session={session.id} />}
					<Slot name="transcript.end" session={session} />
				</div>
				{!atEnd && (
					<button
						type="button"
						className="to-end"
						title={t("transcript.latest")}
						aria-label={t("transcript.latest")}
						onClick={() => {
							follow.current = true;
							setAtEnd(true);
							toEnd();
						}}
					>
						<Icon name="down" />
					</button>
				)}
			</div>
		</>
	);
}

/** What it does, for how long, and how to stop it. */
function Working({ session }: { session: string }) {
	const since = useApp((s) => s.since[session]);
	const [, tick] = useState(0);
	useEffect(() => {
		const timer = setInterval(() => tick((n) => n + 1), 1000);
		return () => clearInterval(timer);
	}, []);
	const seconds = since ? Math.floor((Date.now() - since) / 1000) : 0;
	return (
		<div className="working" title={t("transcript.interrupt")}>
			<span className="shimmer">{t("transcript.working")}…</span>
			{since && (
				<small>
					{seconds >= 60 ? `${Math.floor(seconds / 60)}m ` : ""}
					{seconds % 60}s
				</small>
			)}
		</div>
	);
}

/** The useful part of arguments still on their way. */
const peek = (input = "") =>
	(input.match(/"(?:command|path|task|title)"\s*:\s*"((?:[^"\\]|\\.)*)/)?.[1] ?? "")
		.replace(/\\n/g, " ")
		.replace(/\\(.)/g, "$1")
		.slice(0, 160);

function Live({ session }: { session: string }) {
	const live = useView(session, (v) => v.live);
	if (!live) return null;
	return (
		<div className="row row-live">
			{live.blocks.map((b, i) =>
				b.type === "text" ? (
					<div key={i} className="answer">
						<Markdown text={b.text} />
					</div>
				) : b.type === "thinking" ? (
					<div key={i} className="live-thought">
						<span className="shimmer">{t("transcript.thinking")}…</span>
						{i === live.blocks.length - 1 && <p>{b.text.slice(-280)}</p>}
					</div>
				) : b.type === "toolCall" ? (
					<div key={i} className="step-head">
						<span className="step-icon">
							<Icon name={kindOf(b.name).icon} size={14} />
						</span>
						<b className="shimmer">{verb(b.name)}</b>
						<span className="summary">{peek(live.inputs[b.id])}</span>
					</div>
				) : null,
			)}
		</div>
	);
}

const MessagePart = component("message", UserMessage);
const AnswerPart = component("answer", Answer);
const StepsPart = component("steps", Steps);

const RowView = memo(
	function RowView({ row, session, running, wanted }: { row: Row; session: string; running: boolean; wanted: string }) {
		return (
			<div className={cx(`row row-${row.kind}`, wanted && "now")} data-row={row.id}>
				{row.kind === "user" ? (
					<MessagePart row={row} session={session} running={running} />
				) : row.kind === "text" ? (
					<AnswerPart row={row} session={session} />
				) : row.kind === "steps" ? (
					<StepsPart row={row} session={session} running={running} wanted={wanted} />
				) : row.kind === "custom" ? (
					<Custom row={row} session={session} />
				) : (
					<details className={cx("note", row.error && "error")}>
						<summary>
							{row.error && <Icon name="warn" />}
							{row.text}
						</summary>
						{row.detail && <Markdown text={row.detail} />}
					</details>
				)}
			</div>
		);
		// What runs only matters to rows that show it.
	},
	(a, b) =>
		a.row === b.row &&
		a.session === b.session &&
		a.wanted === b.wanted &&
		(a.running === b.running || a.row.kind === "text" || a.row.kind === "note" || a.row.kind === "custom"),
);

function Custom({ row, session }: { row: Extract<Row, { kind: "custom" }>; session: string }) {
	const View = useRegistry(EntryViews).find((v) => v.id === row.name)?.value;
	return View ? <View data={row.data} session={session} /> : null;
}

/** What a mention stands for, or — in a conversation from before messages had their sender — another agent's message. */
function special(text: string) {
	const m = text.match(/^<agent-message kind="\w+" session="([\w-]+)" title="([^"]*)">\n([\s\S]*)\n<\/agent-message>$/);
	if (m) return { session: m[1], from: m[2], text: m[3] };
	const list = text.match(/^<mentions>([\s\S]*)<\/mentions>$/);
	try {
		return list ? { mentions: JSON.parse(list[1]) as { kind: string; id: string; title?: string }[] } : null;
	} catch {
		return null;
	}
}
function UserText({ text }: { text: string }) {
	const found = special(text);
	if (!found) return <p>{text}</p>;
	if ("from" in found)
		return (
			<div className="from-agent">
				<button type="button" className="chip" onClick={() => openSession(found.session!)}>
					<Icon name="agent" size={13} />
					{found.from}
				</button>
				<Markdown text={found.text!} />
			</div>
		);
	return (
		<div className="mentions">
			{found.mentions!.map((m) => (
				<button key={m.kind + m.id} type="button" className="chip" disabled={m.kind !== "session"} onClick={() => openSession(m.id)}>
					<Icon name={m.kind === "session" ? "agent" : "spark"} size={13} />
					{m.title || m.id}
				</button>
			))}
		</div>
	);
}

/** An app's message: its name, its words and, when it names one, the thing it is about. */
function AppMessage({ message, content }: { message: NonNullable<ReturnType<typeof parseAppMessage>>; content: Block[] }) {
	const { app, text, data } = message;
	const icon = APP_ICONS[app.id] ?? "puzzle";
	return (
		<div className="from-app">
			<div className="from-app-head">
				<span className="from-app-icon">
					<Icon name={icon} size={13} />
				</span>
				<b>{app.name}</b>
			</div>
			{text && <Markdown text={text} />}
			{content.map((b, i) => (b.type === "image" ? <img key={i} src={`data:${b.mime};base64,${b.data}`} alt="" /> : null))}
			{data?.thingId && (
				<button type="button" className="chip" onClick={() => showPanel("things", data.thingId)}>
					<Icon name={icon} size={13} />
					{String(data.title ?? app.name)}
				</button>
			)}
		</div>
	);
}
const APP_ICONS: Record<string, string> = {
	widget: "globe",
	board: "edit",
	markdown: "doc",
	document: "doc",
	changes: "diff",
	terminal: "terminal",
};

function UserMessage({ row, session, running }: { row: Extract<Row, { kind: "user" }>; session: string; running: boolean }) {
	const from = row.entry.kind === "message" && row.entry.message.role === "user" ? row.entry.message.from : undefined;
	const words = row.content.flatMap((b) => (b.type === "text" ? [b.text] : [])).join("\n\n");
	if (from?.kind === "app")
		return <AppMessage message={{ app: { id: from.app, name: from.name }, text: words, data: from.data }} content={row.content} />;
	if (from?.kind === "agent")
		return (
			<div className="user">
				<div className="bubble">
					<div className="from-agent">
						<button type="button" className="chip" onClick={() => openSession(from.session)}>
							<Icon name="agent" size={13} />
							{from.title}
						</button>
						<Markdown text={words} />
					</div>
				</div>
			</div>
		);
	// A conversation from before messages had their sender: the tags were in the words.
	const app = row.content.flatMap((b) => (b.type === "text" ? [parseAppMessage(b.text)] : [])).find(Boolean);
	if (app) return <AppMessage message={app} content={row.content} />;
	const again = async () => {
		const end = await attempt(
			call<{ entries: Entry[]; more: boolean }>("session.rewind", { sessionId: session, entryId: row.entry.parentId }),
		);
		if (!end) return;
		viewOf(session).set(end);
		setDraft(session, { text: plainText(row.content), images: row.content.filter((b) => b.type === "image") });
	};
	return (
		<div className="user">
			<div className="bubble">
				{row.content.map((b, i) =>
					b.type === "text" ? (
						<UserText key={i} text={b.text} />
					) : b.type === "image" ? (
						<img key={i} src={`data:${b.mime};base64,${b.data}`} alt="" />
					) : null,
				)}
			</div>
			<div className="actions">
				{!running && <IconButton icon="edit" label={t("transcript.edit")} onClick={again} />}
				<CopyButton text={plainText(row.content)} />
			</div>
		</div>
	);
}

function Answer({ row, session }: { row: Extract<Row, { kind: "text" }>; session: string }) {
	return (
		<div className="answer">
			<Markdown text={row.text} />
			<div className="actions">
				<CopyButton text={row.text} />
				<IconButton
					icon="branch"
					label={t("transcript.forkHere")}
					onClick={async () => {
						const copy = await attempt(call<Session>("session.fork", { sessionId: session, entryId: row.entry.id }));
						if (copy) void openSession(copy.id);
					}}
				/>
				<Slot name="answer.actions" text={row.text} entry={row.entry} session={session} />
			</div>
		</div>
	);
}

/** What a tool does, for a person: an icon and a verb. A plugin's tool goes by its own name. */
function kindOf(name: string): { icon: string; verb?: Key } {
	switch (name.toLowerCase()) {
		case "read":
			return { icon: "file", verb: "did.read" };
		case "write":
			return { icon: "edit", verb: "did.write" };
		case "edit":
			return { icon: "edit", verb: "did.edit" };
		case "bash":
		case "run_script":
			return { icon: "terminal", verb: "did.run" };
		case "terminal":
			return { icon: "terminal" };
		case "subagent":
			return { icon: "agent", verb: "did.agent" };
		case "sessions":
			return { icon: "agent" };
		case "things":
		case "docs":
			return { icon: "doc" };
		case "generate_image":
			return { icon: "image" };
		default:
			return { icon: "puzzle" };
	}
}
const verb = (name: string) => {
	const v = kindOf(name).verb;
	return v ? t(v) : name;
};

/** How many calls of a run show before the earlier ones fold away. */
const SHOWN = 6;
function Steps({
	row: { steps, results },
	session,
	running,
	wanted,
}: {
	row: Extract<Row, { kind: "steps" }>;
	session: string;
	running: boolean;
	wanted: string;
}) {
	const [open, setOpen] = useState(false);
	const holding = steps.map((s) => (s.type === "toolCall" ? stepHolds(s, results[s.id], wanted) : holds((s as any).text, wanted)));
	const all = open || steps.length <= SHOWN + 1 || holding.slice(0, -SHOWN).includes(true);
	const hidden = all ? 0 : steps.length - SHOWN;
	const failed = steps.slice(0, hidden).some((s) => s.type === "toolCall" && results[s.id]?.isError);
	return (
		<div className="steps">
			{hidden > 0 && (
				<button type="button" className="step-head" onClick={() => setOpen(true)}>
					<span className="step-icon">
						<Icon name="more" size={14} />
					</span>
					{t("transcript.earlierSteps", { count: hidden })}
					{failed && <span className="dot" />}
				</button>
			)}
			{steps.slice(hidden).map((s, i) =>
				s.type === "toolCall" ? (
					<CallView key={s.id} call={s} result={results[s.id]} running={running} session={session} found={holding[hidden + i]} />
				) : (
					<details key={`t${hidden + i}`} className="step" open={holding[hidden + i] || undefined}>
						<summary className="step-head">
							<span className="step-icon">
								<Icon name="spark" size={14} />
							</span>
							<b>{t("transcript.thought")}</b>
							<span className="summary">{(s as any).text.trim().split("\n")[0].replace(/\*\*/g, "")}</span>
						</summary>
						<Markdown text={(s as any).text} />
					</details>
				),
			)}
		</div>
	);
}

function summary(input: any): string {
	if (!input || typeof input !== "object") return "";
	return String(
		input.command ??
			input.path ??
			input.file_path ??
			input.name ??
			input.title ??
			input.action ??
			Object.values(input).find((v) => typeof v === "string") ??
			"",
	)
		.split("\n")[0]
		.slice(0, 200);
}
/** What came of it, in a word or two. */
function Outcome({ name, result, diff }: { name: string; result?: Result; diff?: string }) {
	if (diff) {
		const lines = diff.split("\n").filter((l) => !/^(\+\+\+|---)/.test(l));
		return (
			<span className="outcome">
				<span className="added">+{lines.filter((l) => l[0] === "+").length}</span>{" "}
				<span className="removed">−{lines.filter((l) => l[0] === "-").length}</span>
			</span>
		);
	}
	const text = result?.content
		.map((b) => (b.type === "text" ? b.text : ""))
		.join("\n")
		.trimEnd();
	if (!text) return null;
	if (result!.isError)
		return (
			<span className="outcome removed">
				{text
					.split("\n")
					.findLast((l) => l.trim())!
					.slice(0, 90)}
			</span>
		);
	return /^(read|bash)$/.test(name) ? <span className="outcome">{t("transcript.lines", { count: text.split("\n").length })}</span> : null;
}

const CallView = memo(function CallView({
	call: c,
	result,
	running,
	session,
	found,
}: {
	call: Call;
	result?: Result;
	running: boolean;
	session: string;
	found: boolean;
}) {
	const [output, before] = useView(session, (v) => [v.output[c.id], v.details[c.id]] as const);
	const Card = useRegistry(ToolCards).find((x) => x.id === c.name)?.value;
	const details = result?.details ?? before;
	const pending = !result && running;
	const diff = typeof details?.diff === "string" ? (details.diff as string) : undefined;
	const [open, setOpen] = useState<boolean>();
	// A small change is worth seeing at once.
	const expanded = open ?? (found || (!!diff && !!Card && diff.length < 6000 && diff.split("\n").length < 42));
	return (
		<div className={cx("step", result?.isError && "error")}>
			<div className="step-line">
				<button type="button" className="step-head" aria-expanded={expanded} onClick={() => setOpen(!expanded)}>
					<span className="step-icon">
						<Icon name={result?.isError ? "warn" : kindOf(c.name).icon} size={14} />
					</span>
					<b className={cx(pending && "shimmer")}>{verb(c.name)}</b>
					<span className={cx("summary", /bash|read|write|edit/i.test(c.name) && "code-chip")}>{summary(c.arguments)}</span>
					<Outcome name={c.name.toLowerCase()} result={result} diff={diff} />
					<span className={cx("chevron", expanded && "open")}>
						<Icon name="chevron" size={11} />
					</span>
				</button>
				{details?.sessionId && (
					<button type="button" className="chip" onClick={() => openSession(details.sessionId)}>
						<Icon name="agent" size={13} />
						{t("session.subagent")}
					</button>
				)}
				{details?.thingId && (
					<button type="button" className="chip" onClick={() => showPanel("things", details.thingId)}>
						<Icon name="doc" size={13} />
						{t("panel.documents")}
					</button>
				)}
			</div>
			{expanded && (
				<div className="step-body">
					{Card ? (
						<Card callId={c.id} name={c.name} input={c.arguments} result={result} output={output} details={details} session={session} />
					) : (
						<>
							<pre className="input">
								{c.name.toLowerCase() === "bash"
									? c.arguments.command
									: c.name === "run_script"
										? c.arguments.code
										: JSON.stringify(c.arguments, null, 2)}
							</pre>
							{result ? (
								result.content.map((b, i) =>
									b.type === "image" ? (
										<img key={i} src={`data:${b.mime};base64,${b.data}`} alt="" />
									) : b.type === "text" ? (
										<pre key={i}>{b.text.slice(0, 50_000)}</pre>
									) : null,
								)
							) : (
								<pre>{output ?? t("transcript.running")}</pre>
							)}
						</>
					)}
				</div>
			)}
		</div>
	);
});
