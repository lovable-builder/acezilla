/**
 * Market research in Polish: a keyword typed in English (or another language) is turned into the words Polish shoppers
 * actually type on Google and Allegro, so the demand and the scans are read for Poland.
 */
import { DATA_RULES, cleanLine } from "./ai";

const POLISH_LETTERS = /[ąćęłńóśźż]/i;
/** Polish letters settle it without asking the AI. */
export const surelyPolish = (s: string) => POLISH_LETTERS.test(s);

export interface PolishKeywords { language: "pl" | "other"; polish: string; alternatives: string[] }

export const POLISH_KW_SYSTEM = `You help a small Polish e-commerce seller research products for the Polish market.
You get a product search keyword. Decide if it is already Polish. If it is not Polish, give the Polish search phrase that Polish shoppers most often type on Google and Allegro for the same product (not a word-for-word translation: the common shopping term, lower case, with Polish letters), plus up to 4 other common Polish phrases for it (synonyms, the plural or singular people use, a close variant). If it is Polish, return it unchanged as polish and an empty list.
language: "pl" if the keyword is already Polish, otherwise "other". ${DATA_RULES}`;

const S = { type: "string" as const };
export const POLISH_KW_SCHEMA = {
  type: "object",
  properties: { language: S, polish: S, alternatives: { type: "array", items: S } },
  required: ["language", "polish", "alternatives"],
} as const;

export function parsePolishKeywords(raw: unknown): PolishKeywords | null {
  const o = (raw ?? {}) as Record<string, unknown>;
  const polish = cleanLine(o.polish, 80).toLowerCase();
  if (!polish) return null;
  const alternatives = (Array.isArray(o.alternatives) ? o.alternatives : [])
    .map((a) => cleanLine(a, 80).toLowerCase())
    .filter((a) => a && a !== polish);
  return { language: String(o.language).toLowerCase() === "pl" ? "pl" : "other", polish, alternatives: [...new Set(alternatives)].slice(0, 4) };
}

/* ---------- a shop's niches carried into another market (Poland → Germany) ---------- */

export interface NicheKeywords { slug: string; keywords: string[] }

/** Written for Germany; localizePrompt is not needed. The niche names stay in English, only the search words change. */
export const nicheKeywordsSystem = (adjective: string, mainShop: string) => `You help a small e-commerce seller open a new market.
You get the seller's product niches with the Polish search keywords they track. For each niche give up to 6 keywords that ${adjective} shoppers most often type on Google and ${mainShop} for the same products (the common shopping terms in ${adjective}, lower case, not word-for-word translations). Keep English keywords that ${adjective} shoppers also use. Return every slug you were given. ${DATA_RULES}`;

export const NICHE_KW_SCHEMA = {
  type: "object",
  properties: { niches: { type: "array", items: { type: "object", properties: { slug: S, keywords: { type: "array", items: S } }, required: ["slug", "keywords"] } } },
  required: ["niches"],
} as const;

export function parseNicheKeywords(raw: unknown, slugs: string[]): NicheKeywords[] | null {
  const list = Array.isArray((raw as { niches?: unknown } | null)?.niches) ? (raw as { niches: unknown[] }).niches : null;
  if (!list) return null;
  const out: NicheKeywords[] = [];
  for (const n of list) {
    const o = (n ?? {}) as Record<string, unknown>;
    const slug = String(o.slug ?? "");
    if (!slugs.includes(slug) || out.some((x) => x.slug === slug)) continue;
    const keywords = [...new Set((Array.isArray(o.keywords) ? o.keywords : []).map((k) => cleanLine(k, 60).toLowerCase()).filter((k) => k.length >= 2))].slice(0, 6);
    if (keywords.length) out.push({ slug, keywords });
  }
  return out.length ? out : null;
}
