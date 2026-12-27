import { definePlugin } from "puggle";
import { asText } from "../documents/index.ts";

export default definePlugin((host) => {
	host.kind<{ text: string }>({
		id: "widget",
		title: "Widget",
		icon: "globe",
		places: ["session", "space", "global"],
		agent: 'One self-contained HTML page: a chart, a form, a small tool. It has no network. data: {"text": "<!doctype html>…"}',
		blank: () => ({ text: "<!doctype html><p>Hello</p>" }),
		check: asText,
	});
	/** What the window serves at `widget://localhost/<id>`. */
	host.method("widget.page", ({ id }) => {
		const t = host.store.thing(id);
		if (t.kind !== "widget") throw new Error("not a widget");
		return t.data.text;
	});
});
