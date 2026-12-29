import { attempt, call, definePage, t, toast, useEffect, useRef, type Thing } from "puggle/page";

/** On an origin of its own, without the network: the window serves it. Windows gives a scheme of an app the form of a host. */
const base = location.protocol === "app:" ? "widget://localhost/" : "http://widget.localhost/";

interface Mounted {
	frame: HTMLIFrameElement;
	ready: boolean;
	waiting: { id: string; code: string }[];
}
/** The widgets on screen, by thing id: the agent's runs reach the one that is open. */
const open = new Map<string, Mounted>();

/** A run the agent asked for, sent to the frame once its bridge is ready. */
function deliver(found: Mounted, run: { id: string; code: string }) {
	if (found.ready) found.frame.contentWindow?.postMessage({ puggle: "app", type: "run", id: run.id, code: run.code }, "*");
	else found.waiting.push(run);
}

function Widget({ thing }: { thing: Thing }) {
	const ref = useRef<HTMLIFrameElement>(null);
	const session = thing.place.startsWith("session:") ? thing.place.slice(8) : null;
	useEffect(() => {
		const frame = ref.current!;
		const found: Mounted = { frame, ready: false, waiting: [] };
		open.set(thing.id, found);
		// The frame may have loaded before this listener was set: ask it until it answers, for a while. A page whose
		// scripts are broken never will.
		let asked = 0;
		const ping = setInterval(() => {
			if (found.ready || ++asked > 60) return clearInterval(ping);
			frame.contentWindow?.postMessage({ puggle: "app", type: "ping" }, "*");
		}, 150);
		const listen = (event: MessageEvent) => {
			if (event.source !== frame.contentWindow) return;
			const data = event.data as any;
			if (data?.puggle !== "widget") return;
			if (data.type === "ready") {
				found.ready = true;
				for (const run of found.waiting.splice(0)) deliver(found, run);
			} else if (data.type === "send") {
				if (!session) return toast(t("apps.noSession"), "error");
				void attempt(
					call("apps.send", {
						sessionId: session,
						app: { id: "widget", name: thing.title },
						text: String(data.text ?? ""),
						data: { thingId: thing.id, title: thing.title },
					}),
				);
			} else if (data.type === "result") {
				void call("apps.widgetResult", {
					id: String(data.id ?? ""),
					ok: !!data.ok,
					value: data.value,
					error: typeof data.error === "string" ? data.error : undefined,
				}).catch(() => {});
			}
		};
		addEventListener("message", listen);
		return () => {
			clearInterval(ping);
			removeEventListener("message", listen);
			if (open.get(thing.id) === found) open.delete(thing.id);
		};
	}, [thing.id, thing.title, thing.version, session]);
	return (
		<iframe
			ref={ref}
			key={thing.version}
			className="widget"
			title={thing.title}
			sandbox="allow-scripts"
			src={`${base}${thing.id}?v=${thing.version}`}
		/>
	);
}

export default definePage((page) => {
	page.on("apps.runWidget", (e) => {
		const found = open.get(e.thingId);
		if (found) deliver(found, { id: e.id, code: e.code });
		// Not open in this window: another window may have it, and the engine answers after its wait.
	});
	page.thingView("widget", Widget);
});
