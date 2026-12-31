/**
 * Keyword explorer: is one keyword worth selling and advertising in Poland? Demand comes from Google Trends (5 years, weekly),
 * autocomplete and YouTube; the market from the scanner (pieces sold, prices, sellers, sponsored listings, active ads).
 * The potential score is plain arithmetic with every point explained; the AI only writes the verdict on top of it.
 */
import { DATA_RULES, cleanLine, dataBlock } from "./ai";

export interface KeywordDemand {
  /** Weekly Google Trends interest in Poland, 0-100 against the 5-year peak, oldest first. */
  trend: [string, number][];
  suggestions: string[];
  /** Videos uploaded in Poland in the last 90 days and the 90 before. */
  youtube: { recent: number; before: number } | null;
  /** Set when Google had too few searches for the full keyword and the series was read for this shorter phrase instead. */
  trendTerm?: string;
  /** Set when Google Trends was unticked for this check: no series was read on purpose (not a failure). */
  trendsSkipped?: boolean;
}

const TREND_STOP = new Set(["z", "ze", "do", "na", "i", "w", "we", "dla", "od", "o", "a", "the", "for", "with", "and", "of", "mit", "und", "für", "zu", "zum", "zur", "der", "die", "das", "ein", "eine", "im", "am"]);
/** Words that say nothing on their own: a Trends series for just "led" or "lampa" would be about something else. */
const TREND_GENERIC = new Set(["led", "tv", "rgb", "usb", "lampa", "lampy", "lampka", "zestaw", "oświetlenie", "podświetlenie", "taśma", "pasek", "light", "lights", "lighting", "lamp", "strip", "set", "lampe", "licht", "beleuchtung", "streifen", "smart", "pro", "mini"]);

/**
 * Shorter phrases to ask Google Trends for when the full keyword has too few searches in the country (Trends then sends an
 * empty chart): drop filler words, then cut words off, keeping the start of the phrase (Polish and German put the product
 * first), never ending on a word that means nothing alone. At most 3, longest first.
 */
export function trendsFallbacks(keyword: string): string[] {
  const full = keyword.trim().toLowerCase().replace(/\s+/g, " ");
  const words = full.split(" ").filter((w) => !TREND_STOP.has(w));
  const out: string[] = [];
  const add = (p: string) => { if (p && p !== full && !out.includes(p)) out.push(p); };
  if (words.length >= 2 && words.length < full.split(" ").length) add(words.join(" "));
  for (let len = words.length - 1; len >= 1; len--) {
    for (let start = 0; start + len <= words.length; start++) {
      const part = words.slice(start, start + len);
      if (part.every((w) => TREND_GENERIC.has(w) || w.length < 3)) continue;
      if (len === 1 && part[0]!.length < 4) continue;
      add(part.join(" "));
    }
  }
  return out.slice(0, 3);
}

export interface DemandStats {
  weeks: number;
  recent: number | null;       // mean of the last 12 weeks
  yearAgo: number | null;      // the same 12 weeks one year earlier
  growthPct: number | null;    // recent vs yearAgo
  peakMonth: number | null;    // 1-12, the month with the highest mean interest
  seasonality: number | null;  // 0-1: how much the best month beats the average month
  monthly: { month: number; value: number }[];
}

const mean = (a: number[]) => (a.length ? a.reduce((s, x) => s + x, 0) / a.length : null);
const r1 = (n: number) => Math.round(n * 10) / 10;

