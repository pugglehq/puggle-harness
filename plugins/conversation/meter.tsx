import { call, cx, findModel, Menu, Slot, t, useLoad, useMemo, useView, type Session, type Usage } from "puggle/page";

const short = (n: number) => new Intl.NumberFormat("en", { notation: "compact", maximumFractionDigits: 1 }).format(n);
/** Cents matter little when one answer costs a fraction of one. */
export const money = (value: number) =>
	new Intl.NumberFormat("en", {
		style: "currency",
		currency: "USD",
		maximumFractionDigits: value !== 0 && Math.abs(value) < 1 ? 4 : 2,
	}).format(value);

/** What the ring opens: the context used, what this session cost, and what plugins add (`meter.panel`). */
function MeterPanel({ session, used, total, part, cost }: { session: Session; used: number; total: number; part: number; cost: number }) {
	const percent = Math.round(part * 100);
	return (
		<div className="meter-panel">
			<div className="meter-head">
				<b>{t("composer.contextTitle")}</b>
				<span className="grow" />
				<span className="meter-pct">{percent}%</span>
			</div>
			<div
				className="meter-bar"
				role="progressbar"
				aria-label={t("composer.contextTitle")}
				aria-valuemin={0}
				aria-valuemax={100}
				aria-valuenow={percent}
			>
				<div className={cx("meter-bar-fill", part > 0.8 && "high")} style={{ width: `${part * 100}%` }} />
			</div>
			<small className="meter-note">{t("composer.contextUsed", { used: short(used), total: total ? short(total) : "?" })}</small>
			<div className="meter-card">
				<span className="card-text">
					<small>{t("composer.sessionCost")}</small>
					<b className="meter-amount">{money(cost)}</b>
				</span>
			</div>
			<Slot name="meter.panel" session={session} />
		</div>
	);
}

/** In the prompt's bar: how full the context is. A press opens what it holds, and what it cost. */
export function ContextMeter({ session }: { session: Session }) {
	const [entries, more] = useView(session.id, (v) => [v.entries, v.more] as const);
	const first = more ? entries[0]?.id : undefined;
	const { value: before = 0 } = useLoad(
		() => (first ? call<number>("session.cost", { sessionId: session.id, before: first }) : Promise.resolve(0)),
		[session.id, first],
	);
	const { used, cost } = useMemo(() => {
		let last: Usage | undefined;
		let cost = 0;
		for (const e of entries) {
			if (e.kind === "compaction") last = undefined;
			else if (e.kind === "message" && e.message.role === "assistant") {
				cost += e.message.usage.cost;
				if (e.message.usage.output) last = e.message.usage;
			}
		}
		return { cost, used: last ? last.input + last.output + last.cacheRead + last.cacheWrite : 0 };
	}, [entries]);
	const total = findModel(session)?.contextWindow ?? 0;
	if (!used) return null;
	const part = total ? Math.min(1, used / total) : 0;
	const spent = cost + before;
	return (
		<Menu
			className="meter"
			align="end"
			title={t("composer.context", { used: short(used), total: total ? short(total) : "?", cost: money(spent) })}
			label={
				<svg viewBox="0 0 16 16" width="16" height="16">
					<circle cx="8" cy="8" r="6" />
					<circle className={cx("fill", part > 0.8 && "high")} cx="8" cy="8" r="6" pathLength="100" strokeDasharray={`${part * 100} 100`} />
				</svg>
			}
		>
			{() => <MeterPanel session={session} used={used} total={total} part={part} cost={spent} />}
		</Menu>
	);
}
