/**
 * Trend radar: finds products and niches nobody is watching yet that start to grow or spike in Poland.
 * Pure maths and prompt shapes, no I/O. The daily job (apps/web/lib/radar.ts) feeds it Google's "rising searches"
 * per product category and the 5-year weekly history of the strongest terms.
 */
import { DATA_RULES, cleanLine, dataBlock } from "./ai";

/** Google Trends categories swept every day. `fit` marks the ones close to what the seller already sells. */
export const RADAR_CATEGORIES: { id: number; name: string; fit: boolean }[] = [
  { id: 78, name: "Consumer electronics", fit: true },
  { id: 434, name: "Electronics & electrical", fit: true },
  { id: 30, name: "Computer hardware", fit: true },
  { id: 41, name: "Video games", fit: true },
  { id: 271, name: "Home appliances", fit: true },
  { id: 828, name: "Heating, cooling & fans", fit: true },
  { id: 270, name: "Home furnishings & lighting", fit: true },
  { id: 137, name: "Interior decor", fit: true },
  { id: 158, name: "Home improvement", fit: false },
  { id: 269, name: "Garden", fit: false },
  { id: 951, name: "Kitchen & dining", fit: false },
  { id: 263, name: "Sporting goods", fit: false },
  { id: 432, name: "Toys", fit: false },
  { id: 70, name: "Gifts", fit: false },
  { id: 89, name: "Car parts & accessories", fit: false },
  { id: 563, name: "Pets", fit: false },
  { id: 143, name: "Face & body care", fit: false },
];

/** today 1-m catches spikes, today 3-m steady growth. (Google's 7-day lists are mostly news, so they are not used.) */
export const RADAR_WINDOWS = ["today 1-m", "today 3-m"] as const;
export type RadarWindow = (typeof RADAR_WINDOWS)[number];
export const WINDOW_LABEL: Record<RadarWindow, string> = { "today 1-m": "last month", "today 3-m": "last 3 months" };

/** Google shows "Breakout" for growth over 5000%. */
export const BREAKOUT_GROWTH = 5000;

export interface RisingHit { term: string; growth: number; breakout: boolean; window: RadarWindow; categoryId: number }

/** Lower case, single spaces, no punctuation at the ends. Empty when the term is too short or too long to be useful. */
export function normTerm(raw: string): string {
  const t = raw.toLowerCase().normalize("NFC").replace(/\s+/g, " ").replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, "").trim();
  return t.length >= 3 && t.length <= 60 ? t : "";
}

/** Google's related-searches answer -> rising terms. Values are growth in percent; "Breakout" counts as 5000. */
export function parseRising(json: unknown, window: RadarWindow, categoryId: number): RisingHit[] {
  const lists = (json as { default?: { rankedList?: { rankedKeyword?: { query?: string; value?: number; formattedValue?: string }[] }[] } })?.default?.rankedList ?? [];
  const rising = lists[1]?.rankedKeyword ?? [];
  const out: RisingHit[] = [];
  for (const k of rising) {
    const term = normTerm(String(k.query ?? ""));
    const value = Number(k.value);
    if (!term || !Number.isFinite(value) || value <= 0) continue;
    const breakout = value >= BREAKOUT_GROWTH || !/[0-9]/.test(String(k.formattedValue ?? "0"));
    out.push({ term, growth: breakout ? Math.max(value, BREAKOUT_GROWTH) : value, breakout, window, categoryId });
  }
  return out;
}

export interface TermHits { term: string; windows: RadarWindow[]; categoryIds: number[]; days: number; bestGrowth: number; breakout: boolean; lastSeen: string }

/** Rolls daily hits (any number of days) into one line per term. */
export function aggregateHits(rows: { term: string; day: string; window: RadarWindow; categoryId: number; growth: number; breakout: boolean }[]): TermHits[] {
  const by = new Map<string, TermHits & { daySet: Set<string> }>();
  for (const r of rows) {
    const t = by.get(r.term) ?? { term: r.term, windows: [], categoryIds: [], days: 0, bestGrowth: 0, breakout: false, lastSeen: r.day, daySet: new Set<string>() };
    if (!t.windows.includes(r.window)) t.windows.push(r.window);
    if (!t.categoryIds.includes(r.categoryId)) t.categoryIds.push(r.categoryId);
    t.daySet.add(r.day);
    t.bestGrowth = Math.max(t.bestGrowth, r.growth);
    t.breakout ||= r.breakout;
    if (r.day > t.lastSeen) t.lastSeen = r.day;
    by.set(r.term, t);
  }
  return [...by.values()].map(({ daySet, ...t }) => ({ ...t, days: daySet.size }));
}

import type { RadarForecast } from "./radar-forecast";

