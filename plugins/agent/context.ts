import { textOf, type Entry, type Message } from "puggle";

/** What the model receives: the branch from its last compaction on. */
export function contextOf(entries: Entry[]): Message[] {
	const messages: Message[] = [];
	const at = entries.findLastIndex((e) => e.kind === "compaction");
	let start = 0;
	if (at >= 0) {
		const last = entries[at] as Extract<Entry, { kind: "compaction" }>;
		messages.push({ role: "user", content: [{ type: "text", text: `The conversation so far, summarized:\n\n<summary>\n${last.summary}\n</summary>` }] });
		start = entries.findIndex((e) => e.id === last.keepFrom);
		if (start < 0) start = at;
	}
	for (const e of entries.slice(start)) {
		// A failed answer with nothing in it would only confuse the next one.
		if (e.kind === "message" && !(e.message.role === "assistant" && !e.message.content.length)) messages.push(e.message);
	}
	return messages;
}

/** Providers refuse a call without a result. A crash or a rewind can leave one. */
export function answerEveryCall(messages: Message[]): Message[] {
	const out: Message[] = [];
	let open: { id: string; name: string }[] = [];
	const close = () => {
		for (const { id, name } of open) out.push({ role: "toolResult", callId: id, name, isError: true, content: [{ type: "text", text: "(this call was interrupted and has no result)" }] });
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

const tokens = (m: Message) => m.content.reduce((n, b) => n + (b.type === "image" ? 1500 : (b.type === "toolCall" ? JSON.stringify(b.arguments) : b.text).length / 4), 0);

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
	if (m.role === "user") return `[Person]\n${textOf(m.content)}`;
	if (m.role === "toolResult") return `[Result of ${m.name}]\n${short(textOf(m.content))}`;
	return `[Agent]\n${textOf(m.content)}${m.content.map((b) => (b.type === "toolCall" ? `\n[Calls ${b.name}] ${short(JSON.stringify(b.arguments))}` : "")).join("")}`;
}
