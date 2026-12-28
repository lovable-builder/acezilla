import { DATA_RULES, cleanLine, dataBlock } from "./ai";

/**
 * Coming from abroad: is a product rising in a lead market (the US, the UK) while Poland is still quiet, and how many weeks
 * does Poland usually lag behind? Inputs are weekly Google Trends series ([week start "YYYY-MM-DD", 0-100], oldest first).
 *
 * Everything is compared year on year (the last 12 weeks against the same 12 weeks a year earlier), so a Christmas or
 * Black Friday spike that happens every year is never mistaken for a trend. The results are hints with their evidence,
 * never promises: Google Trends is relative interest, not sales.
 */

export type Weekly = [string, number][];
export type LeadGeo = "US" | "GB";
export type AbroadClass = "rising_there_quiet_here" | "on_its_way" | "already_here" | "no_signal";

const DAY = 86400000;
const YEAR_WEEKS = 52;
/** Abroad must be at least this much above last year to count as rising. */
export const RISING = 0.3;
/** Poland below this is "quiet" (or below RISING with no lasting rise of its own). */
export const QUIET = 0.1;
export const MAX_LAG_WEEKS = 26;

const shift = (week: string, days: number) => new Date(Date.parse(`${week}T00:00:00Z`) + days * DAY).toISOString().slice(0, 10);
const mean = (a: number[]) => (a.length ? a.reduce((s, x) => s + x, 0) / a.length : 0);

/** Interest too low to read anything from (Google shows mostly zeros). */
export function tooFewSearches(s: Weekly): boolean {
  return s.length < 20 || mean(s.slice(-12).map(([, v]) => v)) < 3;
}

/** Last `weeks` weeks against the same weeks a year earlier: +0.4 = 40% more interest than last year. null = no year-ago data. */
export function yoy(s: Weekly, weeks = 12): { now: number; before: number; change: number | null } | null {
  if (s.length < YEAR_WEEKS + weeks) return null;
  const at = new Map(s);
  const recent = s.slice(-weeks);
  const ago = recent.map(([w]) => at.get(shift(w, -364))).filter((v): v is number => typeof v === "number");
  if (ago.length < weeks * 0.75) return null;
  const now = mean(recent.map(([, v]) => v));
  const before = mean(ago);
  // From (almost) nothing: a change in % would be meaningless, but a clear new level still is rising.
  const change = before < 1 ? (now >= 5 ? 1 : null) : (now - before) / before;
  return { now, before, change };
}

function movingAvg(values: number[], n: number): number[] {
  return values.map((_, i) => (i + 1 < n ? NaN : mean(values.slice(i + 1 - n, i + 1))));
}

/**
 * The week the rise started: within the last year, the first week whose 8-week average is at least 25% above the same
 * weeks a year earlier and stays at least 10% above until now. null = no lasting rise.
 */
export function onset(s: Weekly): string | null {
  if (s.length < YEAR_WEEKS + 8) return null;
  const v = s.map(([, x]) => x);
  const ma = movingAvg(v, 8);
  const ratio = ma.map((m, i) => {
    const j = i - YEAR_WEEKS;
    if (j < 0 || Number.isNaN(m) || Number.isNaN(ma[j] ?? NaN)) return NaN;
    const b = ma[j] ?? NaN;
    return b < 1 ? (m >= 5 ? 2 : 1) : m / b;
  });
  const from = Math.max(YEAR_WEEKS + 7, s.length - YEAR_WEEKS);
  for (let i = from; i < s.length; i++) {
    if (!((ratio[i] ?? 0) >= 1.25)) continue;
    if (ratio.slice(i).every((r) => r >= 1.1)) return s[i]?.[0] ?? null;
  }
  return null;
}

/** Year-on-year differences of a 4-week average, keyed by week: what is left once the yearly season is taken out. */
function deseason(s: Weekly): Map<string, number> {
  const ma = movingAvg(s.map(([, v]) => v), 4);
  const at = new Map(s.map(([w], i) => [w, ma[i]] as const));
  const out = new Map<string, number>();
  for (const [w] of s) {
    const a = at.get(w); const b = at.get(shift(w, -364));
    if (a !== undefined && b !== undefined && !Number.isNaN(a) && !Number.isNaN(b)) out.set(w, a - b);
  }
  return out;
}

