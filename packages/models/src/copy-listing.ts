/**
 * Copy a best seller: one competitor listing read in full by the scanner, set against one of your own listings (Allegro offer
 * or shop product). The comparison is plain counting; the AI only writes the suggestions on top of it. Suggest-only: nothing
 * here edits a listing.
 */
import { DATA_RULES, cleanLine, dataBlock } from "./ai";

/** A listing as a buyer sees it. Same shape as the connectors' ListingDetail, so your own listings fit in directly. */
export interface ListingFacts {
  title: string; price: number | null; currency: string | null; images: string[];
  description: string; headings: string[]; bullets: string[]; params: { name: string; value: string }[];
  url: string | null; delivery: string | null; rating: number | null; reviews: number | null; sold: number | null;
  badges?: string[]; variants?: string[]; seller?: string | null;
}

export type ListingSource = "allegro" | "amazon" | "aliexpress" | "ceneo";
export const LISTING_SOURCE_NAME: Record<ListingSource, string> = { allegro: "Allegro", amazon: "Amazon", aliexpress: "AliExpress", ceneo: "Ceneo" };
/** Allegro cuts offer titles at 75 characters. */
export const ALLEGRO_TITLE_MAX = 75;

/** Which shop and which item a listing address points at, or null for anything else (only https, only these shops). */
export function listingRef(raw: string): { source: ListingSource; id: string; url: string } | null {
  let u: URL;
  try { u = new URL(raw); } catch { return null; }
  if (u.protocol !== "https:") return null;
  const h = u.hostname.toLowerCase();
  let m: RegExpMatchArray | null;
  if (/(^|\.)allegro\.pl$/.test(h) && (m = u.pathname.match(/\/oferta\/(?:[^/]*-)?(\d{8,12})\/?$/))) return { source: "allegro", id: m[1]!, url: `https://allegro.pl/oferta/${m[1]}` };
  if (/(^|\.)amazon\.(pl|de)$/.test(h) && (m = u.pathname.match(/\/(?:dp|gp\/product)\/([A-Z0-9]{10})(?:[/?]|$)/i))) return { source: "amazon", id: m[1]!.toUpperCase(), url: `https://${h.startsWith("www.") ? h : `www.${h}`}/dp/${m[1]!.toUpperCase()}` };
  if (/(^|\.)aliexpress\.com$/.test(h) && (m = u.pathname.match(/\/item\/(\d{6,20})\.html/))) return { source: "aliexpress", id: m[1]!, url: `https://${h}/item/${m[1]}.html` };
  if (/(^|\.)ceneo\.pl$/.test(h) && (m = u.pathname.match(/^\/(\d{5,12})\/?$/))) return { source: "ceneo", id: m[1]!, url: `https://www.ceneo.pl/${m[1]}` };
  return null;
}

const str = (v: unknown, max: number) => (typeof v === "string" ? v.replace(/\s+/g, " ").trim().slice(0, max) : "");
const longText = (v: unknown, max: number) => (typeof v === "string" ? v.replace(/[ \t]+/g, " ").replace(/\n\s*\n+/g, "\n").trim().slice(0, max) : "");
const strs = (v: unknown, n: number, max: number) => (Array.isArray(v) ? v.map((x) => str(x, max)).filter(Boolean).slice(0, n) : []);
const pos = (v: unknown, max = 1e9) => (typeof v === "number" && Number.isFinite(v) && v > 0 && v <= max ? Math.round(v * 100) / 100 : null);
/** Only https addresses; `hostOk` limits them further (photos to the shops' image hosts). */
export const httpsUrl = (v: unknown, hostOk: (host: string) => boolean = () => true): string | null => {
  if (typeof v !== "string" || v.length > 800) return null;
  try { const u = new URL(v); return u.protocol === "https:" && hostOk(u.hostname) ? u.toString() : null; } catch { return null; }
};
/**
 * One key per photo, whatever size the shop serves it in: Amazon sends the same picture as
 * ._AC_SX466_, ._AC_SL1500_ …; AliExpress adds _640x640.jpg_.webp; Allegro changes /s512/ to /original/.
 */
export function photoKey(url: string): string {
  try {
    const u = new URL(url);
    const amz = u.pathname.match(/\/images\/I\/([^./]+)/);
    if (amz) return `amazon:${amz[1]}`;
    if (/allegroimg\.com$/.test(u.hostname)) return `allegro:${u.pathname.split("/").filter(Boolean).pop() ?? u.pathname}`;
    if (/alicdn\.com$|aliexpress-media\.com$/.test(u.hostname)) return `ali:${u.pathname.replace(/(\.(jpe?g|png|webp))(_.*)?$/i, "$1").replace(/_\d+x\d+[^/]*$/, "")}`;
    return `${u.hostname}${u.pathname}`;
  } catch { return url; }
}

