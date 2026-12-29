import { definePlugin, tail } from "puggle";

export default definePlugin((host) => {
	host.tool({
		name: "history",
		description: "Search this session's earlier messages, also those a summary replaced in your context.",
		parameters: {
			type: "object",
			properties: { text: { type: "string", description: "Words to find; all must occur" } },
			required: ["text"],
		},
		run: ({ text }, { sessionId }) =>
			tail(
				host.store
					.search(text, { session: sessionId, limit: 8 })
					.map((h) => h.text.slice(0, 4000))
					.join("\n\n---\n\n"),
			).text || "Nothing found",
	});
	host.tool({
		name: "handoff",
		description:
			"Go on with a fresh context that holds only `text`: the goal, the state, what is left, files and decisions. Only when the person asks for it.",
		parameters: { type: "object", properties: { text: { type: "string" } }, required: ["text"] },
		run({ text }, { sessionId }) {
			if (!text?.trim()) throw new Error("`text` is empty");
			const entry = host.store.append(sessionId, { kind: "compaction", summary: text.trim(), keepFrom: null });
			host.emit({ type: "entry", sessionId, entry });
			return "Handed off";
		},
	});
});
