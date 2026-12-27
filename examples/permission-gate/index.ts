import { definePlugin } from "puggle";

const risky = [/\brm\s+-\w*[rf]/, /\bsudo\b/, /\bgit\s+push\b.*(--force|-f)\b/, /\bmkfs|\bdd\s+if=/];

/** Asks before commands that are hard to undo. Matching text is a help, not a sandbox. */
export default definePlugin((host) => {
	host.on("tool_call", async (call, session) => {
		if (call.tool !== "bash" || !risky.some((r) => r.test(call.input.command))) return;
		const allowed = await host.confirm(`Run this in ${session.folder}?`, call.input.command);
		if (!allowed) call.block = "the person said no";
	});
});
