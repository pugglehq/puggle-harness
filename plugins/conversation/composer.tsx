import {
	app, attempt, call, component, currentId, cx, findModel, Icon, IconButton, plain, setDraft, showSettings, signedIn, Slot, t, useApp, useEffect, useLayoutEffect, useLoad, useMemo, useRef, useState, useView, worked,
	type ModelChoice, type Named, type ReactNode, type Session, type Usage,
} from "puggle/page";

type Image = { mime: string; data: string };
interface Suggestion { label: string; detail?: string; insert: string; mention?: Named }
/** The model and its thinking. The plugin `models` gives it. */
const ModelPart = component<{ choice: ModelChoice | null; onChoice(choice: ModelChoice): void; button: React.RefObject<HTMLButtonElement | null> }>("model-picker", () => null);
const MeterPart = component("context-meter", ContextMeter);
/** Unsent text, by session: it waits there while the person looks at another one. */
const unsent = new Map<string, string>();
const read = (file: File) => new Promise<Image>((resolve, reject) => {
	const reader = new FileReader();
	reader.onload = () => resolve({ mime: file.type, data: String(reader.result).split(",")[1] });
	reader.onerror = () => reject(reader.error);
	reader.readAsDataURL(file);
});

export interface ComposerProps { id: string; session?: Session; choice: ModelChoice | null; onChoice(choice: ModelChoice): void; onSend(text: string, images: Image[], mentions: Named[]): Promise<unknown>; children?: ReactNode }

