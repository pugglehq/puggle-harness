import { existsSync } from "node:fs";
import { readdir } from "node:fs/promises";
import { basename, dirname, join } from "node:path";

export interface Resource {
	name: string;
	description: string;
	path: string;
	body: string;
}
const read = (path: string) =>
	Bun.file(path)
		.text()
		.catch(() => null);

/** A Markdown file, with `name` and `description` from its front matter when it has one. */
export async function load(path: string): Promise<Resource | null> {
	const text = (await read(path))?.replaceAll("\r\n", "\n");
	if (!text) return null;
	const m = text.match(/^---\n([\s\S]*?)\n---+\n?([\s\S]*)$/);
	const [front, body] = m ? [m[1], m[2].trim()] : ["", text.trim()];
	const field = (name: string) =>
		front
			.match(new RegExp(`^${name}:\\s*(.+)$`, "m"))?.[1]
			.trim()
			.replace(/^(["'])(.*)\1$/, "$2");
	const stem = basename(path, ".md");
	return {
		name: field("name") ?? (stem === "SKILL" ? basename(dirname(path)) : stem),
		description:
			field("description") ??
			body
				.split("\n")
				.find((l) => l.trim())
				?.replace(/^#+\s*/, "") ??
			"",
		path,
		body,
	};
}
export async function loadFolder(folder: string): Promise<Resource[]> {
	const names = (await readdir(folder).catch(() => [] as string[])).sort();
	return (await Promise.all(names.map((n) => load(n.endsWith(".md") ? join(folder, n) : join(folder, n, "SKILL.md"))))).filter(
		(r) => r !== null,
	);
}
/** From the repository's top down to the folder, so the nearest speaks last. */
export async function instructionFiles(config: string, folder: string | null) {
	const chain: string[] = [];
	for (let at = folder; at; at = dirname(at)) {
		chain.unshift(at);
		if (existsSync(join(at, ".git"))) break;
		if (dirname(at) === at) {
			chain.splice(0, chain.length - 1); // no repository: the folder alone
			break;
		}
	}
	const out: { path: string; text: string }[] = [];
	for (const names of [[join(config, "AGENTS.md")], ...chain.map((d) => [join(d, "AGENTS.md"), join(d, "CLAUDE.md")])]) {
		for (const path of names) {
			const text = await read(path);
			if (!text?.trim()) continue;
			out.push({ path, text });
			break;
		}
	}
	return out;
}
