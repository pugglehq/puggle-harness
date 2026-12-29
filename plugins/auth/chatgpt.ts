/** Sign in with a ChatGPT plan: in the browser (OAuth with PKCE), or with a code on another device. */
import { createHash, randomBytes } from "node:crypto";
import { app, errorText, type AuthService, type Secret, type SignIn } from "puggle";

const CLIENT = "app_EMoamEEZ73f0CkXaXp7hrann";
const ISSUER = "https://auth.openai.com";
/** The address registered for this client: the port is fixed. */
const REDIRECT = "http://localhost:1455/auth/callback";
const random = (n: number) => randomBytes(n).toString("base64url");

async function token(form: Record<string, string>, method: string): Promise<Secret> {
	const response = await fetch(`${ISSUER}/oauth/token`, {
		method: "POST",
		body: new URLSearchParams({ client_id: CLIENT, ...form }),
		signal: AbortSignal.timeout(30_000),
	});
	const v: any = await response.json().catch(() => ({}));
	if (!response.ok) throw new Error(`${response.status} ${v.error_description ?? v.error?.message ?? v.error ?? ""}`.trim());
	if (!v.access_token || !v.refresh_token) throw new Error("no token came back");
	return {
		method,
		access: v.access_token,
		refresh: v.refresh_token,
		expires: Date.now() + (v.expires_in ?? 3600) * 1000,
		account: accountOf(v.access_token),
	};
}

export function accountOf(jwt: string): string | undefined {
	try {
		return JSON.parse(Buffer.from(jwt.split(".")[1], "base64url").toString())["https://api.openai.com/auth"]?.chatgpt_account_id;
	} catch {}
}

const shared = {
	form: "press" as const,
	async refresh(old: Secret) {
		try {
			return await token({ grant_type: "refresh_token", refresh_token: old.refresh }, old.method);
		} catch (error) {
			throw new Error(`your ChatGPT sign-in could not be renewed, sign in again (${errorText(error)})`);
		}
	},
	credential: ({ access, account }: Secret) => ({ token: access, account }),
};

export const chatgptBrowser = (auth: AuthService): SignIn => ({
	...shared,
	title: "Sign in with ChatGPT",
	text: "Opens your browser. Requires a ChatGPT plan with Codex.",
	async start({ signal, show }) {
		const [verifier, state] = [random(48), random(24)];
		const { code } = await auth.callback({ port: 1455, path: "/auth/callback", state, signal });
		show({
			url: `${ISSUER}/oauth/authorize?${new URLSearchParams({
				response_type: "code",
				client_id: CLIENT,
				redirect_uri: REDIRECT,
				scope: "openid profile email offline_access",
				state,
				code_challenge: createHash("sha256").update(verifier).digest("base64url"),
				code_challenge_method: "S256",
				id_token_add_organizations: "true",
				codex_cli_simplified_flow: "true",
				originator: app.slug,
			})}`,
		});
		return token(
			{ grant_type: "authorization_code", code: await code, code_verifier: verifier, redirect_uri: REDIRECT },
			"chatgpt-browser",
		);
	},
});

export const chatgptCode: SignIn = {
	...shared,
	title: "Use a code",
	text: "Sign in from another device.",
	async start({ signal, show }) {
		const post = (path: string, body: object) =>
			fetch(`${ISSUER}/api/accounts/deviceauth/${path}`, {
				method: "POST",
				headers: { "content-type": "application/json" },
				body: JSON.stringify(body),
				signal,
			});
		const first = await post("usercode", { client_id: CLIENT });
		if (!first.ok) throw new Error(`OpenAI refused a sign-in code (${first.status})`);
		const device: any = await first.json();
		show({ url: `${ISSUER}/codex/device`, code: device.user_code });
		const wait = Math.min(30, Math.max(1, Number(device.interval) || 5)) * 1000;
		for (const end = Date.now() + 900_000; Date.now() < end; ) {
			await Bun.sleep(wait);
			signal.throwIfAborted();
			const answer = await post("token", { device_auth_id: device.device_auth_id, user_code: device.user_code });
			if (answer.ok) {
				const { authorization_code, code_verifier }: any = await answer.json();
				return token(
					{ grant_type: "authorization_code", code: authorization_code, code_verifier, redirect_uri: `${ISSUER}/deviceauth/callback` },
					"chatgpt-code",
				);
			}
			// 403 and 404: not confirmed yet.
			if (![403, 404, 429].includes(answer.status) && !/pending|slow_down/.test(await answer.text()))
				throw new Error(`the sign-in failed (${answer.status})`);
		}
		throw new Error("the code expired");
	},
};
