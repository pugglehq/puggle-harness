import { ask, attempt, Button, call, definePage, ErrorNote, Markdown, t, toast, useState, useRef, type Thing } from "puggle/page";

/** Text with its Markdown: read it, or edit it. */
export function TextThing({ thing }: { thing: Thing }) {
	const [draft, setDraft] = useState<{ version: number; text: string } | null>(
		thing.data.text ? null : { version: thing.version, text: "" },
	);
	const body = useRef<HTMLDivElement>(null);
	const save = async () => {
		if (await attempt(call("things.write", { id: thing.id, version: draft!.version, data: { text: draft!.text } }))) setDraft(null);
	};
	/** Sends a note to the agent of the session the document is in, with the text the person selected. */
	const askAgent = async () => {
		const sessionId = thing.place.startsWith("session:") ? thing.place.slice(8) : null;
		if (!sessionId) return toast(t("apps.noSession"), "error");
		const selection = window.getSelection();
		const chosen = selection?.anchorNode && body.current?.contains(selection.anchorNode) ? selection.toString().trim().slice(0, 4000) : "";
		const what = await ask({
			kind: "input",
			title: t("apps.askDocument"),
			placeholder: chosen ? t("apps.askSelection") : t("apps.askPlaceholder"),
		});
		if (!what) return;
		await attempt(
			call("apps.send", {
				sessionId,
				app: { id: "markdown", name: thing.title },
				text: what,
				data: { thingId: thing.id, title: thing.title, ...(chosen ? { quote: chosen } : {}) },
			}),
		);
	};
	return (
		<>
			<div className="panel-bar">
				<span className="grow" />
				{!draft && (
					<Button icon="send" onClick={() => void askAgent()}>
						{t("apps.ask")}
					</Button>
				)}
				{draft ? (
					<>
						<Button onClick={() => setDraft(null)}>{t("action.cancel")}</Button>
						<Button primary onClick={save}>
							{t("action.save")}
						</Button>
					</>
				) : (
					<Button onClick={() => setDraft({ version: thing.version, text: thing.data.text })}>{t("documents.edit")}</Button>
				)}
			</div>
			<ErrorNote text={draft && draft.version !== thing.version ? t("documents.conflict") : ""} />
			{draft ? (
				<textarea className="editor" autoFocus value={draft.text} onChange={(e) => setDraft({ ...draft, text: e.currentTarget.value })} />
			) : (
				<div className="scroll pad" ref={body}>
					<Markdown text={thing.data.text} />
				</div>
			)}
		</>
	);
}
export default definePage((page) => page.thingView("markdown", TextThing));
