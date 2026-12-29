import { textOf, type Block, type Entry, type Message, type Sender } from "puggle";

/**
 * The tags that say a message is not the person's — another agent's, an app's — written inside words: a zero-width
 * space after the \`<\` keeps them from reading as such, to the model and on screen.
 */
export const unforged = (text: string) => text.replace(/<(\/?)(agent-message|sender|app-data)\b/gi, "<\u200b$1$2");

const attribute = (value: string) =>
	value.replaceAll("&", "&amp;").replaceAll('"', "&quot;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
/** What the model reads before the words of a message that is not the person's, and after them. */
export function senderTags(from: Sender): [string, string] {
	if (from.kind === "agent")
		return [
			`<agent-message kind="${from.via}" session="${attribute(from.session)}" title="${attribute(from.title.replace(/\n/g, " "))}">`,
			"</agent-message>",
		];
	return [
		`<sender kind="app" app="${attribute(from.app)}" name="${attribute(from.name)}"/>`,
		from.data === undefined ? "" : `<app-data>${JSON.stringify(from.data).replaceAll("<", "\\u003c")}</app-data>`,
	];
}
/** A message as the model gets it: who sent it, in tags made here and nowhere else. */
export function asSent(m: Message): Message {
	if (m.role !== "user" || !m.from) return m;
	const [open, close] = senderTags(m.from);
	// The words cannot close the tag they are in, nor open another.
	const content: Block[] = [
		{ type: "text", text: open },
		...m.content.map((b) => (b.type === "text" ? { ...b, text: unforged(b.text) } : b)),
	];
	if (close) content.push({ type: "text", text: close });
	return { role: "user", content };
}
/** Who said it, in a transcript of the conversation. */
export const speaker = (m: Message) =>
	m.role !== "user" ? "Agent" : !m.from ? "Person" : m.from.kind === "app" ? `App ${m.from.name}` : `Agent ${m.from.title}`;

/** What the model receives: the branch from its last compaction on. */
export function contextOf(entries: Entry[]): Message[] {
	const messages: Message[] = [];
	const at = entries.findLastIndex((e) => e.kind === "compaction");
	let start = 0;
	if (at >= 0) {
		const last = entries[at] as Extract<Entry, { kind: "compaction" }>;
		messages.push({
			role: "user",
			content: [{ type: "text", text: `The conversation so far, summarized:\n\n<summary>\n${last.summary}\n</summary>` }],
		});
		start = entries.findIndex((e) => e.id === last.keepFrom);
		if (start < 0) start = at;
	}
	for (const e of entries.slice(start)) {
		// A failed answer with nothing in it would only confuse the next one.
		if (e.kind === "message" && !(e.message.role === "assistant" && !e.message.content.length)) messages.push(asSent(e.message));
	}
	return messages;
}

/** Providers refuse a call without a result. A crash or a rewind can leave one. */
export function answerEveryCall(messages: Message[]): Message[] {
	const out: Message[] = [];
	let open: { id: string; name: string }[] = [];
	const close = () => {
		for (const { id, name } of open)
			out.push({
				role: "toolResult",
				callId: id,
				name,
				isError: true,
				content: [{ type: "text", text: "(this call was interrupted and has no result)" }],
			});
		open = [];
	};
	for (const m of messages) {
		if (m.role === "toolResult") {
			if (!open.some((c) => c.id === m.callId)) continue; // its call is not in the context
			open = open.filter((c) => c.id !== m.callId);
		} else close();
		if (m.role === "assistant") open = m.content.flatMap((b) => (b.type === "toolCall" ? [{ id: b.id, name: b.name }] : []));
		out.push(m);
	}
	close();
	return out;
}

const tokens = (m: Message) =>
	m.content.reduce(
		(n, b) => n + (b.type === "image" ? 1500 : (b.type === "toolCall" ? JSON.stringify(b.arguments) : b.text).length / 4),
		0,
	);

/** Where the kept part starts: at a message of a person or the agent, never at a result. -1: nothing to compact. */
export function cutPoint(entries: Entry[], since: number, keep: number): number {
	let total = 0;
	let best = -1;
	for (let i = entries.length - 1; i > since; i--) {
		const e = entries[i];
		if (e.kind !== "message") continue;
		total += tokens(e.message);
		if (total > keep && best >= 0) break;
		if (e.message.role !== "toolResult") best = i;
	}
	// All of it is recent, yet asked for: everything goes into the summary.
	if (total <= keep) return entries.length > since + 1 ? entries.length : -1;
	return best;
}

const short = (text: string) => (text.length <= 4000 ? text : `${text.slice(0, 3000)}\n[… cut]`);
export function transcript(m: Message): string {
	if (m.role === "user") return `[${speaker(m)}]\n${textOf(m.content)}`;
	if (m.role === "toolResult") return `[Result of ${m.name}]\n${short(textOf(m.content))}`;
	return `[Agent]\n${textOf(m.content)}${m.content.map((b) => (b.type === "toolCall" ? `\n[Calls ${b.name}] ${short(JSON.stringify(b.arguments))}` : "")).join("")}`;
}
