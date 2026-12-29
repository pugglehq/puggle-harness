import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import {
	app,
	Auth,
	definePlugin,
	Drivers,
	errorText,
	Models,
	Providers,
	UsageSources,
	Wires,
	type Assistant,
	type Draft,
	type Model,
	type ModelRequest,
	type ModelsService,
	type ProviderConfig,
} from "puggle";
import { anthropic } from "./anthropic.ts";
import catalog from "./catalog.json";
import { completions } from "./completions.ts";
import { google } from "./google.ts";
import { openCodeUsage } from "./opencode.ts";
import { codex, responses } from "./responses.ts";
import { errorSentence, sse } from "./shared.ts";

const ATTEMPTS = 4;
/** A stream this quiet is dead. Long thinking still sends keep-alives. */
const IDLE = 180_000;

class Failure extends Error {
	constructor(
		message: string,
		readonly retry: boolean,
		readonly after?: number,
	) {
		super(message);
	}
}

export default definePlugin((host) => {
	for (const [id, wire] of Object.entries({
		"anthropic-messages": anthropic,
		"openai-completions": completions,
		"openai-responses": responses,
		"codex-responses": codex,
		"google-generative-ai": google,
	}))
		host.contribute(Wires, id, wire);
	const shipped = catalog as unknown as Record<string, ProviderConfig["models"]>;
	host.contribute(
		Providers,
		"openai-codex",
		{ name: "ChatGPT", mark: "GPT", signIn: ["chatgpt-browser", "chatgpt-code"], models: shipped["openai-codex"] },
		{ order: 2 },
	);
	host.contribute(
		Providers,
		"opencode-go",
		{
			name: "OpenCode Go",
			mark: "GO",
			signIn: ["api-key"],
			env: "OPENCODE_API_KEY",
			url: "https://opencode.ai/auth",
			models: shipped["opencode-go"],
		},
		{ order: 3 },
	);
	host.contribute(UsageSources, "opencode-go", openCodeUsage(host));
	// Nexus has no documented usage API: its plan usage stays on nexus.fireworks.ai.
	host.contribute(
		Providers,
		"fireworks-nexus",
		{
			name: "Fireworks Nexus",
			mark: "FW",
			signIn: ["api-key"],
			env: "FIREWORKS_API_KEY",
			url: "https://nexus.fireworks.ai/settings/api-keys",
			models: shipped["fireworks-nexus"],
		},
		{ order: 3.5 },
	);
	host.contribute(
		Providers,
		"anthropic",
		{
			name: "Anthropic API",
			mark: "A",
			signIn: ["api-key"],
			env: "ANTHROPIC_API_KEY",
			url: "https://platform.claude.com/settings/keys",
			models: shipped.anthropic,
		},
		{ order: 4 },
	);

	/** `models.json`, read again after each reload. */
	const file = join(host.paths.config, "models.json");
	let own: Record<string, ProviderConfig> = {};
	if (existsSync(file)) {
		try {
			own = JSON.parse(readFileSync(file, "utf8")).providers ?? {};
		} catch (error) {
			host.notify(`${file}: ${error}`, "error");
		}
	}

	const full = (provider: string, given: Partial<Model> & { id: string }, config: ProviderConfig): Model => ({
		name: given.id,
		api: config.api ?? "",
		reasoning: false,
		adaptive: false,
		images: false,
		contextWindow: 128_000,
		maxOutput: 16_384,
		efforts: [],
		echoReasoning: false,
		...given,
		...config.modelOverrides?.[given.id],
		provider,
		baseUrl: (config.modelOverrides?.[given.id]?.baseUrl ?? given.baseUrl ?? config.baseUrl ?? "").replace(/\/+$/, ""),
		cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, ...given.cost },
	});
	const wireOf = ({ api }: Model) => {
		const wire = host.get(Wires, api);
		if (!wire) throw new Error(`no wire format ${api}`);
		return wire;
	};
	const models: ModelsService = {
		providers() {
			const configs = new Map(host.all(Providers).map(({ id, value }) => [id, value]));
			const shippedIds = new Set(configs.keys());
			for (const [id, config] of Object.entries(own)) {
				const base = configs.get(id);
				// An entry of a known provider changes it; its models come beside the known ones.
				const moved = config.baseUrl ? base?.models?.map((m) => ({ ...m, baseUrl: config.baseUrl })) : base?.models;
				const added = config.models?.map((m) => ({ api: config.api, baseUrl: config.baseUrl, ...m }));
				configs.set(id, {
					...base,
					...config,
					models: [...(moved ?? []).filter((m) => !added?.some((a) => a.id === m.id)), ...(added ?? [])],
				});
			}
			return [...configs].map(([id, config]) => ({
				id,
				name: config.name ?? id,
				custom: !shippedIds.has(id),
				config,
				models: (config.models ?? []).map((m) => full(id, m, config)).filter((m) => host.get(Wires, m.api) || host.get(Drivers, m.api)),
			}));
		},
		model: (provider, id) =>
			models
				.providers()
				.find((p) => p.id === provider)
				?.models.find((m) => m.id === id),
		body: (request) => wireOf(request.model).body(request),
		async stream(request, { signal, body, onDelta }) {
			const { model } = request;
			const wire = wireOf(model);
			const provider = models.providers().find((p) => p.id === model.provider);
			if (!provider) throw new Error(`no provider ${model.provider}`);
			const credential = await host.use(Auth).credential(provider.id, provider.config);
			body ??= wire.body(request);
			const answer = (draft: Draft, stop: Assistant["stop"], error?: string): Assistant => {
				const { cost: c } = model;
				const u = draft.usage;
				u.cost = (u.input * c.input + u.output * c.output + u.cacheRead * c.cacheRead + u.cacheWrite * c.cacheWrite) / 1e6;
				// A cut call has no usable arguments; the text so far is worth keeping.
				const content = stop === "aborted" || stop === "error" ? draft.content.filter((b) => b.type !== "toolCall") : draft.content;
				return { role: "assistant", content, provider: model.provider, model: model.id, usage: u, stop, error };
			};
			for (let attempt = 1; ; attempt++) {
				const decoder = wire.decoder();
				let sent = false;
				try {
					await once(
						wire.url(model),
						{
							"user-agent": `${app.slug}/2`,
							accept: "text/event-stream",
							"content-type": "application/json",
							...(model.provider === "opencode-go" && { "x-opencode-session": request.sessionId }),
							...wire.headers(request, credential),
							...credential.headers,
						},
						body,
						signal,
						(event) =>
							decoder.event(event, (delta) => {
								sent = true;
								onDelta?.(delta);
							}),
					);
					const draft = decoder.finish();
					const calls = draft.content.some((b) => b.type === "toolCall");
					return answer(draft, draft.stop === "length" ? "length" : calls ? "tools" : (draft.stop ?? "end"));
				} catch (error) {
					const draft = decoder.finish();
					if (signal?.aborted) return answer(draft, "aborted");
					const failure =
						error instanceof Failure
							? error
							: new Failure(errorText(error), /overloaded|server_error|rate_limit|internal/.test(String(error)));
					if (!failure.retry || attempt >= ATTEMPTS) return answer(draft, "error", failure.message);
					if (sent) onDelta?.({ type: "reset" });
					await new Promise<void>((resolve) => {
						const timer = setTimeout(resolve, Math.min(failure.after ?? 500 * 2 ** attempt, 60_000));
						signal?.addEventListener("abort", () => (clearTimeout(timer), resolve()), { once: true });
					});
					if (signal?.aborted) return answer({ content: [], usage: draft.usage }, "aborted");
				}
			}
		},
	};
	host.provide(Models, models);

	host.method("providers.list", async () => {
		const signed = await host.use(Auth).signedIn();
		return models.providers().map(({ id, name, models: list, custom, config }) => ({
			id,
			name,
			custom,
			url: config.url ?? null,
			mark: config.mark ?? null,
			methods: config.signIn ?? [],
			models: list,
			signedIn: signed[id] ?? (config.apiKey || custom ? "config" : config.env && process.env[config.env] ? "environment" : null),
		}));
	});

	// Keeping a prompt's cache warm: one token before it expires, for half an hour after an answer.
	const warm = new Map<string, AbortController>();
	host.on("before_request", (body, s) => {
		warm.get(s.sessionId)?.abort();
		const model = models.model(s.provider, s.model);
		if (
			host.setting("keepCacheWarm") !== true ||
			host.setting("longCache") === true ||
			model?.api !== "anthropic-messages" ||
			body.thinking?.type === "enabled"
		)
			return;
		const stop = new AbortController();
		warm.set(s.sessionId, stop);
		const copy = { ...body, max_tokens: 1 };
		const release = host.hold();
		void (async () => {
			for (let i = 0; i < 6; i++) {
				await Bun.sleep(270_000);
				if (stop.signal.aborted) return;
				const request: ModelRequest = { model, system: "", messages: [], tools: [], thinking: "off", sessionId: s.sessionId };
				if ((await models.stream(request, { body: copy, signal: stop.signal })).stop === "error") return;
			}
		})().finally(release);
	});
	host.onUnload(() => warm.forEach((w) => w.abort()));
});

