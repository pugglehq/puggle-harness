/** OpenAI Responses, at the API's own address and at ChatGPT's Codex service. */
import { app, noUsage, type Block, type Draft, type Wire } from "puggle";
import { blind, effortOf, errorSentence, parseArguments, resultText, wrote } from "./shared.ts";

export const responses: Wire = {
	url: ({ baseUrl }) => `${baseUrl}/responses`,
	headers: (_, { token }) => ({ authorization: `Bearer ${token}` }),
	body({ model, system, messages, tools, thinking, sessionId, longCache }) {
		const parts = (content: Block[]) =>
			content.flatMap((b) => {
				if (b.type === "text") return [{ type: "input_text", text: b.text }];
				if (b.type !== "image") return [];
				return [
					model.images
						? { type: "input_image", detail: "auto", image_url: `data:${b.mime};base64,${b.data}` }
						: { type: "input_text", text: blind },
				];
			});
		const input = messages.flatMap((m): any[] => {
			if (m.role === "user") return [{ role: "user", content: parts(m.content) }];
			if (m.role === "toolResult")
				return [
					{
						type: "function_call_output",
						call_id: m.callId.slice(0, 64),
						output: model.images && m.content.some((b) => b.type === "image") ? parts(m.content) : resultText(m.content),
					},
				];
			return m.content.flatMap((b): any[] => {
				if (b.type === "text")
					return b.text ? [{ type: "message", role: "assistant", content: [{ type: "output_text", text: b.text, annotations: [] }] }] : [];
				if (b.type === "toolCall")
					return [{ type: "function_call", call_id: b.id.slice(0, 64), name: b.name, arguments: JSON.stringify(b.arguments) }];
				// Reasoning items carry their encrypted content, so nothing is stored at OpenAI.
				return b.type === "thinking" && b.opaque && wrote(model, m) ? [b.opaque] : [];
			});
		});
		const effort = effortOf(thinking, model);
		return {
			model: model.id,
			input,
			stream: true,
			store: false,
			include: ["reasoning.encrypted_content"],
			prompt_cache_key: sessionId,
			max_output_tokens: model.maxOutput,
			...(system && { instructions: system }),
			...(longCache && model.baseUrl.startsWith("https://api.openai.com/") && { prompt_cache_retention: "24h" }),
			...(tools.length && {
				parallel_tool_calls: true,
				tools: tools.map((t) => ({ type: "function", name: t.name, description: t.description, parameters: t.parameters, strict: false })),
			}),
			...(effort && { reasoning: { effort, summary: "auto" } }),
		};
	},
	decoder() {
		const draft: Draft = { content: [], usage: noUsage() };
		/** Item ids name calls in the argument events; everything else uses the call's own id. */
		const calls = new Map<string, string>();
		const joined = (list: any[] = [], separator: string) => list.map((p) => p.text ?? p.refusal ?? "").join(separator);
		return {
			finish: () => draft,
			event(v, out) {
				switch (v.type) {
					case "response.output_text.delta":
					case "response.refusal.delta":
						return out({ type: "text", text: v.delta });
					case "response.reasoning_summary_text.delta":
					case "response.reasoning_text.delta":
						return out({ type: "thinking", text: v.delta });
					case "response.reasoning_summary_part.done":
						return out({ type: "thinking", text: "\n\n" });
					case "response.output_item.added":
						if (v.item.type !== "function_call") return;
						calls.set(v.item.id, v.item.call_id);
						return out({ type: "toolStart", id: v.item.call_id, name: v.item.name });
					case "response.function_call_arguments.delta":
						if (calls.has(v.item_id)) out({ type: "toolInput", id: calls.get(v.item_id)!, text: v.delta });
						return;
					case "response.output_item.done": {
						const { item } = v;
						if (item.type === "message") draft.content.push({ type: "text", text: joined(item.content, "") });
						if (item.type === "function_call")
							draft.content.push({ type: "toolCall", id: item.call_id, name: item.name, arguments: parseArguments(item.arguments ?? "") });
						if (item.type === "reasoning") {
							// With `store: false` an item is found by its encrypted content, never by its id.
							const { id: _, status: __, ...opaque } = item;
							draft.content.push({ type: "thinking", text: joined(item.summary, "\n\n"), ...(item.encrypted_content && { opaque }) });
						}
						return;
					}
					case "response.completed":
					case "response.incomplete":
					case "response.done": {
						const u = v.response?.usage ?? {};
						const cached = u.input_tokens_details?.cached_tokens ?? 0;
						Object.assign(draft.usage, {
							input: Math.max(0, (u.input_tokens ?? 0) - cached),
							output: u.output_tokens ?? 0,
							cacheRead: cached,
						});
						draft.stop = v.response?.status === "incomplete" ? "length" : "end";
						return;
					}
					case "response.failed":
						throw new Error(`${v.response?.error?.code}: ${v.response?.error?.message}`);
					case "error":
						throw new Error(errorSentence(JSON.stringify(v)));
				}
			},
		};
	},
};

export const codex: Wire = {
	...responses,
	url: ({ baseUrl }) => `${baseUrl}/codex/responses`,
	headers: ({ sessionId }, { token, account }) => ({
		authorization: `Bearer ${token}`,
		originator: app.slug,
		"openai-beta": "responses=experimental",
		"session-id": sessionId,
		...(account && { "chatgpt-account-id": account }),
	}),
	body(request) {
		const { max_output_tokens: _, ...body } = responses.body(request);
		return { instructions: "", ...body };
	},
};
