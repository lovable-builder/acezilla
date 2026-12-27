import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";

export type AdPlatform = "meta_ads" | "tiktok_ads" | "google_ads" | "bing_ads";
export const AD_PLATFORMS: AdPlatform[] = ["meta_ads", "tiktok_ads", "google_ads", "bing_ads"];
export const PLATFORM_NAME: Record<AdPlatform, string> = { meta_ads: "Meta", tiktok_ads: "TikTok", google_ads: "Google", bing_ads: "Bing" };
/** Markets the ad libraries are read for. Only Poland for now; more join this list later. */
export const AD_MARKETS = [{ code: "PL", name: "Poland" }, { code: "DE", name: "Germany" }] as const;

export interface CompetitorAd {
  platform: AdPlatform; id: string; advertiser: string; url: string | null; started: string | null; ended: string | null; daysRunning: number | null;
  reach: string | null; keywords: string[]; categoryIds: string[]; lastSeen: string;
  /** The Competitor research lookups (what you typed) that found this ad; empty for ads found by a keyword scan. */ competitors: string[];
}
/** What the ad library itself said for one keyword at the latest scan: how many ads it has, and how many acezilla read. */
export interface LibraryCount { platform: AdPlatform; keyword: string; total: number | null; read: number; scannedAt: string }

type RawAd = { id: string; name?: string; url?: string | null; sold?: number | null; started?: string | null; ended?: string | null; reach?: string | null };

function link(p: AdPlatform, o: RawAd): string | null {
  if (o.url) return o.url;
  if (p === "meta_ads" && /^\d{6,}$/.test(o.id)) return `https://www.facebook.com/ads/library/?id=${o.id}`;
  if (p === "tiktok_ads" && /^\d{8,}$/.test(o.id)) return `https://library.tiktok.com/ads/detail/?ad_id=${o.id}`;
  if (p === "bing_ads" && /^\d{4,}$/.test(o.id)) return `https://adlibrary.ads.microsoft.com/ad/${o.id}`;
  return null;
}

/**
 * Every competitor ad read from the Meta, TikTok and Google ad libraries in the last `days`, one row per ad (the newest
 * reading wins, and every keyword it was found under is kept), plus the library's own totals per keyword.
 */
export async function loadCompetitorAds(supabase: SupabaseClient, workspaceId: string, days = 90, opts: { competitorOnly?: boolean } = {}): Promise<{ ads: CompetitorAd[]; counts: LibraryCount[] }> {
  const since = new Date(Date.now() - days * 86400e3).toISOString();
  let q = supabase.from("market_snapshot").select("marketplace,keyword,category_id,competitor,scanned_at,offer_total,cards,offers")
    .eq("workspace_id", workspaceId).in("marketplace", AD_PLATFORMS).gte("scanned_at", since);
  // Competitor research reads only its own lookups, never the ads a Market research keyword scan happened to find.
  if (opts.competitorOnly) q = q.not("competitor", "is", null);
  const { data } = await q.order("scanned_at", { ascending: true }).limit(2000);
  const ads = new Map<string, CompetitorAd>();
  const counts = new Map<string, LibraryCount>();
  for (const s of data ?? []) {
    const platform = s.marketplace as AdPlatform, keyword = String(s.keyword).toLowerCase(), at = s.scanned_at as string;
    counts.set(`${platform}|${keyword}`, { platform, keyword, total: s.offer_total === null ? null : Number(s.offer_total), read: Number(s.cards ?? 0), scannedAt: at });
    for (const o of (s.offers as RawAd[]) ?? []) {
      const key = `${platform}|${o.id}`;
      const prev = ads.get(key);
      const kws = new Set([...(prev?.keywords ?? []), keyword]);
      const cats = new Set([...(prev?.categoryIds ?? []), ...(s.category_id ? [s.category_id as string] : [])]);
      const comps = new Set([...(prev?.competitors ?? []), ...(s.competitor ? [String(s.competitor)] : [])]);
      const started = o.started ?? prev?.started ?? null;
      // Days running: from the first day shown to the last (Google, finished Meta ads) or to today while it still runs.
      const ended = o.ended ?? prev?.ended ?? null;
      const until = ended ? Date.parse(`${ended}T00:00:00Z`) : Date.now();
      const days = started ? Math.max(0, Math.round((until - Date.parse(`${started}T00:00:00Z`)) / 86400e3)) : o.sold ?? null;
      ads.set(key, { platform, id: o.id, advertiser: (o.name ?? "").trim() || "Unknown advertiser", url: link(platform, o), started, daysRunning: days, ended, reach: o.reach ?? prev?.reach ?? null, keywords: [...kws], categoryIds: [...cats], lastSeen: at, competitors: [...comps] });
    }
  }
  return { ads: [...ads.values()], counts: [...counts.values()] };
}
