/**
 * Trend Intelligence maths (docs/TREND_INTELLIGENCE.md). Pure functions, no I/O.
 * Signal series -> 0-100 score -> composite per category -> direction + confidence -> a capped budget idea -> was it right.
 * Weeks are the Monday (UTC) of the week as YYYY-MM-DD.
 */

export type Direction = "rising" | "flat" | "falling";
export type Confidence = "low" | "medium" | "high";
export type SignalSource = "google_keywords" | "google_trends" | "news_pl" | "allegro_market" | "amazon_pl" | "aliexpress" | "meta_ad_library" | "tiktok_trends" | "tiktok_own_ads" | "wikipedia_views" | "youtube";

/** Market signals measure the market. "Your ads" measures how our own ads in the category respond (it is not a market trend). */
export const SIGNAL_KIND: Record<SignalSource, "market" | "own"> = {
  google_keywords: "market", google_trends: "market", news_pl: "market", allegro_market: "market", amazon_pl: "market", aliexpress: "market", meta_ad_library: "market", tiktok_trends: "market", wikipedia_views: "market", youtube: "market", tiktok_own_ads: "own",
};

/** Search demand counts most. More competitor ads mean a hotter market, so it is the same direction as demand. */
export const SIGNAL_WEIGHT: Record<SignalSource, number> = {
  google_keywords: 0.4, google_trends: 0.3, news_pl: 0.08, allegro_market: 0.25, amazon_pl: 0.08, aliexpress: 0.15, meta_ad_library: 0.2, tiktok_trends: 0.15, youtube: 0.15, wikipedia_views: 0.1, tiktok_own_ads: 0.15,
};

export const MAX_WEEKLY_SHIFT_PCT = 20;
export const RISING_AT = 58;
export const FALLING_AT = 42;
export const HIT_CHANGE = 0.15;

const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, n));
const mean = (a: number[]) => (a.length ? a.reduce((s, v) => s + v, 0) / a.length : 0);

/** The Monday of the week a date falls in, in UTC. */
export function weekStart(d: Date | string): string {
  const x = typeof d === "string" ? new Date(`${d.slice(0, 10)}T00:00:00Z`) : new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
  const day = (x.getUTCDay() + 6) % 7; // Monday = 0
  x.setUTCDate(x.getUTCDate() - day);
  return x.toISOString().slice(0, 10);
}

export function addWeeks(week: string, n: number): string {
  const x = new Date(`${week}T00:00:00Z`);
  x.setUTCDate(x.getUTCDate() + n * 7);
  return x.toISOString().slice(0, 10);
}

/**
 * Score a weekly series, oldest first. Compares the last 4 weeks with the 8 before them. 50 means no change,
 * +50% growth is 100, a halving is 0. Needs at least 6 points, otherwise null (not enough history to call a direction).
 */
export function scoreSeries(values: number[]): number | null {
  const v = values.filter((x) => Number.isFinite(x));
  if (v.length < 6) return null;
  const recent = v.slice(-4);
  const prior = v.slice(-12, -4);
  const base = mean(prior);
  if (base <= 0) return mean(recent) > 0 ? 100 : 50;
  return Math.round(clamp(50 + (mean(recent) / base - 1) * 100, 0, 100));
}

export interface SignalScore { source: SignalSource; score: number; weeks: number }

/** Weighted mean of the available signals. Missing signals are left out and the weights renormalised. */
export function composite(signals: SignalScore[]): { score: number; sourcesUsed: number } | null {
  if (!signals.length) return null;
  const w = signals.reduce((s, x) => s + SIGNAL_WEIGHT[x.source], 0);
  const score = signals.reduce((s, x) => s + x.score * SIGNAL_WEIGHT[x.source], 0) / w;
  return { score: Math.round(score), sourcesUsed: signals.length };
}

export function directionOf(score: number): Direction {
  return score >= RISING_AT ? "rising" : score <= FALLING_AT ? "falling" : "flat";
}

/** One source is low, two medium, three or more high. Under 8 weeks of history in the shortest series drops one level. */
export function confidenceOf(signals: SignalScore[]): Confidence {
  const levels: Confidence[] = ["low", "medium", "high"];
  let i = clamp(signals.length - 1, 0, 2);
  if (signals.length && Math.min(...signals.map((s) => s.weeks)) < 8) i = Math.max(0, i - 1);
  return levels[i] ?? "low";
}

export interface PlatformReturn { platform: "meta" | "google" | "tiktok"; spend: number; modeledRoas: number | null; platformRoas: number | null }
export interface ShiftIdea { platform: PlatformReturn["platform"]; pct: number; rationale: string; belowBreakEven: boolean }

/**
 * Draft budget shifts for one category. Rising: add to the platform with the best modeled return (never one below break-even).
 * Falling: take from the platform with the worst. Flat or low confidence: no change. Capped at MAX_WEEKLY_SHIFT_PCT.
 * Returns [] when there is nothing to say; the person approves, nothing is written to an ad platform.
 */
export function suggestShifts(opts: { direction: Direction; confidence: Confidence; score: number; platforms: PlatformReturn[]; breakEvenRoas: number | null }): ShiftIdea[] {
  const { direction, confidence, platforms, breakEvenRoas } = opts;
  if (direction === "flat" || confidence === "low") return [];
  const active = platforms.filter((p) => p.spend > 0);
  if (!active.length) return [];
  const ok = (p: PlatformReturn) => breakEvenRoas === null || (p.modeledRoas !== null && p.modeledRoas >= breakEvenRoas);
  const strength = Math.abs(opts.score - 50) / 50; // 0..1
  const pct = Math.round(clamp(MAX_WEEKLY_SHIFT_PCT * strength * (confidence === "high" ? 1 : 0.6), 5, MAX_WEEKLY_SHIFT_PCT));
  const ranked = [...active].sort((a, b) => (b.modeledRoas ?? -1) - (a.modeledRoas ?? -1));
  if (direction === "rising") {
    const best = ranked.find(ok);
    if (!best) return [];
    return [{ platform: best.platform, pct, belowBreakEven: false, rationale: `Demand is rising (score ${opts.score}). ${best.platform} has the best confirmed return, so add ${pct}% there.` }];
  }
  const worst = ranked[ranked.length - 1];
  if (!worst) return [];
  return [{ platform: worst.platform, pct: -pct, belowBreakEven: !ok(worst), rationale: `Demand is falling (score ${opts.score}). Take ${pct}% from ${worst.platform}, which has the weakest confirmed return.` }];
}

/** What sales actually did between two weeks. Under a minimum revenue there is nothing to judge (null). */
export function actualDirection(prevRevenue: number, thisRevenue: number, minRevenue = 100): Direction | null {
  if (prevRevenue + thisRevenue < minRevenue) return null;
  if (prevRevenue <= 0) return thisRevenue > 0 ? "rising" : null;
  const ch = thisRevenue / prevRevenue - 1;
  return ch >= HIT_CHANGE ? "rising" : ch <= -HIT_CHANGE ? "falling" : "flat";
}

export interface Call { predicted: Direction; actual: Direction | null }

/** Hit rate over the calls that could be judged. Fewer than minCalls judged: null, so the UI never shows a misleading percentage. */
export function hitRate(calls: Call[], minCalls = 4): { rate: number; judged: number } | null {
  const judged = calls.filter((c): c is { predicted: Direction; actual: Direction } => c.actual !== null);
  if (judged.length < minCalls) return null;
  return { rate: judged.filter((c) => c.predicted === c.actual).length / judged.length, judged: judged.length };
}
