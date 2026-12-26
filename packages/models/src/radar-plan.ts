/**
 * Turning radar finds into a plan: when stock, content and ads need to be ready, which categories heat up, and the
 * AI shapes for a per-product analysis and a market summary. Pure, no I/O. Dates are YYYY-MM-DD (UTC).
 */
import { DATA_RULES, cleanLine, dataBlock } from "./ai";
import type { RiseShape } from "./radar";
import type { RadarForecast } from "./radar-forecast";

/** Lead times before a peak: imported stock needs about 6 weeks, content 4 weeks to build reach, ads 3 weeks to learn. */
export const LEAD_WEEKS = { stock: 6, content: 4, ads: 3 } as const;

export type TimingKind = "now" | "upcoming" | "late" | "fading" | "unknown";
export interface RadarTiming {
  kind: TimingKind; peak: string | null; stockBy: string | null; contentFrom: string | null; adsFrom: string | null; note: string;
  /** From the forecast model: when to order imported stock, when demand starts climbing, how high it goes, and why. */
  orderBy?: string | null; riseFrom?: string | null; liftPct?: number | null; drivers?: string[]; confidence?: RadarForecast["confidence"]; model?: boolean;
}

const addDays = (d: string, n: number) => { const x = new Date(`${d}T00:00:00Z`); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10); };
const MONTH = ["", "January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

/** The next time a yearly peak month starts, counting the current month as "now" while it lasts. */
export function nextPeak(peakMonth: number, today: string): string {
  const y = Number(today.slice(0, 4)), m = Number(today.slice(5, 7));
  const year = peakMonth >= m ? y : y + 1;
  return `${year}-${String(peakMonth).padStart(2, "0")}-01`;
}

/**
 * When to have stock, content and ads ready.
 * new (or no history) and still rising: act now; seasonal: count back from the next peak month; a peak that is closer
 * than the stock lead is "late" (sell what is in stock, prepare for next year); cooling: fading.
 */
export function radarTiming(shape: RiseShape | null, today: string): RadarTiming {
  if (shape?.forecast && shape.kind !== "cooling") return forecastTiming(shape.forecast, shape.kind, today);
  if (shape?.kind === "cooling") return { kind: "fading", peak: null, stockBy: null, contentFrom: null, adsFrom: null, note: "Already falling back from its peak. Only sell it from stock you already have." };
  const seasonal = shape?.kind === "seasonal" || (shape?.peakMonth && (shape.vsNormal ?? 0) < 1.5);
  if (seasonal && shape?.peakMonth) {
    const peak = nextPeak(shape.peakMonth, today);
    const daysToPeak = (Date.parse(peak) - Date.parse(today)) / 86400e3;
    if (daysToPeak < LEAD_WEEKS.stock * 7) {
      // Too close (or inside the peak month): plan for the next one, a year later.
      const nextYear = `${Number(peak.slice(0, 4)) + 1}${peak.slice(4)}`;
      return {
        kind: "late", peak, stockBy: addDays(nextYear, -LEAD_WEEKS.stock * 7), contentFrom: addDays(nextYear, -LEAD_WEEKS.content * 7), adsFrom: addDays(nextYear, -LEAD_WEEKS.ads * 7),
        note: `Its peak (${MONTH[shape.peakMonth]}) is too close for new imported stock. Sell from local stock now; the dates are for next year's peak.`,
      };
    }
    return {
      kind: "upcoming", peak, stockBy: addDays(peak, -LEAD_WEEKS.stock * 7), contentFrom: addDays(peak, -LEAD_WEEKS.content * 7), adsFrom: addDays(peak, -LEAD_WEEKS.ads * 7),
      note: `Peaks every year in ${MONTH[shape.peakMonth]}. Have stock by the stock date, start posting from the content date, ads from the ads date.`,
    };
  }
  if (!shape || shape.kind === "new" || shape.kind === "unknown") {
    return { kind: "now", peak: null, stockBy: addDays(today, 14), contentFrom: today, adsFrom: addDays(today, 7), note: "Rising now, not tied to a season. Test small quickly: local stock within 2 weeks, content now, ads within a week." };
  }
  return { kind: "unknown", peak: null, stockBy: null, contentFrom: null, adsFrom: null, note: "Not moving much. Nothing to prepare yet." };
}

export interface HeatRow { category: string; finds: number; alerts: number; topGrowth: number; terms: string[] }

/** Which product categories heat up: finds and alerts per AI category, strongest first. */
export function categoryHeat(rows: { product_category: string | null; level: string; best_growth: number; term: string }[], alertLevels: string[]): HeatRow[] {
  const by = new Map<string, HeatRow>();
  for (const r of rows) {
    const c = (r.product_category ?? "").trim();
    if (!c) continue;
    const h = by.get(c) ?? { category: c, finds: 0, alerts: 0, topGrowth: 0, terms: [] };
    h.finds++;
    if (alertLevels.includes(r.level)) h.alerts++;
    h.topGrowth = Math.max(h.topGrowth, r.best_growth);
    if (h.terms.length < 4) h.terms.push(r.term);
    by.set(c, h);
  }
  return [...by.values()].sort((a, b) => b.alerts - a.alerts || b.finds - a.finds || b.topGrowth - a.topGrowth);
}

// ---------------- AI: one find, analysed for selling and content ----------------

export interface RadarAnalysis {
  verdict: "go" | "test" | "skip"; summary: string; buyers: string; timing: string; sourcing: string;
  titles: string[]; content: string[]; bundle: string[]; risks: string[];
}

const SELLER = "a small Polish e-commerce seller (own WooCommerce shops plus Allegro) who imports and resells physical products and makes short videos for TikTok and Instagram Reels";

export const RADAR_ANALYSIS_SYSTEM = `You advise ${SELLER}. You get ONE product that Google Trends shows rising in Poland, with its numbers and the dates the app computed.
Write in plain English, short and practical:
- verdict: "go" (worth stocking), "test" (try a small batch) or "skip", based only on the numbers (growth, whether it is seasonal or fading, fit with the seller's niches).
- summary: what the product is and why Poland is searching for it now (1-2 sentences, use only the data; say "unclear" if the data does not show why).
- buyers: who buys it and for what.
- timing: when stock, content and ads must be ready, using exactly the dates given in the data.
- sourcing: what kind of supplier and which quality points to check. No prices, no supplier names.
- titles: 3-5 Polish product title ideas for Allegro and the shop, with the words people search.
- content: 3-5 short-video ideas, each as "hook - what the video shows".
- bundle: 2-4 products to sell alongside it.
- risks: 1-3 risks (season ends, fad, returns, competition).
${DATA_RULES}`;

const S = { type: "string" as const };
const LIST = { type: "array" as const, items: S };
/** Strings only and no maxItems: Vertex refuses larger state spaces. */
export const RADAR_ANALYSIS_SCHEMA = {
  type: "object",
  properties: { verdict: S, summary: S, buyers: S, timing: S, sourcing: S, titles: LIST, content: LIST, bundle: LIST, risks: LIST },
  required: ["verdict", "summary", "buyers", "timing", "sourcing", "titles", "content", "bundle", "risks"],
} as const;

export interface AnalysisInput {
  term: string; en: string | null; category: string | null; fitsShop: boolean | null; level: string; growthPct: number; breakout: boolean;
  windows: string[]; shape: Pick<RiseShape, "kind" | "growthPct" | "vsNormal" | "yoyPct" | "peakMonth"> | null; timing: RadarTiming; today: string; sellerNiches: string[];
}
export function buildRadarAnalysisPrompt(x: AnalysisInput): string {
  return `${dataBlock("product", x)}\nAnalyse this product for the seller.`;
}

const list = (v: unknown, n: number, max: number) => (Array.isArray(v) ? v.map((s) => cleanLine(s, max)).filter(Boolean).slice(0, n) : []);
export function parseRadarAnalysis(raw: unknown): RadarAnalysis | null {
  const o = (raw ?? {}) as Record<string, unknown>;
  const summary = cleanLine(o.summary, 400);
  if (!summary) return null;
  const v = cleanLine(o.verdict, 10).toLowerCase();
  return {
    verdict: v === "go" || v === "skip" ? v : "test", summary, buyers: cleanLine(o.buyers, 300), timing: cleanLine(o.timing, 400), sourcing: cleanLine(o.sourcing, 400),
    titles: list(o.titles, 5, 120), content: list(o.content, 5, 220), bundle: list(o.bundle, 4, 80), risks: list(o.risks, 3, 200),
  };
}

// ---------------- AI: the market summary over the whole radar ----------------

export interface RadarBrief { headline: string; themes: { title: string; why: string; terms: string[] }[]; prepare: { what: string; when: string; why: string }[]; content: { when: string; idea: string }[]; watchOut: string[] }

export const RADAR_BRIEF_SYSTEM = `You are the market analyst for ${SELLER}. You get the strongest rising product searches in Poland from Google Trends (last month and last 3 months), with their category, growth, whether they are new or seasonal, and the stock, content and ads dates the app computed.
Write a short market summary in plain English:
- headline: one sentence on what is moving in the Polish market right now.
- themes: 3-5 themes that group several finds (title, why it is moving, the finds that belong to it).
- prepare: 3-6 concrete things to prepare, each with what, when (use the dates given) and why. Put the seller's own niches first.
- content: 3-6 content ideas for the coming weeks, each with when and the idea.
- watchOut: 1-3 warnings (fads, seasons ending, crowded categories).
Use only the finds and numbers in the data.
${DATA_RULES}`;

const OBJ = (props: Record<string, unknown>) => ({ type: "object" as const, properties: props, required: Object.keys(props) });
export const RADAR_BRIEF_SCHEMA = {
  type: "object",
  properties: {
    headline: S,
    themes: { type: "array", items: OBJ({ title: S, why: S, terms: LIST }) },
    prepare: { type: "array", items: OBJ({ what: S, when: S, why: S }) },
    content: { type: "array", items: OBJ({ when: S, idea: S }) },
    watchOut: LIST,
  },
  required: ["headline", "themes", "prepare", "content", "watchOut"],
} as const;

export function buildRadarBriefPrompt(finds: unknown[], niches: string[], today: string): string {
  return `${dataBlock("today", today)}\n${dataBlock("seller_niches", niches.slice(0, 20))}\n${dataBlock("finds", finds.slice(0, 60))}\nWrite the market summary.`;
}

export function parseRadarBrief(raw: unknown): RadarBrief | null {
  const o = (raw ?? {}) as Record<string, unknown>;
  const headline = cleanLine(o.headline, 300);
  if (!headline) return null;
  const arr = (v: unknown) => (Array.isArray(v) ? v.map((x) => (x ?? {}) as Record<string, unknown>) : []);
  return {
    headline,
    themes: arr(o.themes).map((t) => ({ title: cleanLine(t.title, 80), why: cleanLine(t.why, 300), terms: list(t.terms, 6, 60) })).filter((t) => t.title).slice(0, 5),
    prepare: arr(o.prepare).map((t) => ({ what: cleanLine(t.what, 160), when: cleanLine(t.when, 60), why: cleanLine(t.why, 240) })).filter((t) => t.what).slice(0, 6),
    content: arr(o.content).map((t) => ({ when: cleanLine(t.when, 60), idea: cleanLine(t.idea, 240) })).filter((t) => t.idea).slice(0, 6),
    watchOut: list(o.watchOut, 3, 240),
  };
}

const fmt = (d: string) => { const x = new Date(`${d}T00:00:00Z`); return `${x.getUTCDate()} ${MONTH[x.getUTCMonth() + 1]!.slice(0, 3)}`; };

/**
 * Dates from the forecast model, per term: demand starts climbing in the rise week, so stock must be in by the week
 * before, imported stock ordered 6 weeks before that, content posted 3 weeks ahead to build reach, ads from the week before.
 */
export function forecastTiming(f: RadarForecast, kind: RiseShape["kind"], today: string): RadarTiming {
  const base = { model: true as const, drivers: f.drivers, confidence: f.confidence, liftPct: f.liftPct };
  const late = (d: string) => (d < today ? today : d);
  if (f.peakWeek && f.riseWeek) {
    const rise = f.riseWeek, peak = f.peakWeek;
    const stockBy = addDays(rise, -7), orderBy = addDays(stockBy, -LEAD_WEEKS.stock * 7);
    const contentFrom = addDays(rise, -21), adsFrom = addDays(rise, -7);
    if (rise <= addDays(today, 7)) {
      return { ...base, kind: "now", peak, riseFrom: rise, orderBy: null, stockBy: addDays(today, 7), contentFrom: today, adsFrom: today,
        note: `Demand is climbing now; the model expects the top around ${fmt(peak)} (${f.liftPct !== null ? `+${f.liftPct}%` : "higher"} on now). Sell from local stock, post and advertise now.` };
    }
    if (orderBy < today) {
      return { ...base, kind: "upcoming", peak, riseFrom: rise, orderBy, stockBy, contentFrom: late(contentFrom), adsFrom,
        note: `Demand should start rising around ${fmt(rise)} and top around ${fmt(peak)}. Too late to import by sea: buy from a Polish or EU supplier so stock is in by ${fmt(stockBy)}.` };
    }
    return { ...base, kind: "upcoming", peak, riseFrom: rise, orderBy, stockBy, contentFrom, adsFrom,
      note: `Demand should start rising around ${fmt(rise)} and top around ${fmt(peak)}${f.liftPct !== null ? ` (+${f.liftPct}% on now)` : ""}. Order imported stock by ${fmt(orderBy)}.` };
  }
  // No rise ahead: how long today's level holds.
  const hold = f.p50.findIndex((v) => v < f.now * 0.7);
  if (kind === "new" && (hold === -1 || hold >= 4)) {
    const weeks = hold === -1 ? 52 : hold;
    return { ...base, kind: "now", peak: null, riseFrom: null, orderBy: null, stockBy: addDays(today, 14), contentFrom: today, adsFrom: addDays(today, 7),
      note: `High now; the model expects it to stay near this level for ${weeks >= 52 ? "the coming year" : `about ${weeks} weeks`}. Test with local stock within 2 weeks.` };
  }
  if (hold !== -1 && hold < 8) {
    return { ...base, kind: "fading", peak: null, riseFrom: null, orderBy: null, stockBy: null, contentFrom: null, adsFrom: null,
      note: `The model expects it to fall about 30% within ${hold + 1} weeks. Only sell it from stock you already have.` };
  }
  return { ...base, kind: "unknown", peak: null, riseFrom: null, orderBy: null, stockBy: null, contentFrom: null, adsFrom: null, note: "No rise expected in the coming year. Nothing to prepare yet." };
}