/** Full-size address for a photo where the shop lets us ask for it (Amazon: drop the size code). */
function fullPhoto(url: string): string {
  return url.replace(/(\/images\/I\/[^./]+)\.[^/]*?(\.(jpe?g|png|webp))$/i, "$1$2");
}

/** Each photo once, in gallery order, at the largest size we can ask for. */
export function uniquePhotos(urls: string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const u of urls) { const k = photoKey(u); if (seen.has(k)) continue; seen.add(k); out.push(fullPhoto(u)); }
  return out;
}

const IMAGE_HOSTS = /(^|\.)(allegroimg\.com|allegrostatic\.com|media-amazon\.com|ssl-images-amazon\.com|images-amazon\.com|alicdn\.com|aliexpress-media\.com|ceneostatic\.pl|ceneo\.pl)$/;

/** What the scanner sent for a listing, checked and clamped (the ingest endpoint is open to anyone holding a token). */
export function cleanListing(raw: unknown): ListingFacts | null {
  const o = (raw ?? {}) as Record<string, unknown>;
  const title = str(o.title, 300);
  if (!title) return null;
  const params = Array.isArray(o.params) ? o.params.flatMap((p) => { const r = (p ?? {}) as Record<string, unknown>; const name = str(r.name, 60); const value = str(r.value, 160); return name && value ? [{ name, value }] : []; }).slice(0, 60) : [];
  return {
    title, price: pos(o.price, 1e7), currency: /^[A-Z]{3}$/.test(String(o.currency)) ? String(o.currency) : null,
    images: uniquePhotos((Array.isArray(o.images) ? o.images : []).map((x) => httpsUrl(x, (h) => IMAGE_HOSTS.test(h))).filter((x): x is string => !!x)).slice(0, 20),
    description: longText(o.description, 8000), headings: strs(o.headings, 30, 120), bullets: strs(o.bullets, 40, 400), params,
    url: httpsUrl(o.url), delivery: str(o.delivery, 80) || null, rating: pos(o.rating, 5), reviews: pos(o.reviews, 1e8), sold: pos(o.sold, 1e9),
    badges: strs(o.badges, 10, 40), variants: strs(o.variants, 20, 60), seller: str(o.seller, 80) || null,
  };
}

const fold = (s: string) => s.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/ł/g, "l");
/** Does the text contain the phrase (every word of it, as the start of a word, so "wentylator" matches "wentylatory")? */
export function hasPhrase(text: string, phrase: string): boolean {
  const t = ` ${fold(text).replace(/[^\p{L}\p{N}]+/gu, " ")} `;
  const words = fold(phrase).split(/[^\p{L}\p{N}]+/u).filter((w) => w.length >= 2);
  return words.length > 0 && words.every((w) => t.includes(` ${w.length > 5 ? w.slice(0, w.length - 1) : w}`));
}

export interface ListingCompareRow { id: string; label: string; theirs: string; yours: string; /** Who is ahead on this point; "same" when equal or not comparable. */ lead: "theirs" | "yours" | "same"; tip: string | null }
export interface ListingComparison {
  rows: ListingCompareRow[];
  /** Search phrases the best seller's title has and yours lacks. */ missingWords: string[];
  /** Parameters they fill and you leave out. */ missingParams: string[];
  /** 0-100: how many points you match or beat. */ score: number;
}

const n = (v: number | null, suffix = "") => (v === null ? "—" : `${Number.isInteger(v) ? v : v.toFixed(2)}${suffix}`);
const ahead = (a: number, b: number, higherIsBetter = true, slack = 0): ListingCompareRow["lead"] => (Math.abs(a - b) <= slack ? "same" : (a > b) === higherIsBetter ? "theirs" : "yours");

/**
 * Point by point: title (length, search words), photos, description (length, headings, bullet points), parameters, price,
 * delivery, reviews. `words` are the phrases people search in this market (the keyword, autocomplete suggestions).
 */
