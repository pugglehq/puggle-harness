import { currentId, definePage, openSession, showPanel } from "puggle/page";

/** Standing wiring between the engine and the window: things apps and the agent open show up beside the chat. */
export default definePage((page) => {
	page.on("apps.open", (e) => {
		const panel = typeof e.panel === "string" && e.panel ? e.panel : "things";
		const show = () => showPanel(panel, e.value);
		if (e.sessionId && currentId() !== e.sessionId) void openSession(e.sessionId).then(show, () => {});
		else show();
	});
});
