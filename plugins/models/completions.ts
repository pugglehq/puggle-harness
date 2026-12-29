/** OpenAI Chat Completions, as most compatible servers speak it. */
import { newId, noUsage, textOf, type Block, type Draft, type Wire } from "puggle";
import { blind, effortOf, errorSentence, parseArguments, resultText, wrote } from "./shared.ts";

export const completions: Wire = {
	url: ({ baseUrl }) => `${baseUrl}/chat/completions`,
	headers: (_, { token }) => ({ authorization: `Bearer ${token}` }),
	body({ model, system, messages, tools, thinking }) {
		const parts = (content: Block[]) =>
			content.flatMap((b) => {
				if (b.type === "text") return [{ type: "text", text: b.text }];
				if (b.type !== "image") return [];
				return [
					model.images ? { type: "image_url", image_url: { url: `data:${b.mime};base64,${b.data}` } } : { type: "text", text: blind },
				];
			});
		const out: any[] = system ? [{ role: "system", content: system }] : [];
		let images: any[] = [];
		// Tool messages hold text only: their images follow in a user message, after the whole round.
		const showImages = () => {
			if (images.length) out.push({ role: "user", content: images });
			images = [];
		};
		for (const m of messages) {
			if (m.role === "toolResult") {
				out.push({ role: "tool", tool_call_id: m.callId, content: resultText(m.content) });
				if (model.images) images.push(...parts(m.content).filter((p) => p.type === "image_url"));
				continue;
			}
			showImages();
			if (m.role === "user") {
				const all = parts(m.content);
				out.push({ role: "user", content: all.every((p) => p.type === "text") ? textOf(m.content) || blind : all });
				continue;
			}
			const calls = m.content.flatMap((b) =>
				b.type === "toolCall" ? [{ id: b.id, type: "function", function: { name: b.name, arguments: JSON.stringify(b.arguments) } }] : [],
			);
			const content = textOf(m.content);
			if (!content && !calls.length) continue;
			out.push({
				role: "assistant",
				content,
				...(calls.length && { tool_calls: calls }),
				...(model.echoReasoning && {
					reasoning_content: m.content.map((b) => (wrote(model, m) && b.type === "thinking" ? b.text : "")).join(""),
				}),
			});
		}
		showImages();
		const effort = effortOf(thinking, model);
		return {
			model: model.id,
			messages: out,
			stream: true,
			stream_options: { include_usage: true },
			max_tokens: model.maxOutput,
			...(tools.length && {
				tools: tools.map((t) => ({ type: "function", function: { name: t.name, description: t.description, parameters: t.parameters } })),
			}),
			...(effort && { reasoning_effort: effort }),
		};
	},
	decoder() {
		let [text, thinking] = ["", ""];
		let stop: Draft["stop"];
		const usage = noUsage();
		const calls: { index: number; id: string; name: string; input: string }[] = [];
		return {
			event(v, out) {
				if (v.error) throw new Error(errorSentence(JSON.stringify(v)));
				const u = v.usage;
				if (typeof u?.prompt_tokens === "number") {
					usage.cacheRead = u.prompt_tokens_details?.cached_tokens ?? u.prompt_cache_hit_tokens ?? 0;
					usage.input = Math.max(0, u.prompt_tokens - usage.cacheRead);
					usage.output = u.completion_tokens ?? 0;
				}
				const choice = v.choices?.[0];
				const d = choice?.delta ?? {};
				// Some servers send both names with the same text.
				const thought = d.reasoning_content || d.reasoning;
				if (typeof thought === "string" && thought) {
					thinking += thought;
					out({ type: "thinking", text: thought });
				}
				if (d.content) {
					text += d.content;
					out({ type: "text", text: d.content });
				}
				for (const c of d.tool_calls ?? []) {
					const index = c.index ?? 0;
					let call = calls.find((k) => k.index === index);
					if (!call) calls.push((call = { index, id: "", name: "", input: "" }));
					if (c.id) call.id = c.id;
					if (c.function?.name && !call.name) {
						call.name = c.function.name;
						call.id ||= `call_${newId()}`;
						out({ type: "toolStart", id: call.id, name: call.name });
					}
					if (c.function?.arguments) {
						call.input += c.function.arguments;
						out({ type: "toolInput", id: call.id, text: c.function.arguments });
					}
				}
				const why = choice?.finish_reason;
				if (why === "content_filter") throw new Error("the provider's content filter stopped the answer");
				if (why) stop = why === "length" ? "length" : why === "tool_calls" ? "tools" : "end";
			},
			finish: () => ({
				usage,
				stop,
				content: [
					...(thinking ? [{ type: "thinking" as const, text: thinking }] : []),
					...(text ? [{ type: "text" as const, text }] : []),
					...calls
						.filter((c) => c.name)
						.map((c) => ({ type: "toolCall" as const, id: c.id, name: c.name, arguments: parseArguments(c.input) })),
				],
			}),
		};
	},
};
