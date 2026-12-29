/**
 * Sign-in to servers over HTTP, as the protocol asks: the server names its authorization server, this
 * app registers there as a public client, and the person agrees in their browser.
 */
import { createHash, randomBytes } from "node:crypto";
import { app, type AuthService } from "puggle";

interface Grant {
	tokenUrl: string;
	clientId: string;
	clientSecret?: string;
	access: string;
	refresh?: string;
	expires?: number;
}
/** Grants are kept per address, so a changed address never gets another server's token. */
const name = (server: string) => `mcp:${server}`;
const random = (n: number) => randomBytes(n).toString("base64url");

/** Tokens travel over https only, or stay on this device. */
export function safe(text: string): URL {
	const url = new URL(text);
	if (url.protocol !== "https:" && !(url.protocol === "http:" && ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname)))
		throw new Error(`${text} is not https`);
	return url;
}
/** `/.well-known/<kind>` goes before the address's own path. */
export const wellKnown = (base: URL, kind: string) => new URL(`/.well-known/${kind}${base.pathname.replace(/\/+$/, "")}`, base);
const metadata = async (url: URL): Promise<any> =>
	fetch(url, { signal: AbortSignal.timeout(15_000) }).then(
		(r) => (r.ok ? r.json() : null),
		() => null,
	);

export async function signIn(
	auth: AuthService,
	server: string,
	{ signal, show }: { signal: AbortSignal; show(what: { url: string }): void },
) {
	const address = safe(server);
	const root = new URL("/", address);
	// The server says where its metadata is; without that, it is at the usual places.
	const refused = await fetch(address, {
		method: "POST",
		headers: { "content-type": "application/json", accept: "application/json, text/event-stream" },
		body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "ping" }),
		signal,
	});
	const hint = refused.headers.get("www-authenticate")?.match(/resource_metadata="([^"]+)"/)?.[1];
	const hinted = hint && safe(hint).origin === address.origin ? safe(hint) : null;
	let resource: any = null;
	for (const url of [hinted, wellKnown(address, "oauth-protected-resource"), wellKnown(root, "oauth-protected-resource")])
		if (url && !resource) resource = await metadata(url);
	const issuer = resource?.authorization_servers?.[0] ? safe(resource.authorization_servers[0]) : root; // older servers are their own
	const found =
		(await metadata(wellKnown(issuer, "oauth-authorization-server"))) ?? (await metadata(wellKnown(issuer, "openid-configuration")));
	if (!found) throw new Error("the server does not say how to sign in");
	if (found.code_challenge_methods_supported && !found.code_challenge_methods_supported.includes("S256"))
		throw new Error("its sign-in does not support PKCE");
	if (!found.registration_endpoint) throw new Error("the server does not let apps register: put a token under `headers` in mcp.json");

	const [state, verifier] = [random(24), random(48)];
	const { redirect, code } = await auth.callback({ path: "/callback", state, signal });
	const answer = await fetch(safe(found.registration_endpoint), {
		method: "POST",
		signal,
		headers: { "content-type": "application/json" },
		body: JSON.stringify({
			client_name: app.name,
			redirect_uris: [redirect],
			token_endpoint_auth_method: "none",
			grant_types: ["authorization_code", "refresh_token"],
			response_types: ["code"],
		}),
	});
	if (!answer.ok) throw new Error(`the server refused to register this app (${answer.status})`);
	const client: any = await answer.json();
	const authorize = safe(found.authorization_endpoint);
	const query = {
		response_type: "code",
		client_id: client.client_id,
		redirect_uri: redirect,
		state,
		code_challenge: createHash("sha256").update(verifier).digest("base64url"),
		code_challenge_method: "S256",
		resource: address.href,
		...(resource?.scopes_supported?.length && { scope: resource.scopes_supported.join(" ") }),
	};
	for (const [k, v] of Object.entries(query)) authorize.searchParams.set(k, v as string);
	show({ url: authorize.href });
	const grant: Grant = {
		tokenUrl: safe(found.token_endpoint).href,
		clientId: client.client_id,
		clientSecret: client.client_secret,
		access: "",
	};
	await auth.write(
		name(server),
		await exchange(grant, server, { grant_type: "authorization_code", code: await code, code_verifier: verifier, redirect_uri: redirect }),
	);
}

async function exchange(grant: Grant, server: string, form: Record<string, string>): Promise<Grant> {
	const response = await fetch(grant.tokenUrl, {
		method: "POST",
		signal: AbortSignal.timeout(30_000),
		body: new URLSearchParams({
			...form,
			client_id: grant.clientId,
			resource: safe(server).href,
			...(grant.clientSecret && { client_secret: grant.clientSecret }),
		}),
	});
	const v: any = await response.json().catch(() => ({}));
	if (!response.ok || !v.access_token) throw new Error(`${response.status} ${v.error_description ?? v.error ?? "no token came back"}`);
	// A server that does not turn its refresh token over keeps the old one valid.
	return {
		...grant,
		access: v.access_token,
		refresh: v.refresh_token ?? grant.refresh,
		expires: v.expires_in ? Date.now() + v.expires_in * 1000 : undefined,
	};
}

const renewals = new Map<string, Promise<Grant>>();
/** The token for a server, renewed when it is about to end. Null: never signed in. */
export async function tokenFor(auth: AuthService, server: string): Promise<string | null> {
	const grant: Grant | null = await auth.read(name(server));
	if (!grant?.expires || grant.expires > Date.now() + 60_000) return grant?.access ?? null;
	if (!grant.refresh) throw new Error("the sign-in ended: sign in again in Settings");
	if (!renewals.has(server))
		renewals.set(
			server,
			exchange(grant, server, { grant_type: "refresh_token", refresh_token: grant.refresh })
				.then(async (g) => (await auth.write(name(server), g), g))
				.finally(() => renewals.delete(server)),
		);
	return (await renewals.get(server)!).access;
}
export const signOut = (auth: AuthService, server: string) => auth.write(name(server), null);