export function demandStats(trend: [string, number][]): DemandStats {
  const vals = trend.map(([, v]) => v);
  const recent = vals.length >= 12 ? mean(vals.slice(-12)) : null;
  const yearAgo = vals.length >= 64 ? mean(vals.slice(-64, -52)) : null;
  const growthPct = recent !== null && yearAgo !== null && yearAgo > 0 ? Math.round(((recent - yearAgo) / yearAgo) * 100) : null;
  const byMonth = new Map<number, number[]>();
  for (const [d, v] of trend) { const m = Number(d.slice(5, 7)); if (m >= 1 && m <= 12) byMonth.set(m, [...(byMonth.get(m) ?? []), v]); }
  const monthly = [...byMonth].map(([month, a]) => ({ month, value: r1(mean(a)!) })).sort((a, b) => a.month - b.month);
  const all = mean(monthly.map((m) => m.value));
  const top = monthly.reduce<{ month: number; value: number } | null>((b, m) => (!b || m.value > b.value ? m : b), null);
  return {
    weeks: vals.length,
    recent: recent === null ? null : r1(recent), yearAgo: yearAgo === null ? null : r1(yearAgo), growthPct,
    peakMonth: monthly.length >= 12 && top ? top.month : null,
    seasonality: monthly.length >= 12 && top && all ? Math.min(1, r1((top.value - all) / all)) : null,
    monthly,
  };
}

export interface MarketRead { market: string; products: number; topPieces: number | null; medianPrice: number | null; sponsoredShare: number | null; offerTotal: number | null }
export interface KeywordMarket { shops: MarketRead[]; metaAds: number | null; tiktokAds?: number | null; bingAds?: number | null; /** Shops paying to appear in Google search for the keyword, and their websites. */ googleBidders?: { count: number; sites: string[] } | null;
  /** The Meta advertisers of the keyword looked up on TikTok: how many were checked, and which run TikTok ads (and how many). */
  metaOnTikTok?: { advertisers: number; checked: number; waiting: number; onTikTok: { name: string; ads: number }[] } | null }
export interface Factor { label: string; points: number; max: number; note: string }
export interface Potential { score: number; label: "Strong" | "Promising" | "Weak" | "Not enough data"; factors: Factor[] }

const clamp = (n: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, n));

/** 0-100 from four parts: demand level, demand growth, proven sales, competition. Missing parts count as neutral, not zero. */
export function keywordPotential(d: DemandStats, m: KeywordMarket, demand: Pick<KeywordDemand, "youtube">): Potential {
  const f: Factor[] = [];
  // 1. Demand level (25): Google Trends recent interest against its own 5-year peak.
  f.push(d.recent === null ? { label: "Search demand", points: 12, max: 25, note: "No Google Trends data, counted as average" }
    : { label: "Search demand", points: Math.round(clamp(d.recent / 60, 0, 1) * 25), max: 25, note: `Last 12 weeks at ${d.recent}/100 of its 5-year peak` });
  // 2. Growth (25): year over year, plus YouTube momentum as a smaller hint.
  const yt = demand.youtube && demand.youtube.before > 0 ? (demand.youtube.recent - demand.youtube.before) / demand.youtube.before : null;
  if (d.growthPct === null && yt === null) f.push({ label: "Growth", points: 12, max: 25, note: "Not enough history, counted as flat" });
  else {
    const g = d.growthPct ?? Math.round((yt ?? 0) * 100);
    f.push({ label: "Growth", points: Math.round(clamp((g + 30) / 80, 0, 1) * 25), max: 25, note: `${g >= 0 ? "+" : ""}${g}% vs a year ago${d.growthPct === null ? " (YouTube uploads)" : ""}` });
  }
  // 3. Proven sales (30): pieces the top 5 products sold on the best market. Amazon.pl shows ratings, not sales, so it never counts here.
  const selling = m.shops.filter((s) => s.market !== "amazon" && s.topPieces !== null);
  const top = selling.sort((a, b) => b.topPieces! - a.topPieces!)[0];
  const best = top ? top.topPieces! : null;
  f.push(best === null ? { label: "Proven sales", points: 0, max: 30, note: m.shops.some((s) => s.market === "amazon") ? "Amazon shows ratings, not sales: scan Allegro or AliExpress" : "Not scanned on Allegro / AliExpress yet" }
    : { label: "Proven sales", points: Math.round(clamp(Math.log10(best + 1) / 3.3, 0, 1) * 30), max: 30, note: `Top 5 products sold ${best} pieces on ${top!.market === "aliexpress" ? "AliExpress" : "Allegro"}` });
  // 4. Competition (20): fewer sponsored listings and fewer running ads = easier to enter.
  const sp = m.shops.map((s) => s.sponsoredShare).filter((x): x is number => x !== null);
  const spMean = sp.length ? mean(sp)! : null;
  const adsPenalty = m.metaAds === null ? 0.5 : clamp(Math.log10(m.metaAds + 1) / 3, 0, 1);
  const comp = spMean === null && m.metaAds === null ? null : 1 - ((spMean ?? 0.5) * 0.6 + adsPenalty * 0.4);
  f.push(comp === null ? { label: "Competition", points: 10, max: 20, note: "Not scanned yet, counted as average" }
    : { label: "Competition", points: Math.round(clamp(comp, 0, 1) * 20), max: 20, note: `${spMean === null ? "?" : Math.round(spMean * 100)}% sponsored listings, ${m.metaAds ?? "?"} Meta ads running` });
  const score = f.reduce((s, x) => s + x.points, 0);
  const known = (d.recent !== null ? 1 : 0) + (best !== null ? 1 : 0);
  const label = known === 0 ? "Not enough data" : score >= 65 ? "Strong" : score >= 45 ? "Promising" : "Weak";
  return { score, label, factors: f };
}