export function compareListings(theirs: ListingFacts, yours: ListingFacts, words: string[], o: { titleMax?: number } = {}): ListingComparison {
  const rows: ListingCompareRow[] = [];
  const titleMax = o.titleMax ?? ALLEGRO_TITLE_MAX;
  const phrases = [...new Set(words.map((w) => w.trim().toLowerCase()).filter((w) => w.length >= 3))].slice(0, 30);
  const inTheirs = phrases.filter((p) => hasPhrase(theirs.title, p));
  const inYours = phrases.filter((p) => hasPhrase(yours.title, p));
  const missingWords = inTheirs.filter((p) => !inYours.includes(p));
  rows.push({ id: "title_len", label: "Title length", theirs: `${theirs.title.length} chars`, yours: `${yours.title.length} chars`, lead: ahead(Math.min(theirs.title.length, titleMax), Math.min(yours.title.length, titleMax), true, 5),
    tip: yours.title.length < titleMax - 15 ? `Your title leaves ${titleMax - yours.title.length} of ${titleMax} characters unused: room for more search words.` : null });
  rows.push({ id: "title_words", label: "Search words in the title", theirs: `${inTheirs.length} of ${phrases.length}`, yours: `${inYours.length} of ${phrases.length}`, lead: ahead(inTheirs.length, inYours.length),
    tip: missingWords.length ? `Their title has ${missingWords.slice(0, 4).map((w) => `"${w}"`).join(", ")}; yours does not.` : null });
  rows.push({ id: "photos", label: "Photos", theirs: String(theirs.images.length), yours: String(yours.images.length), lead: ahead(theirs.images.length, yours.images.length),
    tip: theirs.images.length > yours.images.length ? `They show ${theirs.images.length - yours.images.length} more photos.` : null });
  rows.push({ id: "desc_len", label: "Description length", theirs: `${theirs.description.length} chars`, yours: `${yours.description.length} chars`, lead: ahead(theirs.description.length, yours.description.length, true, 200),
    tip: theirs.description.length > yours.description.length * 1.5 + 200 ? "Their description says a lot more: buyers find their questions answered there." : null });
  rows.push({ id: "desc_structure", label: "Headings and bullet points", theirs: `${theirs.headings.length} headings · ${theirs.bullets.length} bullets`, yours: `${yours.headings.length} headings · ${yours.bullets.length} bullets`,
    lead: ahead(theirs.headings.length + theirs.bullets.length, yours.headings.length + yours.bullets.length, true, 1),
    tip: theirs.bullets.length > yours.bullets.length ? "They break the description into short points that are quick to scan." : null });
  const yourParams = new Set(yours.params.map((p) => fold(p.name)));
  const missingParams = theirs.params.map((p) => p.name).filter((nm) => !yourParams.has(fold(nm))).slice(0, 20);
  rows.push({ id: "params", label: "Parameters filled", theirs: String(theirs.params.length), yours: String(yours.params.length), lead: ahead(theirs.params.length, yours.params.length, true, 1),
    tip: missingParams.length ? `They fill ${missingParams.slice(0, 5).join(", ")}${missingParams.length > 5 ? "…" : ""}: filters on Allegro use these.` : null });
  if (theirs.price !== null && yours.price !== null) {
    const gap = Math.round(((yours.price - theirs.price) / theirs.price) * 100);
    rows.push({ id: "price", label: "Price", theirs: n(theirs.price), yours: n(yours.price), lead: Math.abs(gap) <= 3 ? "same" : gap > 0 ? "theirs" : "yours",
      tip: gap > 10 ? `You are ${gap}% dearer: show what the extra money buys, or check the price.` : gap < -10 ? `You are ${-gap}% cheaper: say it in the title or the first photo.` : null });
  }
  const freeTheirs = /darmow|bezpłatn|kostenlos|free|smart/i.test(theirs.delivery ?? "") || (theirs.badges ?? []).some((b) => /smart|prime/i.test(b));
  const freeYours = /darmow|bezpłatn|kostenlos|free|smart/i.test(yours.delivery ?? "") || (yours.badges ?? []).some((b) => /smart|prime/i.test(b));
  rows.push({ id: "delivery", label: "Delivery", theirs: theirs.delivery ?? (freeTheirs ? "free" : "—"), yours: yours.delivery ?? (freeYours ? "free" : "—"), lead: freeTheirs === freeYours ? "same" : freeTheirs ? "theirs" : "yours",
    tip: freeTheirs && !freeYours ? "They offer free or Smart delivery; you do not show it." : null });
  if (theirs.reviews !== null || yours.reviews !== null) rows.push({ id: "reviews", label: "Reviews", theirs: `${n(theirs.reviews)}${theirs.rating ? ` · ${theirs.rating}/5` : ""}`, yours: `${n(yours.reviews)}${yours.rating ? ` · ${yours.rating}/5` : ""}`,
    lead: ahead(theirs.reviews ?? 0, yours.reviews ?? 0), tip: (theirs.reviews ?? 0) > (yours.reviews ?? 0) * 3 + 10 ? "Their reviews do much of the selling: ask your buyers for a review after delivery." : null });
  const score = rows.length ? Math.round((rows.filter((r) => r.lead !== "theirs").length / rows.length) * 100) : 0;
  return { rows, missingWords, missingParams, score };
}

