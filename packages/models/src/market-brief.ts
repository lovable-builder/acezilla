/**
 * The AI market brief for one niche: from what sells on Allegro / Amazon.pl / AliExpress, who advertises on Meta and Google,
 * what Poland searches and watches, it suggests what to bid on and how. Suggest-only: nothing here or downstream writes to an ad platform.
 */
import { DATA_RULES, cleanLine, dataBlock } from "./ai";

export interface MarketKeyword { keyword: string; match: "exact" | "phrase" | "broad"; priority: "high" | "medium" | "low"; why: string }
export interface MarketBrief {
  summary: string;
  keywords: MarketKeyword[];
  adjacent: { keyword: string; why: string }[];
  negatives: { keyword: string; why: string }[];
  bidding: { approach: string; steps: string[] };
  titles: string[];
  price: { low: number | null; high: number | null; why: string };
  angles: string[];
  next: string[];
}

export const MARKET_MAX_TOKENS = 4000;

export const MARKET_SYSTEM = `You are a performance-marketing analyst for a small Polish e-commerce seller (own shops plus Allegro). You turn market evidence for ONE product niche into a media-buying plan for Google Ads (Search and Shopping) and Meta in Poland.
${DATA_RULES}
How to work:
- Units are pieces sold, not money. "bought recently" on Allegro is a recent count of buyers; "sold in total" is a running total; Amazon.pl figures are rating counts, a weak proxy.
- Base keyword ideas on the product titles that sell the most pieces, the Google autocomplete phrases and the scanned keywords. Write keywords in Polish as Polish buyers type them, lower case.
- "adjacent" keywords are not the product name but are searched by the same buyers right before or around buying (room, occasion, problem solved, complementary product). Explain the link in a few words.
- "negatives" are searches that would waste money: other products, spare parts or accessories when we sell the main item, jobs, DIY repairs, free, used, competitors' brand names only when the data shows them.
- Bidding: respect the money targets given (break-even ROAS, target ROAS, max CPA). With little conversion history recommend Maximise clicks or manual CPC with a cap first, then switch to target ROAS once there are about 30 conversions a month. Say concrete caps only when they follow from the data.
- Price band: from the prices of the products selling the most pieces. Numbers in PLN.
- Titles: patterns that the top sellers share (what words come first, which specs are named). Write them as templates, in Polish.
- Be concrete and short. Every list item at most about 20 words. If the evidence is thin, say so in the summary and keep lists short.
Return only JSON in the given shape.`;

const S = (max: number) => ({ type: "string" as const, description: `At most ${max} characters` });
export const MARKET_SCHEMA = {
  type: "object",
  properties: {
    summary: S(600),
    keywords: { type: "array", maxItems: 20, items: { type: "object", properties: { keyword: S(80), match: { type: "string", enum: ["exact", "phrase", "broad"] }, priority: { type: "string", enum: ["high", "medium", "low"] }, why: S(160) }, required: ["keyword", "match", "priority", "why"] } },
    adjacent: { type: "array", maxItems: 12, items: { type: "object", properties: { keyword: S(80), why: S(160) }, required: ["keyword", "why"] } },
    negatives: { type: "array", maxItems: 20, items: { type: "object", properties: { keyword: S(60), why: S(120) }, required: ["keyword", "why"] } },
    bidding: { type: "object", properties: { approach: S(300), steps: { type: "array", maxItems: 6, items: S(200) } }, required: ["approach", "steps"] },
    titles: { type: "array", maxItems: 6, items: S(160) },
    price: { type: "object", properties: { low: { type: "number", nullable: true }, high: { type: "number", nullable: true }, why: S(200) }, required: ["low", "high", "why"] },
    angles: { type: "array", maxItems: 6, items: S(200) },
    next: { type: "array", maxItems: 6, items: S(200) },
  },
  required: ["summary", "keywords", "adjacent", "negatives", "bidding", "titles", "price", "angles", "next"],
} as const;

