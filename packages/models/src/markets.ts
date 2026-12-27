/**
 * The markets acezilla researches. A workspace's `country` picks one; every place that used to say "Poland" reads it from here
 * (Google region and language, which shops the scanner reads, forums, weather cities, ad-library region, AI prompts).
 * Only EU markets: outside the EU the ad libraries do not publish commercial ads, and competitor ads are the core of acezilla.
 */
export type MarketCode = "PL" | "DE";

export interface Market {
  code: MarketCode;
  flag: string;
  name: string;
  /** "Polish", "German": used in copy and AI prompts. */
  adjective: string;
  people: string;
  currency: string;
  /** Google / YouTube language code. */
  lang: string;
  locale: string;
  timeZone: string;
  /** The shop sites the browser scanner reads in this market (scan_request.marketplace values). */
  shops: readonly string[];
  /** Shops ticked by default in Market research (Poland leaves Amazon.pl out: it blocks the scanner). */
  defaultShops: readonly string[];
  /** The market's main marketplace, named in prompts and copy. */
  mainShop: string;
  amazonHost: string;
  googleHost: string;
  /** Forum sites searched for buyer talk (through Google, in the scanner). */
  forums: readonly string[];
  /** Biggest cities [lat, lon]: the weather is their average. */
  cities: readonly (readonly [number, number])[];
  /** Words people type after a product name when they doubt or complain about it. */
  complaintTails: readonly string[];
  /** Short continuations added to a keyword to widen Google autocomplete. */
  suggestTails: readonly string[];
  /** Letters that only this language uses: a keyword containing one is surely in the market's language. */
  letters: RegExp;
}

export const MARKETS: Record<MarketCode, Market> = {
  PL: {
    code: "PL", flag: "🇵🇱", name: "Poland", adjective: "Polish", people: "Poles", currency: "PLN", lang: "pl", locale: "pl-PL", timeZone: "Europe/Warsaw",
    shops: ["allegro", "amazon", "aliexpress", "ceneo"], defaultShops: ["allegro", "aliexpress", "ceneo"], mainShop: "Allegro", amazonHost: "www.amazon.pl", googleHost: "www.google.pl",
    forums: ["elektroda.pl", "wykop.pl", "reddit.com"],
    cities: [[52.23, 21.01], [50.06, 19.94], [51.11, 17.03], [52.41, 16.93], [54.35, 18.65], [51.76, 19.46]],
    complaintTails: ["opinie", "problem", "nie działa", "wady", "głośny", "awaria", "czy warto", "zwrot"],
    suggestTails: ["", " ", " do", " z", " na", " led", " cena"],
    letters: /[ąćęłńóśźż]/i,
  },
  DE: {
    code: "DE", flag: "🇩🇪", name: "Germany", adjective: "German", people: "Germans", currency: "EUR", lang: "de", locale: "de-DE", timeZone: "Europe/Berlin",
    shops: ["amazon", "aliexpress"], defaultShops: ["amazon", "aliexpress"], mainShop: "Amazon.de", amazonHost: "www.amazon.de", googleHost: "www.google.de",
    forums: ["gutefrage.net", "computerbase.de", "reddit.com"],
    // Berlin, Hamburg, Munich, Cologne, Frankfurt, Stuttgart
    cities: [[52.52, 13.41], [53.55, 9.99], [48.14, 11.58], [50.94, 6.96], [50.11, 8.68], [48.78, 9.18]],
    complaintTails: ["erfahrungen", "test", "problem", "funktioniert nicht", "nachteile", "laut", "defekt", "lohnt sich"],
    suggestTails: ["", " ", " für", " mit", " led", " test", " preis"],
    letters: /[äöüß]/i,
  },
};

export const MARKET_CODES = Object.keys(MARKETS) as MarketCode[];
export const isMarketCode = (c: unknown): c is MarketCode => typeof c === "string" && c in MARKETS;
/** The market for a workspace country; anything unknown is treated as Poland, the original market. */
export const marketOf = (country?: string | null): Market => MARKETS[isMarketCode(country) ? country : "PL"];

/** Sources that are shops (they exist per country); every other source (ad libraries, Google, forums) works in any market. */
export const SHOP_SOURCES: readonly string[] = ["allegro", "amazon", "aliexpress", "ceneo"];
export const sourceAvailable = (source: string, m: Market) => !SHOP_SOURCES.includes(source) || m.shops.includes(source);
/** The sources that can be scanned in this market, in the same order. */
export const forMarket = <T extends string>(sources: readonly T[], m: Market): T[] => sources.filter((s) => sourceAvailable(s, m));

/**
 * AI prompts were written for Poland. For another market the same prompt is reused with the market named instead
 * (Poland → Germany, Polish → German, Poles → Germans, Allegro → Amazon.de, złoty → the market currency).
 */
export function localizePrompt(text: string, m: Market): string {
  if (m.code === "PL") return text;
  return text
    .replace(/\bPoland's\b/g, `${m.name}'s`).replace(/\bPoland\b/g, m.name)
    .replace(/\bPolish letters\b/g, `${m.adjective} spelling`)
    .replace(/\bPolish\b/g, m.adjective).replace(/\bpolish\b/g, m.adjective.toLowerCase())
    .replace(/\bPoles\b/g, m.people)
    .replace(/\bAllegro\b/g, m.mainShop)
    .replace(/\bPLN\b/g, m.currency).replace(/\bzł\b/g, m.currency);
}
