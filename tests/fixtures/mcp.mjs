import { createInterface } from "node:readline";
createInterface({ input: process.stdin }).on("line", (line) => {
	const { id, method, params } = JSON.parse(line);
	const results = {
		initialize: { protocolVersion: "2025-06-18", capabilities: { tools: {} }, serverInfo: { name: "t", version: "1" } },
		"tools/list": {
			tools: [
				{ name: "add", description: "Adds", inputSchema: { type: "object", properties: { a: { type: "number" }, b: { type: "number" } } } },
			],
		},
		"tools/call": { content: [{ type: "text", text: String(params?.arguments?.a + params?.arguments?.b) }] },
	};
	if (id !== undefined) console.log(JSON.stringify({ jsonrpc: "2.0", id, result: results[method] }));
});
