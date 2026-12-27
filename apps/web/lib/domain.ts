/** Website helpers shared by the research search, the scanner actions and the competitor view. Pure: safe anywhere. */

/** "https://www.Lampy.pl/sklep" -> "lampy.pl"; anything that is not a plain domain -> null. */
export function asDomain(s: string): string | null {
  const d = s.trim().toLowerCase().replace(/^https?:\/\//, "").replace(/^www\./, "").split(/[/?#]/)[0] ?? "";
  return /^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(d) && d.length <= 60 ? d : null;
}

/** True when what was typed is a website rather than a product keyword: one word with a dot and a known-looking ending. */
export const looksLikeWebsite = (s: string) => !/\s/.test(s.trim()) && /\.[a-z]{2,}(\/|$)/i.test(s.trim()) && asDomain(s) !== null;

const SECOND_LEVEL = new Set(["com", "co", "net", "org", "edu", "gov", "biz", "info"]);
/** The brand inside a domain: "lampy.pl" -> "lampy", "sklep.rofhaus.com.pl" -> "rofhaus". TikTok searches advertisers by name. */
export function brandOf(domain: string): string {
  const l = domain.split(".");
  const i = l.length >= 3 && SECOND_LEVEL.has(l[l.length - 2]!) ? l.length - 3 : l.length - 2;
  return l[Math.max(0, i)] ?? domain;
}

/** The ad libraries a website is looked up on, with the term each one is searched by. */
export const WEBSITE_LIBRARIES = ["google_ads", "meta_ads", "tiktok_ads", "bing_ads"] as const;
export type WebsiteLibrary = (typeof WEBSITE_LIBRARIES)[number];
export const termFor = (lib: WebsiteLibrary, domain: string) => (lib === "tiktok_ads" ? brandOf(domain) : domain);

/** The sources a niche keyword is kept fresh on, and when a reading counts as old. Amazon is left out: it hides sales. */
export const NICHE_SOURCES = ["allegro", "aliexpress", "ceneo", "meta_ads", "google_search", "bing_ads", "forums"] as const;
export const STALE_DAYS = 14;
export const SOURCE_SHORT: Record<string, string> = { allegro: "Allegro", aliexpress: "AliExpress", amazon: "Amazon", meta_ads: "Meta", tiktok_ads: "TikTok", bing_ads: "Bing", google_search: "Google", google_ads: "Google ads", ceneo: "Ceneo", forums: "Forums" };
