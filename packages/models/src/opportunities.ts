/**
 * Opportunities: every signal acezilla collects (rising abroad, rising at home, market research, best sellers in your scans,
 * whole-category best-seller lists, ads) joined per product and turned into one score. Pure functions: the web app loads the
 * data, these rank it. Nothing here calls a model; the AI prompts and their validators are below and are checked here too.
 */
import { DATA_RULES, cleanLine, dataBlock, unverifiedNumbers } from "./ai";

export type OppSource = "abroad" | "radar" | "research" | "sellers" | "everything";
export const OPP_SOURCES: OppSource[] = ["abroad", "radar", "research", "sellers", "everything"];
export const OPP_SOURCE_LABEL: Record<OppSource, string> = {
  abroad: "Rising abroad", radar: "Rising here (radar)", research: "Market research", sellers: "Selling in your scans", everything: "Best-seller lists",
};
/** How much each source says on its own (1 = strongest). Rising abroad is the earliest sign, category lists the weakest. */
export const SOURCE_WEIGHT: Record<OppSource, number> = { abroad: 1, radar: 0.95, sellers: 0.9, research: 0.8, everything: 0.7 };

export interface OppSignal {
  source: OppSource;
  /** 0..1: how strong this reading is within its source. */ strength: number;
  /** Where it was seen, e.g. "🇺🇸 US", "Allegro", "Amazon US new releases". */ place: string;
  /** One plain sentence with the numbers. */ detail: string;
  href?: string;
}
export interface OppCandidate {
  phrase: string;
  signal: OppSignal;
  /** Price to buy it (AliExpress), in the workspace currency. */ buy?: number | null;
  /** Price it sells for at home (Allegro / Amazon), in the workspace currency. */ sell?: number | null;
  /** Offers on the home marketplace. */ offers?: number | null;
  /** Ads found for it (Meta, TikTok, Google, Bing). */ ads?: number | null;
  /** Matches one of your niches. */ fit?: boolean;
}
export interface Margin { buy: number; sell: number; profit: number; pct: number }
export interface Opportunity {
  key: string; name: string; phrases: string[]; places: string[];
  signals: OppSignal[];
  score: number;
  margin: Margin | null; offers: number | null; ads: number | null; fit: boolean;
  /** The points behind the score, in plain words. */ parts: { label: string; points: number }[];
}
export type FeedbackStatus = "tried" | "sold" | "flop" | "skip";
export interface Feedback { key: string; status: FeedbackStatus; signals: string[] }

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));
const r0 = (v: number) => Math.round(v);
const r2 = (v: number) => Math.round(v * 100) / 100;

/** A key for a phrase when the AI has not grouped it yet: lower case, no punctuation, words sorted. */
export function fallbackKey(phrase: string): string {
  return phrase.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/ł/g, "l").replace(/[^a-z0-9ß ]+/g, " ")
    .split(/\s+/).filter(Boolean).sort().join(" ").slice(0, 80);
}

/**
 * Rough margin per piece: the selling price without VAT, minus the marketplace fee (on the gross price) and the buying price.
 * Shipping and returns are not in it, so it is shown as an estimate.
 */
export function estimateMargin(buy: number | null | undefined, sell: number | null | undefined, vat = 0.23, fee = 0.11): Margin | null {
  if (!buy || !sell || buy <= 0 || sell <= 0) return null;
  const net = sell / (1 + vat);
  const profit = net - sell * fee - buy;
  return { buy: r2(buy), sell: r2(sell), profit: r2(profit), pct: r2(profit / net) };
}

/**
 * What your feedback taught: for each source, products it backed that sold vs did not. 0.75 (it keeps failing for you)
 * to 1.25 (it keeps working); 1 with no history. Skips are not counted: skipping says nothing about sales.
 */
export function learnedWeights(feedback: Feedback[]): Record<OppSource, number> {
  const out = {} as Record<OppSource, number>;
  for (const s of OPP_SOURCES) {
    const mine = feedback.filter((f) => f.signals.includes(s));
    const sold = mine.filter((f) => f.status === "sold").length, flop = mine.filter((f) => f.status === "flop").length;
    out[s] = r2(0.75 + 0.5 * ((sold + 1) / (sold + flop + 2)));
  }
  return out;
}

