import { definePlugin } from "puggle";

export default definePlugin((host) =>
	host.method("app.search", ({ text }) => host.store.search(text, { limit: 40 }).map(({ text: _, ...hit }) => hit)),
);
