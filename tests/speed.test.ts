/** What must stay fast however long a session grows. Limits are far above what it takes: they catch another kind of cost, not a slow day. */
import type { Database } from "bun:sqlite";
import { expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { lexer } from "marked";
import type { EntryData } from "../engine/api.ts";
import { openStore } from "../engine/store.ts";
import { splitter } from "../page/blocks.ts";
import { world } from "./world.ts";

const user = (text: string): EntryData => ({ kind: "message", message: { role: "user", content: [{ type: "text", text }] } });
const answer = (text: string, cost = 0): EntryData => ({
	kind: "message",
	message: {
		role: "assistant",
		content: [{ type: "text", text }],
		provider: "test",
		model: "m",
		stop: "end",
		usage: { input: 1, output: 1, cacheRead: 0, cacheWrite: 0, cost },
	},
});
const took = (work: () => unknown) => {
	const began = performance.now();
	work();
	return performance.now() - began;
};

test("a long session opens by its end, and goes in no time", async () => {
	await using w = await world();
	const { store } = w.kernel;
	const [long, other] = [await w.session(), await w.session()];
	store.append(other, user("kept words"));
	store.sql.transaction(() => {
		for (let i = 0; i < 4000; i++) store.append(long, i % 2 ? answer(`answer ${i}`, 0.01) : user(`question ${i}`));
	})();

	const all = store.branch(long);
	const end = await w.call("session.open", { sessionId: long });
	expect([end.entries.length <= 400, end.more, end.entries[0].message.role]).toEqual([true, true, "user"]);
	const pages = [end.entries];
	for (let more = true; more; ) {
		const r = await w.call("session.earlier", { sessionId: long, before: pages[0][0].id });
		pages.unshift(r.entries);
		more = r.more;
	}
	expect(pages.flat()).toEqual(all);
	const rest = await w.call("session.earlier", { sessionId: long, before: end.entries[0].id, all: true });
	expect([...rest.entries, ...end.entries]).toEqual(all);
	const shown = end.entries.reduce((sum: number, e: any) => sum + (e.message.usage?.cost ?? 0), 0);
	expect((await w.call("session.cost", { sessionId: long, before: end.entries[0].id })) + shown).toBeCloseTo(20);
	expect(await w.call("session.open", { sessionId: other })).toMatchObject({ more: false, entries: [{}] });

	expect(store.search("question").length).toBe(40);
	expect(took(() => store.deleteSession(long))).toBeLessThan(1000);
	expect([store.search("question"), store.search("kept").length]).toEqual([[], 1]);
}, 30_000);

test("an index from before knows its entries, and still does in a backup", async () => {
	const folder = mkdtempSync(join(tmpdir(), "hns-store-"));
	const file = join(folder, "data.db");
	const add = (store: ReturnType<typeof openStore>) => {
		const { id } = store.insertSession({ spaceId: "s" });
		store.append(id, user("alpha"));
		store.append(id, answer("beta"));
		return id;
	};
	let store = openStore(file);
	store.putSpace({ id: "s", name: "S", color: "", icon: "", folder: null, position: 0 });
	const [gone, kept] = [add(store), add(store)];
	// As version 0.8.0 left it.
	store.sql.run(
		"DROP TRIGGER entries_gone; ALTER TABLE entries DROP COLUMN text_id; PRAGMA user_version = 2; CREATE TRIGGER entries_gone AFTER DELETE ON entries BEGIN DELETE FROM entries_text WHERE entry_id = old.id; END;",
	);
	store.close();

	store = openStore(file);
	const later = add(store);
	store.deleteSession(gone);
	expect(
		store
			.search("alpha")
			.map((x) => x.sessionId)
			.sort(),
	).toEqual([kept, later].sort());
	// A copy numbers its rows anew.
	await store.backup(join(folder, "copy.db"));
	store.close();
	store = openStore(join(folder, "copy.db"));
	store.deleteSession(kept);
	expect(store.search("beta").map((x) => x.sessionId)).toEqual([later]);
	expect((store.sql as Database).query("SELECT count(*) n FROM entries_text").get()).toEqual({ n: 2 });
	store.close();
	rmSync(folder, { recursive: true });
});

test("an answer that grows is split as the whole of it would be, and read once", () => {
	const whole = (text: string) => {
		const all = lexer(text);
		return all.some((x) => x.type === "def") ? [text] : all.filter((x) => x.type !== "space").map((x) => x.raw);
	};
	const bits = [
		"a b",
		"\n",
		"\n\n",
		"- x",
		"  ",
		"    ",
		"1. y",
		"```ts\n",
		"```",
		"# h",
		"---",
		"|a|b|\n|-|-|\n|1|2|",
		"> q",
		"<div>",
		"[l]",
		"[l]: http://x",
		"\n   \n",
	];
	let seed = 7;
	const pick = (n: number) => (seed = (seed * 48271) % 2147483647) % n;
	for (let i = 0; i < 500; i++) {
		const split = splitter();
		for (let text = "", j = 0; j < 25; j++) {
			text += bits[pick(bits.length)] + (pick(3) ? "" : "\n");
			expect(split(text)).toEqual(whole(text));
		}
	}
	// Another text in its place.
	const split = splitter();
	split("one\n\ntwo\n\nthree\n\nfour");
	expect(split("new\n\ntext")).toEqual(["new", "text"]);

	const part = "Some words, then `code`.\n\n- one\n- two\n\n";
	const grow = splitter();
	expect(
		took(() => {
			for (let text = "", i = 0; i < 4000; i++) grow((text += part));
		}),
	).toBeLessThan(5000);
}, 30_000);
