import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { MARKETS, forMarket, type Market as MarketInfo, priceWatch, type PriceWatch, type KeywordDemand, type KeywordMarket, type MarketRead } from "@acezilla/models";
import { expandedSuggestions, googleTrends5y, youtubeMomentum } from "@/lib/signals";
import type { SellerRow, Market } from "@/lib/best-sellers";
import { marketFor } from "@/lib/market";

/** A keyword as an exact, case-insensitive ilike pattern (% and _ in it are matched literally). */
export const likeExact = (s: string) => s.replace(/[\\%_]/g, (c) => `\\${c}`);

export const normKeyword = (s: string) => s.trim().replace(/\s+/g, " ").toLowerCase().slice(0, 80);

/** Demand for one keyword, fetched live: Google Trends (5 years), autocomplete and YouTube. Each part is empty when its source is down. */
export async function fetchDemand(keyword: string, m: MarketInfo = MARKETS.PL, opts: { trends?: boolean } = {}): Promise<KeywordDemand> {
  const [trend, suggestions, youtube] = await Promise.all([opts.trends === false ? Promise.resolve([] as [string, number][]) : googleTrends5y(keyword, m), expandedSuggestions(keyword, m), youtubeMomentum(keyword, m)]);
  return { trend: [...trend].sort(([a], [b]) => a.localeCompare(b)), suggestions, youtube };
}

/** Asks the Chrome scanner for a keyword's Google Trends series (Google often blocks the server), unless that is already waiting. */
export async function queueTrendsViaChrome(admin: SupabaseClient, ws: string, keyword: string): Promise<boolean> {
  const { data: busy } = await admin.from("scan_request").select("id").eq("workspace_id", ws).eq("marketplace", "google_trends").in("status", ["pending", "claimed"]).ilike("keyword", likeExact(keyword)).limit(1);
  if (busy?.length) return false;
  const { error } = await admin.from("scan_request").insert({ workspace_id: ws, category_id: null, keyword, marketplace: "google_trends" });
  return !error;
}

/**
 * Fresh demand, except that a Google Trends series that came back empty (Google blocked the server) keeps the last good one
 * instead of wiping it. With no series at all, the Chrome scanner is asked to read it from your browser.
 */
export async function settleDemand(admin: SupabaseClient, ws: string, keyword: string, fresh: KeywordDemand, opts: { trends?: boolean } = {}): Promise<KeywordDemand> {
  if (fresh.trend.length) return fresh;
  const { data: old } = await admin.from("keyword_check").select("demand").eq("workspace_id", ws).ilike("keyword", likeExact(keyword)).limit(1);
  const was = old?.[0]?.demand as KeywordDemand | null;
  const prev = was?.trend ?? [];
  // Google Trends unticked: nothing is read or queued; the last series (if any) stays.
  if (!prev.length && opts.trends !== false) await queueTrendsViaChrome(admin, ws, keyword);
  return { ...fresh, trend: prev, ...(prev.length && was?.trendTerm ? { trendTerm: was.trendTerm } : {}), ...(!prev.length && opts.trends === false ? { trendsSkipped: true } : {}) };
}

type Offer = { id: string; name?: string; url?: string | null; image?: string | null; price?: number | null; origPrice?: number | null; origCurrency?: string | null; sold?: number | null; kind?: "recent" | "total" | null; rating?: number | null; reviews?: number | null; sponsored?: boolean; started?: string | null };
const SHOPS: Market[] = ["allegro", "amazon", "aliexpress", "ceneo"];

/** One ad found for a keyword on Meta, TikTok or Bing: who runs it, what it says, since when, and the link to open it. */
export type KeywordAd = { platform: "meta_ads" | "tiktok_ads" | "bing_ads" | "google_search"; id: string; advertiser: string; text: string | null; url: string | null; started: string | null; days: number | null; /** The advertiser's website, when the library gives it (Bing). */ site: string | null };

