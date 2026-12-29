import { expect, test } from "bun:test";
import { cpSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { said, world } from "./world.ts";

const root = join(import.meta.dir, "..");
const examples = join(root, "examples");

test("the examples load, and the gate asks", async () => {
	await using w = await world(
		(b) =>
			said(b) === "clean"
				? { tool: "bash", input: { command: "rm -rf x" } }
				: said(b) === "plan"
					? { tool: "todo", input: { items: [{ text: "a", done: true }] } }
					: "ok",
		{ plugins: (f) => cpSync(examples, f, { recursive: true }) },
	);
	expect(w.kernel.rows.filter((r) => r.layer === "personal").map((r) => [r.name, r.error])).toEqual([
		["docker", undefined],
		["midnight-theme", undefined],
		["permission-gate", undefined],
		["todo", undefined],
	]);
	const s = await w.session();
	const asked = w.until((e) => e.type === "question");
	const end = w.ask(s, "clean");
	await w.call("question.answer", { id: (await asked).id, answer: null });
	await end;
	expect(w.results(s)).toEqual([["Blocked: the person said no", true]]);
	await w.ask(s, "plan");
	expect(await w.call("todo.read", s)).toEqual([{ text: "a", done: true }]);
	expect((await w.call("machine.types")).map((t: any) => t.id)).toContain("docker");
});

test("the starter a person or an agent makes works", async () => {
	await using w = await world();
	await w.call("plugins.new", { name: "mine", title: "Mine" });
	expect(w.kernel.rows.find((r) => r.name === "mine")?.error).toBeUndefined();
	expect(await w.call("mine.hello")).toBe("Hello from the engine");
	expect(w.call("plugins.switch", { name: "control", on: false })).rejects.toThrow("stays on");
});

/** The code in the docs, as plugins of their own. */
test("the code in the docs builds", async () => {
	const blocks = ["plugins", "interface", "recipes"].flatMap((page) =>
		[...readFileSync(join(root, `docs/${page}.md`), "utf8").matchAll(/```(tsx?)\n([\s\S]*?)```/g)]
			.filter((m) => m[2].includes("export default"))
			.map((m, i) => ({ name: `${page}-${i}`, kind: m[1], code: m[2] })),
	);
	expect(blocks.length).toBeGreaterThan(8);
	await using w = await world(undefined, {
		plugins: (f) =>
			blocks.forEach((b) => {
				cpSync(join(examples, "todo"), join(f, b.name), { recursive: true });
				for (const old of ["index.ts", "page.tsx"]) Bun.spawnSync(["rm", join(f, b.name, old)]);
				writeFileSync(join(f, b.name, b.kind === "tsx" ? "page.tsx" : "index.ts"), b.code);
			}),
	});
	expect(w.kernel.rows.filter((r) => r.error).map((r) => `${r.name}: ${r.error}`)).toEqual([]);
});