export function Composer({ id, session, choice, onChoice, onSend, children }: ComposerProps) {
	const field = useRef<HTMLTextAreaElement>(null);
	const picker = useRef<HTMLInputElement>(null);
	const models = useRef<HTMLButtonElement>(null);
	const mentions = useRef(new Map<string, Named>());
	const asked = useRef(0);
	const templates = useRef<{ name: string; description: string }[] | null>(null);
	const [text, setText] = useState(unsent.get(id) ?? "");
	const [images, setImages] = useState<Image[]>([]);
	const [list, setList] = useState<Suggestion[]>([]);
	const [active, setActive] = useState(0);
	const [running, draft] = useApp((s) => [!!session && !!s.running[session.id], s.drafts[id]] as const);
	const queue = useView(session?.id ?? "", (v) => v.queue);

	useLayoutEffect(() => {
		if (text) unsent.set(id, text);
		else unsent.delete(id);
		const e = field.current!;
		e.style.height = "auto";
		e.style.height = `${Math.min(e.scrollHeight, 320)}px`;
	}, [text]);
	useEffect(() => field.current?.focus(), []);
	useEffect(() => {
		if (!draft) return;
		setDraft(id, undefined);
		setText((old) => [draft.text, old].filter(Boolean).join("\n\n"));
		if (draft.images?.length) setImages((old) => [...old, ...draft.images!]);
		// Another pane may be in use.
		if (currentId() === (session?.id ?? null)) field.current?.focus();
	}, [draft]);

	const word = () => field.current!.value.slice(0, field.current!.selectionStart).match(/(?:^|\s)([@/][^\s]*)$/)?.[1] ?? "";
	const suggest = async () => {
		const turn = ++asked.current;
		const current = word();
		const query = current.slice(1);
		let found: Suggestion[] = [];
		if (current.startsWith("@")) {
			const rows = await call<any[]>("mentions.find", { text: query, sessionId: session?.id ?? null }).catch(() => []);
			found = rows.map((r) => ({ label: r.plain ? r.detail : r.label, detail: r.plain ? r.label : (r.detail ?? plain(r.group)), insert: `@${r.label} `, mention: r.plain ? undefined : { kind: r.kind, id: r.id, label: r.label } }));
		} else if (current.startsWith("/") && field.current!.value.startsWith(current)) {
			if (session && !templates.current) {
				const r = await call("session.resources", { sessionId: session.id }).catch(() => ({ prompts: [], skills: [] }));
				templates.current = [...r.prompts, ...r.skills.map((s: any) => ({ ...s, name: `skill:${s.name}` }))];
			}
			const names = [...(session ? [{ name: "compact", description: t("session.compact") }, { name: "handoff", description: t("session.handoff") }] : []), ...app.get().commands.map((c) => ({ name: c.id, description: plain(c.title) })), ...(templates.current ?? [])];
			found = names.filter((n) => n.name.toLowerCase().includes(query.toLowerCase())).slice(0, 10).map((n) => ({ label: `/${n.name}`, detail: n.description, insert: `/${n.name} ` }));
		}
		if (turn !== asked.current) return;
		setList(found);
		setActive(0);
	};
	const take = (s: Suggestion) => {
		const e = field.current!;
		if (s.mention) mentions.current.set(s.mention.label, s.mention);
		const [at, from] = [e.selectionStart, e.selectionStart - word().length];
		setText(e.value.slice(0, from) + s.insert + e.value.slice(at));
		setList([]);
		requestAnimationFrame(() => e.setSelectionRange(from + s.insert.length, from + s.insert.length));
	};
	const submit = async () => {
		const value = text.trim();
		if (!value && !images.length) return;
		setList([]);
		if (session && value.startsWith("/")) {
			const [name, ...rest] = value.slice(1).split(/\s/);
			const args = rest.join(" ");
			if (name === "compact" || name === "handoff") {
				setText("");
				return attempt(call("session.compact", { sessionId: session.id, instructions: args || null, all: name === "handoff" }));
			}
			if (app.get().commands.some((c) => c.id === name)) {
				setText("");
				const { id: sessionId, folder, machine, provider, model, title } = session;
				return attempt(call("commands.run", { id: name, args, session: { sessionId, folder, machine, provider, model, title } }));
			}
		}
		if (!choice || !findModel(choice)) return signedIn().length ? models.current?.click() : showSettings("models");
		const pictures = images;
		setText("");
		setImages([]);
		// What could not be sent goes back into the field.
		if (!(await worked(onSend(value, pictures, [...mentions.current.values()].filter((m) => value.includes(`@${m.label}`)))))) {
			setText(value);
			setImages(pictures);
		}
	};
	const stop = () => call("session.stop", { sessionId: session!.id });
	const onKey = (e: React.KeyboardEvent) => {
		if (e.nativeEvent.isComposing) return;
		if (list.length) {
			if (e.key === "ArrowDown" || e.key === "ArrowUp") {
				e.preventDefault();
				return setActive((active + (e.key === "ArrowDown" ? 1 : list.length - 1)) % list.length);
			}
			if (e.key === "Tab" || e.key === "Enter") {
				e.preventDefault();
				return take(list[active]);
			}
			if (e.key === "Escape") {
				e.stopPropagation();
				return setList([]);
			}
		}
		if (e.key === "Enter" && !e.shiftKey) {
			e.preventDefault();
			void submit();
		} else if (e.key === "Escape" && running) void stop();
	};
	const addFiles = async (files: Iterable<File>) => {
		const loaded = await Promise.all([...files].filter((f) => /^image\/(png|jpeg|gif|webp)$/.test(f.type) && f.size < 30e6).map(read));
		setImages((old) => [...old, ...loaded]);
	};
	return (
		<div className="composer" onDragOver={(e) => e.dataTransfer.types.includes("Files") && e.preventDefault()} onDrop={(e) => { if (!e.dataTransfer.files.length) return; e.preventDefault(); void addFiles(e.dataTransfer.files); }}>
			{list.length > 0 && <div className="suggestions" role="listbox">{list.map((s, i) => <button key={s.insert + i} type="button" role="option" aria-selected={i === active} onMouseDown={(e) => e.preventDefault()} onClick={() => take(s)}><b>{s.label}</b><span>{s.detail}</span></button>)}</div>}
			{session && queue.map((q) => <div key={q.id} className="queued" title={t("composer.queued")}><span className="pulse" /><span>{q.content.flatMap((b) => (b.type === "text" ? [b.text] : [])).join(" ")}</span><IconButton icon="x" size={12} label={t("action.cancel")} onClick={() => call("session.unqueue", { sessionId: session.id, id: q.id })} /></div>)}
			{images.length > 0 && <div className="attached">{images.map((image, i) => <button key={i} type="button" title={t("action.delete")} onClick={() => setImages(images.filter((_, x) => x !== i))}><img src={`data:${image.mime};base64,${image.data}`} alt="" /></button>)}</div>}
			<textarea ref={field} rows={1} value={text} placeholder={t(running ? "composer.working" : "composer.placeholder")} spellCheck={false} onChange={(e) => { setText(e.currentTarget.value); void suggest(); }} onKeyDown={onKey} onBlur={() => setList([])}
				onPaste={(e) => { if (e.clipboardData.files.length) { e.preventDefault(); void addFiles(e.clipboardData.files); } }} />
			<div className="composer-bar">
				<IconButton icon="plus" label={t("composer.attach")} onClick={() => picker.current!.click()} />
				<input ref={picker} type="file" accept="image/png,image/jpeg,image/gif,image/webp" multiple hidden onChange={(e) => { void addFiles([...(e.currentTarget.files ?? [])]); e.currentTarget.value = ""; }} />
				{children}
				<Slot name="composer.start" session={session} insert={(more: string) => setText((old) => old + more)} />
				<span className="grow" />
				<Slot name="composer.controls" session={session} insert={(more: string) => setText((old) => old + more)} />
				{session && <MeterPart session={session} />}
				<ModelPart choice={choice} onChoice={onChoice} button={models} />
				{running && <button type="button" className="send stop" title={`${t("session.stop")} (Esc)`} aria-label={t("session.stop")} onClick={stop}><Icon name="stop" /></button>}
				{(!running || text.trim()) && <button type="button" className="send" title={`${t("composer.send")} (↩)`} aria-label={t("composer.send")} disabled={!text.trim() && !images.length} onClick={submit}><Icon name="send" /></button>}
			</div>
		</div>
	);
}

