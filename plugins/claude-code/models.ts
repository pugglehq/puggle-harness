import type { Model, Usage, UsageLimit, UsageLimits } from "puggle";
import catalog from "../models/catalog.json";

/** The names Claude Code takes for `--model`: each is always the newest model of its family. */
export const FAMILIES = ["opus", "sonnet", "haiku"] as const;

type Listed = Partial<Model> & { id: string; name: string };
const listed = (catalog as unknown as Record<string, Listed[]>).anthropic ?? [];

/** `claude-opus-5-6` → `Claude Opus 5.6`; a date at the end is no version. */
export const nameOf = (id: string) =>
	id
		.replace(/-\d{8}$/, "")
		.split("-")
		.reduce(
			(name, part, i) =>
				i === 0
					? "Claude"
					: /^\d+$/.test(part)
						? /\d$/.test(name)
							? `${name}.${part}`
							: `${name} ${part}`
						: `${name} ${part[0].toUpperCase()}${part.slice(1)}`,
			"",
		);

/**
 * One of Claude Code's names as a model of the app. `actual` is what Claude Code said it stands for; until it has
 * said, the newest of the family the app knows of. Its version, window and prices come from the catalog.
 */
export function family(alias: string, actual?: string) {
	const exact = actual ? listed.find((m) => m.id === actual) : undefined;
	// A model newer than the catalog: the newest of its family it knows has the same window and prices, most likely.
	const known = exact ?? listed.find((m) => m.id.startsWith(`claude-${alias}-`));
	const name = exact?.name ?? (actual ? nameOf(actual) : known?.name);
	return {
		id: alias,
		name: name ?? `Claude ${alias[0].toUpperCase()}${alias.slice(1)}`,
		api: "claude-code",
		reasoning: true,
		images: true,
		contextWindow: known?.contextWindow ?? 200_000,
		maxOutput: known?.maxOutput ?? 64_000,
		efforts: ["low", "medium", "high", "xhigh", "max"],
		cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, ...known?.cost },
	};
}

/** What an answer would cost at the model's listed prices: a plan pays otherwise, but the count is the same for all. */
export function priced(usage: Usage, cost: Model["cost"]): Usage {
	return {
		...usage,
		cost:
			(usage.input * cost.input + usage.output * cost.output + usage.cacheRead * cost.cacheRead + usage.cacheWrite * cost.cacheWrite) / 1e6,
	};
}

/** Claude Code's `rate_limit_event`: each window of the plan, used from 0 to 1, its reset in seconds. */
export type Windows = Record<string, { utilization?: number; resetsAt?: number; status?: string }>;

const TITLES: Record<string, string> = {
	five_hour: "5-hour limit",
	seven_day: "Weekly limit",
	seven_day_opus: "Weekly limit, Opus",
	seven_day_sonnet: "Weekly limit, Sonnet",
};
const ORDER = Object.keys(TITLES);

/** The limits Claude Code told of with its last answer. */
export function claudeLimits(saved: { at: number; windows: Windows } | null | undefined): UsageLimits | null {
	if (!saved?.windows) return null;
	const limits = Object.entries(saved.windows)
		.filter(([, w]) => w && typeof w === "object")
		.sort(([a], [b]) => (ORDER.indexOf(a) + 1 || 99) - (ORDER.indexOf(b) + 1 || 99))
		.map(
			([id, w]): UsageLimit => ({
				id,
				title: TITLES[id] ?? id.replaceAll("_", " "),
				percent: Math.round(Math.max(0, Math.min(1, Number(w.utilization) || 0)) * 1000) / 10,
				resetsAt: typeof w.resetsAt === "number" ? new Date(w.resetsAt * 1000).toISOString() : undefined,
				full: w.status === "rejected",
			}),
		);
	return { at: saved.at, limits };
}