/* ---------------- AI verdict ---------------- */

export interface KeywordVerdict { verdict: string; why: string[]; risks: string[]; next: string[]; relatedToTest: string[] }

export const VERDICT_SYSTEM = `You judge whether ONE product keyword is worth selling and advertising for a small Polish e-commerce seller (own WooCommerce shops plus Allegro).
${DATA_RULES}
- Use the potential score and its factors, Google Trends statistics (Poland, 5 years), seasonality, autocomplete phrases, YouTube momentum and the marketplace evidence (pieces sold, prices, sponsored share, active Meta ads).
- Units are pieces sold, not money. If evidence is missing say what to scan next instead of guessing.
- "verdict": one or two sentences, start with Go, Test small, Wait, or Skip.
- "relatedToTest": up to 8 Polish keywords from the autocomplete data worth checking next.
- Each item at most about 25 words. Return only JSON.`;
const S = (max: number) => ({ type: "string" as const, description: `At most ${max} characters` });
export const VERDICT_SCHEMA = {
  type: "object",
  properties: { verdict: S(300), why: { type: "array", maxItems: 5, items: S(200) }, risks: { type: "array", maxItems: 4, items: S(200) }, next: { type: "array", maxItems: 4, items: S(200) }, relatedToTest: { type: "array", maxItems: 8, items: S(80) } },
  required: ["verdict", "why", "risks", "next", "relatedToTest"],
} as const;

const list = (v: unknown, max: number, len: number) => (Array.isArray(v) ? v.slice(0, max).map((x) => cleanLine(x, len)).filter(Boolean) : []);
export function parseVerdict(raw: unknown): KeywordVerdict | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  const verdict = cleanLine(r.verdict, 300);
  if (!verdict) return null;
  return { verdict, why: list(r.why, 5, 200), risks: list(r.risks, 4, 200), next: list(r.next, 4, 200), relatedToTest: list(r.relatedToTest, 8, 80).map((s) => s.toLowerCase()) };
}

export function buildVerdictPrompt(keyword: string, stats: DemandStats, potential: Potential, demand: KeywordDemand, market: KeywordMarket, topProducts: { title: string; pieces: number | null; price: number | null; market: string }[]): string {
  return [
    `Keyword: ${cleanLine(keyword, 80)}`,
    dataBlock("potential", potential),
    dataBlock("google_trends_poland", { ...stats, monthly: stats.monthly }),
    dataBlock("autocomplete", demand.suggestions.slice(0, 20)),
    dataBlock("youtube_videos_90d", demand.youtube),
    dataBlock("marketplaces", market),
    dataBlock("top_products", topProducts.slice(0, 10).map((p) => ({ ...p, title: cleanLine(p.title, 120) }))),
    "Write the verdict.",
  ].join("\n\n");
}
