import { useEffect, useMemo, useState } from "react";
import { formatNumber } from "../../lib/utils.ts";
import { calendarReturn } from "./utils.ts";
import { safeStorage } from "../../lib/safe-storage.ts";
import type { Candle, Symbol } from "../../services/schemas.ts";
import { getFundamentals, getSymbolDescription, type FundamentalsData } from "../../services/fundamentals.ts";
import { getTechnicalRating, type TechnicalRating } from "../../services/technicals.ts";

type InsightKey =
  | "bidAsk" | "volume" | "ranges" | "news" | "notes" | "stats" | "valuation"
  | "pricing" | "earnings" | "dividends" | "financials" | "breadth" | "performance"
  | "seasonals" | "technicals" | "analysts" | "bonds" | "community" | "profile";

const INSIGHTS: Array<{ key: InsightKey; label: string; available: boolean }> = [
  { key: "bidAsk", label: "Bid & Ask", available: true },
  { key: "volume", label: "Volume", available: true },
  { key: "ranges", label: "Price ranges", available: true },
  { key: "news", label: "Latest news", available: false },
  { key: "notes", label: "Notes", available: true },
  { key: "stats", label: "Key stats", available: true },
  { key: "valuation", label: "Valuation history", available: false },
  { key: "pricing", label: "Pricing model", available: false },
  { key: "earnings", label: "Earnings", available: true },
  { key: "dividends", label: "Dividends", available: true },
  { key: "financials", label: "Financials", available: true },
  { key: "breadth", label: "Market breadth", available: false },
  { key: "performance", label: "Performance", available: true },
  { key: "seasonals", label: "Seasonals", available: true },
  { key: "technicals", label: "Technicals", available: true },
  { key: "analysts", label: "Analysts", available: false },
  { key: "bonds", label: "Bonds", available: false },
  { key: "community", label: "Community", available: false },
  { key: "profile", label: "Profile", available: true },
];

function pct(value: number | null): string {
  return value == null || !Number.isFinite(value) ? "—" : `${value >= 0 ? "+" : ""}${value.toFixed(2)}%`;
}

function formatEarningsDate(value: number | string | undefined): string {
  if (value == null) return "Unavailable";
  const numeric = Number(value);
  const date = new Date(numeric < 1e12 ? numeric * 1_000 : numeric);
  return Number.isFinite(date.getTime()) ? date.toLocaleDateString() : "Unavailable";
}

function Metric({ label, value }: { label: string; value: string }) {
  return <div className="flex items-center justify-between gap-3 border-b border-border/50 py-1.5 text-[11px]"><span className="text-muted-foreground">{label}</span><span className="font-mono text-foreground">{value}</span></div>;
}

function RangeBar({ low, current, high, label }: { low: number | null; current: number | null; high: number | null; label: string }) {
  const position = low != null && current != null && high != null && high > low ? Math.min(100, Math.max(0, ((current - low) / (high - low)) * 100)) : 50;
  return <div className="space-y-1.5"><div className="flex justify-between text-[10px] text-muted-foreground"><span>{low == null ? "—" : formatNumber(low, 2)}</span><span>{label}</span><span>{high == null ? "—" : formatNumber(high, 2)}</span></div><div className="relative h-2 rounded-full bg-secondary"><div className="absolute inset-y-0 left-0 rounded-full bg-sky-500/80" style={{ width: `${position}%` }} /><span className="absolute top-1/2 h-3 w-1 -translate-y-1/2 rounded-full bg-foreground" style={{ left: `calc(${position}% - 2px)` }} /></div></div>;
}

function PerformanceGrid({ values }: { values: Array<[string, number | null]> }) {
  return <div className="grid grid-cols-3 gap-1.5">{values.map(([label, value]) => <div key={label} className={`rounded px-2 py-1.5 text-center ${value == null ? "bg-secondary" : value >= 0 ? "bg-emerald-500/15 text-emerald-300" : "bg-rose-500/15 text-rose-300"}`}><div className="text-[10px] text-muted-foreground">{label}</div><div className="font-mono text-xs font-semibold">{pct(value)}</div></div>)}</div>;
}

type SeasonalYear = { year: number; values: Array<number | null> };

