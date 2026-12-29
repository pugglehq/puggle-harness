import { definePlugin } from "puggle";
import { asText } from "../documents/index.ts";

/**
 * The bridge every widget page gets: `pi.send(text)` puts a message into the session's conversation, and the agent
 * runs code in the open frame (`apps.runWidget`) — the page answers what the code returned. The code runs as a script
 * of the page's own, so the frame needs no `eval`.
 */
const BRIDGE = `<script>(function () {
  var api = window.pi = window.pi || {};
  api.send = function (value) {
    var text = value === undefined || value === null ? "" : typeof value === "string" ? value : JSON.stringify(value);
    window.parent.postMessage({ puggle: "widget", type: "send", text: String(text) }, "*");
    return true;
  };
  function reply(id, ok, value) {
    var out = { puggle: "widget", type: "result", id: id, ok: ok };
    if (ok) out.value = value; else out.error = value;
    try { window.parent.postMessage(out, "*"); } catch (e) { out.value = String(value); window.parent.postMessage(out, "*"); }
  }
  function ready() { try { window.parent.postMessage({ puggle: "widget", type: "ready" }, "*"); } catch (e) {} }
  function compile(code) {
    var failed = null;
    var caught = function (event) { failed = event.message || "the code does not compile"; event.preventDefault(); };
    var script = document.createElement("script");
    script.textContent = "window.__piRun = async function (pi) {\\n" + code + "\\n};";
    window.__piRun = null;
    window.addEventListener("error", caught);
    (document.head || document.documentElement).appendChild(script);
    window.removeEventListener("error", caught);
    script.remove();
    var fn = window.__piRun;
    window.__piRun = null;
    if (typeof fn !== "function") throw new Error(failed || "the code does not compile");
    return fn;
  }
  window.addEventListener("message", function (event) {
    var data = event.data;
    if (event.source !== window.parent || !data || data.puggle !== "app") return;
    if (data.type === "ping") return ready();
    if (data.type !== "run" || typeof data.code !== "string") return;
    var id = data.id;
    try {
      compile(data.code)(window.pi).then(function (value) {
        var safe = value;
        if (value !== null && typeof value === "object") { try { safe = JSON.parse(JSON.stringify(value)); } catch (e) { safe = String(value); } }
        if (typeof safe === "string" && safe.length > 20000) safe = safe.slice(0, 20000) + "…";
        reply(id, true, safe === undefined ? null : safe);
      }, function (error) { reply(id, false, String((error && error.message) || error)); });
    } catch (error) { reply(id, false, String((error && error.message) || error)); }
  });
  if (document.readyState === "loading") window.addEventListener("DOMContentLoaded", ready); else ready();
})();</script>`;

/** The page a widget serves, with its bridge before its last `</body>`: an earlier one may be inside a script's text. */
export function withBridge(html: string): string {
	const end = html.toLowerCase().lastIndexOf("</body>");
	return end < 0 ? `${html}${BRIDGE}` : `${html.slice(0, end)}${BRIDGE}${html.slice(end)}`;
}

export default definePlugin((host) => {
	host.kind<{ text: string }>({
		id: "widget",
		title: "Widget",
		icon: "globe",
		places: ["session", "space", "global"],
		agent:
			'One self-contained HTML page: a chart, a form, a small tool. It has no network. Its page can call pi.send(text) to send a message into this conversation. data: {"text": "<!doctype html>…"}',
		blank: () => ({ text: "<!doctype html><p>Hello</p>" }),
		check: asText,
	});
	/** What the window serves at `widget://localhost/<id>`. */
	host.method("widget.page", ({ id }) => {
		const t = host.store.thing(id);
		if (t.kind !== "widget") throw new Error("not a widget");
		return withBridge(String(t.data.text ?? ""));
	});
	/** The agent's side of a widget: code run in the person's open frame, its result an answer. */
	host.tool<{ action: string; widget?: string; code?: string }>({
		name: "widget",
		description:
			"Widgets (things of kind widget) can call pi.send(text) to send a message into this conversation. `run` runs JavaScript in a widget a person has open in the window (open it first with the things tool); the code gets `pi` and may return a value or a promise: what it returned comes back as the answer. Use it to read or change what the page shows.",
		parameters: {
			type: "object",
			required: ["action"],
			properties: {
				action: { enum: ["run"] },
				widget: { type: "string", description: "The widget's thing id" },
				code: { type: "string", description: "JavaScript to run in the frame; its value (or resolved promise) is the answer" },
			},
		},
		async run({ action, widget, code }, call) {
			if (action !== "run") throw new Error(`no action ${action}`);
			if (!widget) throw new Error("name the widget (its thing id)");
			const result = await host.call<{ ok: boolean; value?: unknown; error?: string }>("apps.runWidget", {
				sessionId: call.sessionId,
				thingId: widget,
				code: code ?? "",
			});
			if (!result.ok) throw new Error(result.error ?? "the widget failed");
			return typeof result.value === "string" ? result.value : JSON.stringify(result.value ?? null);
		},
	});
});
