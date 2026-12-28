import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { loadAllegroOfferDetail, loadWooProductPublic } from "@acezilla/connectors";
import { adRef, cleanAd, hasPhrase, listingRef, publicPage, type AdFacts, type AdSource, type KeywordDemand, type LandingFacts, type ListingFacts, type ListingSource } from "@acezilla/models";
import { allegroEnv, getAllegroAccessToken } from "@/lib/allegro";
import { likeExact } from "@/lib/explorer";

/**
 * Copy tab: reading one competitor listing or ad (through the Chrome scanner), your own listing (Allegro API or the shop's public
 * Store API), and the saved comparisons. Read-only towards every shop and ad platform.
 */

export type ReadState =
  | { state: "ready"; at: string }
  | { state: "waiting"; since: string }
  | { state: "failed"; error: string; at: string }
  | { state: "none" };

type JobKind = "listing" | "ad_detail" | "landing";

/** Where a job stands: a stored read wins; otherwise the newest scan_request for that key. */
export async function readState(db: SupabaseClient, ws: string, kind: JobKind, key: string, readAt: string | null): Promise<ReadState> {
  const { data } = await db.from("scan_request").select("status,error,created_at,completed_at").eq("workspace_id", ws).eq("marketplace", kind).eq("keyword", key).order("created_at", { ascending: false }).limit(1);
  const job = data?.[0];
  // A newer job than the stored read (Read again) shows as waiting.
  if (job && (job.status === "pending" || job.status === "claimed") && (!readAt || job.created_at > readAt)) return { state: "waiting", since: job.created_at as string };
  if (readAt) return { state: "ready", at: readAt };
  if (!job) return { state: "none" };
  if (job.status === "failed") return { state: "failed", error: (job.error as string | null) ?? "The scanner could not read the page", at: (job.completed_at as string | null) ?? (job.created_at as string) };
  return { state: "none" };
}

/** Asks the scanner to read one page, unless that page is already waiting. `key` is "allegro:123", "meta_ad:456" and so on. */
export async function queueRead(admin: SupabaseClient, ws: string, kind: JobKind, key: string, url: string): Promise<void> {
  const { data: busy } = await admin.from("scan_request").select("id").eq("workspace_id", ws).eq("marketplace", kind).eq("keyword", key).in("status", ["pending", "claimed"]).limit(1);
  if (busy?.length) return;
  await admin.from("scan_request").insert({ workspace_id: ws, category_id: null, keyword: key, marketplace: kind, search_term: url });
}

export async function loadRead<T>(db: SupabaseClient, ws: string, source: string, id: string): Promise<{ data: T; url: string | null; at: string } | null> {
  const { data } = await db.from("listing_read").select("data,url,read_at").eq("workspace_id", ws).eq("source", source).eq("external_id", id).maybeSingle();
  return data ? { data: data.data as T, url: (data.url as string | null) ?? null, at: data.read_at as string } : null;
}

// ---------------- your own listings ----------------

export interface MyListing { channel: "allegro" | "woocommerce"; id: string; name: string; price: number | null; image: string | null }

/** Your Allegro offers (newest counters) and published shop products. Market workspaces use their shop's listings. */
export async function loadMyListings(db: SupabaseClient, shopWs: string): Promise<MyListing[]> {
  const since = new Date(Date.now() - 10 * 86_400_000).toISOString().slice(0, 10);
  const [allegro, woo] = await Promise.all([
    db.from("offer_stats_snapshots").select("offer_id,name,price,image_url,day").eq("workspace_id", shopWs).eq("platform", "allegro").gte("day", since).order("day", { ascending: false }).limit(5000),
    db.from("store_product").select("external_id,name,price,image_url").eq("workspace_id", shopWs).eq("platform", "woocommerce").eq("status", "publish").limit(3000),
  ]);
  const seen = new Set<string>();
  const out: MyListing[] = [];
  for (const r of allegro.data ?? []) { const id = String(r.offer_id); if (seen.has(id)) continue; seen.add(id); out.push({ channel: "allegro", id, name: String(r.name ?? id), price: r.price === null ? null : Number(r.price), image: (r.image_url as string | null) ?? null }); }
  for (const r of woo.data ?? []) out.push({ channel: "woocommerce", id: String(r.external_id), name: String(r.name), price: r.price === null ? null : Number(r.price), image: (r.image_url as string | null) ?? null });
  return out;
}

/** Your listings closest to a competitor title first: how many of its words (4+ letters) each name shares. */
export function rankByTitle(list: MyListing[], title: string): MyListing[] {
  const words = [...new Set(title.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter((w) => w.length >= 4))];
  const score = (m: MyListing) => words.filter((w) => hasPhrase(m.name, w)).length;
  return [...list].sort((a, b) => score(b) - score(a) || a.name.localeCompare(b.name, "pl"));
}