function SeasonalLineChart({ years }: { years: SeasonalYear[] }) {
  if (years.length === 0) return <div className="text-[10px] text-muted-foreground">Not enough history for seasonal comparison.</div>;
  const colors = ["#38bdf8", "#f59e0b", "#a78bfa"];
  const allValues = years.flatMap((year) => year.values).filter((value): value is number => value != null);
  const min = Math.min(0, ...allValues);
  const max = Math.max(0, ...allValues);
  const span = max - min || 1;
  const x = (month: number) => 18 + (month / 11) * 204;
  const y = (value: number) => 92 - ((value - min) / span) * 68;
  const monthLabels = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  return <div className="space-y-1.5"><svg viewBox="0 0 240 112" className="h-28 w-full" role="img" aria-label="Seasonal performance comparison for the last three years"><line x1="18" y1={y(0)} x2="222" y2={y(0)} stroke="currentColor" strokeOpacity=".2" />{years.map((series, seriesIndex) => { const points = series.values.map((value, month) => value == null ? null : `${x(month)},${y(value)}`).filter(Boolean).join(" "); return <g key={series.year}><polyline points={points} fill="none" stroke={colors[seriesIndex]} strokeWidth="2" vectorEffect="non-scaling-stroke" />{series.values.map((value, month) => value == null ? null : <circle key={`${series.year}-${month}`} cx={x(month)} cy={y(value)} r="2" fill={colors[seriesIndex]} />)}</g>; })}<g fill="currentColor" fillOpacity=".6" fontSize="7" textAnchor="middle">{monthLabels.map((month, index) => <text key={month} x={x(index)} y="106">{month}</text>)}</g></svg><div className="flex flex-wrap gap-x-3 gap-y-1 text-[9px] text-muted-foreground">{years.map((series, index) => <span key={series.year} className="flex items-center gap-1"><span className="h-2 w-2 rounded-full" style={{ backgroundColor: colors[index] }} />{series.year}</span>)}</div></div>;
}

function DonutChart({ payoutRatio }: { payoutRatio: number | null }) {
  if (payoutRatio == null) return <div className="text-[10px] text-muted-foreground">Payout ratio unavailable.</div>;
  const payout = Math.min(100, Math.max(0, payoutRatio * 100));
  const retained = 100 - payout;
  return <div className="space-y-1.5"><div className="flex items-center gap-4"><div className="relative h-28 w-28 shrink-0 rounded-full" style={{ background: `conic-gradient(#f59e0b 0 ${payout}%, #38bdf8 ${payout}% 100%)` }}><div className="absolute inset-3 flex items-center justify-center rounded-full bg-card text-center"><span className="text-sm font-semibold">{payout.toFixed(1)}%</span></div></div><div className="space-y-2 text-[11px]"><div className="flex items-center justify-between gap-4"><span className="flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-full bg-amber-400" />Payout</span><strong className="font-mono">{payout.toFixed(1)}%</strong></div><div className="flex items-center justify-between gap-4"><span className="flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-full bg-sky-400" />Retained</span><strong className="font-mono">{retained.toFixed(1)}%</strong></div></div></div><p className="text-[9px] text-muted-foreground">Estimated from recent dividend / EPS</p></div>;
}

function EarningsDotPlot({ history }: { history: FundamentalsData["earnings"]["history"] }) {
  const points = history.slice(-4);
  const values = points.flatMap((point) => [point.actual, point.estimate].filter((value): value is number => value != null));
  if (points.length === 0 || values.length === 0) return <div className="text-[10px] text-muted-foreground">Quarterly EPS history unavailable.</div>;
  const min = Math.min(...values);
  const max = Math.max(...values);
  const span = max - min || 1;
  const y = (value: number) => 92 - ((value - min) / span) * 68;
  const label = (period: string) => period.replace(/^(\d)Q(\d{4})$/, "Q$1 '$2").replace("20", "");
  return <div className="space-y-1.5"><svg viewBox="0 0 240 120" className="h-28 w-full" role="img" aria-label="Quarterly EPS actual versus estimate"><line x1="12" y1="92" x2="232" y2="92" stroke="currentColor" strokeOpacity=".2" /><line x1="12" y1="24" x2="232" y2="24" stroke="currentColor" strokeOpacity=".1" />{points.map((point, index) => { const x = 28 + index * (184 / Math.max(points.length - 1, 1)); const actualY = point.actual == null ? null : y(point.actual); const estimateY = point.estimate == null ? null : y(point.estimate); return <g key={`${point.period}-${index}`}>{actualY != null && estimateY != null && <line x1={x} y1={actualY} x2={x} y2={estimateY} stroke="currentColor" strokeOpacity=".3" strokeDasharray="2 2" />}{estimateY != null && <circle cx={x} cy={estimateY} r="4" fill="none" stroke="#f59e0b" strokeWidth="2" />}{actualY != null && <circle cx={x} cy={actualY} r="4" fill="#38bdf8" />}</g>; })}<g fill="currentColor" fillOpacity=".65" fontSize="8" textAnchor="middle">{points.map((point, index) => <text key={`${point.period}-label`} x={28 + index * (184 / Math.max(points.length - 1, 1))} y="108">{label(point.period) || `Q${index + 1}`}</text>)}</g></svg><div className="flex items-center gap-3 text-[9px] text-muted-foreground"><span className="flex items-center gap-1"><span className="h-2 w-2 rounded-full bg-sky-400" />Actual</span><span className="flex items-center gap-1"><span className="h-2 w-2 rounded-full border-2 border-amber-400" />Estimate</span></div></div>;
}

