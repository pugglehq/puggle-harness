// @ts-nocheck
// Rebuilds plugins/models/catalog.json from https://models.dev (MIT): bun run catalog
import { readFileSync, writeFileSync } from "node:fs";

const source = process.argv[2]
	? JSON.parse(readFileSync(process.argv[2], "utf8"))
	: await (await fetch("https://models.dev/api.json")).json();

const apis = {
	"@ai-sdk/anthropic": "anthropic-messages",
	"@ai-sdk/openai": "openai-responses",
	"@ai-sdk/google": "google-generative-ai",
	"@ai-sdk/openai-compatible": "openai-completions",
};

function convert(provider, api, baseUrl, keep = () => true) {
	return Object.values(source[provider].models)
		.filter((m) => m.tool_call && m.status !== "deprecated" && m.modalities.output.includes("text") && keep(m))
		.sort((a, b) => (b.release_date ?? "").localeCompare(a.release_date ?? "") || a.id.localeCompare(b.id))
		.map((m) => {
			const wire = m.provider?.npm ? apis[m.provider.npm] : api;
			const effort = m.reasoning_options?.find((o) => o.type === "effort")?.values ?? [];
			const cost = m.cost ?? {};
			return {
				id: m.id,
				name: m.name,
				api: wire,
				baseUrl: m.provider?.api ?? baseUrl,
				reasoning: !!m.reasoning,
				adaptive: wire === "anthropic-messages" && effort.length > 0,
				images: m.modalities.input.includes("image"),
				contextWindow: m.limit.context,
				maxOutput: Math.min(m.limit.output, Math.floor(m.limit.context / 4)),
				cost: { input: cost.input ?? 0, output: cost.output ?? 0, cacheRead: cost.cache_read ?? 0, cacheWrite: cost.cache_write ?? 0 },
				efforts: effort.filter((e) => typeof e === "string"),
				echoReasoning: m.interleaved?.field === "reasoning_content",
			};
		})
		.filter((m) => m.api);
}

const FIREWORKS = "https://api.fireworks.ai/inference/v1";
const NEXUS = [
	"routers/kimi-latest",
	"routers/kimi-fast-latest",
	"routers/glm-latest",
	"routers/glm-flash-latest",
	"routers/deepseek-flash-latest",
	"routers/minimax-latest",
	"models/minimax-m4",
	"models/minimax-m3p1-flash",
	"models/ember-1",
	"models/muse-spark-open",
	"models/deepseek-v4p1-flash-1214",
];

const catalog = {
	anthropic: convert("anthropic", "anthropic-messages", "https://api.anthropic.com"),
	"opencode-go": convert("opencode-go", "openai-completions", source["opencode-go"].api),
	// Fireworks Nexus: its router (auto, included in the plan) and the open models it serves, under their full IDs.
	"fireworks-nexus": [
		{
			id: "auto",
			name: "Nexus Auto",
			api: "openai-completions",
			baseUrl: FIREWORKS,
			reasoning: true,
			adaptive: false,
			images: true,
			contextWindow: 1048575,
			maxOutput: 131072,
			cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
			efforts: [],
			echoReasoning: true,
		},
		...convert("fireworks-ai", "openai-completions", FIREWORKS, (m) => NEXUS.includes(m.id.replace("accounts/fireworks/", ""))),
	],
	// ChatGPT plans serve the general and Codex models, not the pro, chat or healthcare ones.
	"openai-codex": convert("openai", "codex-responses", "https://chatgpt.com/backend-api", (m) =>
		/^gpt-(5\.6|6(\.\d)?)-(sol|terra|luna|astra)$/.test(m.id),
	).map((m) => ({ ...m, contextWindow: Math.min(m.contextWindow, 272000), cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 } })),
};
for (const [name, models] of Object.entries(catalog)) console.log(name, models.length);
// A model to a line, without what plugins/models/index.ts fills in: false, and no efforts.
const line = (m) => JSON.stringify(Object.fromEntries(Object.entries(m).filter(([, v]) => v !== false && v.length !== 0)));
writeFileSync(
	new URL("../plugins/models/catalog.json", import.meta.url),
	`{\n${Object.entries(catalog)
		.map(([name, models]) => `"${name}": [\n${models.map(line).join(",\n")}\n]`)
		.join(",\n")}\n}\n`,
);
