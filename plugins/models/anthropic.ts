/** Anthropic Messages. */
import { noUsage, type Block, type Draft, type Wire } from "puggle";
import { blind, budgets, effortOf, parseArguments, wrote } from "./shared.ts";

/** Ids made by other providers may hold characters this API refuses. */
const toolId = (id: string) => id.replace(/[^\w-]/g, "_").slice(0, 64);

export const anthropic: Wire = {
	url: ({ baseUrl }) => `${baseUrl.replace(/\/v1$/, "")}/v1/messages`,
	headers: (_, { token }) => ({ "x-api-key": token, "anthropic-version": "2023-06-01" }),
	body({ model, system, messages, tools, thinking, longCache }) {
		const cache_control = { type: "ephemeral", ...(longCache && { ttl: "1h" }) };
		const input = (b: Block) => {
			if (b.type === "text") return b.text.trim() ? [{ type: "text", text: b.text }] : [];
			if (b.type === "image")
				return [
					model.images ? { type: "image", source: { type: "base64", media_type: b.mime, data: b.data } } : { type: "text", text: blind },
				];
			return [];
		};
		const out: { role: string; content: any[] }[] = [];
		for (const m of messages) {
			const own = wrote(model, m);
			const content =
				m.role === "toolResult"
					? [
							{
								type: "tool_result",
								tool_use_id: toolId(m.callId),
								is_error: m.isError,
								content: [m.content.flatMap(input), [{ type: "text", text: "(no output)" }]].find((c) => c.length),
							},
						]
					: m.content.flatMap((b): any[] => {
							if (b.type === "toolCall") return [{ type: "tool_use", id: toolId(b.id), name: b.name, input: b.arguments }];
							if (b.type !== "thinking") return input(b);
							if (own && b.opaque) return [{ type: "redacted_thinking", data: b.opaque }];
							return own && b.signature ? [{ type: "thinking", thinking: b.text, signature: b.signature }] : [];
						});
			const role = m.role === "assistant" ? "assistant" : "user";
			if (!content.length) continue;
			// Results of one round belong in one user message.
			if (out.at(-1)?.role === role) out.at(-1)!.content.push(...content);
			else out.push({ role, content });
		}
		const last = out.at(-1)?.content.at(-1);
		if (last && !last.type.endsWith("thinking")) last.cache_control = cache_control;
		const effort = effortOf(thinking, model);
		const budget = Math.min(budgets[thinking], model.maxOutput - 1024);
		return {
			model: model.id,
			max_tokens: model.maxOutput,
			stream: true,
			messages: out,
			...(system && { system: [{ type: "text", text: system, cache_control }] }),
			...(tools.length && { tools: tools.map((t) => ({ name: t.name, description: t.description, input_schema: t.parameters })) }),
			...(effort &&
				(model.adaptive
					? { thinking: { type: "adaptive", display: "summarized" }, output_config: { effort } }
					: budget >= 1024 && { thinking: { type: "enabled", budget_tokens: budget } })),
		};
	},
	decoder: anthropicDecoder,
};

export function anthropicDecoder(): ReturnType<Wire["decoder"]> {
	const draft: Draft = { content: [], usage: noUsage() };
	const open = new Map<number, { block: any; input: string }>();
	const usage = (u: any = {}) => {
		// Later events repeat some counts and leave out others.
		for (const [ours, theirs] of [
			["input", "input_tokens"],
			["output", "output_tokens"],
			["cacheRead", "cache_read_input_tokens"],
			["cacheWrite", "cache_creation_input_tokens"],
		] as const)
			if (typeof u?.[theirs] === "number") draft.usage[ours] = u[theirs];
	};
	return {
		finish: () => draft,
		event(v, out) {
			if (v.type === "message_start") usage(v.message?.usage);
			else if (v.type === "content_block_start") {
				const b = v.content_block;
				const block: any =
					b.type === "text"
						? { type: "text", text: b.text ?? "" }
						: b.type === "thinking"
							? { type: "thinking", text: b.thinking ?? "" }
							: b.type === "redacted_thinking"
								? { type: "thinking", text: "", opaque: b.data }
								: b.type === "tool_use"
									? { type: "toolCall", id: b.id, name: b.name, arguments: {} }
									: null;
				if (!block) return;
				if (block.type === "toolCall") out({ type: "toolStart", id: b.id, name: b.name });
				else if (block.text) out({ type: block.type, text: block.text });
				draft.content.push(block);
				open.set(v.index, { block, input: "" });
			} else if (v.type === "content_block_delta") {
				const at = open.get(v.index);
				if (!at) return;
				const d = v.delta;
				if (d.type === "text_delta" || d.type === "thinking_delta") {
					const text = d.text ?? d.thinking;
					at.block.text += text;
					out({ type: at.block.type, text });
				} else if (d.type === "signature_delta") at.block.signature = (at.block.signature ?? "") + d.signature;
				else if (d.type === "input_json_delta") {
					at.input += d.partial_json;
					out({ type: "toolInput", id: at.block.id, text: d.partial_json });
				}
			} else if (v.type === "content_block_stop") {
				const at = open.get(v.index);
				if (at?.block.type === "toolCall") at.block.arguments = parseArguments(at.input);
				open.delete(v.index);
			} else if (v.type === "message_delta") {
				usage(v.usage);
				const why = v.delta?.stop_reason;
				if (why === "refusal") throw new Error("the model declined to answer");
				if (why)
					draft.stop = why === "tool_use" ? "tools" : ["max_tokens", "model_context_window_exceeded"].includes(why) ? "length" : "end";
			} else if (v.type === "error") throw new Error(`${v.error?.type}: ${v.error?.message}`);
		},
	};
}
