import { definePlugin, Models, Runs, textOf, type Assistant } from "puggle";

const say = (a: Assistant | null) =>
	!a ? "It ended without an answer." : a.error ? `It failed: ${a.error}\n${textOf(a.content)}` : textOf(a.content);

export default definePlugin((host) => {
	host.method("later", ({ parent, child, name, task }) => {
		void host
			.use(Runs)
			.runToEnd(child, task)
			.catch((error) => ({ error: String(error.message), content: [] }) as any as Assistant)
			.then((a) =>
				host.use(Runs).prompt(parent, [{ type: "text", text: say(a) }], {
					unread: true,
					from: { kind: "agent", via: "subagent", session: child, title: name },
				}),
			)
			.catch((error) => console.error(error));
	});
	host.tool<{ name: string; task: string; model?: string; background?: boolean }>({
		name: "subagent",
		description:
			"Give a self-contained task to another agent in the same folder and get its final answer. It sees nothing of this conversation. Several calls at once work in parallel.",
		parameters: {
			type: "object",
			required: ["name", "task"],
			properties: {
				name: { type: "string", description: "A short title" },
				task: { type: "string" },
				model: { type: "string", description: "provider/model; yours by default" },
				background: {
					type: "boolean",
					description:
						"Go on without waiting: its answer comes later as a message. Do not wait for it with sleep or by reading it over and over.",
				},
			},
		},
		when: (s) => !s.parentId,
		async run({ name, task, model, background }, call) {
			let { provider, model: id } = call.session;
			if (model) {
				[provider, id] = [model.slice(0, model.indexOf("/")), model.slice(model.indexOf("/") + 1)];
				if (!host.use(Models).model(provider, id)) throw new Error(`no model ${model}`);
			}
			const { spaceId, folder, machine, thinking } = call.session;
			const child = host.store.insertSession({
				spaceId,
				folder,
				machine,
				thinking,
				provider,
				model: id,
				parentId: call.sessionId,
				title: name,
			});
			host.emit({ type: "session", session: child });
			call.detail({ sessionId: child.id });
			const details = { sessionId: child.id };
			if (background) {
				// Without the call's signal: stopping this answer leaves it at work. It is stopped in its own session.
				// The main process waits, so this session's may rest.
				await host.call("subagents.later", { parent: call.sessionId, child: child.id, name, task });
				return { content: `Started as ${child.id}. Its answer will come as a message.`, details };
			}
			const stop = () => void host.use(Runs).stop(child.id);
			call.signal.addEventListener("abort", stop, { once: true });
			const answer = await host
				.use(Runs)
				.runToEnd(child.id, task)
				.finally(() => call.signal.removeEventListener("abort", stop));
			return { content: say(answer), isError: !answer || !!answer.error, details };
		},
	});
});
