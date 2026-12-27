import { textOf, type Block, type Model, type Thinking, type Message } from "puggle";

/** Whether this very model wrote a message: only then may its reasoning go back. */
export const wrote = (model: Model, m: Message) => m.role === "assistant" && m.provider === model.provider && m.model === model.id;

/** Tool arguments arrive as text. Models sometimes end them early, or send nothing for `{}`. */
export function parseArguments(text: string): any {
	if (!text.trim()) return {};
	try {
		return JSON.parse(text);
	} catch {
		return { __invalid: text };
	}
}
export const resultText = (content: Block[]) => textOf(content) || "(no output)";

/** The effort to ask of a model: the level's own name, or the nearest one it takes. */
export function effortOf(thinking: Thinking, model: Model): string | undefined {
	if (!model.reasoning || thinking === "off") return;
	if (thinking !== "max") return thinking;
	return ["max", "xhigh"].find((e) => model.efforts.includes(e)) ?? "high";
}
export const budgets: Record<Thinking, number> = { off: 0, low: 4096, medium: 10_240, high: 24_576, max: 48_000 };

/** The sentence in a provider's error answer, whatever its shape. */
export function errorSentence(body: string): string {
	try {
		const v = JSON.parse(body);
		const e = Array.isArray(v) ? v[0] : v;
		const found = e.error?.message ?? e.message ?? e.detail ?? e.error_description ?? e.error;
		if (typeof found === "string") return found.slice(0, 600);
	} catch {}
	return body.slice(0, 600);
}

/** Server-sent events, from byte chunks cut anywhere. */
export function sse() {
	const decoder = new TextDecoder();
	let rest = "";
	let data: string[] = [];
	const take = (text: string) => {
		const events: string[] = [];
		rest += text;
		const lines = rest.split("\n");
		rest = lines.pop()!;
		for (const raw of lines) {
			const line = raw.endsWith("\r") ? raw.slice(0, -1) : raw;
			if (line === "") {
				if (data.length) events.push(data.join("\n"));
				data = [];
			} else if (line.startsWith("data:")) data.push(line.slice(line[5] === " " ? 6 : 5));
		}
		return events;
	};
	// Some servers end the stream without the last blank line.
	return { push: (bytes: Uint8Array) => take(decoder.decode(bytes, { stream: true })), end: () => take(`${decoder.decode()}\n\n`) };
}
export const blind = "(an image this model cannot see)";
