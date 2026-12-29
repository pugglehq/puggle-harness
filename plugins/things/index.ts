import { definePlugin, Kinds, type Kind, type Session, type Thing } from "puggle";

export default definePlugin((host) => {
	const { store } = host;
	const kindOf = (id: string): Kind => {
		const kind = host.get(Kinds, id);
		if (!kind) throw new Error(`no kind of thing ${id}: the plugin that has it is off`);
		return kind;
	};
	const placeKind = (place: string) => place.split(":")[0] as "global" | "space" | "session";
	/** Data is wrapped once its kind has versions of its shape, so old things can be brought along. */
	const wrap = (kind: Kind, data: any) => {
		const checked = kind.check ? kind.check(data) : data;
		return kind.version && kind.version > 1 ? { $shape: kind.version, data: checked } : checked;
	};
	const read = (t: Thing): Thing => {
		const kind = host.get(Kinds, t.kind);
		const shape = t.data?.$shape ?? 1;
		const data = t.data?.$shape ? t.data.data : t.data;
		return { ...t, data: kind?.migrate && shape < (kind.version ?? 1) ? kind.migrate(data, shape) : data };
	};
	const tell = (t: Thing) => (host.emit({ type: "thing", thing: read(t) }), read(t));

	host.method("things.kinds", () =>
		host.all(Kinds).map(({ id, value: k }) => ({ id, title: k.title, icon: k.icon ?? "doc", places: k.places })),
	);
	host.method("things.list", ({ place, kind }) => store.things({ place, kind }).map(read));
	host.method("things.read", ({ id }) => read(store.thing(id)));
	/** What counts in a session, nearest first. */
	host.method("things.inEffect", ({ sessionId, kind }) => store.inEffect(kind, store.session(sessionId)).map(read));
	host.method("things.make", ({ kind: id, place, title, data, author = "person" }) => {
		const kind = kindOf(id);
		if (!kind.places.includes(placeKind(place))) throw new Error(`a ${id} does not live at ${placeKind(place)}`);
		return tell(store.makeThing({ kind: id, place, title, data: wrap(kind, data ?? kind.blank()), author }));
	});
	host.method("things.write", ({ id, data, title, disabled, version, author = "person" }) => {
		const old = store.thing(id);
		return tell(
			store.writeThing(id, { data: data === undefined ? undefined : wrap(kindOf(old.kind), data), title, disabled, version, author }),
		);
	});
	host.method("things.delete", ({ id }) => {
		const { place } = store.thing(id);
		store.deleteThing(id);
		host.emit({ type: "thingDeleted", id, place });
	});
	host.method("things.versions", ({ id }) => store.thingVersions(id).map(({ data: _, ...v }) => v));
	host.method("things.restore", ({ id, version }) => {
		const found = store.thingVersions(id).find((v) => v.version === version);
		if (!found) throw new Error(`no version ${version}`);
		return tell(store.writeThing(id, { data: found.data, author: "person" }));
	});

	const given = () => host.all(Kinds).filter((k) => k.value.agent);
	host.tool({
		name: "things",
		get description() {
			return `Things shown beside the conversation. \`make\` one of a kind, \`write\` replaces its data (\`version\` is the one you read), \`read\`, \`list\`, and \`open\` shows one beside the conversation for the person. Kinds:\n${given()
				.map((k) => `- ${k.id}: ${k.value.agent}`)
				.join("\n")}`;
		},
		parameters: {
			type: "object",
			required: ["action"],
			properties: {
				action: { enum: ["list", "read", "make", "write", "open"] },
				id: { type: "string" },
				kind: { type: "string" },
				title: { type: "string" },
				data: { description: "As its kind says" },
				version: { type: "integer" },
			},
		},
		async run({ action, id, kind, title, data, version }, { session }) {
			const own = (id: string) => {
				const t = store.thing(id);
				if (!mine(t, session)) throw new Error(`no thing ${id} here`);
				return t;
			};
			// Models may send an object as its JSON text.
			if (typeof data === "string" && /^\s*[{[]/.test(data))
				try {
					data = JSON.parse(data);
				} catch {}
			const said = (t: Thing) => ({
				content: `Saved ${t.kind} "${t.title}", version ${t.version}, id ${t.id}`,
				details: { thingId: t.id },
			});
			switch (action) {
				case "list":
					return JSON.stringify(
						[`session:${session.id}`, `space:${session.spaceId}`, "global"]
							.flatMap((place) => store.things({ place }))
							.map((t) => ({ id: t.id, kind: t.kind, title: t.title, place: placeKind(t.place), version: t.version })),
					);
				case "read": {
					const t = read(own(id));
					return `version ${t.version}\n\n${JSON.stringify(t.data)}`;
				}
				case "make": {
					if (!given().some((k) => k.id === kind)) throw new Error(`no kind ${kind}`);
					return said(
						await host.call("things.make", { kind, place: `session:${session.id}`, title: title || "Untitled", data, author: "agent" }),
					);
				}
				case "write": {
					if (placeKind(own(id).place) !== "session") throw new Error("it belongs to a space or to Global: only the person changes it");
					return said(await host.call("things.write", { id, data, title, version, author: "agent" }));
				}
				case "open": {
					const t = own(id);
					await host.call("apps.open", { sessionId: session.id, panel: "things", value: t.id });
					return { content: `Opened ${t.kind} "${t.title}" beside the conversation.`, details: { thingId: t.id } };
				}
				default:
					throw new Error(`no action ${action}`);
			}
		},
	});
});
const mine = (t: Thing, s: Session) => [`session:${s.id}`, `space:${s.spaceId}`, "global"].includes(t.place);
