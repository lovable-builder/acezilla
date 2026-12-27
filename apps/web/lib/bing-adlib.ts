import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { weekStart } from "@acezilla/models";
import { marketFor } from "@/lib/market";
import { BING_COUNTRY, BingAdlibError, bingAdDetails, bingAdIsForDomain, bingAdUrl, bingSimplerTerms, searchBingAds, searchBingAdvertisers, type BingAd } from "@acezilla/connectors";
import { asDomain, looksLikeWebsite } from "@/lib/domain";

/**
 * Bing (and Copilot) search ads from Microsoft's public EU ad library. Free and keyless, so these scans always run on the
 * server and never go to the Chrome scanner. Read-only: nothing is ever written to Microsoft.
 */
/** Microsoft allows about 10 requests a minute, so run dates are read for the first 6 ads only, one after another. */
const DETAILS_FOR = 6;
const squash = (s: string) => s.toLowerCase().replace(/ł/g, "l").normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9]/g, "");
const host = (u: string) => u.toLowerCase().replace(/^https?:\/\//, "").replace(/^www\./, "").split(/[/?#]/)[0] ?? "";

/** True when an advertiser's name is the company typed ("Electro Prime" and "electroprime" match; 3+ letters needed). */
export function bingAdvertiserMatches(typed: string, advertiser: string): boolean {
  const t = squash(typed), a = squash(advertiser);
  return t.length >= 3 && a.length >= 3 && (a.includes(t) || t.includes(a));
}

/** What a competitor lookup finds: a website's own ads (by its links), or a company's ads (by advertiser name). */
async function competitorAds(typed: string, country: number): Promise<{ ads: BingAd[]; total: number }> {
  const domain = looksLikeWebsite(typed) ? asDomain(typed) : null;
  if (domain) {
    const r = await searchBingAds({ text: domain, country, limit: 24 });
    const ads = r.ads.filter((a) => bingAdIsForDomain(a, domain));
    return { ads, total: ads.length };
  }
  const advertisers = (await searchBingAdvertisers(typed)).filter((a) => bingAdvertiserMatches(typed, a.name)).slice(0, 3);
  const found: BingAd[] = [];
  for (const a of advertisers) for (const ad of (await searchBingAds({ advertiserId: a.id, country, limit: 24 })).ads) if (!found.some((x) => x.id === ad.id)) found.push(ad);
  return { ads: found, total: found.length };
}

/** Claims waiting Bing scans and answers them: one market_snapshot each, in the shape the other ad libraries use (sold = days running). */
export async function runBingScans(admin: SupabaseClient, ws: string, limit = 10): Promise<{ done: number; failed: number }> {
  const { data: queue } = await admin.from("scan_request").select("id,keyword,category_id,competitor,search_term").eq("workspace_id", ws).eq("marketplace", "bing_ads").eq("status", "pending").order("created_at").limit(limit);
  let done = 0; let failed = 0;
  const m = await marketFor(admin, ws);
  const country = BING_COUNTRY[m.code];
  for (const r of queue ?? []) {
    const now = new Date().toISOString();
    const { data: got } = await admin.from("scan_request").update({ status: "claimed", claimed_at: now, started_at: now }).eq("id", r.id).eq("status", "pending").select("id");
    if (!got?.length) continue;
    try {
      const keyword = String(r.keyword);
      let res: { ads: BingAd[]; total: number };
      if (r.competitor) res = await competitorAds(String(r.competitor), country);
      else {
        res = await searchBingAds({ text: String(r.search_term || keyword), country, limit: 24 });
        // No ads: Microsoft needs every word as written, so try the first two words, then the first word (ads count for the keyword).
        for (const simpler of r.search_term ? [] : bingSimplerTerms(keyword)) {
          if (res.ads.length) break;
          res = await searchBingAds({ text: simpler, country, limit: 24 });
        }
      }
      // Run dates for the first ads (one request each); the rest keep only what the list gives.
      const details = new Map<string, Awaited<ReturnType<typeof bingAdDetails>>>();
      for (const a of res.ads.slice(0, DETAILS_FOR)) details.set(a.id, await bingAdDetails(a.id, m.name).catch(() => null));
      const offers = res.ads.map((a) => {
        const d = details.get(a.id) ?? null;
        const until = d?.ended ? Date.parse(`${d.ended}T00:00:00Z`) : Date.now();
        const days = d?.started ? Math.max(1, Math.round((until - Date.parse(`${d.started}T00:00:00Z`)) / 86400e3)) : null;
        return {
          id: a.id, name: a.advertiser || "Bing advertiser", text: [a.title, a.description].filter(Boolean).join(" — ").slice(0, 400) || null,
          price: null, sold: days, kind: null, reviews: null, rating: null, views: null, sponsored: true,
          url: bingAdUrl(a.id), image: a.image, started: d?.started ?? null, ended: d?.ended ?? null, reach: d?.impressions ?? null,
          site: host(a.destinationUrl ?? a.displayUrl) || null,
        };
      }).sort((x, y) => (y.sold ?? -1) - (x.sold ?? -1));
      const { error: saveError } = await admin.from("market_snapshot").insert({
        workspace_id: ws, category_id: r.category_id, marketplace: "bing_ads", keyword, competitor: r.competitor ?? null, week: weekStart(new Date()),
        offer_total: Math.max(res.total, offers.length), cards: offers.length, median_price: null, sponsored_share: offers.length ? 1 : null, offers,
      });
      if (saveError) throw new BingAdlibError(`could not save: ${saveError.message}`, 500);
      await admin.from("scan_request").update({ status: "done", completed_at: new Date().toISOString() }).eq("id", r.id);
      done++;
    } catch (e) {
      const message = e instanceof BingAdlibError ? e.message : "Microsoft's ad library did not answer";
      await admin.from("scan_request").update({ status: "failed", error: `Bing: ${message}`.slice(0, 200), completed_at: new Date().toISOString() }).eq("id", r.id);
      failed++;
      if (e instanceof BingAdlibError && e.status === 429) break;
    }
  }
  return { done, failed };
}
