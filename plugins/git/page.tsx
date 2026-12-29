import {
	ask,
	Button,
	call,
	definePage,
	ErrorNote,
	Icon,
	IconButton,
	send,
	t,
	togglePanel,
	useApp,
	useEffect,
	useLoad,
	useRef,
	useState,
	worked,
	type Session,
	type ToolView,
} from "puggle/page";
import { Diff, type Line } from "./diff.tsx";

interface Comment {
	file: string;
	line: number;
	side: "old" | "new";
	code: string;
	text: string;
}

function Changes({ session }: { session: Session }) {
	const [commit, setCommit] = useState("");
	const [comments, setComments] = useState<Comment[]>([]);
	const { value: c, error, reload } = useLoad(() => call("vcs.changes", { sessionId: session.id }), [session.id]);
	const { value: older = "" } = useLoad(
		() => (commit ? call<string>("vcs.commit", { sessionId: session.id, vcs: c?.vcs, id: commit }) : Promise.resolve("")),
		[commit],
	);
	const running = useApp((s) => !!s.running[session.id]);
	const before = useRef(running);
	// The agent has just stopped: what it changed is there now.
	useEffect(() => {
		if (before.current && !running) reload();
		before.current = running;
	}, [running]);
	const place = (l: Line) => ({ line: (l.new ?? l.old)!, side: l.new === undefined ? ("old" as const) : ("new" as const) });
	const sendAll = async () => {
		const list = comments
			.map((x) => `- ${x.file}:${x.line}${x.side === "old" ? " (removed line)" : ""} \`${x.code.trim()}\`\n  ${x.text}`)
			.join("\n");
		if (await worked(send(session.id, `${t("changes.review")}\n\n${list}`))) setComments([]);
	};
	return (
		<div className="panel-fill">
			<div className="panel-bar">
				{c?.repository && (
					<>
						<Icon name="branch" />
						<b>{c.branch}</b>
						<select className="field" value={commit} onChange={(e) => setCommit(e.currentTarget.value)}>
							<option value="">{t("changes.working")}</option>
							{c.commits.map((x: any) => (
								<option key={x.id} value={x.id}>
									{x.id} {x.title}
								</option>
							))}
						</select>
					</>
				)}
				<span className="grow" />
				<IconButton icon="refresh" label={t("changes.refresh")} onClick={reload} />
			</div>
			<div className="scroll">
				<ErrorNote text={error} />
				{!error &&
					c &&
					(!c.repository ? (
						<p className="empty">{t("changes.noRepository")}</p>
					) : commit ? (
						<Diff diff={older} />
					) : !c.files.length ? (
						<p className="empty">{t("changes.none")}</p>
					) : (
						<>
							{c.cut && <p className="note">{t("changes.cut")}</p>}
							<Diff
								diff={c.diff}
								onLine={async (file, line) => {
									const text = await ask({ kind: "input", title: t("changes.comment"), text: `${file}:${line.new ?? line.old}` });
									if (text) setComments((all) => [...all, { file, ...place(line), code: line.text, text }]);
								}}
								below={(file, line) => {
									const p = place(line);
									return comments
										.filter((x) => line.kind !== "hunk" && x.file === file && x.line === p.line && x.side === p.side)
										.map((x, i) => (
											<div key={i} className="comment">
												<span>{x.text}</span>
												<IconButton
													icon="x"
													size={12}
													label={t("action.delete")}
													onClick={() => setComments((all) => all.filter((y) => y !== x))}
												/>
											</div>
										));
								}}
							/>
							{c.files
								.filter((f: any) => f.state === "??")
								.map((f: any) => (
									<div key={f.path} className="diff untracked">
										<span className="path">{f.path}</span>
										<span className="added">+</span>
									</div>
								))}
						</>
					))}
			</div>
			{comments.length > 0 && (
				<div className="panel-foot">
					<Button primary className="wide" onClick={sendAll}>
						{t("changes.send", { count: comments.length })}
					</Button>
				</div>
			)}
		</div>
	);
}
/** The card of `write` and `edit`: what they changed. */
const Changed = ({ result, input }: ToolView) =>
	typeof result?.details?.diff === "string" ? (
		<Diff diff={result.details.diff} />
	) : (
		<pre>{result ? result.content.map((b) => b.text).join("\n") : JSON.stringify(input, null, 2)}</pre>
	);

export default definePage((page) => {
	page.panel({ id: "changes", title: t("panel.changes"), icon: "diff", order: 1, component: Changes });
	page.command({ id: "changes", title: t("panel.changes"), keys: "mod+shift+g", run: () => togglePanel("changes") });
	page.toolCard("write", Changed);
	page.toolCard("edit", Changed);
});