function ContextMeter({ session }: { session: Session }) {
	const [entries, more] = useView(session.id, (v) => [v.entries, v.more] as const);
	const first = more ? entries[0]?.id : undefined;
	const { value: before = 0 } = useLoad(() => (first ? call<number>("session.cost", { sessionId: session.id, before: first }) : Promise.resolve(0)), [session.id, first]);
	const { used, cost } = useMemo(() => {
		let last: Usage | undefined;
		let cost = 0;
		for (const e of entries) {
			if (e.kind === "compaction") last = undefined;
			else if (e.kind === "message" && e.message.role === "assistant") {
				cost += e.message.usage.cost;
				if (e.message.usage.output) last = e.message.usage;
			}
		}
		return { cost, used: last ? last.input + last.output + last.cacheRead + last.cacheWrite : 0 };
	}, [entries]);
	const total = findModel(session)?.contextWindow ?? 0;
	if (!used) return null;
	const part = total ? Math.min(1, used / total) : 0;
	const short = (n: number) => new Intl.NumberFormat("en", { notation: "compact", maximumFractionDigits: 1 }).format(n);
	const money = new Intl.NumberFormat("en", { style: "currency", currency: "USD", maximumFractionDigits: cost + before < 1 ? 3 : 2 }).format(cost + before);
	return (
		<span className="meter" title={t("composer.context", { used: short(used), total: short(total), cost: money })}>
			<svg viewBox="0 0 16 16" width="16" height="16"><circle cx="8" cy="8" r="6" /><circle className={cx("fill", part > 0.8 && "high")} cx="8" cy="8" r="6" pathLength="100" strokeDasharray={`${part * 100} 100`} /></svg>
		</span>
	);
}
