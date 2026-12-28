/**
 * Copy an ad strategy: ONE competitor ad read in full (Meta or TikTok library page, or Bing from Microsoft's library) and the
 * page it sends people to. The breakdown is rules; the AI writes your version on top. How long an ad runs is a hint that it
 * pays for itself, never a performance claim: competitors' spend and sales are not visible. Suggest-only.
 */
import { DATA_RULES, cleanLine, dataBlock } from "./ai";
import { ANGLE_LABEL, guessAngle } from "./competitor";
import { httpsUrl } from "./copy-listing";

export type AdSource = "meta_ad" | "tiktok_ad" | "bing_ad";
export const AD_SOURCE_NAME: Record<AdSource, string> = { meta_ad: "Meta", tiktok_ad: "TikTok", bing_ad: "Bing" };

export interface AdFacts {
  platform: "meta" | "tiktok" | "bing"; advertiser: string | null; texts: string[]; headline: string | null; cta: string | null;
  landing: string | null; platforms: string[]; format: "image" | "video" | "carousel" | "text"; started: string | null; versions: number | null;
  reach: number | null; ages: { band: string; value: string }[]; gender: { women: string | null; men: string | null }; countries: string[];
  targeting: { age: string | null; gender: string | null; location: string | null; firstShown: string | null; lastShown: string | null } | null;
  url: string | null;
}
export interface LandingFacts {
  url: string | null; host: string | null; title: string; headline: string | null; subheads: string[]; prices: string[]; discounts: string[];
  delivery: string[]; bundles: string[]; guarantee: string[]; urgency: string[]; reviews: string[]; payments: string[]; excerpt: string;
}

/** Which library ad an address points at: Meta `?id=`, TikTok `ad_id=`, Bing `/ad/<id>`. */
export function adRef(raw: string): { source: AdSource; id: string; url: string } | null {
  let u: URL;
  try { u = new URL(raw); } catch { return null; }
  if (u.protocol !== "https:") return null;
  const h = u.hostname.toLowerCase();
  let id: string | null | undefined;
  if (h === "www.facebook.com" && u.pathname.startsWith("/ads/library") && /^\d{6,25}$/.test(id = u.searchParams.get("id") ?? "")) return { source: "meta_ad", id: id!, url: `https://www.facebook.com/ads/library/?id=${id}` };
  if (h === "library.tiktok.com" && /^\d{6,25}$/.test(id = u.searchParams.get("ad_id") ?? "")) return { source: "tiktok_ad", id: id!, url: `https://library.tiktok.com/ads/detail/?ad_id=${id}` };
  if (h === "adlibrary.ads.microsoft.com" && (id = u.pathname.match(/^\/ad\/(\d{4,25})/)?.[1])) return { source: "bing_ad", id, url: `https://adlibrary.ads.microsoft.com/ad/${id}` };
  return null;
}

const str = (v: unknown, max: number) => (typeof v === "string" ? v.replace(/\s+/g, " ").trim().slice(0, max) : "");
const strs = (v: unknown, n: number, max: number) => (Array.isArray(v) ? [...new Set(v.map((x) => str(x, max)).filter(Boolean))].slice(0, n) : []);
const int = (v: unknown, max = 1e10) => (typeof v === "number" && Number.isFinite(v) && v >= 0 && v <= max ? Math.round(v) : null);
const FORMATS = ["image", "video", "carousel", "text"] as const;

/** A landing address is kept only if it is a public https page (no IP addresses, no local names). */
export const publicPage = (v: unknown) => httpsUrl(v, (h) => h.includes(".") && !/^\d+\.\d+\.\d+\.\d+$/.test(h) && !/(^|\.)(localhost|local|internal|lan)$/.test(h));

/** What the scanner sent for one ad, checked and clamped. */
export function cleanAd(raw: unknown): AdFacts | null {
  const o = (raw ?? {}) as Record<string, unknown>;
  const texts = strs(o.texts, 6, 2000);
  const landing = publicPage(o.landing);
  const reach = int(o.reach);
  if (!texts.length && !landing && reach === null) return null;
  const g = (o.gender ?? {}) as Record<string, unknown>;
  const t = o.targeting && typeof o.targeting === "object" ? (o.targeting as Record<string, unknown>) : null;
  return {
    platform: o.platform === "tiktok" ? "tiktok" : o.platform === "bing" ? "bing" : "meta", advertiser: str(o.advertiser, 80) || null, texts,
    headline: str(o.headline, 150) || null, cta: str(o.cta, 40) || null, landing, platforms: strs(o.platforms, 6, 30),
    format: (FORMATS as readonly string[]).includes(String(o.format)) ? (o.format as AdFacts["format"]) : "image",
    started: str(o.started, 40) || null, versions: int(o.versions, 1e4), reach,
    ages: Array.isArray(o.ages) ? o.ages.flatMap((a) => { const r = (a ?? {}) as Record<string, unknown>; const band = str(r.band, 8); return /^(13-17|18-24|25-34|35-44|45-54|55-64|65\+)$/.test(band) ? [{ band, value: str(r.value, 20) }] : []; }).slice(0, 14) : [],
    gender: { women: str(g.women, 20) || null, men: str(g.men, 20) || null }, countries: strs(o.countries, 8, 30),
    targeting: t ? { age: str(t.age, 60) || null, gender: str(t.gender, 40) || null, location: str(t.location, 80) || null, firstShown: str(t.firstShown, 30) || null, lastShown: str(t.lastShown, 30) || null } : null,
    url: httpsUrl(o.url),
  };
}

