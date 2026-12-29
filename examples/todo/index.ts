import { definePlugin } from "puggle";

export interface Item {
	text: string;
	done: boolean;
}

/** A tool for the agent and a panel for the person, on the same list. */
export default definePlugin((host) => {
	const save = (session: string, items: Item[]) => {
		host.storage.set(session, items);
		host.emit({ type: "todo", session, items });
	};
	const read = (session: string) => host.storage.get<Item[]>(session) ?? [];
	host.tool<{ items: Item[] }>({
		name: "todo",
		description: "Show the person your plan as a checklist. Send the whole list each time.",
		parameters: {
			type: "object",
			required: ["items"],
			properties: {
				items: {
					type: "array",
					items: { type: "object", required: ["text", "done"], properties: { text: { type: "string" }, done: { type: "boolean" } } },
				},
			},
		},
		run({ items }, call) {
			save(call.sessionId, items);
			return `${items.filter((i) => i.done).length} of ${items.length} done`;
		},
	});
	host.method("read", read);
	host.method("toggle", ({ session, index }) =>
		save(
			session,
			read(session).map((item, i) => (i === index ? { ...item, done: !item.done } : item)),
		),
	);
});