// ---------------- Their product page on its own (before any comparison) ----------------

export interface ListingFactRow { id: string; label: string; value: string; note: string | null }
export interface ListingReading { rows: ListingFactRow[]; wordsIn: string[]; wordsOut: string[] }

/** What their page has, counted from the page itself: the first look before you compare it with yours. */
export function readListingFacts(l: ListingFacts, words: string[], o: { titleMax?: number } = {}): ListingReading {
  const titleMax = o.titleMax ?? ALLEGRO_TITLE_MAX;
  const phrases = [...new Set(words.map((w) => w.trim().toLowerCase()).filter((w) => w.length >= 3))].slice(0, 30);
  const wordsIn = phrases.filter((p) => hasPhrase(l.title, p));
  const wordsOut = phrases.filter((p) => !wordsIn.includes(p));
  const free = /darmow|bezpłatn|kostenlos|free|smart/i.test(l.delivery ?? "") || (l.badges ?? []).some((b) => /smart|prime/i.test(b));
  const rows: ListingFactRow[] = [
    { id: "title", label: "Title", value: `${l.title.length} chars`, note: l.title.length >= titleMax - 5 ? "Uses almost the whole title: every character works for search." : null },
    { id: "words", label: "Search words in the title", value: `${wordsIn.length} of ${phrases.length}`, note: wordsIn.length ? `Has ${wordsIn.slice(0, 4).map((w) => `"${w}"`).join(", ")}.` : null },
    { id: "photos", label: "Photos", value: String(l.images.length), note: l.images.length >= 8 ? "A full gallery: buyers see the product from every side." : l.images.length <= 3 ? "Few photos: an easy place to beat them." : null },
    { id: "desc", label: "Description", value: `${l.description.length} chars · ${l.headings.length} headings · ${l.bullets.length} bullets`, note: l.bullets.length >= 5 ? "Short points that are quick to scan." : l.description.length < 400 ? "A thin description: room to answer buyers' questions better." : null },
    { id: "params", label: "Parameters filled", value: String(l.params.length), note: l.params.length >= 10 ? "Shows up in many Allegro filters." : null },
    { id: "price", label: "Price", value: n(l.price), note: null },
    { id: "delivery", label: "Delivery", value: l.delivery ?? (free ? "free" : "—"), note: free ? "Free or Smart delivery." : null },
  ];
  if (l.reviews !== null) rows.push({ id: "reviews", label: "Reviews", value: `${n(l.reviews)}${l.rating ? ` · ${l.rating}/5` : ""}`, note: (l.reviews ?? 0) >= 100 ? "Social proof does much of the selling." : null });
  if (l.sold !== null) rows.push({ id: "sold", label: "Sold", value: n(l.sold), note: null });
  if ((l.badges ?? []).length) rows.push({ id: "badges", label: "Badges", value: (l.badges ?? []).join(", "), note: null });
  return { rows, wordsIn, wordsOut };
}

export interface ListingAnalysis { whyItSells: string[]; weakSpots: string[]; buyerAngle: string; keyWords: string[] }

export const LISTING_ANALYSIS_SYSTEM = `You look at ONE best-selling product listing for a small e-commerce seller (own WooCommerce shops plus Allegro), before they decide whether to sell the same product and how.
You get the listing (title, price, delivery, photos count, parameters, description, bullet points, reviews, sold) and the app's counted facts.
Write short and practical, in plain English (search words stay in the listing's language):
- whyItSells: 3-5 reasons this listing converts, each tied to something visible in its data (no guessing about sales you were not given).
- weakSpots: 2-4 places a new seller could beat it (missing photos, thin description, unanswered questions, price, delivery).
- buyerAngle: one sentence: who buys this and what they care about most, judged from the listing.
- keyWords: 5-10 search words and phrases the listing ranks on, from its title and parameters.
Never invent numbers.
${DATA_RULES}`;

export const LISTING_ANALYSIS_SCHEMA = {
  type: "object",
  properties: { whyItSells: { type: "array", items: { type: "string" } }, weakSpots: { type: "array", items: { type: "string" } }, buyerAngle: { type: "string" }, keyWords: { type: "array", items: { type: "string" } } },
  required: ["whyItSells", "weakSpots", "buyerAngle", "keyWords"],
} as const;

