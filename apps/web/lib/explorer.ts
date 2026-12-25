import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { metaAdvertisers, priceWatch, type PriceWatch, type KeywordDemand, type KeywordMarket, type MarketRead } from "@acezilla/models";
import { expandedSuggestions, googleTrends5y, youtubeMomentum } from "@/lib/signals";
import type { SellerRow, Market } from "@/lib/best-sellers";

/** A keyword as an exact, case-insensitive ilike pattern (% and _ in it are matched literally). */
export const likeExact = (s: string) => s.replace(/[\\%_]/g, (c) => `\\${c}`);

export const normKeyword = (s: string) => s.trim().replace(/\s+/g, " ").toLowerCase().slice(0, 80);

/** Demand for one keyword, fetched live: Google Trends (5 years), autocomplete and YouTube. Each part is empty when its source is down. */
export async function fetchDemand(keyword: string): Promise<KeywordDemand> {
  const [trend, suggestions, youtube] = await Promise.all([googleTrends5y(keyword), expandedSuggestions(keyword), youtubeMomentum(keyword)]);
  return { trend: [...trend].sort(([a], [b]) => a.localeCompare(b)), suggestions, youtube };
}

type Offer = { id: string; name?: string; url?: string | null; image?: string | null; price?: number | null; sold?: number | null; kind?: "recent" | "total" | null; rating?: number | null; reviews?: number | null; sponsored?: boolean; started?: string | null };
const SHOPS: Market[] = ["allegro", "amazon", "aliexpress", "ceneo"];

