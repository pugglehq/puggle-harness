import DOMPurify from "dompurify";
import type { HLJSApi } from "highlight.js";
import { Marked } from "marked";
import { memo, type MouseEvent, useEffect, useMemo, useState } from "react";
import { splitter } from "./blocks.ts";
import { t } from "./texts.ts";
import { openUrl } from "./transport.ts";

let highlighter: HLJSApi | undefined;
let loading: Promise<unknown> | undefined;
/** Loaded at the first code: a start does not pay for it. */
export const loadHighlighter = () => (loading ??= import("highlight.js/lib/common").then((m) => (highlighter = m.default)));
const escapeHtml = (text: string) => text.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);
export function highlighted(code: string, language: string): string | undefined {
	if (!highlighter || code.length > 100_000 || !highlighter.getLanguage(language)) return;
	return highlighter.highlight(code, { language, ignoreIllegals: true }).value;
}
/** True once code can be colored; draws again then. */
export function useHighlighter(wanted = true): boolean {
	const [ready, setReady] = useState(!!highlighter);
	useEffect(() => {
		if (wanted && !ready) void loadHighlighter().then(() => setReady(true));
	}, [wanted, ready]);
	return ready;
}

const marked = new Marked({
	gfm: true,
	renderer: {
		code({ text, lang }) {
			const language = (lang ?? "").split(/\s/)[0];
			return `<div class="code"><div class="code-head"><span>${escapeHtml(language)}</span><button type="button" data-copy>${escapeHtml(t("action.copy"))}</button></div><pre><code>${highlighted(text, language) ?? escapeHtml(text)}</code></pre></div>`;
		},
		// Raw HTML from a model shows as the text it is.
		html: ({ text }) => escapeHtml(text),
	},
});
const clean = (text: string) =>
	DOMPurify.sanitize(marked.parse(text, { async: false }), { FORBID_TAGS: ["style", "form", "input"], ADD_ATTR: ["data-copy"] });

/** What was drawn lately. An answer that ends moves to another place on screen, and is not worked out again there. */
const drawn = new Map<string, string>();
function toHtml(text: string): string {
	const key = `${highlighter ? 1 : 0}${text}`;
	const html = drawn.get(key) ?? clean(text);
	drawn.delete(key);
	drawn.set(key, html);
	if (drawn.size > 3000) drawn.delete(drawn.keys().next().value!);
	return html;
}

const Piece = memo(function Piece({ text }: { text: string }) {
	const ready = useHighlighter(text.startsWith("```") || text.includes("\n```"));
	// biome-ignore lint/correctness/useExhaustiveDependencies: `ready` is the highlighter arriving, which changes what toHtml gives
	const html = useMemo(() => ({ __html: toHtml(text) }), [text, ready]);
	// biome-ignore lint/security/noDangerouslySetInnerHtml: toHtml's output went through DOMPurify
	return <div dangerouslySetInnerHTML={html} />;
});

function onClick(event: MouseEvent) {
	const element = event.target as HTMLElement;
	const link = element.closest("a");
	if (link) {
		event.preventDefault();
		void openUrl(link.getAttribute("href") ?? "");
	}
	const button = element.closest<HTMLElement>("[data-copy]");
	if (button) {
		void navigator.clipboard.writeText(button.closest(".code")?.querySelector("code")?.textContent ?? "");
		button.textContent = t("action.copied");
		setTimeout(() => (button.textContent = t("action.copy")), 1500);
	}
}
/** Markdown from anyone: its HTML does not run. */
export const Markdown = memo(function Markdown({ text }: { text: string }) {
	const [split] = useState(splitter);
	// biome-ignore lint/correctness/useExhaustiveDependencies: `split` is made once, in a state of its own
	const parts = useMemo(() => split(text), [text]);
	return (
		<div className="markdown" onClick={onClick}>
			{parts.map((part, i) => (
				<Piece key={i} text={part} />
			))}
		</div>
	);
});
