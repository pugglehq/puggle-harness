import { ask, attempt, call, definePage, Icon, IconButton, t, toast, useEffect, useRef, useState, type Key, type Thing } from "puggle/page";
import type { Shape } from "./shapes.ts";

type Tool = "select" | "pen" | "rect" | "text" | "arrow";
const tools: [Tool, string][] = [
	["select", "pointer"],
	["pen", "edit"],
	["rect", "square"],
	["arrow", "arrow"],
	["text", "letter"],
];

function Board({ thing }: { thing: Thing }) {
	const svg = useRef<SVGSVGElement>(null);
	const [shapes, setShapes] = useState<Shape[]>(thing.data.shapes);
	const [tool, setTool] = useState<Tool>("select");
	const [selected, setSelected] = useState<string | null>(null);
	const [view, setView] = useState({ x: -20, y: -20, scale: 1 });
	const version = useRef(thing.version);
	useEffect(() => {
		if (thing.version === version.current) return;
		version.current = thing.version;
		setShapes(thing.data.shapes);
	}, [thing.version]);
	const save = async (next: Shape[]) => {
		setShapes(next);
		try {
			const base = version.current;
			// The answer comes back as an event too: it is no change of another's.
			version.current = base + 1;
			await call("things.write", { id: thing.id, version: base, data: { shapes: next } });
		} catch (error) {
			// The agent was faster: show its board rather than write over it.
			toast(String(error), "error");
			const now = await call<Thing>("things.read", { id: thing.id });
			version.current = now.version;
			setShapes(now.data.shapes);
		}
	};
	/** Asks the agent of the board's session to look at the board as it is now. */
	const askAgent = async () => {
		const sessionId = thing.place.startsWith("session:") ? thing.place.slice(8) : null;
		if (!sessionId) return toast(t("apps.noSession"), "error");
		const what = await ask({ kind: "input", title: t("apps.askBoard"), placeholder: t("apps.askPlaceholder") });
		if (!what) return;
		await attempt(
			call("apps.send", {
				sessionId,
				app: { id: "board", name: thing.title },
				text: what,
				data: { thingId: thing.id, title: thing.title, shapes },
			}),
		);
	};
	const point = (e: { clientX: number; clientY: number }): [number, number] => {
		const box = svg.current!.getBoundingClientRect();
		return [Math.round((e.clientX - box.left) / view.scale + view.x), Math.round((e.clientY - box.top) / view.scale + view.y)];
	};
	const down = async (e: React.PointerEvent) => {
		if (e.button !== 0) return;
		const [x, y] = point(e);
		const id = crypto.randomUUID().slice(0, 8);
		if (tool === "text") {
			const text = await ask({ kind: "input", title: t("board.textPrompt") });
			setTool("select");
			if (text) await save([...shapes, { id, type: "text", x, y, w: 0, h: 0, text }]);
			return;
		}
		const canvas = svg.current!;
		canvas.setPointerCapture(e.pointerId);
		const hit = tool === "select" ? ((e.target as Element).closest<SVGElement>("[data-shape]")?.dataset.shape ?? null) : null;
		if (tool === "select") setSelected(hit);
		let next = shapes;
		const move = (m: PointerEvent) => {
			const [mx, my] = point(m);
			if (tool === "select" && !hit)
				return setView({ ...view, x: view.x - (m.clientX - e.clientX) / view.scale, y: view.y - (m.clientY - e.clientY) / view.scale });
			if (hit) next = shapes.map((s) => (s.id === hit ? { ...s, x: s.x + mx - x, y: s.y + my - y } : s));
			else if (tool === "rect")
				next = [...shapes, { id, type: "rect", x: Math.min(x, mx), y: Math.min(y, my), w: Math.abs(mx - x), h: Math.abs(my - y) }];
			else if (tool === "arrow") next = [...shapes, { id, type: "arrow", x, y, w: mx - x, h: my - y }];
			else
				next = [
					...shapes,
					{
						id,
						type: "path",
						x,
						y,
						w: 0,
						h: 0,
						points: [...(next === shapes ? [[0, 0] as [number, number]] : next.at(-1)!.points!), [mx - x, my - y]],
					},
				];
			setShapes(next);
		};
		const up = () => {
			over.abort();
			if (next !== shapes) void save(next);
			if (tool !== "pen") setTool("select");
		};
		const over = new AbortController();
		canvas.addEventListener("pointermove", move, { signal: over.signal });
		for (const end of ["pointerup", "pointercancel"]) canvas.addEventListener(end, up, { signal: over.signal });
	};
	useEffect(() => {
		const canvas = svg.current!;
		const wheel = (e: WheelEvent) => {
			e.preventDefault();
			setView((v) => {
				if (!e.ctrlKey && !e.metaKey) return { ...v, x: v.x + e.deltaX / v.scale, y: v.y + e.deltaY / v.scale };
				const box = canvas.getBoundingClientRect();
				const scale = Math.min(4, Math.max(0.15, v.scale * Math.exp(-e.deltaY / 200)));
				const [px, py] = [e.clientX - box.left, e.clientY - box.top];
				return { scale, x: v.x + px / v.scale - px / scale, y: v.y + py / v.scale - py / scale };
			});
		};
		canvas.addEventListener("wheel", wheel, { passive: false });
		return () => canvas.removeEventListener("wheel", wheel);
	}, []);
	return (
		<div className="board">
			<button type="button" className="chip board-send" onClick={() => void askAgent()}>
				<Icon name="send" size={12} />
				{t("apps.ask")}
			</button>
			<div className="board-tools">
				{tools.map(([id, icon]) => (
					<IconButton key={id} icon={icon} on={tool === id} label={t(`board.${id}` as Key)} onClick={() => setTool(id)} />
				))}
			</div>
			<svg
				ref={svg}
				tabIndex={0}
				className={tool === "select" ? undefined : "drawing"}
				onPointerDown={down}
				onKeyDown={(e) => (e.key === "Backspace" || e.key === "Delete") && selected && save(shapes.filter((s) => s.id !== selected))}
			>
				<defs>
					<marker id="head" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
						<path d="M0 0 10 5 0 10z" fill="context-stroke" />
					</marker>
				</defs>
				<g transform={`scale(${view.scale}) translate(${-view.x} ${-view.y})`}>
					{shapes.map((s) => (
						<g
							key={s.id}
							data-shape={s.id}
							className={selected === s.id ? "selected" : undefined}
							transform={`translate(${s.x} ${s.y})`}
							style={{ color: s.color ?? "var(--ink)" }}
						>
							{s.type === "rect" ? (
								<rect width={s.w} height={s.h} rx="8" />
							) : s.type === "ellipse" ? (
								<ellipse cx={s.w / 2} cy={s.h / 2} rx={s.w / 2} ry={s.h / 2} />
							) : s.type === "arrow" ? (
								<line x2={s.w} y2={s.h} markerEnd="url(#head)" />
							) : s.type === "path" ? (
								<polyline points={(s.points ?? []).map((p) => p.join(",")).join(" ")} />
							) : null}
							<text
								x={s.type === "text" ? 0 : s.w / 2}
								y={s.type === "text" ? 0 : s.h / 2}
								textAnchor={s.type === "text" ? "start" : "middle"}
								dominantBaseline={s.type === "text" ? "hanging" : "central"}
							>
								{(s.text ?? "").split("\n").map((line, i) => (
									<tspan key={i} x={s.type === "text" ? 0 : s.w / 2} dy={i ? "1.25em" : 0}>
										{line}
									</tspan>
								))}
							</text>
						</g>
					))}
				</g>
			</svg>
		</div>
	);
}
export default definePage((page) => page.thingView("board", Board));
