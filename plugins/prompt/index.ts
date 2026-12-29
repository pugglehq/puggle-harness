import { app, definePlugin, Prompt, PromptParts, Skills, type Session } from "puggle";
import { instructionFiles, load, loadFolder, type Resource } from "./resources.ts";

export default definePlugin((host) => {
	host.kind<{ text: string }>({
		id: "instructions",
		title: "Instructions",
		icon: "doc",
		places: ["global", "space", "session"],
		blank: () => ({ text: "" }),
		check: (d) => ({ text: String(d?.text ?? d ?? "") }),
	});
	const trusted = (s: Session) => !s.machine && !!host.store.get("trust", s.folder);
	const resources = async (s: Session) => {
		const roots = [host.paths.config, ...(trusted(s) ? [`${s.folder}/.${app.slug}`] : [])];
		const [skills, prompts] = await Promise.all(
			["skills", "prompts"].map(async (kind) => {
				const found = new Map<string, Resource>();
				for (const root of roots) for (const r of await loadFolder(`${root}/${kind}`)) found.set(r.name, r);
				return found;
			}),
		);
		for (const { value } of host.all(Skills)) {
			const r = await load(value);
			if (r && !skills.has(r.name)) skills.set(r.name, r);
		}
		return { skills: [...skills.values()], prompts: [...prompts.values()] };
	};

	host.contribute(
		PromptParts,
		"role",
		(_, tools) => {
			const has = (name: string) => tools.some((t) => t.name === name);
			return `You are ${app.name}, a coding agent working in the person's folder with the tools you are given. Do the work rather than describe it, check your changes, and say plainly what you did and what is left.${has("bash") ? "\n\nUse bash to search and list files (rg, ls), read before you edit, edit for changes and write for new files. Independent tool calls may go out together." : ""}`;
		},
		{ order: 0 },
	);
	host.contribute(
		PromptParts,
		"instructions",
		async (s) => {
			const files = await instructionFiles(host.paths.config, s.machine ? null : s.folder);
			const things = host.store
				.inEffect("instructions", s)
				.reverse()
				.filter((t) => t.data.text.trim());
			return [
				...files.map(({ path, text }) => `<instructions path="${path}">\n${text.trim()}\n</instructions>`),
				...things.map((t) => `<instructions title="${t.title.replaceAll('"', "'")}">\n${t.data.text.trim()}\n</instructions>`),
			].join("\n\n");
		},
		{ order: 10 },
	);
	host.contribute(
		PromptParts,
		"skills",
		async (s, tools) => {
			if (s.machine || !tools.some((t) => t.name === "read")) return;
			const { skills } = await resources(s);
			return skills.length
				? `Skills, each a file to read before doing what it is for:\n${skills.map((k) => `- ${k.name}: ${k.description} (${k.path})`).join("\n")}`
				: undefined;
		},
		{ order: 20 },
	);
	host.contribute(PromptParts, "place", (s) => `Folder: ${s.folder}\nMachine: ${s.machine ?? "this device"}`, { order: 90 });

	host.provide(Prompt, {
		async build(s, tools) {
			return (await Promise.all(host.all(PromptParts).map(({ value }) => value(s, tools)))).filter(Boolean).join("\n\n");
		},
		/** `/name arguments` becomes the template's text. Anything else stays as typed. */
		async expand(s, text) {
			const m = text.match(/^\/(\S+)\s*([\s\S]*)$/);
			if (!m) return text;
			const [, name, args] = m;
			const { skills, prompts } = await resources(s);
			const prompt = prompts.find((p) => p.name === name);
			if (prompt)
				return prompt.body.includes("$ARGUMENTS")
					? prompt.body.replaceAll("$ARGUMENTS", args.trim())
					: [prompt.body, args.trim()].filter(Boolean).join("\n\n");
			const skill = name.startsWith("skill:") && skills.find((k) => k.name === name.slice(6));
			return skill ? `<skill name="${skill.name}" path="${skill.path}">\n${skill.body}\n</skill>\n\n${args}` : text;
		},
	});
	host.method("session.resources", async ({ sessionId }) => {
		const { skills, prompts } = await resources(host.store.session(sessionId));
		const plain = ({ name, description, path }: Resource) => ({ name, description, path });
		return { skills: skills.map(plain), prompts: prompts.map(plain) };
	});
});
