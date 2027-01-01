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
  /** Like-for-like prices for this keyword (the same product on AliExpress and at home), when the AI matched them. */ price?: (PricePair & { keyword: string }) | null;
  /** Offers on the home marketplace. */ offers?: number | null;
  /** Ads found for it (Meta, TikTok, Google, Bing). */ ads?: number | null;
  /** Matches one of your niches. */ fit?: boolean;
}
export interface Margin { buy: number; sell: number; profit: number; pct: number; /** Selling price: your own, or the like-for-like market median. */ sellFrom?: "yours" | "market" }
/** What it sells for at home: median of the offers the AI matched as this product, for one keyword. */
export interface MarketPrice { sell: number; keyword: string; product: string; sellN: number; examples: PriceOffer[] }
export interface Opportunity {
  key: string; name: string; phrases: string[]; places: string[];
  signals: OppSignal[];
  score: number;
  margin: Margin | null; market: MarketPrice | null; offers: number | null; ads: number | null; fit: boolean;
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
  opts: { learned?: Record<OppSource, number>; skipped?: Set<string>; vat?: number; costs?: Map<string, { cost: number; sell: number | null }> } = {},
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
    const offers = (() => { const l = g.c.map((c) => c.offers).filter((v): v is number => typeof v === "number"); return l.length ? Math.max(...l) : null; })();
    const ads = (() => { const l = g.c.map((c) => c.ads).filter((v): v is number => typeof v === "number"); return l.length ? Math.max(...l) : null; })();
    // Selling price at home: like-for-like offers for one keyword (the keyword with the most matching offers wins).
    const pair = g.c.map((c) => c.price).filter((p): p is PricePair & { keyword: string } => !!p && !!p.sell)
      .sort((a, b) => b.sellN - a.sellN)[0];
    const market: MarketPrice | null = pair ? { sell: pair.sell!, keyword: pair.keyword, product: pair.product, sellN: pair.sellN, examples: pair.examples.sell } : null;
    // Margin only from your own sourcing (landed cost per piece); your selling price if you set one, else the market's.
    const own = opts.costs?.get(key);
    const sell = own?.sell ?? market?.sell ?? null;
    const m = own ? estimateMargin(own.cost, sell, opts.vat) : null;
    const margin: Margin | null = m ? { ...m, sellFrom: own?.sell ? "yours" : "market" } : null;
    const fit = g.c.some((c) => c.fit);
    if (offers !== null) { if (offers < 500) parts.push({ label: "Few offers at home", points: 8 }); else if (offers < 3000) parts.push({ label: "Some room at home", points: 4 }); else if (offers > 30000) parts.push({ label: "Crowded at home", points: -6 }); }
    if (ads !== null) { if (ads > 500) parts.push({ label: "Heavily advertised", points: -4 }); else if (ads > 0) parts.push({ label: "Others advertise it (proven demand)", points: 4 }); }
    if (margin) { if (margin.pct >= 0.4) parts.push({ label: "Margin 40%+", points: 10 }); else if (margin.pct >= 0.25) parts.push({ label: "Margin 25%+", points: 5 }); else if (margin.pct < 0.1) parts.push({ label: "Thin margin", points: -8 }); }
    if (fit) parts.push({ label: "Fits your niches", points: 6 });
    const score = clamp(r0(parts.reduce((s, p) => s + p.points, 0)), 0, 100);
    const signals = [...best.values()].sort((a, b) => SOURCE_WEIGHT[b.source] * b.strength - SOURCE_WEIGHT[a.source] * a.strength);
    out.push({
      key, name: g.name, phrases: [...new Set(g.c.map((c) => c.phrase))].slice(0, 12), places: [...new Set(g.c.map((c) => c.signal.place))],
      signals, score, margin, market, offers, ads, fit, parts,
    });
  }
  return out.sort((a, b) => b.score - a.score || b.signals.length - a.signals.length || a.name.localeCompare(b.name));
}

// ---------------- Your sourcing: landed cost per piece ----------------

/** What you typed in for one product. Money in the workspace currency except `price` (in `currency`). */
export interface Sourcing {
  price: number; currency: string; qty: number; agentPct: number; shipping: number; dutyPct: number; other: number; delivery: number; sell?: number | null;
}
export interface Landed { fx: number; goods: number; agent: number; shipping: number; duty: number; other: number; landed: number; delivery: number; cost: number }

/**
 * Cost of one piece, from the supplier to your customer. goods = price × exchange rate; agent fee on the goods; freight and
 * other order costs split over the pieces; duty on goods + freight (the customs value); then packing and delivery to the
 * customer. Import VAT is left out: a VAT-registered business gets it back.
 */
