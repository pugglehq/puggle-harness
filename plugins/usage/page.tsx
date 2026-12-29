import { call, cx, definePage, ErrorNote, t, useEffect, useLoad, useState, type Session, type UsageLimit } from "puggle/page";
import type { ProviderUsage, UsageReport } from "./types.ts";

const short = (n: number) => new Intl.NumberFormat("en", { notation: "compact", maximumFractionDigits: 1 }).format(n);
const money = (value: number) =>
	new Intl.NumberFormat("en", {
		style: "currency",
		currency: "USD",
		maximumFractionDigits: value !== 0 && Math.abs(value) < 1 ? 4 : 2,
	}).format(value);
const clock = (at: number) => new Date(at).toLocaleTimeString("en-US", { hour: "2-digit", minute: "2-digit", hour12: false });

/** "4 h 20 min", "3 d 2 h": how long until a moment, or since one. */
function span(ms: number): string {
	const minutes = Math.max(1, Math.round(Math.abs(ms) / 60_000));
	if (minutes < 60) return t("usage.minutes", { n: minutes });
	const hours = Math.floor(minutes / 60);
	const rest = minutes % 60;
	if (hours < 24) return rest ? t("usage.hoursMinutes", { h: hours, m: rest }) : t("usage.hours", { h: hours });
	const days = Math.floor(hours / 24);
	const more = hours % 24;
	return more ? t("usage.daysHours", { d: days, h: more }) : t("usage.days", { d: days });
}

/** When a limit resets, on this machine's clock. */
function resetsAt(at: number, now: number): string {
	const time = clock(at);
	if (new Date(at).toDateString() === new Date(now).toDateString()) return t("usage.today", { time });
	const days = (at - now) / 86_400_000;
	const day =
		days >= 0 && days < 6
			? new Date(at).toLocaleDateString("en-US", { weekday: "long" })
			: new Date(at).toLocaleDateString("en-US", { month: "short", day: "numeric" });
	return t("usage.on", { day, time });
}

/** One limit as its provider says it: how much is used, a bar, and when it starts over. */
function Limit({ limit, now }: { limit: UsageLimit; now: number }) {
	const used = Math.max(0, Math.min(100, Math.round(Number(limit.percent) || 0)));
	const ends = limit.resetsAt ? new Date(limit.resetsAt).getTime() : 0;
	// A reset that has passed: what was used is gone, though the provider has not said so yet.
	const over = ends > 0 && ends <= now;
	const full = !over && (limit.full === true || used >= 100);
	const shown = over ? 0 : used;
	return (
		<div className="meter-limit">
			<div className="meter-line">
				<b>{limit.title}</b>
				{full && <span className="meter-chip">{t("composer.limitReached")}</span>}
				<span className="grow" />
				<span className="meter-pct">{shown}%</span>
			</div>
			<div className="meter-bar" role="progressbar" aria-label={limit.title} aria-valuemin={0} aria-valuemax={100} aria-valuenow={shown}>
				<div className={cx("meter-bar-fill", (full || shown >= 80) && "high")} style={{ width: `${shown}%` }} />
			</div>
			<div className="meter-meta">
				{(over || !shown) && limit.note ? (
					<span>{limit.note}</span>
				) : ends > 0 && !over ? (
					<>
						<span title={new Date(ends).toLocaleString("en-US")}>{t("composer.limitResets", { when: resetsAt(ends, now) })}</span>
						<span>{t("composer.limitIn", { when: span(ends - now) })}</span>
					</>
				) : (
					<span>—</span>
				)}
			</div>
		</div>
	);
}

/** The provider of the conversation: what it cost this month, and the limits it says it has. */
function Provider({ provider: p, now, refresh }: { provider: ProviderUsage; now: number; refresh(): void }) {
	const old = p.limits && now - p.limits.at > 120_000;
	return (
		<div className="meter-provider">
			<div className="meter-line">
				<b>{p.name}</b>
				{p.answers > 0 && <small>{t("composer.answers", { count: p.answers })}</small>}
				<span className="grow" />
				<b className="meter-cost">{money(p.cost)}</b>
			</div>
			{p.answers > 0 && (
				<small className="meter-note">
					{t("composer.tokens", { input: short(p.input + p.cacheRead + p.cacheWrite), output: short(p.output) })}
				</small>
			)}
			{p.limitsError && <ErrorNote text={p.limitsError} />}
			{p.limits === null && <small className="meter-note">{t("usage.unknown")}</small>}
			{p.limits?.limits.map((limit) => (
				<Limit key={limit.id} limit={limit} now={now} />
			))}
			{p.limits && (
				<small className="meter-note">
					{old ? t("usage.asOf", { when: span(now - p.limits.at) }) : t("usage.now")} ·{" "}
					<button type="button" className="text-link" onClick={refresh}>
						{t("usage.refresh")}
					</button>
				</small>
			)}
		</div>
	);
}

/** Under the session's cost: this month on the conversation's provider, then on all of them. */
function Month({ session }: { session: Session }) {
	const [fresh, setFresh] = useState(0);
	const report = useLoad(
		() => call<UsageReport>("usage.report", { provider: session.provider, refresh: fresh > 0 }),
		[session.provider, fresh],
	);
	const [now, setNow] = useState(() => Date.now());
	useEffect(() => {
		const timer = setInterval(() => setNow(Date.now()), 30_000);
		return () => clearInterval(timer);
	}, []);
	const m = report.value;
	if (report.error) return <ErrorNote text={report.error} />;
	if (!m) return <span className="pulse" />;
	const mine = m.providers.find((p) => p.provider === session.provider);
	const others = m.providers.filter((p) => p !== mine && p.answers > 0);
	return (
		<>
			{mine && (
				<div className="meter-card">
					<Provider provider={mine} now={now} refresh={() => setFresh((n) => n + 1)} />
				</div>
			)}
			<div className="meter-card">
				<div className="meter-sum">
					<span className="card-text">
						<small>{t("composer.monthCost")}</small>
						<b className="meter-amount">{money(m.cost)}</b>
					</span>
					{m.answers > 0 && (
						<small className="meter-right">
							{t("composer.answers", { count: m.answers })}
							<br />
							{t("composer.tokens", { input: short(m.input + m.cacheRead + m.cacheWrite), output: short(m.output) })}
						</small>
					)}
				</div>
				{others.map((p) => (
					<div key={p.provider} className="meter-line meter-other">
						<span>{p.name}</span>
						<span className="grow" />
						<span>{money(p.cost)}</span>
					</div>
				))}
			</div>
		</>
	);
}

export default definePage((page) => page.slot("meter.panel", { id: "usage", component: Month }));