/** One of your listings in full, read live: Allegro through your Allegro login, the shop through its public Store API. */
export async function readMyListing(admin: SupabaseClient, shopWs: string, channel: string, id: string): Promise<ListingFacts> {
  if (channel === "allegro") {
    if (!/^\d{6,14}$/.test(id)) throw new Error("Not an Allegro offer number");
    const { data: conn } = await admin.from("connection").select("id").eq("workspace_id", shopWs).eq("platform", "allegro").eq("status", "active").maybeSingle();
    if (!conn) throw new Error("Allegro is not connected for this shop");
    const token = await getAllegroAccessToken(admin, conn.id as string);
    return loadAllegroOfferDetail({ accessToken: token, sandbox: allegroEnv().sandbox, userAgent: allegroEnv().userAgent }, id);
  }
  if (channel === "woocommerce") {
    const { data: conn } = await admin.from("connection").select("external_user_id").eq("workspace_id", shopWs).eq("platform", "woocommerce").maybeSingle();
    const host = conn?.external_user_id as string | undefined;
    if (!host) throw new Error("The shop is not connected");
    return loadWooProductPublic(host, id);
  }
  throw new Error("Unknown listing");
}

/** The phrases people search for this keyword: the keyword and its autocomplete suggestions. */
export async function searchWords(db: SupabaseClient, ws: string, keyword: string | null): Promise<string[]> {
  if (!keyword) return [];
  const { data } = await db.from("keyword_check").select("demand").eq("workspace_id", ws).ilike("keyword", likeExact(keyword)).limit(1);
  const demand = data?.[0]?.demand as KeywordDemand | null;
  return [keyword, ...(demand?.suggestions ?? []).slice(0, 20)];
}

// ---------------- competitor listings and ads to pick from ----------------

export interface PickListing { source: ListingSource; id: string; url: string; name: string; image: string | null; price: number | null; units: number | null; unitsKind: string | null; reviews: number | null; keyword: string }
export interface PickAd { source: AdSource; id: string; url: string; advertiser: string; text: string | null; started: string | null; days: number | null; keyword: string; site: string | null; reach: string | null }

type RawOffer = { id: string; name?: string; url?: string | null; image?: string | null; price?: number | null; sold?: number | null; kind?: string | null; reviews?: number | null; text?: string | null; started?: string | null; site?: string | null; reach?: string | null };

/** Everything scanned in the last 60 days, newest reading per item. Shops give listings, ad libraries give ads. */
export async function loadPickables(db: SupabaseClient, ws: string): Promise<{ listings: PickListing[]; ads: PickAd[] }> {
  const since = new Date(Date.now() - 60 * 86_400_000).toISOString();
  const { data } = await db.from("market_snapshot").select("marketplace,keyword,scanned_at,offers").eq("workspace_id", ws).gte("scanned_at", since)
    .in("marketplace", ["allegro", "amazon", "aliexpress", "ceneo", "meta_ads", "tiktok_ads", "bing_ads"]).order("scanned_at", { ascending: true }).limit(2000);
  const listings = new Map<string, PickListing>();
  const ads = new Map<string, PickAd>();
  const today = Date.now();
  for (const s of data ?? []) {
    for (const o of (s.offers as RawOffer[]) ?? []) {
      if (!o.url) continue;
      if (s.marketplace === "meta_ads" || s.marketplace === "tiktok_ads" || s.marketplace === "bing_ads") {
        const ref = adRef(o.url);
        if (!ref) continue;
        const days = o.started && /^\d{4}-\d{2}-\d{2}$/.test(o.started) ? Math.max(0, Math.round((today - Date.parse(o.started)) / 86_400_000)) : null;
        // TikTok's list puts the advertiser in the text field.
        const advertiser = s.marketplace === "tiktok_ads" ? (o.text || o.name || "TikTok advertiser") : (o.name || "Advertiser");
        ads.set(`${ref.source}:${ref.id}`, { source: ref.source, id: ref.id, url: ref.url, advertiser: String(advertiser).slice(0, 80), text: s.marketplace === "tiktok_ads" ? null : (o.text ?? null), started: o.started ?? null, days, keyword: s.keyword as string, site: o.site ?? null, reach: o.reach ?? null });
      } else {
        const ref = listingRef(o.url);
        if (!ref) continue;
        listings.set(`${ref.source}:${ref.id}`, { source: ref.source, id: ref.id, url: ref.url, name: o.name ?? ref.id, image: o.image ?? null, price: o.price ?? null, units: o.sold ?? null, unitsKind: o.kind ?? null, reviews: o.reviews ?? null, keyword: s.keyword as string });
      }
    }
  }
  return { listings: [...listings.values()], ads: [...ads.values()] };
}

/**
 * Bing ads are already complete in Microsoft's library read on the server: the ad text, the advertiser's website and the reach
 * band. No scanner job is needed for the ad itself; its website is read as the landing page.
 */
export function bingAdFacts(p: PickAd): AdFacts | null {
  return cleanAd({ platform: "bing", advertiser: p.advertiser, texts: p.text ? [p.text] : [], landing: p.site ? publicPage(`https://${p.site.replace(/^https?:\/\//, "")}`) : null, started: p.started, format: "text", url: p.url });
}

export type { AdFacts, LandingFacts, ListingFacts };
