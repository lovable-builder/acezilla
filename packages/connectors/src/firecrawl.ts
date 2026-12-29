/**
 * Firecrawl Alexandria: ready-made readers for public shop lists, run on Firecrawl's servers (no browser, no scanner).
 * Used for Best sellers → Everything: what sells most in whole categories, not only in your keywords.
 * One POST /v2/scrape with `alexandria: { provider, capability, options }` per list; billed per read (about 5 credits).
 * Docs: docs.firecrawl.dev/features/alexandria. Read-only: nothing is ever written anywhere.
 */
const ENDPOINT = "https://api.firecrawl.dev/v2/scrape";

export type ChartSource = "amazon_us_best" | "amazon_us_new" | "amazon_de" | "amazon_pl" | "aliexpress_pl" | "aliexpress_de";
export const CHART_SOURCES: ChartSource[] = ["aliexpress_pl", "amazon_pl", "aliexpress_de", "amazon_de", "amazon_us_best", "amazon_us_new"];

/** One product on a list. `rank` is its place on the list as read (sponsored places left out). */
export interface ChartItem {
  id: string; title: string; url: string | null; image: string | null; rank: number;
  price: number | null; currency: string | null; rating: number | null; reviews: number | null;
  /** Pieces sold as the shop shows them (AliExpress only, rounded by the shop: "10 000+"). */ sold: number | null;
  /** Bought in the past month as Amazon shows it ("300+ kupionych w ciągu ostatniego miesiąca"; Amazon.pl only). */ monthly?: number | null;
}
/** `arg`: the Amazon US department slug, the Amazon.de browse-node number, or the search words (AliExpress, Amazon.pl). */
export interface ChartRequest { source: ChartSource; category: string; arg: string }

