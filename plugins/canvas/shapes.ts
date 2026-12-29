export interface Shape {
	id: string;
	type: "rect" | "ellipse" | "text" | "arrow" | "path";
	x: number;
	y: number;
	w: number;
	h: number;
	text?: string;
	color?: string;
	points?: [number, number][];
}
const number = (v: unknown, or = 0) => (v !== null && v !== undefined && Number.isFinite(Number(v)) ? Number(v) : or);

/** Reads shapes an agent may have written by hand: what is wrong is left out, not fatal. */
export function readShapes(all: any[]): Shape[] {
	return all
		.filter((s) => s && ["rect", "ellipse", "text", "arrow", "path"].includes(s.type))
		.map((s, i) => ({
			id: String(s.id ?? i),
			type: s.type,
			x: number(s.x),
			y: number(s.y),
			w: number(s.w, 120),
			h: number(s.h, 60),
			...(s.text !== undefined && { text: String(s.text) }),
			...(/^(#[0-9a-f]{3,8}|[a-z]+)$/i.test(s.color ?? "") && { color: s.color }),
			...(Array.isArray(s.points) && { points: s.points.filter(Array.isArray).map((p: any) => [number(p[0]), number(p[1])]) }),
		}));
}
