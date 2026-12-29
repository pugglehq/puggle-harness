#!/usr/bin/env bun
// Stands in for Claude Code: the same lines on stdout, no account.
let input = "";
for await (const chunk of process.stdin) input += chunk;
const text = JSON.parse(input)
	.message.content.map((c) => c.text)
	.join("|");
const bridge = async () => {
	const file = process.argv[process.argv.indexOf("--mcp-config") + 1];
	const { url, headers } = Object.values(JSON.parse((await import("node:fs")).readFileSync(file, "utf8")).mcpServers)[0];
	const ask = async (method, params, h = headers) => {
		const r = await fetch(url, {
			method: "POST",
			headers: { ...h, "content-type": "application/json" },
			body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
		});
		return r.ok ? (await r.json()).result : r.status;
	};
	const refused = await ask("tools/list", {}, {});
	const names = (await ask("tools/list", {})).tools.map((t) => t.name);
	const made = await ask("tools/call", {
		name: "things",
		arguments: { action: "make", kind: "markdown", title: "Plan", data: { text: "# Hi" } },
	});
	return `${refused} bash:${names.includes("bash")} things:${names.includes("things")} ${made.isError}`;
};
const extra = text === "bridge" ? await bridge() : "";
const resumed = process.argv.includes("--resume");
const out = (o) => console.log(JSON.stringify(o));
const stream = (event) => out({ type: "stream_event", event, parent_tool_use_id: null, session_id: "ext-1" });
out({ type: "system", subtype: "init", session_id: "ext-1", model: "claude-opus-5-7" });
out({
	type: "rate_limit_event",
	rate_limit_info: { status: "allowed", unifiedWindows: { five_hour: { utilization: 0.03, resetsAt: 1798591800, status: "allowed" } } },
});
stream({ type: "message_start", message: { usage: { input_tokens: 5 } } });
stream({ type: "content_block_start", index: 0, content_block: { type: "tool_use", id: "t1", name: "Bash", input: {} } });
stream({ type: "content_block_delta", index: 0, delta: { type: "input_json_delta", partial_json: '{"command":"ls"}' } });
stream({ type: "content_block_stop", index: 0 });
// The real one runs a tool before its message has ended.
out({
	type: "user",
	parent_tool_use_id: null,
	message: { role: "user", content: [{ type: "tool_result", tool_use_id: "t1", content: "a.txt" }] },
});
stream({ type: "message_delta", delta: { stop_reason: "tool_use" }, usage: { output_tokens: 3 } });
stream({ type: "message_stop" });
stream({ type: "message_start", message: { usage: { input_tokens: 9 } } });
stream({ type: "content_block_start", index: 0, content_block: { type: "text", text: "" } });
stream({
	type: "content_block_delta",
	index: 0,
	delta: { type: "text_delta", text: `resumed=${resumed} got=${text}${extra && ` ${extra}`}` },
});
stream({ type: "content_block_stop", index: 0 });
stream({ type: "message_delta", delta: { stop_reason: "end_turn" }, usage: { output_tokens: 7 } });
stream({ type: "message_stop" });
out({ type: "result", subtype: "success", is_error: false, session_id: "ext-1" });
