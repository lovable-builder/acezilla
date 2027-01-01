import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";

export type Market = "allegro" | "amazon" | "aliexpress" | "meta_ads" | "google_ads" | "google_search" | "tiktok" | "tiktok_ads" | "bing_ads" | "ceneo" | "forums" | "google_trends";
/** A shop's name in the workspace's market: Amazon is Amazon.de in Germany, Amazon.pl in Poland. */
export function marketName(m: string, country?: string | null): string {
  if (m === "amazon") return country === "DE" ? "Amazon.de" : "Amazon.pl";
  if (m === "china_1688") return "1688";
  return MARKET_NAME[m as Market] ?? m;
}
export const MARKET_NAME: Record<Market, string> = { allegro: "Allegro", amazon: "Amazon.pl", aliexpress: "AliExpress", meta_ads: "Meta ads", google_ads: "Google ads", google_search: "Google search ads", tiktok: "TikTok", tiktok_ads: "TikTok ads", bing_ads: "Bing ads", ceneo: "Ceneo", forums: "Forums", google_trends: "Google Trends" };

export interface SellerRow {
  market: Market; keyword: string; categoryId: string | null; id: string; name: string; url: string | null; image: string | null;
  price: number | null;
  /** The price as the shop showed it when that was another currency (AliExpress in US$, Amazon.de in złoty), before conversion. */
  origPrice: number | null; origCurrency: string | null;
  units: number | null; unitsKind: "recent" | "total" | null; rating: number | null; reviews: number | null;
  sponsored: boolean; started: string | null; views: number | null; scannedAt: string;
  /** Units added since the previous scan of the same keyword, for running totals (AliExpress, Amazon reviews). */ gain: number | null;
}

type RawOffer = { id: string; name?: string; url?: string | null; image?: string | null; price?: number | null; origPrice?: number | null; origCurrency?: string | null; sold?: number | null; kind?: "recent" | "total" | null; rating?: number | null; reviews?: number | null; sponsored?: boolean; started?: string | null; views?: number | null };

/** A link even for rows saved before the scanner sent links. Allegro ids that are not real offer numbers get a search link instead. */
function fallbackUrl(market: Market, o: RawOffer): string | null {
  if (o.url) return o.url;
  const q = encodeURIComponent((o.name ?? "").slice(0, 80));
  if (market === "allegro") return /^\d{8,12}$/.test(o.id) ? `https://allegro.pl/oferta/${o.id}` : q ? `https://allegro.pl/listing?string=${q}` : null;
  if (market === "amazon") return /^[A-Z0-9]{10}$/.test(o.id) ? `https://www.amazon.pl/dp/${o.id}` : null;
  if (market === "aliexpress") return /^\d{6,}$/.test(o.id) ? `https://pl.aliexpress.com/item/${o.id}.html` : null;
  if (market === "meta_ads") return `https://www.facebook.com/ads/library/?id=${o.id}`;
  if (market === "tiktok_ads") return /^\d{8,}$/.test(o.id) ? `https://library.tiktok.com/ads/detail/?ad_id=${o.id}` : null;
  if (market === "bing_ads") return /^\d{4,}$/.test(o.id) ? `https://adlibrary.ads.microsoft.com/ad/${o.id}` : null;
  if (market === "tiktok") return `https://www.tiktok.com/tag/${encodeURIComponent(o.id.replace(/^#/, ""))}`;
  return null;
}

/**
 * Everything the scanner saw in the last `days`, one row per product (or ad, or hashtag): the newest reading wins, and for running
 * totals the gain since the previous reading of the same keyword is worked out. Nothing here waits for weeks of history.
 */
export async function loadBestSellers(supabase: SupabaseClient, workspaceId: string, days = 30): Promise<SellerRow[]> {
  const since = new Date(Date.now() - days * 86400000).toISOString();
  const { data } = await supabase.from("market_snapshot").select("marketplace,keyword,category_id,scanned_at,offers")
    .eq("workspace_id", workspaceId).gte("scanned_at", since).order("scanned_at", { ascending: true }).limit(2000);
  const latest = new Map<string, SellerRow>();
  for (const s of data ?? []) {
    const market = s.marketplace as Market;
    for (const o of (s.offers as RawOffer[]) ?? []) {
      const key = `${market}|${o.id}`;
      const prev = latest.get(key);
      const units = o.sold ?? null;
      const gain = prev && prev.unitsKind === "total" && o.kind === "total" && units !== null && prev.units !== null && units >= prev.units ? units - prev.units : prev?.gain ?? null;
      latest.set(key, {
        market, keyword: s.keyword as string, categoryId: (s.category_id as string | null) ?? null, id: o.id, name: o.name ?? o.id,
        url: fallbackUrl(market, o), image: o.image ?? null, price: o.price ?? null,
        origPrice: typeof o.origPrice === "number" ? o.origPrice : null, origCurrency: typeof o.origCurrency === "string" ? o.origCurrency : null, units, unitsKind: o.kind ?? null,
        rating: o.rating ?? null, reviews: o.reviews ?? null, sponsored: !!o.sponsored, started: o.started ?? null, views: o.views ?? null,
        scannedAt: s.scanned_at as string, gain,
      });
    }
  }
  return [...latest.values()];
}

/** How many pieces a row stands for, in words a seller uses. */
export function unitsLabel(r: SellerRow): string {
  if (r.units === null) return "";
  if (r.market === "allegro") return r.unitsKind === "total" ? "sold in total" : "bought recently";
  if (r.market === "aliexpress") return "sold in total";
  if (r.market === "amazon") return "ratings";
  return "";
}
