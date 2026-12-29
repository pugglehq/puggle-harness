import { definePlugin, Machines, Mentions } from "puggle";
import { rank } from "./rank.ts";

export default definePlugin((host) => {
	const place = (sessionId: string) => host.use(Machines).place(host.store.session(sessionId));
	/** A folder's list is good for a moment: typing after `@` asks for it at every letter. */
	const lists = new Map<string, { at: number; files: Promise<string[]> }>();
	const find = async (sessionId: string, text: string, limit: number) => {
		const p = await place(sessionId);
		const key = `${p.machine.id}:${p.folder}`;
		let known = lists.get(key);
		if (!known || Date.now() - known.at > 5000) lists.set(key, (known = { at: Date.now(), files: p.machine.files(p.folder) }));
		known.files.catch(() => lists.delete(key));
		return rank(await known.files, text, limit);
	};
	host.method("files.list", async ({ sessionId, path }) => {
		const p = await place(sessionId);
		return p.machine.list(p.path(path || "."));
	});
	host.method("files.read", async ({ sessionId, path }) => {
		const p = await place(sessionId);
		const bytes = await p.machine.read(p.path(path));
		try {
			const text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
			if (!text.includes("\0")) return { path: p.path(path), text };
		} catch {}
		return { path: p.path(path), base64: Buffer.from(bytes).toString("base64") };
	});
	host.method("files.write", async ({ sessionId, path, text }) => {
		const p = await place(sessionId);
		await p.machine.write(p.path(path), new TextEncoder().encode(text));
	});
	host.method("files.find", ({ sessionId, text }) => find(sessionId, text ?? "", 30));
	host.contribute(
		Mentions,
		"file",
		{
			title: "Files",
			icon: "file",
			// The path in the text says it all: nothing to expand.
			find: async (query, session) =>
				session ? (await find(session.id, query, 7)).map((f) => ({ id: f, label: f, detail: f.split("/").pop() })) : [],
		},
		{ order: -1 },
	);
});