/** Share of products you tried that sold well (null until one was judged). */
export function oppHitRate(feedback: Feedback[]): { sold: number; flop: number; tried: number; rate: number | null } {
  const sold = feedback.filter((f) => f.status === "sold").length, flop = feedback.filter((f) => f.status === "flop").length;
  const tried = feedback.filter((f) => f.status === "tried").length;
  return { sold, flop, tried, rate: sold + flop ? r2(sold / (sold + flop)) : null };
}

const median = (l: number[]) => { if (!l.length) return null; const s = [...l].sort((a, b) => a - b); const m = s.length >> 1; return s.length % 2 ? s[m]! : (s[m - 1]! + s[m]!) / 2; };

/**
 * Joins candidates into products (by key) and scores them 0-100:
 * - the strongest source counts most, each further source adds less (45 / 20 / 12 / 6 points at full strength);
 * - room: few offers on the home marketplace +8, crowded −6; some ads running proves demand +4, hundreds −4;
 * - estimated margin 40%+ +10, 25%+ +5, under 10% −8; matches your niches +6.
 * Learned weights (from your feedback) scale each source. Products you skipped are left out.
 */
export function rankOpportunities(
  candidates: OppCandidate[], keyOf: (phrase: string) => { key: string; name: string },
  opts: { learned?: Record<OppSource, number>; skipped?: Set<string>; vat?: number } = {},
): Opportunity[] {
  const groups = new Map<string, { name: string; c: OppCandidate[] }>();
  for (const c of candidates) {
    const k = keyOf(c.phrase);
    if (!k.key || opts.skipped?.has(k.key)) continue;
    const g = groups.get(k.key) ?? { name: k.name, c: [] };
    g.c.push(c);
    groups.set(k.key, g);
  }
  const out: Opportunity[] = [];
  for (const [key, g] of groups) {
    // Strongest reading per source.
    const best = new Map<OppSource, OppSignal>();
    for (const c of g.c) { const had = best.get(c.signal.source); if (!had || c.signal.strength > had.strength) best.set(c.signal.source, c.signal); }
    const contrib = [...best.values()].map((s) => ({ s, v: clamp(s.strength, 0, 1) * SOURCE_WEIGHT[s.source] * (opts.learned?.[s.source] ?? 1) }))
      .sort((a, b) => b.v - a.v);
    const STEPS = [45, 20, 12, 6];
    const parts: Opportunity["parts"] = contrib.slice(0, 4).map((x, i) => ({ label: OPP_SOURCE_LABEL[x.s.source], points: r0(x.v * STEPS[i]!) }));
    const pick = (f: (c: OppCandidate) => number | null | undefined) => median(g.c.map(f).filter((v): v is number => typeof v === "number" && v > 0));
    const offers = (() => { const l = g.c.map((c) => c.offers).filter((v): v is number => typeof v === "number"); return l.length ? Math.max(...l) : null; })();
    const ads = (() => { const l = g.c.map((c) => c.ads).filter((v): v is number => typeof v === "number"); return l.length ? Math.max(...l) : null; })();
    const margin = estimateMargin(pick((c) => c.buy), pick((c) => c.sell), opts.vat);
    const fit = g.c.some((c) => c.fit);
    if (offers !== null) { if (offers < 500) parts.push({ label: "Few offers at home", points: 8 }); else if (offers < 3000) parts.push({ label: "Some room at home", points: 4 }); else if (offers > 30000) parts.push({ label: "Crowded at home", points: -6 }); }
    if (ads !== null) { if (ads > 500) parts.push({ label: "Heavily advertised", points: -4 }); else if (ads > 0) parts.push({ label: "Others advertise it (proven demand)", points: 4 }); }
    if (margin) { if (margin.pct >= 0.4) parts.push({ label: "Margin 40%+", points: 10 }); else if (margin.pct >= 0.25) parts.push({ label: "Margin 25%+", points: 5 }); else if (margin.pct < 0.1) parts.push({ label: "Thin margin", points: -8 }); }
    if (fit) parts.push({ label: "Fits your niches", points: 6 });
    const score = clamp(r0(parts.reduce((s, p) => s + p.points, 0)), 0, 100);
    const signals = [...best.values()].sort((a, b) => SOURCE_WEIGHT[b.source] * b.strength - SOURCE_WEIGHT[a.source] * a.strength);
    out.push({
      key, name: g.name, phrases: [...new Set(g.c.map((c) => c.phrase))].slice(0, 12), places: [...new Set(g.c.map((c) => c.signal.place))],
      signals, score, margin, offers, ads, fit, parts,
    });
  }
  return out.sort((a, b) => b.score - a.score || b.signals.length - a.signals.length || a.name.localeCompare(b.name));
}

