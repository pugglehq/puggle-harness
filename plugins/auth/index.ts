import { chmodSync, existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { app, Auth, bash, decode, definePlugin, errorText, newId, run, SignIns, type AuthService, type Secret } from "puggle";
import { chatgptBrowser, chatgptCode } from "./chatgpt.ts";

export default definePlugin((host) => {
	/** The keychain is slow and may ask the person: read once per run. */
	const cache = new Map<string, any>();
	const file = process.env.PUGGLE_VAULT === "file" ? join(host.paths.data, "auth.json") : null;
	const all = (): Record<string, string> => (file && existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : {});
	const vault = {
		async read(name: string) {
			if (file) return all()[name] ?? null;
			// The system may ask the person first, behind other windows.
			const timer = setTimeout(() => host.notify("Waiting for your keychain. If a dialog asks for access, choose Always Allow."), 3000);
			return Bun.secrets.get({ service: app.identifier, name }).finally(() => clearTimeout(timer));
		},
		async write(name: string, value: string | null) {
			if (!file)
				return void (value === null
					? await Bun.secrets.delete({ service: app.identifier, name })
					: await Bun.secrets.set({ service: app.identifier, name, value }));
			// What is undefined is left out.
			writeFileSync(`${file}.tmp`, JSON.stringify({ ...all(), [name]: value ?? undefined }), { mode: 0o600 });
			chmodSync(`${file}.tmp`, 0o600);
			renameSync(`${file}.tmp`, file);
		},
	};
	/** A refresh token works once: one renewal at a time per name. */
	const renewals = new Map<string, Promise<Secret>>();
	/** The database remembers who is signed in, so a start never touches the keychain. */
	const mark = (provider: string, how: string | null) => {
		host.store.set("app", "signedIn", { ...auth.signedIn(), [provider]: how ?? undefined });
		host.emit({ type: "providers" });
	};
	let current: AbortController | undefined;

	const auth: AuthService = {
		signedIn: () => host.store.get("app", "signedIn") ?? {},
		async read(name) {
			if (!cache.has(name)) {
				const text = await vault.read(name);
				cache.set(name, text ? JSON.parse(text) : null);
			}
			return cache.get(name);
		},
		async write(name, value) {
			await vault.write(name, value === null ? null : JSON.stringify(value));
			cache.set(name, value);
		},
		async credential(provider, config) {
			const headers = Object.fromEntries(
				await Promise.all(Object.entries(config.headers ?? {}).map(async ([k, v]) => [k, await resolve(v)])),
			);
			if (config.apiKey) return { token: await resolve(config.apiKey), headers };
			let secret = upgrade(await auth.read(provider));
			if (secret) {
				const how = host.get(SignIns, secret.method);
				if (!how) throw new Error(`nothing handles the sign-in ${secret.method}: sign in again`);
				if (secret.expires && secret.expires < Date.now() + 60_000 && how.refresh) {
					if (!renewals.has(provider)) {
						const old = secret;
						renewals.set(
							provider,
							how
								.refresh(old)
								.then(async (fresh) => (await auth.write(provider, fresh), fresh))
								.finally(() => renewals.delete(provider)),
						);
					}
					secret = await renewals.get(provider)!;
				}
				return { ...how.credential(secret), headers };
			}
			const key = config.env && process.env[config.env];
			if (key) return { token: key, headers };
			if (!config.signIn?.length) return { token: "none", headers }; // a local server takes any key
			throw new Error(`not signed in to ${config.name ?? provider}`);
		},
		async attempt(work) {
			current?.abort();
			const controller = (current = new AbortController());
			const attempt = newId();
			// The last one gives the callback's port back a moment after it is stopped.
			await Bun.sleep(20);
			return new Promise((resolve, reject) => {
				let shown = false;
				const timer = setTimeout(() => controller.abort(new Error("the sign-in took too long")), 900_000);
				work({ signal: controller.signal, show: (what) => ((shown = true), resolve({ attempt, ...what })) })
					.then(
						() => (shown ? host.emit({ type: "login", attempt, done: true }) : resolve({ attempt, done: true })),
						(error) => {
							if (!shown) reject(error);
							else if (current === controller) host.emit({ type: "login", attempt, done: false, error: errorText(error) });
						},
					)
					.finally(() => clearTimeout(timer));
			});
		},
		async callback({ port = 0, path, state, signal }) {
			const { promise, resolve, reject } = Promise.withResolvers<string>();
			promise.catch(() => {});
			let server: ReturnType<typeof Bun.serve>;
			try {
				server = Bun.serve({
					hostname: "127.0.0.1",
					port,
					fetch(request) {
						const url = new URL(request.url);
						// A wrong state is not this sign-in's answer.
						if (url.pathname !== path || url.searchParams.get("state") !== state) return new Response("Not found", { status: 404 });
						const code = url.searchParams.get("code");
						setTimeout(() => server.stop(true), 200);
						if (code) resolve(code);
						else reject(new Error(url.searchParams.get("error_description") ?? url.searchParams.get("error") ?? "no code came back"));
						const text = code
							? `Signed in. You can close this tab and go back to ${app.name}.`
							: "The sign-in failed. Go back to the app and try again.";
						return new Response(
							`<!doctype html><meta charset=utf-8><title>${app.name}</title><body style="font:16px system-ui;display:grid;place-items:center;height:90vh">${text}`,
							{ headers: { "content-type": "text/html" } },
						);
					},
				});
			} catch {
				throw new Error(`port ${port} is in use (another sign-in is open?): close it, or sign in another way`);
			}
			signal.addEventListener("abort", () => (server.stop(true), reject(signal.reason)), { once: true });
			return { redirect: `http://127.0.0.1:${server.port}${path}`, code: promise };
		},
	};
	host.provide(Auth, auth);

	host.contribute(SignIns, "api-key", {
		title: "API key",
		form: "key",
		async start({ key }) {
			if (!key?.trim()) throw new Error("the key is empty");
			return { method: "api-key", key: key.trim() };
		},
		credential: ({ key }) => ({ token: key }),
	});
	host.contribute(SignIns, "chatgpt-browser", chatgptBrowser(auth));
	host.contribute(SignIns, "chatgpt-code", chatgptCode);

	host.method("login.methods", () => host.all(SignIns).map(({ id, value: { title, text, form } }) => ({ id, title, text, form })));
	host.method("login.start", ({ provider, method, key }) => {
		const how = host.get(SignIns, method);
		if (!how) throw new Error(`no sign-in ${method}`);
		return auth.attempt(async (context) => {
			const secret = await how.start({ provider, key, ...context });
			if (context.signal.aborted) return;
			await auth.write(provider, secret);
			mark(provider, secret.method);
		});
	});
	host.method("login.cancel", () => current?.abort());
	host.method("login.signOut", async ({ provider }) => {
		await auth.write(provider, null);
		mark(provider, null);
	});
	host.onUnload(() => current?.abort());
});

/** Sign-ins of version 0.1 had another shape. */
function upgrade(s: any): Secret | null {
	if (s?.type === "api-key") return { method: "api-key", key: s.key };
	if (s?.type === "o-auth" || s?.access)
		return { method: s.method ?? "chatgpt-browser", access: s.access, refresh: s.refresh, expires: s.expires, account: s.account };
	return s;
}

/** A value from a configuration: itself, `$NAME`, or `!command`. */
async function resolve(value: string): Promise<string> {
	if (value.startsWith("!")) return decode(await run([await bash(), "-c", value.slice(1)], { timeout: 10_000 })).trim();
	if (!value.startsWith("$")) return value;
	const name = value.replace(/^\$\{?|\}$/g, "");
	const found = process.env[name];
	if (!found) throw new Error(`the variable ${name} is not set`);
	return found;
}