export function cleanLanding(raw: unknown): LandingFacts | null {
  const o = (raw ?? {}) as Record<string, unknown>;
  const url = publicPage(o.url);
  if (!url) return null;
  return {
    url, host: str(o.host, 100) || new URL(url).hostname, title: str(o.title, 200), headline: str(o.headline, 200) || null, subheads: strs(o.subheads, 12, 120),
    prices: strs(o.prices, 8, 40), discounts: strs(o.discounts, 6, 120), delivery: strs(o.delivery, 6, 120), bundles: strs(o.bundles, 6, 120),
    guarantee: strs(o.guarantee, 6, 120), urgency: strs(o.urgency, 6, 120), reviews: strs(o.reviews, 4, 60), payments: strs(o.payments, 12, 30), excerpt: str(o.excerpt, 2500),
  };
}

/** Polish, English and German month names as the libraries print start dates ("19 lis 2026", "Nov 19, 2026", "19. Nov. 2026"). */
const MONTHS: [RegExp, number][] = [[/^(sty|jan)/, 0], [/^(lut|feb)/, 1], [/^(mar|mär)/, 2], [/^(kwi|apr)/, 3], [/^(maj|may|mai)/, 4], [/^(cze|jun)/, 5], [/^(lip|jul)/, 6], [/^(sie|aug)/, 7], [/^(wrz|sep)/, 8], [/^(paź|paz|oct|okt)/, 9], [/^(lis|nov)/, 10], [/^(gru|dec|dez)/, 11]];
export function parseLibraryDate(s: string | null): string | null {
  if (!s) return null;
  if (/^\d{4}-\d{2}-\d{2}/.test(s)) return s.slice(0, 10);
  const t = s.toLowerCase().replace(/[.,]/g, " ");
  const year = t.match(/\b(20\d{2})\b/)?.[1];
  const day = t.replace(/\b20\d{2}\b/, "").match(/\b(\d{1,2})\b/)?.[1];
  const word = t.match(/\p{L}{3,}/gu)?.find((w) => MONTHS.some(([re]) => re.test(w)));
  const month = word ? MONTHS.find(([re]) => re.test(word))![1] : null;
  if (!year || !day || month === null) return null;
  return `${year}-${String(month + 1).padStart(2, "0")}-${day.padStart(2, "0")}`;
}

export interface AdBreakdown {
  hook: string | null; angle: string; angleLabel: string; offers: string[]; cta: string | null; format: string;
  runDays: number | null; signal: string; audience: string | null; landingMatch: string[];
}

/**
 * The ad in plain parts: the first line (hook), the angle, what the offer is (from the ad and its landing page), how long it
 * runs and what that suggests, and who it reached (EU numbers).
 */