/** The newest scanner reading of this exact keyword on each market, plus its top products. */
export async function loadKeywordMarket(supabase: SupabaseClient, ws: string, keyword: string): Promise<{ market: KeywordMarket; products: SellerRow[]; scanned: string[]; watch: { market: Market; watch: PriceWatch }[]; forums: { title: string; text: string; site: string; url: string | null; when: string | null }[] }> {
  const { data } = await supabase.from("market_snapshot").select("marketplace,keyword,scanned_at,offer_total,median_price,sponsored_share,offers").eq("workspace_id", ws).ilike("keyword", likeExact(keyword)).order("scanned_at", { ascending: false }).limit(40);
  const latest = new Map<string, NonNullable<typeof data>[number]>();
  for (const s of data ?? []) if (!latest.has(s.marketplace as string)) latest.set(s.marketplace as string, s);
  const shops: MarketRead[] = []; const products: SellerRow[] = [];
  for (const m of SHOPS) {
    const s = latest.get(m); if (!s) continue;
    const offers = ((s.offers as Offer[] | null) ?? []);
    const units = offers.map((o) => o.sold).filter((x): x is number => typeof x === "number").sort((a, b) => b - a);
    shops.push({ market: m, products: offers.length, topPieces: units.length ? units.slice(0, 5).reduce((a, b) => a + b, 0) : null, medianPrice: s.median_price === null ? null : Number(s.median_price), sponsoredShare: s.sponsored_share === null ? null : Number(s.sponsored_share), offerTotal: s.offer_total === null ? null : Number(s.offer_total) });
    for (const o of offers) products.push({ market: m, keyword, categoryId: null, id: o.id, name: o.name ?? o.id, url: o.url ?? null, image: o.image ?? null, price: o.price ?? null, units: o.sold ?? null, unitsKind: o.kind ?? null, rating: o.rating ?? null, reviews: o.reviews ?? null, sponsored: !!o.sponsored, started: o.started ?? null, views: null, scannedAt: s.scanned_at as string, gain: null });
  }
  const meta = latest.get("meta_ads");
  const tt = latest.get("tiktok_ads");
  const gs = latest.get("google_search");
  // The shops advertising this keyword on Meta, and what TikTok's library said when each was looked up by name.
  let metaOnTikTok: KeywordMarket["metaOnTikTok"] = null;
  const names = meta ? metaAdvertisers((meta.offers as Offer[] | null) ?? []) : [];
  if (names.length) {
    const [{ data: tts }, { data: open }] = await Promise.all([
      supabase.from("market_snapshot").select("keyword,cards,scanned_at").eq("workspace_id", ws).eq("marketplace", "tiktok_ads").in("keyword", names).order("scanned_at", { ascending: false }),
      supabase.from("scan_request").select("keyword").eq("workspace_id", ws).eq("marketplace", "tiktok_ads").in("status", ["pending", "claimed"]).in("keyword", names),
    ]);
    const seen = new Map<string, number>();
    for (const t of tts ?? []) if (!seen.has(String(t.keyword))) seen.set(String(t.keyword), Number(t.cards ?? 0));
    const waiting = new Set((open ?? []).map((r) => String(r.keyword)));
    metaOnTikTok = { advertisers: names.length, checked: names.filter((n) => seen.has(n)).length, waiting: names.filter((n) => !seen.has(n) && waiting.has(n)).length, onTikTok: names.filter((n) => (seen.get(n) ?? 0) > 0).map((n) => ({ name: n, ads: seen.get(n)! })) };
  }
  const googleBidders = gs ? { count: Number(gs.offer_total ?? 0), sites: ((gs.offers as Offer[] | null) ?? []).map((o) => o.id).slice(0, 8) } : null;
  // Price changes and stock-outs: the latest shop scan against the one before it (at least 2 days older).
  const watch: { market: Market; watch: PriceWatch }[] = [];
  for (const m of ["allegro", "aliexpress", "ceneo"] as Market[]) {
    const now = latest.get(m); if (!now) continue;
    const cutoff = new Date(new Date(now.scanned_at as string).getTime() - 2 * 86400e3).toISOString();
    const prev = (data ?? []).find((s) => s.marketplace === m && (s.scanned_at as string) <= cutoff);
    if (prev) watch.push({ market: m, watch: priceWatch((prev.offers as Offer[] | null) ?? [], (now.offers as Offer[] | null) ?? [], prev.scanned_at as string) });
  }
  const fo = latest.get("forums");
  const forums = ((fo?.offers as { name?: string; text?: string; site?: string; url?: string | null; when?: string | null }[] | null) ?? []).filter((o) => o.name).map((o) => ({ title: o.name!, text: o.text ?? "", site: o.site ?? "", url: o.url ?? null, when: o.when ?? null }));
  return {
    watch, forums,
    market: { shops, googleBidders, metaOnTikTok, metaAds: meta?.offer_total === null || meta?.offer_total === undefined ? null : Number(meta.offer_total), tiktokAds: tt?.offer_total === null || tt?.offer_total === undefined ? null : Number(tt.offer_total) },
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
  const { data: tracked } = await admin.from("keyword_check").select("id,keyword").eq("workspace_id", ws).eq("tracked", true).limit(25);
  const { data: waiting } = await admin.from("scan_request").select("keyword,marketplace").eq("workspace_id", ws).in("status", ["pending", "claimed"]);
  const busy = new Set((waiting ?? []).map((w) => `${w.marketplace}|${String(w.keyword).toLowerCase()}`));
  let refreshed = 0; let queued = 0;
  for (const t of tracked ?? []) {
    const keyword = t.keyword as string;
    try { const demand = await fetchDemand(keyword); await admin.from("keyword_check").update({ demand, checked_at: new Date().toISOString() }).eq("id", t.id); refreshed++; } catch { /* keep last week's demand */ }
    const { data: seen } = await admin.from("market_snapshot").select("marketplace").eq("workspace_id", ws).ilike("keyword", likeExact(keyword)).limit(50);
    const sites = [...new Set((seen ?? []).map((x) => x.marketplace as string))].filter((m) => ["allegro", "aliexpress", "amazon", "meta_ads", "tiktok_ads", "google_search", "ceneo", "forums"].includes(m));
    const rows = (sites.length ? sites : DEFAULT_RESCAN).filter((m) => !busy.has(`${m}|${keyword}`)).map((marketplace) => ({ workspace_id: ws, category_id: null, keyword, marketplace }));
    if (rows.length && busy.size + queued + rows.length <= 60) { await admin.from("scan_request").insert(rows); queued += rows.length; }
  }
  // Your brands: every week on Allegro, Ceneo and the forums.
  const { data: brands } = await admin.from("brand_watch").select("brand").eq("workspace_id", ws);
  for (const b of brands ?? []) {
    const keyword = normKeyword(String(b.brand));
    const rows = ["allegro", "ceneo", "forums"].filter((m) => !busy.has(`${m}|${keyword}`)).map((marketplace) => ({ workspace_id: ws, category_id: null, keyword, marketplace }));
    if (rows.length && busy.size + queued + rows.length <= 75) { await admin.from("scan_request").insert(rows); queued += rows.length; }
  }
  return { refreshed, queued };
}
