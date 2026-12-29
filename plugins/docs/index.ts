import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { definePlugin, PromptParts, tail } from "puggle";

export default definePlugin((host) => {
	const pages = async () => {
		const own = existsSync(host.paths.docs)
			? (readdirSync(host.paths.docs, { recursive: true }) as string[])
					.filter((f) => f.endsWith(".md"))
					.map((f) => ({ id: f.replace(/\.md$/, ""), path: join(host.paths.docs, f) }))
			: [];
		const rows: any[] = await host.call("plugins.list");
		return [...own, ...rows.filter((r) => r.readme).map((r) => ({ id: `plugin:${r.name}`, path: join(r.path, "README.md") }))];
	};
	// In the app the types are beside the plugins; in the sources they are where they are written.
	const root = join(host.paths.builtin, "..");
	const types = existsSync(join(root, "types")) ? join(root, "types") : root;
	host.contribute(
		PromptParts,
		"docs",
		(s, tools) =>
			s.machine || !tools.some((t) => t.name === "docs")
				? undefined
				: `This app can be changed by the person and by you. Before writing or fixing a plugin, a theme, a skill, a prompt template, an MCP server or a provider for it, read its docs with the tool docs, starting with "extending". Do not search the disk for the rest: the API is ${types}/engine/api.ts ("puggle") and ${types}/page/api.tsx ("puggle/page"), examples are in ${root}/examples, the built-in plugins in ${host.paths.builtin}, and personal plugins go to ${host.paths.config}/plugins. Call plugins with action reload after a change.`,
		{ order: 30 },
	);
	host.tool({
		name: "docs",
		description: "This app's documentation and every plugin's: `list`, or `read` a page by its id.",
		parameters: { type: "object", properties: { action: { enum: ["list", "read"] }, id: { type: "string" } }, required: ["action"] },
		async run({ action, id }) {
			const all = await pages();
			if (action === "list") return all.map((p) => `${p.id}: ${readFileSync(p.path, "utf8").match(/^#\s*(.+)$/m)?.[1] ?? ""}`).join("\n");
			const page = all.find((p) => p.id === id);
			if (!page) throw new Error(`no page ${id}`);
			const text = readFileSync(page.path, "utf8");
			return text.length < 60_000 ? text : tail(text).text;
		},
	});
});
