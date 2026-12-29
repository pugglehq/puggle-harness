import { app, cx, IconButton, t, useEffect, useLayoutEffect, useMemo, useRef, useState } from "puggle/page";
import type { Row } from "./transcript.tsx";

/** Without Markdown's marks, which the screen does not show. */
const plain = (text: string) => text.replace(/[*`]/g, "");
/** Whether a text has another in it, in letters of any case, with its marks or without. */
export const holds = (text: string, wanted: string) =>
	!!wanted && [text, plain(text)].some((x) => x.toLowerCase().includes(wanted.toLowerCase()));
/** All the text of a row, also what is folded away on screen. */
function textOf(row: Row): string {
	switch (row.kind) {
		case "user":
			return row.content.map((b) => (b.type === "text" ? b.text : "")).join("\n");
		case "text":
			return row.text;
		case "note":
			return `${row.text}\n${row.detail ?? ""}`;
		case "steps":
			return row.steps.map((s) => (s.type === "toolCall" ? stepText(s, row.results[s.id]) : (s as any).text)).join("\n");
		default:
			return "";
	}
}
const stepText = (call: any, result: any) =>
	[
		...Object.values(call.arguments ?? {}).map((v) => (typeof v === "string" ? v : JSON.stringify(v))),
		result?.details?.diff,
		...(result?.content ?? []).map((b: any) => b.text),
	].join("\n");
export const stepHolds = (call: any, result: any, wanted: string) => !!wanted && holds(stepText(call, result), wanted);

/** The rows with the text, and which of them is looked at. It begins at the newest, which is what is on screen. */
export function useFind(rows: Row[], open: boolean) {
	const [query, setQuery] = useState("");
	const [at, setAt] = useState<string | null>(null);
	const wanted = open ? query.trim() : "";
	const texts = useRef(new WeakMap<Row, string>());
	const found = useMemo(
		() =>
			!wanted
				? []
				: rows
						.filter((row) => {
							if (!texts.current.has(row)) texts.current.set(row, textOf(row));
							return holds(texts.current.get(row)!, wanted);
						})
						.map((r) => r.id),
		[rows, wanted],
	);
	const active = at && found.includes(at) ? at : (found.at(-1) ?? null);
	const step = (by: number) => found.length && setAt(found[(found.indexOf(active!) + by + found.length) % found.length]);
	return {
		query,
		setQuery: (text: string) => {
			setQuery(text);
			setAt(null);
		},
		wanted,
		found,
		active,
		step,
	};
}

export function FindBar({ find }: { find: ReturnType<typeof useFind> }) {
	const field = useRef<HTMLInputElement>(null);
	useEffect(() => {
		const focus = () => field.current?.select();
		focus();
		// ⌘F once more.
		addEventListener("find", focus);
		return () => removeEventListener("find", focus);
	}, []);
	const close = () => {
		field.current?.closest(".pane")?.querySelector<HTMLElement>(".composer textarea")?.focus();
		app.set({ find: null });
	};
	const { query, found, active, step } = find;
	return (
		<div className="find" role="search">
			<input
				ref={field}
				value={query}
				placeholder={t("find.title")}
				aria-label={t("find.title")}
				spellCheck={false}
				onChange={(e) => find.setQuery(e.currentTarget.value)}
				onKeyDown={(e) => {
					if (e.key === "Enter" && !e.nativeEvent.isComposing) step(e.shiftKey ? 1 : -1);
					if (e.key === "Escape") {
						e.stopPropagation();
						close();
					}
				}}
			/>
			<small className={cx(!!query.trim() && !found.length && "bad")}>
				{query.trim() ? `${active ? found.indexOf(active) + 1 : 0}/${found.length}` : ""}
			</small>
			<IconButton
				icon="up"
				size={14}
				label={t("find.previous")}
				title={`${t("find.previous")} (↩)`}
				disabled={!found.length}
				onClick={() => step(-1)}
			/>
			<IconButton
				icon="down"
				size={14}
				label={t("find.next")}
				title={`${t("find.next")} (⇧↩)`}
				disabled={!found.length}
				onClick={() => step(1)}
			/>
			<IconButton icon="x" size={14} label={t("action.close")} onClick={close} />
		</div>
	);
}

/** Every place of the text in an element, as ranges: also where bold or code cuts it. */
function rangesIn(element: Element, query: string): Range[] {
	const wanted = query.toLowerCase();
	const nodes: { node: Text; from: number }[] = [];
	let text = "";
	let block: Element | null | undefined;
	const walk = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
	for (let node = walk.nextNode() as Text | null; node; node = walk.nextNode() as Text | null) {
		if (node.parentElement!.closest("[data-copy]")) continue;
		// Two paragraphs are not one text.
		const own = node.parentElement!.closest("p, li, td, th, pre, h1, h2, h3, h4, button, summary, code");
		if (block !== undefined && own !== block && !own?.contains(block) && !block?.contains(own)) text += "\n";
		block = own;
		nodes.push({ node, from: text.length });
		text += node.data;
	}
	const lower = text.toLowerCase();
	// Some letters change their length with their case: then places would be off.
	if (lower.length !== text.length) return [];
	const place = (at: number) => {
		const n = nodes.findLast((x) => x.from <= at)!;
		return [n.node, Math.min(at - n.from, n.node.length)] as const;
	};
	const ranges: Range[] = [];
	for (let i = lower.indexOf(wanted); i >= 0; i = lower.indexOf(wanted, i + wanted.length)) {
		const range = document.createRange();
		range.setStart(...place(i));
		const [node, end] = place(i + wanted.length - 1);
		range.setEnd(node, end + 1);
		ranges.push(range);
	}
	return ranges;
}

/** Colors the text on screen without touching it, and brings the row looked at into view. */
export function useMarks(content: React.RefObject<HTMLElement | null>, { wanted, active }: ReturnType<typeof useFind>, shown: boolean) {
	useLayoutEffect(() => {
		const highlights = (CSS as any).highlights as Map<string, any> | undefined;
		if (!wanted || !highlights) return;
		let frame = 0;
		const mark = () => {
			const now = content.current!.querySelector(`[data-row="${active}"]`);
			const all = [...content.current!.children].filter((e) => e !== now).flatMap((e) => rangesIn(e, wanted));
			highlights.set("found", new (globalThis as any).Highlight(...all));
			highlights.set("found-now", new (globalThis as any).Highlight(...(now ? rangesIn(now, wanted) : [])));
		};
		mark();
		// Answers grow, and code gets its colors a moment later.
		const observer = new MutationObserver(() => (cancelAnimationFrame(frame), (frame = requestAnimationFrame(mark))));
		observer.observe(content.current!, { childList: true, subtree: true, characterData: true });
		return () => {
			observer.disconnect();
			cancelAnimationFrame(frame);
			highlights.delete("found");
			highlights.delete("found-now");
		};
	}, [wanted, active, shown]);
	useEffect(() => {
		if (!active || !wanted) return;
		const row = content.current!.querySelector<HTMLElement>(`[data-row="${active}"]`);
		if (row) (rangesIn(row, wanted)[0]?.startContainer.parentElement ?? row).scrollIntoView({ block: "center" });
	}, [wanted, active, shown]);
}