export type RiseKind = "new" | "seasonal" | "cooling" | "flat" | "unknown";
export interface RiseShape {
  kind: RiseKind;
  /** Last 4 weeks against the 8 before, in percent. */
  growthPct: number | null;
  /** Last 4 weeks against the same weeks in earlier years, as a multiple (2 = twice its usual level). */
  vsNormal: number | null;
  /** Last 4 weeks against the same 4 weeks a year ago, in percent. */
  yoyPct: number | null;
  /** Month (1-12) the term usually peaks in, from earlier years. */
  peakMonth: number | null;
  /** The last 52 weekly points, for the chart. */
  points: number[];
  /** The model's forecast of the next 52 weeks, when the history was long enough. */
  forecast?: RadarForecast | null;
}

const avg = (a: number[]) => (a.length ? a.reduce((s, v) => s + v, 0) / a.length : 0);
const pct = (a: number, b: number) => (b > 0 ? Math.round((a / b - 1) * 100) : null);

/**
 * What kind of rise this is, from up to 5 years of weekly Google interest (oldest first, ISO week keys).
 * new: well above what it normally does at this time of year (or it barely existed before);
 * seasonal: rising, but only to its usual yearly level; cooling: the latest week fell far below its recent peak (a fad
 * fading); flat: nothing moving. Needs 12 weeks, otherwise unknown.
 */
export function classifyRise(series: Map<string, number>): RiseShape {
  const weeks = [...series.keys()].sort();
  const vals = weeks.map((w) => series.get(w) ?? 0);
  const points = vals.slice(-52);
  if (vals.length < 12) return { kind: "unknown", growthPct: null, vsNormal: null, yoyPct: null, peakMonth: null, points };
  const last4 = avg(vals.slice(-4));
  const prev8 = avg(vals.slice(-12, -4));
  const growthPct = prev8 > 0 ? pct(last4, prev8) : last4 > 0 ? 999 : 0;

  // The same 4 weeks (+-2 weeks of slack) in each earlier year.
  const norms: number[] = [];
  for (let y = 1; y <= 4; y++) {
    const end = vals.length - y * 52;
    if (end - 6 < 0) break;
    norms.push(avg(vals.slice(end - 6, end + 2 > vals.length ? vals.length : end + 2)));
  }
  const normal = norms.length ? avg(norms) : null;
  const vsNormal = normal === null ? null : normal > 0 ? Math.round((last4 / normal) * 10) / 10 : last4 > 0 ? 10 : null;
  const yearAgo = vals.length >= 56 ? avg(vals.slice(-56, -52)) : null;
  const yoyPct = yearAgo === null ? null : yearAgo > 0 ? pct(last4, yearAgo) : last4 > 0 ? 999 : 0;

  // Usual peak month: average interest per calendar month over the earlier years only.
  let peakMonth: number | null = null;
  if (vals.length >= 60) {
    const byMonth = new Map<number, number[]>();
    weeks.slice(0, -52).forEach((w, i) => { const m = Number(w.slice(5, 7)); byMonth.set(m, [...(byMonth.get(m) ?? []), vals[i] ?? 0]); });
    let best = -1;
    for (const [m, list] of byMonth) { const a = avg(list); if (a > best) { best = a; peakMonth = m; } }
    if (best <= 0) peakMonth = null;
  }

  const recentPeak = Math.max(...vals.slice(-6));
  const lastWeek = vals[vals.length - 1] ?? 0;
  let kind: RiseKind;
  if (recentPeak >= 20 && lastWeek < recentPeak * 0.5) kind = "cooling";
  else if ((growthPct ?? 0) < 25 && (vsNormal === null || vsNormal < 1.5)) kind = "flat";
  // New = above its normal level for these weeks AND clearly above the same weeks last year.
  // A seasonal item only a few % up on last year (Christmas tree stands in December) stays seasonal.
  else if ((vsNormal === null || vsNormal >= 1.5) && (yoyPct === null || yoyPct >= 30)) kind = "new";
  else kind = "seasonal";
  return { kind, growthPct, vsNormal, yoyPct, peakMonth, points };
}

export type RadarLevel = "breaking_out" | "spike" | "rising" | "seasonal" | "cooling" | "quiet";
export const LEVEL_LABEL: Record<RadarLevel, string> = {
  breaking_out: "Breaking out", spike: "Spike", rising: "Rising", seasonal: "Seasonal (expected)", cooling: "Cooling down", quiet: "Quiet",
};
/** Alert levels, strongest first. Seasonal and cooling are shown, but never as an alert. */
export const ALERT_LEVELS: RadarLevel[] = ["breaking_out", "spike", "rising"];

/**
 * The alert level for one term.
 * breaking_out: rising in both the 1-month and 3-month lists (or seen on 3+ days or in 2+ categories) and the 5-year history says it is above its normal level;
 * spike: a jump in the last month (250%+ or Breakout); rising: in the 3-month rising list.
 * The 5-year shape overrides: a normal yearly rise is seasonal, a fading one is cooling.
 */