function TechnicalRatingGauge({ rating }: { rating: TechnicalRating | null }) {
  if (!rating || rating.overall == null) return <div className="text-[10px] text-muted-foreground">Technical rating unavailable.</div>;
  const position = Math.min(100, Math.max(0, ((rating.overall + 1) / 2) * 100));
  const angle = -90 + position * 1.8;
  const label = rating.overall <= -0.6 ? "Strong sell" : rating.overall <= -0.2 ? "Sell" : rating.overall < 0.2 ? "Neutral" : rating.overall < 0.6 ? "Buy" : "Strong buy";
  return <div className="space-y-2"><div className="flex items-center justify-between"><span className="text-sm font-semibold capitalize">{label}</span><span className="font-mono text-[10px] text-muted-foreground">Daily rating</span></div><div className="relative mx-auto h-24 w-40 overflow-hidden"><div className="absolute bottom-0 left-0 h-20 w-40 rounded-t-full bg-[conic-gradient(from_270deg_at_50%_100%,#ef4444_0deg,#f59e0b_45deg,#94a3b8_90deg,#10b981_135deg,#22c55e_180deg,transparent_180deg)]" /><div className="absolute bottom-0 left-1/2 h-16 w-32 -translate-x-1/2 rounded-t-full bg-card" /><span className="absolute bottom-0 left-1/2 h-14 w-0.5 origin-bottom rounded-full bg-foreground" style={{ transform: `translateX(-50%) rotate(${angle}deg)` }} /><span className="absolute bottom-[-2px] left-1/2 h-2.5 w-2.5 -translate-x-1/2 rounded-full bg-foreground" /></div><div className="grid grid-cols-3 gap-1 text-[10px] text-muted-foreground"><span>Sell</span><span className="text-center">{rating.overall.toFixed(2)}</span><span className="text-right">Buy</span></div><div className="grid grid-cols-2 gap-1 text-[10px] text-muted-foreground"><span>MA {rating.movingAverage == null ? "—" : rating.movingAverage.toFixed(2)}</span><span className="text-right">Osc {rating.oscillators == null ? "—" : rating.oscillators.toFixed(2)}</span></div></div>;
}

