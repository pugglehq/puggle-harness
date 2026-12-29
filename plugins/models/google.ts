/** Google's Generative Language API. */
import { newId, noUsage, type Block, type Draft, type Wire } from "puggle";
import { effortOf, errorSentence, resultText, wrote } from "./shared.ts";

export const google: Wire = {
	url: ({ baseUrl, id }) => `${baseUrl}/models/${id}:streamGenerateContent?alt=sse`,
	headers: (_, { token }) => ({ "x-goog-api-key": token }),
	body({ model, system, messages, tools, thinking }) {
		const part = (b: Block): any[] =>
			b.type === "text" && b.text ? [{ text: b.text }] : b.type === "image" ? [{ inlineData: { mimeType: b.mime, data: b.data } }] : [];
		const contents: { role: string; parts: any[] }[] = [];
		for (const m of messages) {
			const own = wrote(model, m);
			const parts =
				m.role === "toolResult"
					? [
							{ functionResponse: { id: m.callId, name: m.name, response: { [m.isError ? "error" : "output"]: resultText(m.content) } } },
							...m.content.filter((b) => b.type === "image").flatMap(part),
						]
					: m.content.flatMap((b) =>
							b.type === "toolCall"
								? [
										{
											functionCall: { id: b.id, name: b.name, args: b.arguments },
											...(own && b.signature && { thoughtSignature: b.signature }),
										},
									]
								: part(b),
						);
			const role = m.role === "assistant" ? "model" : "user";
			if (!parts.length) continue;
			if (contents.at(-1)?.role === role) contents.at(-1)!.parts.push(...parts);
			else contents.push({ role, parts });
		}
		const effort = effortOf(thinking, model);
		return {
			contents,
			generationConfig: {
				maxOutputTokens: model.maxOutput,
				...(effort && { thinkingConfig: { includeThoughts: true, thinkingLevel: effort } }),
			},
			...(system && { systemInstruction: { parts: [{ text: system }] } }),
			...(tools.length && {
				tools: [
					{ functionDeclarations: tools.map((t) => ({ name: t.name, description: t.description, parametersJsonSchema: t.parameters })) },
				],
			}),
		};
	},
	decoder() {
		const draft: Draft = { content: [], usage: noUsage() };
		return {
			finish: () => draft,
			event(v, out) {
				if (v.error) throw new Error(errorSentence(JSON.stringify(v)));
				if (v.promptFeedback?.blockReason) throw new Error(`the provider blocked the prompt (${v.promptFeedback.blockReason})`);
				const candidate = v.candidates?.[0];
				for (const p of candidate?.content?.parts ?? []) {
					if (p.functionCall) {
						const call = {
							type: "toolCall" as const,
							id: p.functionCall.id ?? `call_${newId()}`,
							name: p.functionCall.name,
							arguments: p.functionCall.args ?? {},
							signature: p.thoughtSignature,
						};
						out({ type: "toolStart", id: call.id, name: call.name });
						out({ type: "toolInput", id: call.id, text: JSON.stringify(call.arguments) });
						draft.content.push(call);
					} else if (p.text) {
						const type = p.thought ? "thinking" : "text";
						out({ type, text: p.text });
						const last = draft.content.at(-1);
						if (last?.type === type) (last as any).text += p.text;
						else draft.content.push({ type, text: p.text });
					}
				}
				const u = v.usageMetadata;
				if (u)
					Object.assign(draft.usage, {
						cacheRead: u.cachedContentTokenCount ?? 0,
						input: Math.max(0, (u.promptTokenCount ?? 0) - (u.cachedContentTokenCount ?? 0)),
						output: (u.candidatesTokenCount ?? 0) + (u.thoughtsTokenCount ?? 0),
					});
				const why = candidate?.finishReason;
				if (why === "MAX_TOKENS") draft.stop = "length";
				else if (why === "STOP") draft.stop = "end";
				else if (why) throw new Error(`the provider stopped the answer (${why})`);
			},
		};
	},
};