/** The newest scanner reading of this exact keyword on each market, plus its top products. */
export async function loadKeywordMarket(supabase: SupabaseClient, ws: string, keyword: string): Promise<{ market: KeywordMarket; products: SellerRow[]; scanned: string[]; watch: { market: Market; watch: PriceWatch }[]; forums: { title: string; text: string; site: string; url: string | null; when: string | null }[]; ads: KeywordAd[] }> {
  const { data } = await supabase.from("market_snapshot").select("marketplace,keyword,scanned_at,offer_total,median_price,sponsored_share,offers").eq("workspace_id", ws).is("competitor", null).ilike("keyword", likeExact(keyword)).order("scanned_at", { ascending: false }).limit(40);
  const latest = new Map<string, NonNullable<typeof data>[number]>();
  for (const s of data ?? []) if (!latest.has(s.marketplace as string)) latest.set(s.marketplace as string, s);
  const shops: MarketRead[] = []; const products: SellerRow[] = [];
  for (const m of SHOPS) {
    const s = latest.get(m); if (!s) continue;
    const offers = ((s.offers as Offer[] | null) ?? []);
    const units = offers.map((o) => o.sold).filter((x): x is number => typeof x === "number").sort((a, b) => b - a);
    shops.push({ market: m, products: offers.length, topPieces: units.length ? units.slice(0, 5).reduce((a, b) => a + b, 0) : null, medianPrice: s.median_price === null ? null : Number(s.median_price), sponsoredShare: s.sponsored_share === null ? null : Number(s.sponsored_share), offerTotal: s.offer_total === null ? null : Number(s.offer_total) });
    for (const o of offers) products.push({ market: m, keyword, categoryId: null, id: o.id, name: o.name ?? o.id, url: o.url ?? null, image: o.image ?? null, price: o.price ?? null, origPrice: typeof o.origPrice === "number" ? o.origPrice : null, origCurrency: typeof o.origCurrency === "string" ? o.origCurrency : null, units: o.sold ?? null, unitsKind: o.kind ?? null, rating: o.rating ?? null, reviews: o.reviews ?? null, sponsored: !!o.sponsored, started: o.started ?? null, views: null, scannedAt: s.scanned_at as string, gain: null });
  }
  const meta = latest.get("meta_ads");
  const tt = latest.get("tiktok_ads");
  const bg = latest.get("bing_ads");
  const gs = latest.get("google_search");
  const googleBidders = gs ? { count: Number(gs.offer_total ?? 0), sites: ((gs.offers as Offer[] | null) ?? []).map((o) => o.id).slice(0, 8) } : null;
  // Price changes and stock-outs: the latest shop scan against the one before it (at least 2 days older).
  const watch: { market: Market; watch: PriceWatch }[] = [];
  for (const m of ["allegro", "amazon", "aliexpress", "ceneo"] as Market[]) {
    const now = latest.get(m); if (!now) continue;
    const cutoff = new Date(new Date(now.scanned_at as string).getTime() - 2 * 86400e3).toISOString();
    const prev = (data ?? []).find((s) => s.marketplace === m && (s.scanned_at as string) <= cutoff);
    if (prev) watch.push({ market: m, watch: priceWatch((prev.offers as Offer[] | null) ?? [], (now.offers as Offer[] | null) ?? [], prev.scanned_at as string) });
  }
  const fo = latest.get("forums");
  const forums = ((fo?.offers as { name?: string; text?: string; site?: string; url?: string | null; when?: string | null }[] | null) ?? []).filter((o) => o.name).map((o) => ({ title: o.name!, text: o.text ?? "", site: o.site ?? "", url: o.url ?? null, when: o.when ?? null }));
  // The ads themselves, not only their counts: longest running first (an ad kept running usually pays).
  const ads: KeywordAd[] = (["meta_ads", "tiktok_ads", "bing_ads"] as const).flatMap<KeywordAd>((platform) =>
    ((latest.get(platform)?.offers as (Offer & { text?: string; site?: string | null })[] | null) ?? []).map((o) => ({ platform, id: o.id, advertiser: o.name || "Unknown advertiser", text: o.text ?? null, url: o.url ?? null, started: o.started ?? null, days: typeof o.sold === "number" ? o.sold : null, site: o.site ?? null })))
    .concat(
      // Google search ads: every shop that bid on the keyword. Scanner 0.11.6+ sends the headline, description and landing page;
      // older scans only the domain, so "Open ad" falls back to that domain in Google's Ads Transparency Center.
      ((gs?.offers as (Offer & { text?: string; site?: string | null })[] | null) ?? []).map((o) => ({ platform: "google_search" as const, id: o.id, advertiser: o.name || o.id, text: o.text ?? null, url: o.url ?? `https://adstransparency.google.com/?domain=${encodeURIComponent(o.id)}`, started: null, days: null, site: o.site ?? o.id })))
    .sort((a, b) => (b.days ?? -1) - (a.days ?? -1));
  return {
    watch, forums, ads,
    market: { shops, googleBidders, metaAds: meta?.offer_total === null || meta?.offer_total === undefined ? null : Number(meta.offer_total), tiktokAds: tt?.offer_total === null || tt?.offer_total === undefined ? null : Number(tt.offer_total), bingAds: bg?.offer_total === null || bg?.offer_total === undefined ? null : Number(bg.offer_total) },
    products: products.sort((a, b) => (b.units ?? -1) - (a.units ?? -1)),
    scanned: [...latest.keys()],
  };
}