export function buildListingAnalysisPrompt(l: ListingFacts, facts: ListingReading, keyword: string): string {
  return `${dataBlock("keyword", keyword)}\n${dataBlock("listing", { ...l, description: l.description.slice(0, 2500), images: l.images.length, bullets: l.bullets.slice(0, 15), params: l.params.slice(0, 30) })}\n${dataBlock("counted_facts", facts.rows)}\nAnalyse it.`;
}

export function parseListingAnalysis(raw: unknown): ListingAnalysis | null {
  const o = (raw ?? {}) as Record<string, unknown>;
  const ls = (v: unknown, k: number, max: number) => (Array.isArray(v) ? v.map((x) => cleanLine(x, max)).filter(Boolean).slice(0, k) : []);
  const why = ls(o.whyItSells, 5, 300);
  if (!why.length) return null;
  return { whyItSells: why, weakSpots: ls(o.weakSpots, 4, 300), buyerAngle: cleanLine(o.buyerAngle, 300), keyWords: ls(o.keyWords, 10, 60) };
}

// ---------------- AI: what to copy ----------------

export interface ListingAdvice { whyTheySell: string[]; titles: string[]; descriptionOutline: string[]; paramsToFill: string[]; photos: string[]; priceDelivery: string }

export const LISTING_ADVICE_SYSTEM = `You help a small Polish e-commerce seller (own WooCommerce shops plus Allegro) improve ONE of their listings by learning from ONE best-selling competitor listing.
You get both listings (title, price, delivery, photos count, parameters, description, bullet points) and the app's point-by-point comparison.
Write short and practical. Explanations in plain English; every text meant for buyers (titles, description lines) in Polish:
- whyTheySell: 3-5 reasons the competitor's listing converts, each tied to something visible in its data (no guessing about their sales).
- titles: 3 new titles for the SELLER's product in Polish, each at most 75 characters, with the search words the comparison shows are missing. Never use the competitor's brand or claims the seller's data does not support.
- descriptionOutline: 5-8 lines in Polish: the sections and bullet points the seller's description should have, in order.
- paramsToFill: the parameters to add, as "name: what to put" when the seller's data shows the value, else just the name.
- photos: 3-6 photo ideas the competitor uses and the seller lacks.
- priceDelivery: one or two sentences on price and delivery, using the numbers given.
Do not copy the competitor's text word for word: write the seller's own version.
${DATA_RULES}`;

const S = { type: "string" as const };
const LIST = { type: "array" as const, items: S };
/** Strings only and no maxItems: Vertex refuses larger state spaces. */
export const LISTING_ADVICE_SCHEMA = {
  type: "object",
  properties: { whyTheySell: LIST, titles: LIST, descriptionOutline: LIST, paramsToFill: LIST, photos: LIST, priceDelivery: S },
  required: ["whyTheySell", "titles", "descriptionOutline", "paramsToFill", "photos", "priceDelivery"],
} as const;

const brief = (l: ListingFacts) => ({ ...l, description: l.description.slice(0, 2500), images: l.images.length, bullets: l.bullets.slice(0, 15), params: l.params.slice(0, 30) });
export function buildListingAdvicePrompt(theirs: ListingFacts, yours: ListingFacts, cmp: ListingComparison, keyword: string): string {
  return `${dataBlock("keyword", keyword)}\n${dataBlock("best_seller", brief(theirs))}\n${dataBlock("seller_listing", brief(yours))}\n${dataBlock("comparison", cmp)}\nWrite the advice.`;
}

const list = (v: unknown, n: number, max: number) => (Array.isArray(v) ? v.map((s) => cleanLine(s, max)).filter(Boolean).slice(0, n) : []);
export function parseListingAdvice(raw: unknown): ListingAdvice | null {
  const o = (raw ?? {}) as Record<string, unknown>;
  // Titles longer than Allegro allows are cut at the last whole word.
  const titles = list(o.titles, 3, 200).map((t) => (t.length <= ALLEGRO_TITLE_MAX ? t : t.slice(0, ALLEGRO_TITLE_MAX + 1).replace(/\s+\S*$/, "")));
  const why = list(o.whyTheySell, 5, 300);
  if (!titles.length || !why.length) return null;
  return { whyTheySell: why, titles, descriptionOutline: list(o.descriptionOutline, 8, 300), paramsToFill: list(o.paramsToFill, 20, 160), photos: list(o.photos, 6, 200), priceDelivery: cleanLine(o.priceDelivery, 400) };
}