export function radarLevel(h: TermHits, shape: RiseShape | null): RadarLevel {
  if (shape?.kind === "cooling") return "cooling";
  if (shape?.kind === "seasonal") return "seasonal";
  if (shape?.kind === "flat" && !h.breakout) return "quiet";
  const confirmed = h.windows.length >= 2 || h.days >= 3 || h.categoryIds.length >= 2;
  // Breaking out needs the 5-year history to show it is above its normal level for this time of year (not just the season).
  if (confirmed && shape?.kind === "new" && (h.bestGrowth >= 150 || h.breakout)) return "breaking_out";
  if (h.windows.includes("today 1-m") && (h.bestGrowth >= 250 || h.breakout)) return "spike";
  if (h.windows.includes("today 3-m") || h.bestGrowth >= 100) return "rising";
  return "quiet";
}

/** Sort order: alerts first, then products that fit the shop, then growth. */
export function radarRank(level: RadarLevel, fits: boolean | null, growth: number): number {
  const base = { breaking_out: 5000, spike: 4000, rising: 3000, seasonal: 1000, cooling: 500, quiet: 0 }[level];
  return base + (fits ? 800 : 0) + Math.min(growth, 5000) / 10;
}

// ---------------- AI: which terms are sellable products ----------------

export interface TermClass { term: string; product: boolean; type: "product" | "brand" | "news" | "person" | "event" | "service" | "other"; category: string; en: string; fits: boolean }

export const CLASSIFY_SYSTEM = `You sort Polish Google search terms for a small Polish e-commerce seller who sells physical products on their own shops and on Allegro.
For each term decide:
- product: true only if the term is a physical product (or product type) someone could buy and resell online in Poland. False for news, people, events, TV shows, places, services, software, apps, websites, recipes and questions.
- kind: product, brand, news, person, event, service or other.
- category: a short English product category (for example "Home heating", "LED lighting", "Kids' toys"). Empty when not a product.
- en: a short English translation of the term.
- fits: true when the product sits in or next to the seller's niches listed in the data.
Return one item for every term, in the same order.
${DATA_RULES}`;

/** The same sort for searches rising in the US / the UK (English), before they are shown or checked at home. */
export const ABROAD_CLASSIFY_SYSTEM = `You sort English Google search terms that are rising in the United States or the United Kingdom, for a small e-commerce seller in Poland and Germany who sells physical products online.
For each term decide:
- product: true only if the term is a physical product (or product type, or a brand of physical products) someone could buy and resell online. False for news, people, sports teams and matches, events, holidays, TV shows, films, games, apps, software, websites, shops and malls, places, services ("near me", repair, energy suppliers), prices of crypto or stocks, recipes, meanings and questions.
- kind: product, brand, news, person, event, service or other.
- category: a short English product category for the product itself (for example "Hiking footwear", "Kitchen appliances", "LED lighting"), never the category it was found in. Empty when not a product.
- en: the term in plain English.
- fits: false.
Return one item for every term, in the same order.
${DATA_RULES}`;

export const CLASSIFY_SCHEMA = {
  type: "object",
  properties: {
    items: {
      // No maxItems: Vertex refuses this schema with it (too many states); the parser caps the list instead.
      type: "array",
      items: {
        type: "object",
        properties: {
          term: { type: "string" }, product: { type: "boolean" },
          kind: { type: "string", enum: ["product", "brand", "news", "person", "event", "service", "other"] },
          category: { type: "string" }, en: { type: "string" }, fits: { type: "boolean" },
        },
        required: ["term", "product", "kind", "category", "en", "fits"],
      },
    },
  },
  required: ["items"],
} as const;

export function buildClassifyPrompt(terms: string[], niches: string[]): string {
  return `${dataBlock("seller_niches", niches.slice(0, 20))}\n${dataBlock("terms", terms.slice(0, 60))}\nClassify every term.`;
}

const TYPES = new Set(["product", "brand", "news", "person", "event", "service", "other"]);
export function parseClassify(raw: unknown): TermClass[] | null {
  const items = (raw as { items?: unknown })?.items;
  if (!Array.isArray(items)) return null;
  const out: TermClass[] = [];
  for (const x of items.slice(0, 80)) {
    const o = (x ?? {}) as Record<string, unknown>;
    const term = normTerm(cleanLine(o.term, 60));
    if (!term) continue;
    const raw = o.kind ?? o.type;
    const type = TYPES.has(String(raw)) ? (raw as TermClass["type"]) : "other";
    const product = o.product === true && (type === "product" || type === "brand");
    out.push({ term, product, type, category: product ? cleanLine(o.category, 40) : "", en: cleanLine(o.en, 60), fits: product && o.fits === true });
  }
  return out;
}