export function landedCost(s: Sourcing, fx: number): Landed | null {
  if (!(s.price > 0) || !(fx > 0) || !(s.qty > 0)) return null;
  const pos = (v: number) => (Number.isFinite(v) && v > 0 ? v : 0);
  const goods = s.price * fx;
  const agent = goods * pos(s.agentPct) / 100;
  const shipping = pos(s.shipping) / s.qty;
  const duty = (goods + shipping) * pos(s.dutyPct) / 100;
  const other = pos(s.other) / s.qty;
  const landed = goods + agent + shipping + duty + other;
  const delivery = pos(s.delivery);
  return { fx, goods: r2(goods), agent: r2(agent), shipping: r2(shipping), duty: r2(duty), other: r2(other), landed: r2(landed), delivery: r2(delivery), cost: r2(landed + delivery) };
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

// ---------------- AI: like-for-like prices for the margin ----------------
// A keyword search returns mixed products on both sides (AliExpress "ambilight tv" = plain LED strips; Allegro "wentylator
// sufitowy" = 50 zł bathroom fans next to 490 zł ceiling fans), so medians of the two lists compare different things. The AI
// picks the offers on each side that are the product a shopper searching the keyword wants; prices come only from those.

export interface PriceOffer { name: string; price: number; sold?: number | null; url?: string | null }
export interface PriceGroup { keyword: string; buy: PriceOffer[]; sell: PriceOffer[] }
export interface PricePick { product: string; buy: number[]; sell: number[] }
export interface PricePair {
  product: string; buy: number | null; sell: number | null; buyN: number; sellN: number;
  examples: { buy: PriceOffer[]; sell: PriceOffer[] };
}

export const PRICE_SYSTEM = `You compare product offers from a supplier (AliExpress) and from the home marketplace (Allegro or Amazon) so a seller can estimate the margin on one product.

${DATA_RULES}
- For each keyword, "product": in 2 to 6 English words, the exact product a shopper searching that keyword at home wants (e.g. "ceiling fan with led light", "hdmi ambilight tv backlight kit", "silicone smartwatch strap").
- "buy": indices of the supplier offers that ARE that product. "sell": indices of the home offers that ARE that product.
- Pick only offers a buyer would accept as the same thing: same product type, similar size and features, one piece (or the same pack size on both sides). Leave out accessories, spare parts, remotes, cases, different products that only share a word (a plain LED strip is not an HDMI ambilight kit; a bathroom extractor fan is not a ceiling fan; a headlamp is not a desk lamp), multipacks and bundles.
- Up to 8 indices per side. If a side has no offer that is truly the product, return an empty list for it: never fill it with near misses.
- Return one entry per keyword with its index "k".

Respond with JSON only.`;
export const PRICE_SCHEMA = {
  type: "object", properties: {
    keywords: { type: "array", items: { type: "object", properties: {
      k: { type: "integer" }, product: { type: "string" }, buy: { type: "array", items: { type: "integer" } }, sell: { type: "array", items: { type: "integer" } },
    }, required: ["k", "product", "buy", "sell"] } },
  }, required: ["keywords"],
} as const;
const offerLine = (o: PriceOffer, i: number) => ({ i, name: cleanLine(o.name, 110), price: Math.round(o.price * 100) / 100 });
export const buildPricePrompt = (groups: PriceGroup[]) =>
  dataBlock("keywords", groups.map((g, k) => ({ k, keyword: cleanLine(g.keyword, 80), supplier_offers: g.buy.map(offerLine), home_offers: g.sell.map(offerLine) })));

/** Checks the AI's picks: valid, unique indices only. Null (fail closed) when the answer does not fit the question. */
export function parsePriceResponse(raw: unknown, groups: PriceGroup[]): (PricePick | null)[] | null {
  if (!raw || typeof raw !== "object" || !Array.isArray((raw as { keywords?: unknown }).keywords)) return null;
  const out: (PricePick | null)[] = groups.map(() => null);
  const idx = (v: unknown, max: number) => Array.isArray(v) ? [...new Set(v.filter((n): n is number => Number.isInteger(n) && n >= 0 && n < max))].slice(0, 8) : [];
  for (const it of (raw as { keywords: unknown[] }).keywords) {
    if (!it || typeof it !== "object") continue;
    const { k, product, buy, sell } = it as Record<string, unknown>;
    if (typeof k !== "number" || !Number.isInteger(k) || k < 0 || k >= groups.length || typeof product !== "string") continue;
    const g = groups[k]!;
    out[k] = { product: cleanLine(product, 60), buy: idx(buy, g.buy.length), sell: idx(sell, g.sell.length) };
  }
  if (!out.some(Boolean)) return null;
  return out;
}

/**
 * Buy and sell price from the picked offers: the median of each side. A side needs 2+ matching offers, or its price stays
 * unknown (and no margin is shown) rather than resting on one listing.
 */
export function pricePair(g: PriceGroup, pick: PricePick): PricePair {
  const by = (l: PriceOffer[], ids: number[]) => ids.map((i) => l[i]!).filter((o) => o && o.price > 0);
  const b = by(g.buy, pick.buy), s = by(g.sell, pick.sell);
  const top = (l: PriceOffer[]) => [...l].sort((x, y) => (y.sold ?? 0) - (x.sold ?? 0)).slice(0, 3).map((o) => ({ name: o.name.slice(0, 90), price: o.price, sold: o.sold ?? null, url: o.url ?? null }));
  return {
    product: pick.product,
    buy: b.length >= 2 ? r2(median(b.map((o) => o.price))!) : null,
    sell: s.length >= 2 ? r2(median(s.map((o) => o.price))!) : null,
    buyN: b.length, sellN: s.length, examples: { buy: top(b), sell: top(s) },
  };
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
- Read numbers exactly: they are written without thousands separators (61501 means sixty-one thousand five hundred and one). offersAtHome above 10000 means a crowded market; under 1000 means room. marginPct under 15 is a thin margin, never call it healthy; 30 or more is good. marginPct is null when the owner has not entered their sourcing cost yet: then never claim a margin or profit; suggest adding the cost if the product looks strong. Do not pick a product only for its margin when its market is crowded.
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

// ---------------- 1688 suppliers ----------------

/** One 1688 offer as the scanner read it (price in CNY, the lowest tier shown). */
export interface SupplierOffer { id: string; name: string; url: string | null; image: string | null; price: number | null; moq: number | null; sold: number | null; shop: string | null }

export const SUPPLIER_QUERY_SYSTEM = `You help a seller in Poland or Germany find a product on 1688.com, the Chinese wholesale site where factories sell.

${DATA_RULES}
- "zh": the Simplified Chinese search phrase a Chinese buyer types on 1688 to find that exact product from factories. 2 to 12 Chinese characters, optionally with a common Latin term (LED, RGB, USB, HDMI). No brand names, no Polish or German words, no quantity words.
- "en": the same product in 2 to 6 English words.

Respond with JSON only.`;
export const SUPPLIER_QUERY_SCHEMA = { type: "object", properties: { zh: { type: "string" }, en: { type: "string" } }, required: ["zh", "en"] } as const;
export function buildSupplierQueryPrompt(name: string, examples: string[]): string {
  return `${dataBlock("product", { name, offers_at_home: examples.slice(0, 5) })}\nWrite the 1688 search for this product.`;
}
/** The Chinese phrase, or null when the answer has no Chinese in it (then nothing is searched). */
export function parseSupplierQuery(raw: unknown): { zh: string; en: string } | null {
  if (!raw || typeof raw !== "object") return null;
  const { zh, en } = raw as Record<string, unknown>;
  if (typeof zh !== "string") return null;
  const q = zh.replace(/[\r\n"“”]/g, " ").replace(/\s+/g, " ").trim().slice(0, 40);
  if (!/[\u4e00-\u9fff]/.test(q) || q.length < 2) return null;
  return { zh: q, en: typeof en === "string" ? cleanLine(en, 60) : "" };
}

export const SUPPLIER_MATCH_SYSTEM = `You compare 1688 factory offers with a product a seller wants to sell in Poland or Germany.

${DATA_RULES}
- "picks": indices of the 1688 offers that ARE that product: same product type, similar size and main features, one unit. Best matches first.
- Leave out spare parts, accessories, remotes, lamps shades only, different products that only share a word (a bathroom extractor fan is not a ceiling fan with light; a plain LED strip is not an HDMI ambilight kit), and bundles of different items.
- Up to 5 indices. If none is truly the product, return an empty list: never fill it with near misses.

Respond with JSON only.`;
export const SUPPLIER_MATCH_SCHEMA = { type: "object", properties: { picks: { type: "array", items: { type: "integer" } } }, required: ["picks"] } as const;
export function buildSupplierMatchPrompt(name: string, examples: string[], offers: SupplierOffer[]): string {
  return dataBlock("match", {
    product: name, offers_at_home: examples.slice(0, 5),
    offers_1688: offers.map((o, i) => ({ i, title: o.name, price_cny: o.price, min_order: o.moq })),
  }) + "\nPick the 1688 offers that are this product.";
}
/** Valid, unique offer indices (max 5); null when the answer is not usable at all. */
export function parseSupplierMatch(raw: unknown, n: number): number[] | null {
  if (!raw || typeof raw !== "object" || !Array.isArray((raw as { picks?: unknown }).picks)) return null;
  return [...new Set(((raw as { picks: unknown[] }).picks).filter((x): x is number => Number.isInteger(x) && (x as number) >= 0 && (x as number) < n))].slice(0, 5);
}
