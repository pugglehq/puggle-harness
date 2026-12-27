import { definePlugin } from "puggle";

/** Data that is one text. Models sometimes send the text alone. */
export function asText(data: any): { text: string } {
	const text = typeof data === "string" ? data : data?.text;
	if (typeof text !== "string") throw new Error("data is { text }");
	return { text };
}

export default definePlugin((host) => {
	host.kind<{ text: string }>({
		id: "markdown",
		title: "Document",
		icon: "doc",
		places: ["session", "space", "global"],
		agent: 'Markdown, for a plan or a report. data: {"text": "# …"}',
		blank: () => ({ text: "" }),
		check: asText,
	});
});