const DEFAULT_RESCAN = ["allegro", "aliexpress", "meta_ads"];

/**
 * Weekly refresh of the keywords you track: fresh Google demand, and the scanner queued again on the sites this keyword
 * was scanned on before (or Allegro, AliExpress and Meta if never). Runs from the weekly cron with the admin client.
 */
export async function refreshTrackedKeywords(admin: SupabaseClient, ws: string): Promise<{ refreshed: number; queued: number }> {
  const m = await marketFor(admin, ws);
  const { data: tracked } = await admin.from("keyword_check").select("id,keyword").eq("workspace_id", ws).eq("tracked", true).limit(25);
  const { data: waiting } = await admin.from("scan_request").select("keyword,marketplace").eq("workspace_id", ws).in("status", ["pending", "claimed"]);
  const busy = new Set((waiting ?? []).map((w) => `${w.marketplace}|${String(w.keyword).toLowerCase()}`));
  let refreshed = 0; let queued = 0;
  for (const t of tracked ?? []) {
    const keyword = t.keyword as string;
    try { const demand = await settleDemand(admin, ws, keyword, await fetchDemand(keyword, m)); await admin.from("keyword_check").update({ demand, checked_at: new Date().toISOString() }).eq("id", t.id); refreshed++; } catch { /* keep last week's demand */ }
    const { data: seen } = await admin.from("market_snapshot").select("marketplace").eq("workspace_id", ws).is("competitor", null).ilike("keyword", likeExact(keyword)).limit(50);
    const sites = [...new Set((seen ?? []).map((x) => x.marketplace as string))].filter((m) => ["allegro", "aliexpress", "amazon", "meta_ads", "tiktok_ads", "google_search", "bing_ads", "ceneo", "forums"].includes(m));
    const rows = forMarket(sites.length ? sites : m.code === "PL" ? DEFAULT_RESCAN : [...m.defaultShops, "meta_ads"], m).filter((m) => !busy.has(`${m}|${keyword}`)).map((marketplace) => ({ workspace_id: ws, category_id: null, keyword, marketplace }));
    if (rows.length && busy.size + queued + rows.length <= 60) { await admin.from("scan_request").insert(rows); queued += rows.length; }
  }
  // Your brands: every week on Allegro, Ceneo and the forums.
  const { data: brands } = await admin.from("brand_watch").select("brand").eq("workspace_id", ws);
  for (const b of brands ?? []) {
    const keyword = normKeyword(String(b.brand));
    const rows = (m.code === "PL" ? ["allegro", "ceneo", "forums"] : ["amazon", "forums"]).filter((m) => !busy.has(`${m}|${keyword}`)).map((marketplace) => ({ workspace_id: ws, category_id: null, keyword, marketplace }));
    if (rows.length && busy.size + queued + rows.length <= 75) { await admin.from("scan_request").insert(rows); queued += rows.length; }
  }
  return { refreshed, queued };
}
