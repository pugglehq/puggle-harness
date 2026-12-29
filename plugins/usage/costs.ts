import type { Store } from "puggle";

export interface Counted {
	/** Dollars, at the models' listed prices. */
	cost: number;
	answers: number;
	input: number;
	output: number;
	cacheRead: number;
	cacheWrite: number;
}
export interface ProviderCosts extends Counted {
	provider: string;
}
export interface Costs extends Counted {
	/** The moment it counts from. */
	since: number;
	/** Per provider, most expensive first. */
	providers: ProviderCosts[];
}

/** The first moment of the month, on this machine's clock. */
export function monthStart(now = Date.now()): number {
	const at = new Date(now);
	return new Date(at.getFullYear(), at.getMonth(), 1).getTime();
}

/** Answers are found by when they were written: without it, a month is read from the first entry ever. */
export function indexCosts(store: Store) {
	store.sql.run("CREATE INDEX IF NOT EXISTS entries_created ON entries(created_at)");
}

const sum = (field: string) => `total(json_extract(data, '$.message.usage.${field}'))`;
/** SQLite adds them up where they are: no entry crosses into the engine to be counted. */
const QUERY = `SELECT json_extract(data, '$.message.provider') AS provider, count(*) AS answers, ${sum("cost")} AS cost,
	${sum("input")} AS input, ${sum("output")} AS output, ${sum("cacheRead")} AS cacheRead, ${sum("cacheWrite")} AS cacheWrite
	FROM entries WHERE created_at >= ? AND json_extract(data, '$.kind') = 'message'
	AND json_extract(data, '$.message.role') = 'assistant' AND json_extract(data, '$.message.usage') IS NOT NULL
	GROUP BY provider`;

/**
 * What the answers cost since a moment, in every session there is: what was really spent, at the prices the
 * models are listed at. An entry a rewind cut from a branch was paid for too, so it counts.
 */
export function costs(store: Store, since = monthStart()): Costs {
	const providers = (store.sql.query(QUERY).all(since) as ProviderCosts[]).filter((p) => p.provider);
	providers.sort((a, b) => b.cost - a.cost || a.provider.localeCompare(b.provider));
	const total: Costs = { since, cost: 0, answers: 0, input: 0, output: 0, cacheRead: 0, cacheWrite: 0, providers };
	for (const p of providers)
		for (const key of ["cost", "answers", "input", "output", "cacheRead", "cacheWrite"] as const) total[key] += p[key];
	return total;
}
