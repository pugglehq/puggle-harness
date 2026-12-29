import { definePlugin } from "puggle";
import { Level } from "./level.ts";

export default definePlugin((host) => {
	host.on("tool_call", (call) => {
		if (call.tool === "bash" && call.input.command.includes("forbidden")) call.block = "not here";
	});
	host.on("system_prompt", (prompt) => ({ text: `${prompt.text}\nguard level ${Level.Low}` }));
	host.tool<{ text: string }>({
		name: "shout",
		description: "Upper case",
		parameters: { type: "object", properties: { text: { type: "string" } } },
		run: ({ text }) => text.toUpperCase(),
	});
	host.command("remember", { title: "Remember", run: (args) => host.storage.set("note", args) });
	host.method("recall", () => host.storage.get("note"));
});