export class FirecrawlError extends Error {
  constructor(message: string, readonly status?: number, readonly code?: string) { super(message); }
}
export interface FirecrawlOptions { fetch?: typeof fetch; maxRetries?: number; waitMs?: number }

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const numOrNull = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : null);
const ENT: Record<string, string> = { amp: "&", quot: "\"", apos: "'", lt: "<", gt: ">", nbsp: " ", oacute: "ó", Oacute: "Ó", bdquo: "„", rdquo: "”", ldquo: "“", ndash: "–", mdash: "—" };
/** Shops sometimes send titles with HTML entities ("Klienci m&oacute;wią"); show them as letters. */
export function decodeEntities(s: string): string {
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e: string) => {
    if (e[0] === "#") { const n = e[1] === "x" || e[1] === "X" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10); return Number.isFinite(n) && n > 0 && n < 0x110000 ? String.fromCodePoint(n) : m; }
    return ENT[e] ?? m;
  });
}
const text = (v: unknown, max = 300) => (typeof v === "string" ? decodeEntities(v).replace(/\s+/g, " ").trim().slice(0, max) : "");
const httpUrl = (v: unknown) => (typeof v === "string" && /^https:\/\//.test(v) ? v.slice(0, 500) : null);

/** Which Alexandria reader answers a request, and with what options. */
export function chartCall(r: ChartRequest): { provider: string; capability: string; options: Record<string, unknown> } {
  switch (r.source) {
    case "amazon_us_best": return { provider: "amazon-com", capability: "products/bestsellers", options: { department: r.arg, list_type: "bestsellers" } };
    case "amazon_us_new": return { provider: "amazon-com", capability: "products/bestsellers", options: { department: r.arg, list_type: "new-releases" } };
    case "amazon_de": return { provider: "amazon-de", capability: "products/category", options: { node: r.arg, sort: "exact-aware-popularity-rank" } };
    case "amazon_pl": return { provider: "amazon-marketplaces", capability: "products/search", options: { query: r.arg, marketplace: "amazon.pl", sort: "best_sellers" } };
    case "aliexpress_pl": return { provider: "aliexpress-com", capability: "products/search", options: { query: r.arg, country: "PL", sort: "orders" } };
    case "aliexpress_de": return { provider: "aliexpress-com", capability: "products/search", options: { query: r.arg, country: "DE", sort: "orders" } };
  }
}

/** "300+ kupionych w ciągu ostatniego miesiąca", "1 tys.+ bought in past month", "2K+ bought" -> 300, 1000, 2000. */
export function parseBought(v: unknown): number | null {
  if (typeof v !== "string") return null;
  const m = v.replace(/\u00a0/g, " ").match(/(\d+(?:[.,]\d+)?)\s*(tys\.?|k|K|mln|M)?\s*\+/);
  if (!m) return null;
  const n = parseFloat(m[1]!.replace(",", "."));
  const mult = !m[2] ? 1 : /^(tys|k)/i.test(m[2]) ? 1000 : 1e6;
  return Number.isFinite(n) ? Math.round(n * mult) : null;
}

/** Turns a reader's answer into list items: titled products only, sponsored places dropped, duplicates dropped, ranks in order. */
export function parseChart(source: ChartSource, data: unknown, max = 60): ChartItem[] {
  const d = (data ?? {}) as Record<string, unknown>;
  const ali = source === "aliexpress_pl" || source === "aliexpress_de";
  const pl = source === "amazon_pl";
  const raw = (ali ? d.items : pl ? d.organic_results : d.results) as unknown;
  if (!Array.isArray(raw)) return [];
  const out: ChartItem[] = [];
  const seen = new Set<string>();
  for (const x of raw as Record<string, unknown>[]) {
    if (!x || typeof x !== "object" || x.sponsored === true) continue;
    const id = String((ali ? x.product_id : x.asin) ?? "").trim();
    const title = text(x.title);
    if (!id || !title || seen.has(id) || !/^[A-Za-z0-9]{6,20}$/.test(id)) continue;
    const p = (pl ? { amount: x.extracted_price, currency: "PLN" } : x.price ?? {}) as Record<string, unknown>;
    const price = numOrNull(p.amount);
    const rating = numOrNull(x.rating);
    // Amazon.de category pages also list Amazon services ("Alexa+") with no price and no rating: not a product.
    if (source === "amazon_de" && price === null && rating === null) continue;
    seen.add(id);
    const listed = source.startsWith("amazon_us") ? numOrNull(x.rank) : null;
    out.push({
      id, title, rank: listed ?? out.length + 1,
      url: httpUrl(pl ? x.link_clean ?? x.link : x.url), image: httpUrl(ali ? x.image : pl ? x.thumbnail : x.image_url),
      price, currency: typeof p.currency === "string" ? p.currency.slice(0, 3) : null,
      rating, reviews: ali ? null : numOrNull(pl ? x.reviews : x.rating_count), sold: ali ? numOrNull(x.sold_count) : null,
      ...(pl ? { monthly: parseBought(x.bought_last_month) } : {}),
    });
    if (out.length >= max) break;
  }
  return out;
}

/** Runs one Alexandria reader. Retries on "too many requests" and server errors; a reader's own error is thrown with its code. */
export async function alexandriaRead(apiKey: string, call: { provider: string; capability: string; options: Record<string, unknown> }, o: FirecrawlOptions = {}): Promise<unknown> {
  if (!apiKey) throw new FirecrawlError("FIRECRAWL_API_KEY is not set");
  const f = o.fetch ?? fetch;
  const retries = o.maxRetries ?? 2;
  for (let attempt = 0; ; attempt++) {
    const res = await f(ENDPOINT, {
      method: "POST",
      headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify({ alexandria: call }),
    });
    let body: any = null;
    try { body = await res.json(); } catch { /* not JSON */ }
    if ((res.status === 429 || res.status >= 500) && attempt < retries) {
      // Firecrawl says how long to wait ("please retry after 40s"); waiting less only burns another try.
      const after = Number(String(body?.error ?? body?.message ?? "").match(/retry after (\d+)\s*s/i)?.[1]);
      await sleep(res.status === 429 && after > 0 ? Math.min(after, 65) * 1000 + 1000 : (o.waitMs ?? 3000) * (attempt + 1));
      continue;
    }
    if (!res.ok) throw new FirecrawlError(String(body?.error ?? body?.message ?? `Firecrawl answered ${res.status}`).slice(0, 300), res.status, body?.code);
    const entry = (body?.data?.alexandria ?? body?.alexandria)?.[0];
    if (!entry) throw new FirecrawlError("Firecrawl returned no result", res.status);
    if (entry.error) {
      const e = entry.error as { message?: string; code?: string } | string;
      throw new FirecrawlError(typeof e === "string" ? e.slice(0, 300) : String(e.message ?? e.code ?? "The reader failed").slice(0, 300), res.status, typeof e === "string" ? undefined : e.code);
    }
    return entry.data ?? null;
  }
}

/** Reads one list and returns its products. */
export async function readChart(apiKey: string, r: ChartRequest, o: FirecrawlOptions = {}): Promise<ChartItem[]> {
  return parseChart(r.source, await alexandriaRead(apiKey, chartCall(r), o));
}

/** Compares this read with the previous read of the same list: places climbed (+) or lost (−), or new on the list. */
export interface ChartMove { rankChange: number | null; isNew: boolean; soldGain: number | null; weeks: number }
export function chartMoves(current: ChartItem[], previous: ChartItem[] | null, history: ChartItem[][] = []): Map<string, ChartMove> {
  const prev = new Map((previous ?? []).map((i) => [i.id, i]));
  const out = new Map<string, ChartMove>();
  for (const i of current) {
    const p = prev.get(i.id);
    const weeks = 1 + history.filter((h) => h.some((x) => x.id === i.id)).length;
    out.set(i.id, {
      rankChange: p ? p.rank - i.rank : null,
      isNew: previous !== null && !p,
      soldGain: p && p.sold !== null && i.sold !== null && i.sold >= p.sold ? i.sold - p.sold : null,
      weeks,
    });
  }
  return out;
}
