import { Auth, definePlugin, Mentions, Models } from "puggle";

export default definePlugin((host) => {
	host.contribute(
		Mentions,
		"session",
		{
			title: "Sessions",
			icon: "agent",
			find: (query, session) =>
				host.store
					.sessions()
					.filter((s) => !s.parentId && s.id !== session?.id && s.title.toLowerCase().includes(query.toLowerCase()))
					.slice(0, 3)
					.map((s) => ({ id: s.id, label: s.title })),
			expand(id) {
				const { title, folder } = host.store.session(id);
				return { title, folder };
			},
		},
		{ order: 1 },
	);
	host.contribute(
		Mentions,
		"model",
		{
			title: "Models",
			icon: "spark",
			async find(query) {
				if (query.length < 2) return [];
				const signed = await host.use(Auth).signedIn();
				return host
					.use(Models)
					.providers()
					.filter((p) => signed[p.id] || p.custom)
					.flatMap((p) => p.models.map((m) => ({ id: `${p.id}/${m.id}`, label: m.name, detail: p.name })))
					.filter((m) => `${m.id} ${m.label}`.toLowerCase().includes(query.toLowerCase()))
					.slice(0, 3);
			},
			expand: (id) => ({
				title:
					host
						.use(Models)
						.providers()
						.flatMap((p) => p.models)
						.find((m) => `${m.provider}/${m.id}` === id)?.name ?? id,
			}),
		},
		{ order: 2 },
	);
	host.method("mentions.find", async ({ text, sessionId }) => {
		const session = sessionId ? host.store.session(sessionId) : null;
		return (
			await Promise.all(
				host
					.all(Mentions)
					.map(async ({ id: kind, value }) =>
						(
							await Promise.resolve(value.find(text, session)).catch(() => [])
						).map((x) => ({ kind, icon: value.icon, group: value.title, plain: !value.expand, ...x })),
					),
			)
		).flat();
	});
});