const list = <T>(v: unknown, max: number, f: (x: unknown) => T | null): T[] => (Array.isArray(v) ? v.slice(0, max).map(f).filter((x): x is T => x !== null) : []);
const str = (max: number) => (x: unknown) => { const s = cleanLine(x, max); return s || null; };
const price = (v: unknown) => (typeof v === "number" && Number.isFinite(v) && v > 0 && v < 1e6 ? Math.round(v * 100) / 100 : null);

/** Strict check of the model's answer. Anything malformed is dropped; a brief without a summary fails closed. */
export function parseMarketBrief(raw: unknown): MarketBrief | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  const summary = cleanLine(r.summary, 600);
  if (!summary) return null;
  const kwSeen = new Set<string>();
  const keywords = list(r.keywords, 20, (x) => {
    const o = (x ?? {}) as Record<string, unknown>;
    const keyword = cleanLine(o.keyword, 80).toLowerCase();
    if (!keyword || kwSeen.has(keyword)) return null;
    kwSeen.add(keyword);
    const match = o.match === "exact" || o.match === "phrase" || o.match === "broad" ? o.match : "phrase";
    const priority = o.priority === "high" || o.priority === "low" ? o.priority : "medium";
    return { keyword, match, priority, why: cleanLine(o.why, 160) } satisfies MarketKeyword;
  });
  const pair = (max: number) => (x: unknown) => { const o = (x ?? {}) as Record<string, unknown>; const keyword = cleanLine(o.keyword, 80).toLowerCase(); return keyword ? { keyword, why: cleanLine(o.why, max) } : null; };
  const b = (r.bidding ?? {}) as Record<string, unknown>;
  const p = (r.price ?? {}) as Record<string, unknown>;
  let low = price(p.low), high = price(p.high);
  if (low !== null && high !== null && low > high) [low, high] = [high, low];
  return {
    summary, keywords,
    adjacent: list(r.adjacent, 12, pair(160)),
    negatives: list(r.negatives, 20, pair(120)),
    bidding: { approach: cleanLine(b.approach, 300), steps: list(b.steps, 6, str(200)) },
    titles: list(r.titles, 6, str(160)),
    price: { low, high, why: cleanLine(p.why, 200) },
    angles: list(r.angles, 6, str(200)),
    next: list(r.next, 6, str(200)),
  };
}

export interface MarketEvidence {
  niche: string; keywords: string[];
  trend: { score: number | null; direction: string | null; sources: string[] };
  money: { breakEvenRoas: number | null; targetRoas: number | null; maxCpa: number | null; averageOrder: number | null; currency: string };
  topSellers: { market: string; title: string; pieces: number | null; piecesMeaning: string; gainSinceLastScan: number | null; price: number | null; rating: number | null; reviews: number | null; sponsored: boolean; searchedFor: string }[];
  autocomplete: string[];
  metaAds: { keyword: string; activeAdsInPoland: number | null; advertisers: { name: string; daysRunning: number | null }[] }[];
  googleCompetitors: { domain: string; adsInPoland: number | null; advertisers: string[] }[];
  tiktokHashtags: { tag: string; views: number | null; posts: number | null }[];
}

export const buildMarketPrompt = (e: MarketEvidence) => `Write the market brief and media-buying plan for this niche.\n${dataBlock("evidence", {
  ...e,
  keywords: e.keywords.map((k) => cleanLine(k, 80)),
  topSellers: e.topSellers.map((s) => ({ ...s, title: cleanLine(s.title, 140), searchedFor: cleanLine(s.searchedFor, 80) })),
  autocomplete: e.autocomplete.map((k) => cleanLine(k, 80)),
  metaAds: e.metaAds.map((m) => ({ ...m, advertisers: m.advertisers.map((a) => ({ ...a, name: cleanLine(a.name, 60) })) })),
  googleCompetitors: e.googleCompetitors.map((g) => ({ ...g, advertisers: g.advertisers.map((a) => cleanLine(a, 60)) })),
})}`;
