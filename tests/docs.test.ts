import { expect, test } from "bun:test";
import { Glob } from "bun";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";

const root = join(import.meta.dir, "..");
const read = (file: string) => readFileSync(join(root, file), "utf8");

/** Of a session's own process, for the engine's parts among themselves. */
const inner = ["agent.compact", "agent.prompt", "agent.run", "agent.stop", "agent.unqueue", "session.submit", "subagents.later"];
test("every method is in the reference, and no other", async () => {
	const real = ["plugins.list", "plugins.reload", "question.answer"];
	for await (const file of new Glob("plugins/*/*.ts").scan(root)) {
		// The starter `plugins.new` writes is a text there, with a method in it.
		for (const m of read(file).matchAll(/(?:^\s*(?:else |if \(.*\) )?|=> )host\.method\(\s*"([\w.]+)"/gm))
			real.push(m[1].includes(".") ? m[1] : `${file.split(/[\\/]/)[1]}.${m[1]}`);
	}
	const listed = [...read("docs/reference/methods.md").matchAll(/^\| `([\w.]+)` \|/gm)].map((m) => m[1]);
	expect([...listed, ...inner].sort()).toEqual(real.sort());
});

test("every place and part of the window is in the docs, and no other", async () => {
	const [slots, parts] = [new Set<string>(), new Set<string>()];
	for await (const file of new Glob("{page,plugins}/**/*.tsx").scan(root)) {
		for (const m of read(file).matchAll(/<Slot\s+name="([\w.]+)"/g)) slots.add(m[1]);
		for (const m of read(file).matchAll(/= component(?:<[\s\S]*?>)?\(\s*"([\w-]+)"/g)) parts.add(m[1]);
	}
	const doc = read("docs/interface.md");
	const listed = (title: string) => {
		const section = doc.split(`## ${title}\n`)[1].split("\n## ")[0];
		return [...section.matchAll(/^\| ((?:`[\w.-]+`(?:, )?)+) \|/gm)].flatMap((m) => m[1].match(/[\w.-]+/g)!).sort();
	};
	expect(listed("Places")).toEqual([...slots].sort());
	expect(listed("Parts")).toEqual([...parts].sort());
});

test("links between the docs lead somewhere", () => {
	const pages = [
		"README.md",
		...(readdirSync(join(root, "docs"), { recursive: true }) as string[]).filter((f) => f.endsWith(".md")).map((f) => join("docs", f)),
	];
	const anchors = (file: string) =>
		readFileSync(file, "utf8")
			.split("\n")
			.filter((l) => /^#+ /.test(l))
			.map((l) =>
				l
					.replace(/^#+ /, "")
					.toLowerCase()
					.replace(/[^\w\s-]/g, "")
					.trim()
					.replace(/\s/g, "-"),
			);
	for (const page of pages)
		for (const [, link] of read(page).matchAll(/\]\((?!https?:)([^)]+)\)/g)) {
			const [path, anchor] = link.split("#");
			const file = path ? join(root, dirname(page), path) : join(root, page);
			expect(existsSync(file), `${page}: ${link}`).toBe(true);
			if (anchor) expect(anchors(file), `${page}: ${link}`).toContain(anchor);
		}
});

test("nothing speaks of what is gone", () => {
	for (const f of [
		"README.md",
		...(readdirSync(join(root, "docs"), { recursive: true }) as string[]).filter((f) => f.endsWith(".md")).map((f) => join("docs", f)),
	])
		expect(read(f), f).not.toMatch(/npm run|extensions\.md|src-tauri|BrowserWindow|hue-a|reload_app|Nothing is installed on it/);
});