// ---------------- AI: one product for many names ----------------

export const MATCH_SYSTEM = `You group shopping search phrases and product titles from several shops and countries into products.

${DATA_RULES}
- For each input item return "key": the specific product type in English, lower case, 2 to 5 words, with no brand, model, size, colour, quantity or shop words (e.g. "ceiling fan with light", "rgb led strip", "smart watch strap"). Items that are the same kind of product a shopper would compare side by side must get exactly the same key. Reuse a key from <data name="known_keys"> only when it is truly the same product; never stretch a key to cover a different product.
- Keys are specific products, never broad categories: "headphone stand", not "accessory"; "radiator thermostat", not "home"; "kids tablet", not "toy". When unsure, give the item its own specific key.
- "text": copy the first five words of the item exactly as given, so each answer can be checked against its item.
- "name": a short product name (2 to 5 words) in Polish for a shopper in Poland.
- Return one entry per input item, in the same order, with its index.

Respond with JSON only.`;
export const MATCH_SCHEMA = {
  type: "object", properties: {
    items: { type: "array", items: { type: "object", properties: { i: { type: "integer" }, text: { type: "string" }, key: { type: "string" }, name: { type: "string" } }, required: ["i", "text", "key", "name"] } },
  }, required: ["items"],
} as const;
export const buildMatchPrompt = (phrases: string[], knownKeys: string[]) =>
  `${dataBlock("known_keys", knownKeys.slice(0, 200))}\n${dataBlock("items", phrases.map((p, i) => ({ i, text: cleanLine(p, 110) })))}`;
/** Broad words the AI sometimes uses as a bucket for unrelated products: such answers are dropped. */
const VAGUE = new Set(["toy", "toys", "toy set", "gift", "gifts", "electronics", "electronic device", "accessory", "accessories", "gadget", "gadgets", "product", "products", "home", "home decor", "decor", "tool", "tools", "set", "item", "items", "device", "household item", "kitchen", "beauty", "sports", "car accessory", "pet supplies"]);
const letters = (t: string) => t.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/ł/g, "l").replace(/[^a-z0-9]/g, "");
export function parseMatchResponse(raw: unknown, phrases: string[] | number): { key: string; name: string }[] | null {
  const count = typeof phrases === "number" ? phrases : phrases.length;
  if (!raw || typeof raw !== "object" || !Array.isArray((raw as { items?: unknown }).items)) return null;
  const out: ({ key: string; name: string } | undefined)[] = new Array(count);
  for (const it of (raw as { items: unknown[] }).items) {
    if (!it || typeof it !== "object") continue;
    const { i, key, name, text } = it as Record<string, unknown>;
    if (typeof i !== "number" || i < 0 || i >= count || typeof key !== "string" || typeof name !== "string") continue;
    // The echoed words must match the item at that index, or the answer belongs to another item.
    if (typeof phrases !== "number") {
      const want = letters(cleanLine(phrases[i], 110)).slice(0, 10), got = letters(typeof text === "string" ? text : "").slice(0, 10);
      if (!want || !got || !(want.startsWith(got) || got.startsWith(want))) continue;
    }
    const k = cleanLine(key, 60).toLowerCase().replace(/[^a-z0-9 \-]/g, "").replace(/\s+/g, " ").trim();
    const n = cleanLine(name, 60);
    if (k.length < 3 || !n || VAGUE.has(k)) continue;
    out[i] = { key: k, name: n };
  }
  // Fail closed only when most items came back wrong; a few gaps just keep their own name.
  const ok = out.filter(Boolean).length;
  if (ok < Math.ceil(count * 0.5)) return null;
  return Array.from(out, (o) => o ?? { key: "", name: "" });
}

// ---------------- AI: the weekly brief ----------------

