import { definePlugin, errorText, UsageSources, type UsageLimits } from "puggle";
import { costs, indexCosts, monthStart } from "./costs.ts";
import type { ProviderUsage, UsageReport } from "./types.ts";

/** A provider that has not said by then is one with nothing to show. */
const PATIENCE = 20_000;

export default definePlugin((host) => {
	// The window calls the main process, which is the one with the keychain.
	if (host.process !== "main") return;
	indexCosts(host.store);

	/** What the answers cost this month, or since any moment, across every provider at their listed prices. */
	host.method("usage.month", ({ since }: { since?: number } = {}) => costs(host.store, typeof since === "number" ? since : monthStart()));

	const limitsOf = async (id: string, refresh: boolean): Promise<Pick<ProviderUsage, "limits" | "limitsError">> => {
		const source = host.get(UsageSources, id);
		if (!source) return {};
		let timer: Timer | undefined;
		try {
			const late = new Promise<never>(
				(_, reject) => (timer = setTimeout(() => reject(new Error(`no answer in ${PATIENCE / 1000} s`)), PATIENCE)),
			);
			return { limits: (await Promise.race([Promise.resolve(source.limits(refresh)), late])) as UsageLimits | null };
		} catch (error) {
			return { limitsError: errorText(error) };
		} finally {
			clearTimeout(timer);
		}
	};

	/**
	 * This month on every provider, and the limits of `provider` — the one a conversation uses — when it has a source
	 * for them. Any provider works: one without limits to tell shows what it cost.
	 */
	host.method(
		"usage.report",
		async ({ provider, refresh = false }: { provider?: string; refresh?: boolean } = {}): Promise<UsageReport> => {
			const month = costs(host.store, monthStart());
			const names = new Map((await host.call<{ id: string; name: string }[]>("providers.list").catch(() => [])).map((p) => [p.id, p.name]));
			const rows: ProviderUsage[] = month.providers.map((p) => ({ ...p, name: names.get(p.provider) ?? p.provider }));
			if (provider && !rows.some((r) => r.provider === provider))
				rows.push({
					provider,
					name: names.get(provider) ?? provider,
					cost: 0,
					answers: 0,
					input: 0,
					output: 0,
					cacheRead: 0,
					cacheWrite: 0,
				});
			const asked = rows.find((r) => r.provider === provider);
			if (asked) Object.assign(asked, await limitsOf(asked.provider, refresh === true));
			return { ...month, at: Date.now(), providers: rows };
		},
	);
});