export function adBreakdown(ad: AdFacts, landing: LandingFacts | null, today = new Date().toISOString().slice(0, 10)): AdBreakdown {
  const all = [...ad.texts, ad.headline ?? ""].join(" ");
  const hook = ad.texts[0] ? (ad.texts[0].split(/(?<=[.!?…])\s|\n/)[0] ?? ad.texts[0]).slice(0, 160) : ad.headline;
  const angle = guessAngle(`${all} ${landing ? [...landing.discounts, ...landing.delivery, ...landing.bundles, ...landing.urgency].join(" ") : ""}`);
  const offers: string[] = [];
  if (landing?.discounts.length || /-\s?\d+ ?%|rabat|promocj|zniżk|rabatt|% off/i.test(all)) offers.push("discount");
  if (landing?.delivery.length || /darmow\w* (dostaw|wysy)|bezpłatn\w* dostaw|kostenlos\w* (versand|liefer)|free (shipping|delivery)/i.test(all)) offers.push("free or fast delivery");
  if (landing?.bundles.length || /zestaw|\d ?\+ ?\d|kup \d|bundle|im set/i.test(all)) offers.push("bundle or set");
  if (landing?.guarantee.length || /gwarancj|zwrot|garantie|rückgabe|guarantee|returns?/i.test(all)) offers.push("guarantee or easy returns");
  if (landing?.urgency.length || /tylko dziś|ostatnie|limitowan|nur heute|nur noch|only today|ends/i.test(all)) offers.push("urgency");
  const start = parseLibraryDate(ad.started) ?? parseLibraryDate(ad.targeting?.firstShown ?? null);
  const end = parseLibraryDate(ad.targeting?.lastShown ?? null) ?? today;
  const runDays = start ? Math.max(0, Math.round((Date.parse(end) - Date.parse(start)) / 86_400_000)) : null;
  const signal = runDays === null ? "Run time not shown."
    : runDays >= 60 ? `Running ${runDays} days: advertisers rarely keep paying for an ad that does not sell, so this one probably pays for itself.`
    : runDays >= 21 ? `Running ${runDays} days: past the usual test period, a sign it works.`
    : `Running ${runDays} days: still new, possibly a test.`;
  const topAge = [...ad.ages].sort((a, b) => parseFloat(b.value) - parseFloat(a.value))[0];
  const gender = ad.gender.women && ad.gender.men ? (parseFloat(ad.gender.women) > parseFloat(ad.gender.men) ? `mostly women (${ad.gender.women})` : `mostly men (${ad.gender.men})`) : null;
  const audience = [topAge ? `most seen by ${topAge.band}` : ad.targeting?.age ? `ages ${ad.targeting.age}` : null, gender ?? ad.targeting?.gender ?? null, ad.countries.length ? ad.countries.slice(0, 3).join(", ") : ad.targeting?.location ?? null, ad.reach ? `reach ${ad.reach.toLocaleString("en")}` : null].filter(Boolean).join(" · ") || null;
  // What the ad promises that the page should keep: a price, a discount, delivery.
  const landingMatch: string[] = [];
  if (landing) {
    const adPrice = all.match(/\d[\d\s]*[,.]\d{2}\s?(?:zł|€)/)?.[0]?.replace(/\s/g, "");
    if (adPrice) landingMatch.push(landing.prices.some((p) => p.replace(/\s/g, "") === adPrice) ? `The page shows the ad's price ${adPrice}.` : `The ad says ${adPrice}; the page shows ${landing.prices[0] ?? "no clear price"}.`);
    if (offers.includes("free or fast delivery")) landingMatch.push(landing.delivery.length ? `Delivery promise repeated: "${landing.delivery[0]}".` : "The ad promises delivery terms the page does not repeat.");
    if (landing.reviews.length) landingMatch.push(`Reviews shown on the page: ${landing.reviews[0]}.`);
  }
  return { hook, angle, angleLabel: ANGLE_LABEL[angle] ?? "Other", offers, cta: ad.cta, format: ad.format, runDays, signal, audience, landingMatch };
}

// ---------------- AI: your version ----------------

export interface AdAdvice { strategy: string; primaryTexts: string[]; headlines: string[]; cta: string; audience: string; landingPage: string[] }

export const AD_ADVICE_SYSTEM = `You help a small Polish e-commerce seller (own WooCommerce shops plus Allegro) write ads by learning from ONE competitor ad that has been running for a while.
You get the competitor ad (texts, headline, button, format, run time, EU reach, ages, gender, countries), the page it links to, the app's breakdown, and the seller's own product.
Write short and practical. Explanations in plain English; every text meant for buyers in Polish:
- strategy: 2-4 sentences on what the competitor does: who it talks to, what it promises, what the offer is, where it sends people.
- primaryTexts: 3 ad texts in Polish for the SELLER's product using the same strategy (hook first line, benefit, offer, call to action). Max 300 characters each.
- headlines: 3 headlines in Polish, max 40 characters each.
- cta: the button to use (e.g. "Kup teraz", "Dowiedz się więcej").
- audience: who to target (age, gender, interests, country), based on who the competitor ad reached.
- landingPage: 3-5 things the seller's product page must show so it keeps the ad's promise.
Only promise what the seller's product data supports (price, delivery, guarantee). Never use the competitor's name, brand or exact wording.
${DATA_RULES}`;

const S = { type: "string" as const };
const LIST = { type: "array" as const, items: S };
export const AD_ADVICE_SCHEMA = {
  type: "object",
  properties: { strategy: S, primaryTexts: LIST, headlines: LIST, cta: S, audience: S, landingPage: LIST },
  required: ["strategy", "primaryTexts", "headlines", "cta", "audience", "landingPage"],
} as const;

export function buildAdAdvicePrompt(ad: AdFacts, landing: LandingFacts | null, b: AdBreakdown, product: { title: string; price: number | null; description: string; delivery: string | null; url: string | null }, keyword: string): string {
  return `${dataBlock("keyword", keyword)}\n${dataBlock("competitor_ad", ad)}\n${dataBlock("landing_page", landing ? { ...landing, excerpt: landing.excerpt.slice(0, 1500) } : null)}\n${dataBlock("breakdown", b)}\n${dataBlock("seller_product", { ...product, description: product.description.slice(0, 1500) })}\nWrite the seller's version.`;
}

const list = (v: unknown, n: number, max: number) => (Array.isArray(v) ? v.map((s) => cleanLine(s, max)).filter(Boolean).slice(0, n) : []);
export function parseAdAdvice(raw: unknown): AdAdvice | null {
  const o = (raw ?? {}) as Record<string, unknown>;
  const strategy = cleanLine(o.strategy, 800);
  const primaryTexts = list(o.primaryTexts, 3, 400);
  if (!strategy || !primaryTexts.length) return null;
  return { strategy, primaryTexts, headlines: list(o.headlines, 3, 60), cta: cleanLine(o.cta, 40), audience: cleanLine(o.audience, 400), landingPage: list(o.landingPage, 5, 250) };
}