export type NextStep = "stock" | "research" | "copy" | "prepare_ads" | "watch";
export const NEXT_STEP_LABEL: Record<NextStep, string> = { stock: "Order stock", research: "Research it", copy: "Write the listing", prepare_ads: "Prepare ads", watch: "Keep watching" };
export interface BriefMove { key: string; title: string; why: string; step: NextStep; figures: { label: string; value: string }[] }
export interface OpportunityBrief { headline: string; moves: BriefMove[]; unverified: string[] }

export const BRIEF_SYSTEM = `You are the trend analyst inside acezilla. From the ranked products provided, pick the best moves for the owner this week. The owner sells online in Poland (own shops and Allegro) and needs to know what to stock, list or advertise next.

${DATA_RULES}
- Pick up to 5 products from <data name="products">, each by its "key" exactly as given. Prefer products backed by several sources, with room at home and a healthy margin; avoid ones the owner already tried.
- "title": the move in at most 10 words, e.g. "Order LED ceiling fans before spring".
- "why": two short sentences in plain words, quoting the numbers from the data that prove it (growth, offers, sales, margin, arrival). Never invent numbers.
- Read numbers exactly: they are written without thousands separators (61501 means sixty-one thousand five hundred and one). offersAtHome above 10000 means a crowded market; under 1000 means room. marginPct under 15 is a thin margin, never call it healthy; 30 or more is good. Do not pick a product only for its margin when its market is crowded.
- "step": the next step: "stock" (order it now), "research" (scan it first), "copy" (write the listing), "prepare_ads" (it is arriving or selling, prepare ads), or "watch".
- "figures": up to 3 numbers the move relies on, each a short label and the value exactly as in the data.
- "headline": one sentence summing up the week.
- Write in English.

Respond with JSON only.`;
export const BRIEF_SCHEMA = {
  type: "object", properties: {
    headline: { type: "string" },
    moves: { type: "array", maxItems: 5, items: { type: "object", properties: {
      key: { type: "string" }, title: { type: "string" }, why: { type: "string" },
      step: { type: "string", enum: ["stock", "research", "copy", "prepare_ads", "watch"] },
      figures: { type: "array", maxItems: 3, items: { type: "object", properties: { label: { type: "string" }, value: { type: "string" } }, required: ["label", "value"] } },
    }, required: ["key", "title", "why", "step", "figures"] } },
  }, required: ["headline", "moves"],
} as const;
export const buildBriefPrompt = (products: unknown, context: unknown) => `${dataBlock("context", context)}\n${dataBlock("products", products)}`;
const STEPS = new Set<NextStep>(["stock", "research", "copy", "prepare_ads", "watch"]);
export function parseBriefResponse(raw: unknown, keys: Set<string>, dataNumbers: number[]): OpportunityBrief | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  if (typeof r.headline !== "string" || !Array.isArray(r.moves) || r.moves.length > 5) return null;
  const moves: BriefMove[] = [];
  const seen = new Set<string>();
  for (const m of r.moves) {
    if (!m || typeof m !== "object") return null;
    const x = m as Record<string, unknown>;
    if (typeof x.key !== "string" || !keys.has(x.key) || seen.has(x.key)) continue;   // only products we gave it
    if (typeof x.title !== "string" || typeof x.why !== "string" || !STEPS.has(x.step as NextStep) || !Array.isArray(x.figures)) return null;
    seen.add(x.key);
    moves.push({
      key: x.key, title: cleanLine(x.title, 90), why: cleanLine(x.why, 420), step: x.step as NextStep,
      figures: (x.figures as unknown[]).slice(0, 3).filter((f): f is { label: string; value: string } => !!f && typeof (f as { label?: unknown }).label === "string" && typeof (f as { value?: unknown }).value === "string")
        .map((f) => ({ label: cleanLine(f.label, 40), value: cleanLine(f.value, 40) })).filter((f) => f.label && f.value),
    });
  }
  if (!moves.length) return null;
  const headline = cleanLine(r.headline, 220);
  const text = [headline, ...moves.flatMap((m) => [m.title, m.why, ...m.figures.map((f) => f.value)])].join(" ");
  return { headline, moves, unverified: unverifiedNumbers(text, dataNumbers) };
}
