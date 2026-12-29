import { app, Auth, errorText, Models, type Host, type UsageLimit, type UsageLimits, type UsageSource } from "puggle";

/** Where OpenCode Go says what each of your limits has used. */
const USAGE_URL = "https://opencode.ai/inference/go/v1/usage";
/** An answer this recent is used again, unless the window asks for a fresh one. */
const FRESH_FOR = 15_000;

/** OpenCode Go's three limits, straight from its own page. */
export function openCodeUsage(host: Host): UsageSource {
	let known: UsageLimits | null = null;
	let asking: Promise<UsageLimits> | null = null;

	const read = async (): Promise<UsageLimits> => {
		const provider = host
			.use(Models)
			.providers()
			.find((p) => p.id === "opencode-go");
		if (!provider) throw new Error("OpenCode Go is not among your providers.");
		let token: string;
		try {
			token = (await host.use(Auth).credential("opencode-go", provider.config)).token;
		} catch (error) {
			const said = errorText(error);
			throw new Error(
				/not signed in/i.test(said)
					? "OpenCode Go is not signed in. Add a key in Settings › Models."
					: `Could not read the key of OpenCode Go: ${said}`,
			);
		}
		let response: Response;
		try {
			response = await fetch(USAGE_URL, {
				headers: { authorization: `Bearer ${token}`, accept: "application/json", "user-agent": `${app.slug}/2` },
				signal: AbortSignal.timeout(15_000),
			});
		} catch (error) {
			throw new Error(`Could not reach OpenCode: ${errorText(error)}`);
		}
		const text = await response.text();
		let body: any;
		try {
			body = JSON.parse(text);
		} catch {
			if (response.ok) throw new Error("OpenCode answered something that is not JSON.");
		}
		if (!response.ok) {
			if (response.status === 401) throw new Error("OpenCode refused the key: sign in to OpenCode Go again in Settings › Models.");
			const said = body?.error?.message ?? body?.message;
			throw new Error(said ? `OpenCode: ${said} (HTTP ${response.status})` : `OpenCode answered HTTP ${response.status}.`);
		}
		const usage = body?.usage;
		if (!usage?.rolling || !usage?.weekly || !usage?.monthly) throw new Error("OpenCode's answer holds no usage limits.");
		const limit = (m: any, id: string, title: string, note?: string): UsageLimit => ({
			id,
			title,
			note,
			percent: Number(m.percent) || 0,
			resetsAt: m.resetsAt ? String(m.resetsAt) : undefined,
			full: m.status === "rate-limited",
		});
		return {
			at: Date.now(),
			limits: [
				limit(usage.rolling, "five_hour", "5-hour limit", "Starts with your next request"),
				limit(usage.weekly, "weekly", "Weekly limit"),
				limit(usage.monthly, "monthly", "Monthly limit"),
			],
		};
	};

	return {
		limits(refresh) {
			if (!refresh && known && Date.now() - known.at < FRESH_FOR) return known;
			asking ??= read()
				.then((value) => (known = value))
				.finally(() => (asking = null));
			return asking;
		},
	};
}