function corr(x: number[], y: number[]): number {
  const mx = mean(x); const my = mean(y);
  let sxy = 0; let sx = 0; let sy = 0;
  for (let i = 0; i < x.length; i++) { const dx = (x[i] ?? 0) - mx; const dy = (y[i] ?? 0) - my; sxy += dx * dy; sx += dx * dx; sy += dy * dy; }
  return sx && sy ? sxy / Math.sqrt(sx * sy) : 0;
}

/**
 * How many weeks Poland follows the lead market for this product: the shift (0-26 weeks) at which the two de-seasoned
 * series line up best. Only trusted with 2+ years of overlap and a correlation of at least 0.5; otherwise null.
 */
export function estimateLag(lead: Weekly, pl: Weekly): { weeks: number; r: number; overlap: number } | null {
  const a = deseason(lead); const b = deseason(pl);
  let best: { weeks: number; r: number; overlap: number } | null = null;
  for (let k = 0; k <= MAX_LAG_WEEKS; k++) {
    const x: number[] = []; const y: number[] = [];
    for (const [w, v] of a) { const u = b.get(shift(w, k * 7)); if (u !== undefined) { x.push(v); y.push(u); } }
    if (x.length < 104) continue;
    const r = corr(x, y);
    if (!best || r > best.r + 1e-9) best = { weeks: k, r, overlap: x.length };
  }
  return best && best.r >= 0.5 ? { weeks: best.weeks, r: Math.round(best.r * 100) / 100, overlap: best.overlap } : null;
}

/** The usual delay for a lead market: the median of the products whose own delay could be measured. */
export function marketLag(lags: number[]): { weeks: number; from: number } | null {
  if (lags.length < 2) return null;
  const s = [...lags].sort((x, y) => x - y);
  const m = s.length % 2 ? s[(s.length - 1) / 2]! : (s[s.length / 2 - 1]! + s[s.length / 2]!) / 2;
  return { weeks: Math.round(m), from: s.length };
}

export interface LeadReading {
  geo: LeadGeo;
  cls: AbroadClass;
  /** Year-on-year change abroad and in Poland (0.4 = +40%); null when there is no year-ago data or too few searches. */
  leadChange: number | null;
  plChange: number | null;
  plTooFew: boolean;
  leadOnset: string | null;
  plOnset: string | null;
  lag: { weeks: number; r: number; overlap: number } | null;
  weeksOfData: number;
}

/** Where this product stands: rising there and quiet here, on its way, already here, or nothing to see. */
export function readLead(geo: LeadGeo, lead: Weekly, pl: Weekly): LeadReading {
  const leadTooFew = tooFewSearches(lead);
  const plTooFew = tooFewSearches(pl);
  const l = leadTooFew ? null : yoy(lead)?.change ?? null;
  const p = plTooFew ? null : yoy(pl)?.change ?? null;
  const leadOnset = leadTooFew ? null : onset(lead);
  const plOnset = plTooFew ? null : onset(pl);
  let cls: AbroadClass = "no_signal";
  if (l !== null && l >= RISING) {
    if (plTooFew || p === null || p < QUIET || (!plOnset && p < RISING)) cls = "rising_there_quiet_here";
    else if (!plOnset || !leadOnset || plOnset > leadOnset) cls = "on_its_way";
    else cls = "already_here";
  }
  return { geo, cls, leadChange: l, plChange: p, plTooFew, leadOnset, plOnset, lag: estimateLag(lead, pl), weeksOfData: Math.min(lead.length, pl.length || lead.length) };
}

/**
 * When the rise should reach Poland: the week it started abroad plus the delay (the product's own, else the market's
 * usual one). due = that date has passed and Poland is still quiet: the window is open now.
 */
export function arrival(r: LeadReading, usual: { weeks: number } | null, today = new Date()): { week: string; due: boolean; basis: "own" | "usual" } | null {
  const lag = r.lag?.weeks ?? usual?.weeks;
  if (!r.leadOnset || lag === undefined || r.cls === "already_here" || r.cls === "no_signal") return null;
  const week = shift(r.leadOnset, lag * 7);
  return { week, due: Date.parse(`${week}T00:00:00Z`) <= today.getTime(), basis: r.lag ? "own" : "usual" };
}

/** Rank for the page: strongest rise abroad first, quiet Poland and few Allegro offers count extra. */
export function abroadScore(r: LeadReading, allegroOffers: number | null): number {
  const rise = Math.min(r.leadChange ?? 0, 3);
  const quiet = r.cls === "rising_there_quiet_here" ? 1 : r.cls === "on_its_way" ? 0.5 : 0;
  const room = allegroOffers === null ? 0.5 : allegroOffers < 200 ? 1 : allegroOffers < 2000 ? 0.6 : 0.2;
  return Math.round((rise * 50 + quiet * 30 + room * 20) * 10) / 10;
}

