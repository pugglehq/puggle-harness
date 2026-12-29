import type { UsageLimits } from "puggle";
import type { Counted, Costs } from "./costs.ts";

/** What the panel shows of one provider: what Puggle counted this month, and what it says of its plan's limits. */
export interface ProviderUsage extends Counted {
	provider: string;
	name: string;
	/** Absent: not asked for, or the provider says nothing of limits. Null: nothing known yet. */
	limits?: UsageLimits | null;
	/** Why they could not be had. */
	limitsError?: string;
}

/** What `usage.report` answers: this month, on every provider; the limits of the one asked about. */
export interface UsageReport extends Omit<Costs, "providers"> {
	at: number;
	providers: ProviderUsage[];
}