async function once(
	url: string,
	headers: Record<string, string>,
	body: any,
	signal: AbortSignal | undefined,
	onEvent: (event: any) => void,
) {
	let response: Response;
	try {
		response = await fetch(url, { method: "POST", headers, body: JSON.stringify(body), signal });
	} catch (error) {
		throw new Failure(`could not reach the provider: ${errorText(error)}`, true);
	}
	if (!response.ok) {
		const seconds = Number(response.headers.get("retry-after")) || undefined;
		const retry = [408, 409, 429].includes(response.status) || response.status >= 500;
		throw new Failure(
			`${response.status} ${errorSentence(await response.text())}`,
			retry && (seconds ?? 0) <= 60,
			seconds && seconds * 1000,
		);
	}
	const reader = response.body!.getReader();
	const decode = sse();
	for (;;) {
		let timer: Timer | undefined;
		const quiet = new Promise<never>(
			(_, reject) => (timer = setTimeout(() => reject(new Failure("the provider stopped answering", true)), IDLE)),
		);
		let chunk: any;
		try {
			chunk = await Promise.race([reader.read(), quiet]);
		} catch (error) {
			void reader.cancel().catch(() => {});
			throw error instanceof Failure ? error : new Failure(`the connection broke: ${errorText(error)}`, true);
		} finally {
			clearTimeout(timer);
		}
		for (const event of chunk.done ? decode.end() : decode.push(chunk.value)) if (event !== "[DONE]") onEvent(JSON.parse(event));
		if (chunk.done) return;
	}
}