export function SymbolInsightsPanel({
  symbol,
  symbolInfo,
  candles,
  tick,
}: {
  symbol: string;
  symbolInfo?: Symbol;
  candles: Candle[];
  tick?: { bid: number; ask: number; timestamp: number };
}) {
  const [enabled, setEnabled] = useState<Record<InsightKey, boolean>>(() =>
    Object.fromEntries(INSIGHTS.map((item) => [item.key, item.available])) as Record<InsightKey, boolean>,
  );
  const [notes, setNotes] = useState(() => safeStorage.getItem(`symbol_notes_${symbol}`) ?? "");
  const [fundamentals, setFundamentals] = useState<FundamentalsData | null>(null);
  const [description, setDescription] = useState<string | null>(null);
  const [fundamentalsLoading, setFundamentalsLoading] = useState(true);
  const [technicalRating, setTechnicalRating] = useState<TechnicalRating | null>(null);
  const [technicalLoading, setTechnicalLoading] = useState(true);
  useEffect(() => {
    let cancelled = false;
    void getSymbolDescription(symbol)
      .then((value) => {
        if (!cancelled) setDescription(value);
      })
      .catch(() => {
        if (!cancelled) setDescription(null);
      });
    void getFundamentals(symbol)
      .then((value) => {
        if (!cancelled) setFundamentals(value);
      })
      .catch(() => {
        if (!cancelled) setFundamentals(null);
      })
      .finally(() => {
        if (!cancelled) setFundamentalsLoading(false);
      });
    void getTechnicalRating(symbol)
      .then((value) => {
        if (!cancelled) setTechnicalRating(value);
      })
      .catch(() => {
        if (!cancelled) setTechnicalRating(null);
      })
      .finally(() => {
        if (!cancelled) setTechnicalLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [symbol]);
  const latest = candles[candles.length - 1];
  const metrics = useMemo(() => {
    const close = latest?.close ?? null;
    const range = (bars: number) => {
      const slice = candles.slice(Math.max(0, candles.length - bars));
      return { low: slice.length ? Math.min(...slice.map((candle) => candle.low)) : null, high: slice.length ? Math.max(...slice.map((candle) => candle.high)) : null };
    };
    const recentVolume = candles.slice(-30).map((candle) => candle.volume ?? 0);
    const monthlyCloses = new Map<number, Map<number, number>>();
    for (const candle of candles) {
      const date = new Date(candle.time * 1_000);
      const year = date.getUTCFullYear();
      const month = date.getUTCMonth();
      const months = monthlyCloses.get(year) ?? new Map<number, number>();
      months.set(month, candle.close);
      monthlyCloses.set(year, months);
    }
    const seasonalYears: SeasonalYear[] = [...monthlyCloses.keys()].sort((a, b) => b - a).slice(0, 3).sort((a, b) => a - b).map((year) => {
      const months = monthlyCloses.get(year)!;
      const base = [...months.values()][0];
      return { year, values: Array.from({ length: 12 }, (_, month) => { const close = months.get(month); return base && close != null ? ((close - base) / base) * 100 : null; }) };
    });
    return {
      close,
      returns: {
        fiveDay: calendarReturn(candles, "5D"),
        month: calendarReturn(candles, "1M"),
        quarter: calendarReturn(candles, "3M"),
        halfYear: calendarReturn(candles, "6M"),
        year: calendarReturn(candles, "1Y"),
        ytd: calendarReturn(candles, "YTD"),
      },
      high: latest?.high ?? null,
      low: latest?.low ?? null,
      yearRange: range(252),
      volume: latest?.volume ?? 0,
      averageVolume: recentVolume.length ? recentVolume.reduce((sum, value) => sum + value, 0) / recentVolume.length : 0,
      seasonalYears,
    };
  }, [candles, latest]);

  const toggle = (key: InsightKey) => setEnabled((current) => ({ ...current, [key]: !current[key] }));
  const saveNotes = (value: string) => {
    setNotes(value);
    safeStorage.setItem(`symbol_notes_${symbol}`, value);
  };

  return (
    <div className="flex h-full flex-col overflow-hidden">
      <div className="border-b border-border bg-secondary px-3 py-2">
        <h3 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">Symbol insights</h3>
        <div className="mt-1 text-sm font-semibold text-foreground">{symbol}</div>
      </div>
      <div className="flex-1 overflow-y-auto p-3 space-y-3">
        <div className="rounded border border-border bg-background/40 p-2 space-y-1">
          {INSIGHTS.map((item) => (
            <label key={item.key} className="flex items-center gap-2 py-0.5 text-xs text-foreground">
              <input type="checkbox" checked={enabled[item.key]} onChange={() => toggle(item.key)} />
              <span>{item.label}</span>
              {!item.available && <span className="ml-auto text-[10px] text-muted-foreground">Unavailable</span>}
            </label>
          ))}
        </div>

        {enabled.bidAsk && <section><h4 className="mb-1 text-[10px] font-semibold uppercase text-muted-foreground">Bid & Ask</h4><div className="grid grid-cols-2 gap-1.5"><div className="rounded bg-emerald-500/15 p-2"><div className="text-[10px] text-muted-foreground">Bid</div><div className="font-mono text-sm text-emerald-300">{tick ? formatNumber(tick.bid, 2) : "—"}</div></div><div className="rounded bg-rose-500/15 p-2"><div className="text-[10px] text-muted-foreground">Ask</div><div className="font-mono text-sm text-rose-300">{tick ? formatNumber(tick.ask, 2) : "—"}</div></div></div></section>}
        {enabled.volume && <section><h4 className="mb-1 text-[10px] font-semibold uppercase text-muted-foreground">Volume</h4><div className="mb-1 flex items-center justify-between text-[10px] text-muted-foreground"><span>Latest {formatNumber(metrics.volume, 0)}</span><span>Avg 30 {formatNumber(metrics.averageVolume, 0)}</span></div><div className="flex h-10 items-end gap-0.5">{candles.slice(-30).map((candle, index) => <span key={`${candle.time}-${index}`} className="flex-1 rounded-t bg-sky-400/70" style={{ height: `${Math.max(4, ((candle.volume ?? 0) / Math.max(metrics.averageVolume, 1)) * 50)}%` }} />)}</div></section>}
        {enabled.ranges && <section><h4 className="mb-1 text-[10px] font-semibold uppercase text-muted-foreground">Price ranges</h4><div className="space-y-3"><RangeBar low={metrics.low} current={metrics.close} high={metrics.high} label="Day's range" /><RangeBar low={metrics.yearRange.low} current={metrics.close} high={metrics.yearRange.high} label="52wk range" /></div></section>}
        {enabled.performance && <section><h4 className="mb-1 text-[10px] font-semibold uppercase text-muted-foreground">Performance</h4><PerformanceGrid values={[["5D", metrics.returns.fiveDay], ["1M", metrics.returns.month], ["3M", metrics.returns.quarter], ["6M", metrics.returns.halfYear], ["YTD", metrics.returns.ytd], ["1Y", metrics.returns.year]]} /></section>}
        {enabled.seasonals && <section><h4 className="mb-1 text-[10px] font-semibold uppercase text-muted-foreground">Seasonals</h4><SeasonalLineChart years={metrics.seasonalYears} /></section>}
        {enabled.technicals && <section><h4 className="mb-1 text-[10px] font-semibold uppercase text-muted-foreground">Technicals</h4>{technicalLoading ? <div className="text-[10px] text-muted-foreground">Loading rating…</div> : <TechnicalRatingGauge rating={technicalRating} />}</section>}
        {enabled.notes && <section><h4 className="mb-1 text-[10px] font-semibold uppercase text-muted-foreground">Notes</h4><textarea value={notes} onChange={(event) => saveNotes(event.target.value)} placeholder="Write a note for this symbol…" className="min-h-20 w-full resize-y rounded border border-border bg-background px-2 py-1.5 text-xs text-foreground" /></section>}
        {enabled.stats && <section><h4 className="mb-1 text-[10px] font-semibold uppercase text-muted-foreground">Key stats</h4>{fundamentalsLoading ? <div className="text-[11px] text-muted-foreground">Loading fundamentals…</div> : fundamentals ? <><Metric label="Market cap" value={fundamentals.stats.marketCap == null ? "—" : formatNumber(fundamentals.stats.marketCap, 0)} /><Metric label="P/E (TTM)" value={fundamentals.stats.trailingPe == null ? "—" : fundamentals.stats.trailingPe.toFixed(2)} /><Metric label="EPS (TTM)" value={fundamentals.stats.eps == null ? "—" : formatNumber(fundamentals.stats.eps, 2)} /><Metric label="Dividend yield" value={fundamentals.stats.dividendYield == null ? "—" : `${(fundamentals.stats.dividendYield * 100).toFixed(2)}%`} /><Metric label="Beta" value={fundamentals.stats.beta == null ? "—" : fundamentals.stats.beta.toFixed(2)} /><Metric label="Revenue" value={fundamentals.stats.revenue == null ? "—" : formatNumber(fundamentals.stats.revenue, 0)} /><Metric label="Net income" value={fundamentals.stats.netIncome == null ? "—" : formatNumber(fundamentals.stats.netIncome, 0)} /><Metric label="Price / sales" value={fundamentals.stats.priceSales == null ? "—" : fundamentals.stats.priceSales.toFixed(2)} /></> : <div className="text-[11px] text-muted-foreground">Unavailable for this symbol.</div>}</section>}
        {enabled.earnings && <section><h4 className="mb-1 text-[10px] font-semibold uppercase text-muted-foreground">Earnings</h4><EarningsDotPlot history={fundamentals?.earnings.history ?? []} /><Metric label="Next report" value={formatEarningsDate(fundamentals?.earnings.dates[0])} /><Metric label="Last EPS" value={fundamentals?.earnings.lastAmount == null ? "—" : formatNumber(fundamentals.earnings.lastAmount, 2)} /><Metric label="EPS estimate" value={fundamentals?.earnings.estimate == null ? "—" : formatNumber(fundamentals.earnings.estimate, 2)} /><Metric label="EPS surprise" value={fundamentals?.earnings.lastSurprise == null ? "—" : pct(fundamentals.earnings.lastSurprise)} /></section>}
        {enabled.dividends && <section><h4 className="mb-1 text-[10px] font-semibold uppercase text-muted-foreground">Dividends</h4><DonutChart payoutRatio={fundamentals?.dividends?.payoutRatio ?? null} /><Metric label="Recent dividend" value={fundamentals?.dividends?.recentAmount == null ? "—" : formatNumber(fundamentals.dividends.recentAmount, 2)} /><Metric label="Yield" value={fundamentals?.dividends?.yield == null ? "—" : `${(fundamentals.dividends.yield * 100).toFixed(2)}%`} /><Metric label="Type" value={fundamentals?.dividends?.type ?? "—"} /><Metric label="Upcoming ex-date" value={formatEarningsDate(fundamentals?.dividends?.upcomingExDate ?? undefined)} /></section>}
        {enabled.financials && <section><h4 className="mb-1 text-[10px] font-semibold uppercase text-muted-foreground">Financials</h4><Metric label="Period" value={fundamentals?.financials?.fiscalPeriod ?? "—"} /><Metric label="Total assets" value={fundamentals?.financials?.totalAssets == null ? "—" : formatNumber(fundamentals.financials.totalAssets, 0)} /><Metric label="Total liabilities" value={fundamentals?.financials?.totalLiabilities == null ? "—" : formatNumber(fundamentals.financials.totalLiabilities, 0)} /><Metric label="Free cash flow" value={fundamentals?.financials?.freeCashFlow == null ? "—" : formatNumber(fundamentals.financials.freeCashFlow, 0)} /><Metric label="Operating cash flow" value={fundamentals?.financials?.operatingCashFlow == null ? "—" : formatNumber(fundamentals.financials.operatingCashFlow, 0)} /><Metric label="Business segment" value={fundamentals?.revenueSegments?.business?.label ?? "—"} /><Metric label="Business revenue" value={fundamentals?.revenueSegments?.business?.last == null ? "—" : formatNumber(fundamentals.revenueSegments.business.last, 0)} /><Metric label="Business previous" value={fundamentals?.revenueSegments?.business?.previous == null ? "—" : formatNumber(fundamentals.revenueSegments.business.previous, 0)} /><Metric label="Region segment" value={fundamentals?.revenueSegments?.region?.label ?? "—"} /><Metric label="Region revenue" value={fundamentals?.revenueSegments?.region?.last == null ? "—" : formatNumber(fundamentals.revenueSegments.region.last, 0)} /><Metric label="Region previous" value={fundamentals?.revenueSegments?.region?.previous == null ? "—" : formatNumber(fundamentals.revenueSegments.region.previous, 0)} /></section>}
        {enabled.profile && <section><h4 className="mb-1 text-[10px] font-semibold uppercase text-muted-foreground">Profile</h4><Metric label="Name" value={symbolInfo?.displayName ?? symbol} /><Metric label="Category" value={fundamentals?.profile.sector ?? symbolInfo?.category ?? "—"} /><Metric label="Industry" value={fundamentals?.profile.industry ?? "—"} /><Metric label="CEO" value={fundamentals?.profile.ceo ?? "—"} /><Metric label="Employees" value={fundamentals?.profile.employees == null ? "—" : formatNumber(fundamentals.profile.employees, 0)} /><Metric label="Location" value={fundamentals?.profile.location ?? "—"} /><Metric label="Founded" value={fundamentals?.profile.founded ?? "—"} /><Metric label="Website" value={fundamentals?.profile.website ?? "—"} />{description && <p className="mt-2 text-[11px] leading-relaxed text-muted-foreground">{description}</p>}</section>}
        {INSIGHTS.filter((item) => !item.available && enabled[item.key] && !(fundamentals && ["stats", "earnings", "dividends", "financials"].includes(item.key))).map((item) => <div key={item.key} className="rounded border border-dashed border-border p-2 text-[11px] text-muted-foreground">{item.label} requires a connected fundamentals or news provider.</div>)}
      </div>
    </div>
  );
}