// ---------------- Twin phrases: the same product as shoppers abroad search for it ----------------


export const TWIN_SYSTEM = `You translate product search keywords (Polish or German) into what a shopper would type into Google for the SAME product in the United Kingdom (British English) and in the United States (US English). Use the word each country really uses when it differs (UK "fairy lights", "telly", "torch"; US "string lights", "TV", "flashlight").
Give the most common everyday search phrase, 1-4 words, lower case, no brands, no quotes. Keep model-like words (RGB, LED, TV) as shoppers write them.
Return one item per input keyword, with the keyword copied exactly.
${DATA_RULES}`;

const S = { type: "string" as const };
export const TWIN_SCHEMA = {
  type: "object",
  properties: { twins: { type: "array", items: { type: "object", properties: { keyword: S, uk: S, us: S }, required: ["keyword", "uk", "us"] } } },
  required: ["twins"],
} as const;

export const buildTwinPrompt = (keywords: string[]) => `${dataBlock("keywords", keywords)}\nGive the UK and US search phrase for each.`;

const phrase = (v: unknown) => cleanLine(v, 80).toLowerCase().replace(/["„”]/g, "").trim();
export function parseTwins(raw: unknown, keywords: string[]): { keyword: string; uk: string; us: string }[] | null {
  const items = ((raw ?? {}) as { twins?: unknown }).twins;
  if (!Array.isArray(items)) return null;
  const want = new Map(keywords.map((k) => [k.toLowerCase(), k]));
  const out = items.flatMap((i) => {
    const o = (i ?? {}) as Record<string, unknown>;
    const k = want.get(cleanLine(o.keyword, 80).toLowerCase());
    const uk = phrase(o.uk); const us = phrase(o.us);
    return k && uk.length >= 2 && us.length >= 2 ? [{ keyword: k, uk, us }] : [];
  });
  return out.length ? out : null;
}

export const TO_POLISH_SYSTEM = `You turn a search phrase that is rising in the United Kingdom or the United States into what a shopper in Poland would type on Google or Allegro for the same product.
Answer with the Polish phrase only (1-5 words, lower case, no brands unless the phrase is only a brand). If it is not a product (a person, a film, news), answer "-".
${DATA_RULES}`;
export const TO_POLISH_SCHEMA = { type: "object", properties: { polish: S }, required: ["polish"] } as const;
export const parsePolish = (raw: unknown): string | null => { const p = phrase(((raw ?? {}) as { polish?: unknown }).polish); return p && p !== "-" && p.length >= 2 ? p : null; };

// ---------------- Rising searches abroad, checked like keywords ----------------

/** Rising searches in the US / UK turned into the home market's search phrase (Polish or German), so the home side can be read. */
export const risingToHomeSystem = (language: string, country: string) => `You turn search phrases that are rising in the United Kingdom or the United States into what a shopper in ${country} would type into Google for the SAME product, in ${language}.
Give the most common everyday phrase, 1-5 words, lower case, no brands unless the phrase is only a brand. If a phrase is not a physical product you could sell online (a person, film, game, news, service, how-to question), answer "-" for it.
Return one item per input phrase, with the phrase copied exactly.
${DATA_RULES}`;
export const RISING_TO_HOME_SCHEMA = {
  type: "object",
  properties: { items: { type: "array", items: { type: "object", properties: { query: S, local: S }, required: ["query", "local"] } } },
  required: ["items"],
} as const;
export const buildRisingToHomePrompt = (queries: string[]) => `${dataBlock("phrases", queries)}\nGive the local search phrase for each, or "-".`;
/** One entry per phrase the AI answered: local = null when it is not a product. */
export function parseRisingToHome(raw: unknown, queries: string[]): { query: string; local: string | null }[] | null {
  const items = ((raw ?? {}) as { items?: unknown }).items;
  if (!Array.isArray(items)) return null;
  const want = new Map(queries.map((q) => [q.toLowerCase(), q]));
  const seen = new Set<string>();
  const out = items.flatMap((i) => {
    const o = (i ?? {}) as Record<string, unknown>;
    const q = want.get(cleanLine(o.query, 80).toLowerCase());
    if (!q || seen.has(q)) return [];
    seen.add(q);
    const l = phrase(o.local);
    return [{ query: q, local: l && l !== "-" && l.length >= 2 ? l : null }];
  });
  return out.length ? out : null;
}
