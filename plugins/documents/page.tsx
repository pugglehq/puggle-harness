import { attempt, Button, call, definePage, ErrorNote, Markdown, t, useState, type Thing } from "puggle/page";

/** Text with its Markdown: read it, or edit it. */
export function TextThing({ thing }: { thing: Thing }) {
	const [draft, setDraft] = useState<{ version: number; text: string } | null>(thing.data.text ? null : { version: thing.version, text: "" });
	const save = async () => {
		if (await attempt(call("things.write", { id: thing.id, version: draft!.version, data: { text: draft!.text } }))) setDraft(null);
	};
	return (
		<>
			<div className="panel-bar"><span className="grow" />{draft ? <><Button onClick={() => setDraft(null)}>{t("action.cancel")}</Button><Button primary onClick={save}>{t("action.save")}</Button></> : <Button onClick={() => setDraft({ version: thing.version, text: thing.data.text })}>{t("documents.edit")}</Button>}</div>
			<ErrorNote text={draft && draft.version !== thing.version ? t("documents.conflict") : ""} />
			{draft ? <textarea className="editor" autoFocus value={draft.text} onChange={(e) => setDraft({ ...draft, text: e.currentTarget.value })} /> : <div className="scroll pad"><Markdown text={thing.data.text} /></div>}
		</>
	);
}
export default definePage((page) => page.thingView("markdown", TextThing));
