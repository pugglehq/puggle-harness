import { lexer } from "marked";

/**
 * Splits into top-level blocks, so an answer that grows draws its last block alone again. Each splitter remembers
 * where the text it saw last was settled, and reads on from there.
 */
export function splitter(): (text: string) => string[] {
	let [seen, settled, at] = ["", [] as string[], 0];
	return (text) => {
		if (!text.startsWith(seen)) [settled, at] = [[], 0];
		seen = text;
		const tokens = lexer(text.slice(at));
		// A link definition works for the whole text: such an answer stays one piece. So does one whose lines the lexer rewrites.
		if (tokens.some((x) => x.type === "def") || text.includes("\r")) {
			[seen, settled, at] = ["", [], 0];
			return [text];
		}
		// What comes next may still change the last block, and a list goes on after an empty line. An indented line
		// belongs to the paragraph right above it: an empty line alone is a safe place to begin.
		const done = tokens.slice(0, tokens.slice(0, -3).findLastIndex((x) => x.type === "space") + 1);
		for (const { type, raw } of done) {
			if (type !== "space") settled.push(raw);
			at += raw.length;
		}
		return [
			...settled,
			...tokens
				.slice(done.length)
				.filter((x) => x.type !== "space")
				.map((x) => x.raw),
		];
	};
}
