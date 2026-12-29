// An MCP server that wants a sign-in, and its authorization server, in one. Prints its address.
import { createHash } from "node:crypto";
import { createServer } from "node:http";

let challenge, redirect;
const tokens = new Map([
	["first", 1],
	["renewed", 3600],
]);
const born = new Map();
const body = async (request) => {
	let text = "";
	for await (const chunk of request) text += chunk;
	return text;
};

const server = createServer(async (request, response) => {
	const base = `http://127.0.0.1:${server.address().port}`;
	const url = new URL(request.url, base);
	const json = (value, status = 200, headers = {}) =>
		response.writeHead(status, { "content-type": "application/json", ...headers }).end(JSON.stringify(value));
	const issue = (name, refresh) => {
		born.set(name, Date.now());
		json({ access_token: name, refresh_token: refresh, expires_in: tokens.get(name) });
	};
	switch (url.pathname) {
		case "/meta":
			return json({ resource: `${base}/mcp`, authorization_servers: [`${base}/auth`] });
		case "/.well-known/oauth-authorization-server/auth":
			return json({
				authorization_endpoint: `${base}/authorize`,
				token_endpoint: `${base}/token`,
				registration_endpoint: `${base}/register`,
				code_challenge_methods_supported: ["S256"],
			});
		case "/register":
			redirect = JSON.parse(await body(request)).redirect_uris[0];
			return json({ client_id: "app" }, 201);
		case "/authorize": {
			const q = url.searchParams;
			if (q.get("redirect_uri") !== redirect || q.get("resource") !== `${base}/mcp`) return json({}, 400);
			challenge = q.get("code_challenge");
			return response.writeHead(302, { location: `${redirect}?code=c&state=${q.get("state")}` }).end();
		}
		case "/token": {
			const form = new URLSearchParams(await body(request));
			if (form.get("grant_type") === "refresh_token") return form.get("refresh_token") === "r1" ? issue("renewed", "r2") : json({}, 400);
			const proof = createHash("sha256").update(form.get("code_verifier")).digest("base64url");
			return proof === challenge && form.get("code") === "c" ? issue("first", "r1") : json({}, 400);
		}
		case "/mcp": {
			const { id, method } = JSON.parse(await body(request));
			const token = request.headers.authorization?.replace("Bearer ", "");
			if (!born.has(token) || Date.now() > born.get(token) + tokens.get(token) * 1000)
				return json({}, 401, { "www-authenticate": `Bearer resource_metadata="${base}/meta"` });
			if (id === undefined) return response.writeHead(202).end();
			const results = {
				initialize: { protocolVersion: "2025-06-18", capabilities: {}, serverInfo: { name: "s", version: "1" } },
				"tools/list": { tools: [{ name: "whoami", inputSchema: { type: "object", properties: {} } }] },
				"tools/call": { content: [{ type: "text", text: token }] },
			};
			return json({ jsonrpc: "2.0", id, result: results[method] });
		}
		default:
			json({}, 404);
	}
});
server.listen(0, "127.0.0.1", () => console.log(`http://127.0.0.1:${server.address().port}/mcp`));
