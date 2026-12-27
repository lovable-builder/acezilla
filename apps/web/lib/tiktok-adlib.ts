import "server-only";
import { marketFor } from "@/lib/market";
import type { SupabaseClient } from "@supabase/supabase-js";
import { tiktokAdvertiserMatches, tiktokTerm, weekStart } from "@acezilla/models";
import { adlibToken, searchAdlib, TikTokAdlibError } from "@acezilla/connectors";

/**
 * TikTok ads through TikTok's official Commercial Content API, when the app keys are set in the server environment
 * (TIKTOK_ADLIB_CLIENT_KEY / TIKTOK_ADLIB_CLIENT_SECRET). Then TikTok scans run on the server and never open a browser;
 * without the keys the Chrome scanner keeps doing them. Read-only: nothing is ever written to TikTok.
 */
export const tiktokApiReady = () => Boolean(process.env.TIKTOK_ADLIB_CLIENT_KEY && process.env.TIKTOK_ADLIB_CLIENT_SECRET);

let cached: { token: string; until: number } | null = null;
async function token(): Promise<string> {
  if (cached && cached.until > Date.now()) return cached.token;
  const t = await adlibToken({ clientKey: process.env.TIKTOK_ADLIB_CLIENT_KEY!, clientSecret: process.env.TIKTOK_ADLIB_CLIENT_SECRET! });
  cached = { token: t.token, until: Date.now() + (t.expiresIn - 300) * 1000 };
  return t.token;
}

const daysSince = (iso: string | null) => (iso ? Math.max(1, Math.round((Date.now() - Date.parse(`${iso}T00:00:00Z`)) / 86400e3)) : null);

/**
 * Claims waiting TikTok scans for a workspace and answers them from the API: one market_snapshot per keyword in the same shape
 * the Chrome scanner stores (offer_total = ads found, offers = the ads, sold = days running). At most `limit` per run.
 */
export async function runTikTokApiScans(admin: SupabaseClient, ws: string, limit = 10): Promise<{ done: number; failed: number }> {
  if (!tiktokApiReady()) return { done: 0, failed: 0 };
  const { data: queue } = await admin.from("scan_request").select("id,keyword,category_id,competitor,search_term").eq("workspace_id", ws).eq("marketplace", "tiktok_ads").eq("status", "pending").order("created_at").limit(limit);
  let done = 0; let failed = 0;
  const m = await marketFor(admin, ws);
  for (const r of queue ?? []) {
    const now = new Date().toISOString();
    // Claim it only if nobody else did in the meantime.
    const { data: got } = await admin.from("scan_request").update({ status: "claimed", claimed_at: now, started_at: now }).eq("id", r.id).eq("status", "pending").select("id");
    if (!got?.length) continue;
    try {
      const res = await searchAdlib(await token(), { term: tiktokTerm(String(r.search_term || r.keyword)), country: m.code, days: 90, limit: 50 });
      // A Market research keyword keeps every ad returned; a competitor lookup keeps only ads whose advertiser really matches.
      const offers = res.ads.filter((a) => !r.competitor || tiktokAdvertiserMatches(String(r.keyword), a.advertiser)).map((a) => ({
        id: a.id, name: a.advertiser || "TikTok advertiser", price: null, sold: daysSince(a.firstShown), kind: null, reviews: null, sponsored: true,
        views: null, reach: a.reach, url: `https://library.tiktok.com/ads/detail/?ad_id=${a.id}`, image: null, rating: null, started: a.firstShown, active: a.active,
      }));
      const { error: saveError } = await admin.from("market_snapshot").insert({
        workspace_id: ws, category_id: r.category_id, marketplace: "tiktok_ads", keyword: r.keyword, competitor: r.competitor ?? null, week: weekStart(new Date()),
        offer_total: offers.length === res.ads.length && res.hasMore ? Math.max(offers.length, 50) : offers.length, cards: offers.length, median_price: null, sponsored_share: offers.length ? 1 : null, offers,
      });
      if (saveError) throw new TikTokAdlibError(`could not save: ${saveError.message}`, 500);
      await admin.from("scan_request").update({ status: "done", completed_at: new Date().toISOString() }).eq("id", r.id);
      done++;
    } catch (e) {
      const message = e instanceof TikTokAdlibError ? e.message : "TikTok API did not answer";
      await admin.from("scan_request").update({ status: "failed", error: `TikTok API: ${message}`.slice(0, 200), completed_at: new Date().toISOString() }).eq("id", r.id);
      failed++;
      if (e instanceof TikTokAdlibError && (e.status === 401 || e.status === 403 || e.status === 429)) { cached = null; break; }
    }
  }
  return { done, failed };
}
