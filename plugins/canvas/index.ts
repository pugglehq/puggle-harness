import { definePlugin } from "puggle";
import { readShapes, type Shape } from "./shapes.ts";

export default definePlugin((host) => {
	host.kind<{ shapes: Shape[] }>({
		id: "board",
		title: "Board",
		icon: "edit",
		places: ["session", "space", "global"],
		agent:
			'A sketch. data: {"shapes":[{"id","type":"rect|ellipse|text|arrow|path","x","y","w","h","text","color","points":[[x,y]]}]}. An arrow goes from x,y to x+w,y+h; points are relative to x,y.',
		blank: () => ({ shapes: [] }),
		check(data) {
			if (!Array.isArray(data?.shapes)) throw new Error("data is { shapes: [...] }");
			return { shapes: readShapes(data.shapes) };
		},
	});
});
