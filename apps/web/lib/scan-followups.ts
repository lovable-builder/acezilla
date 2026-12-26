import "server-only";
import { after } from "next/server";
import type { SupabaseClient } from "@supabase/supabase-js";
import { createAdminClient } from "@/lib/supabase/admin";
import { runTikTokApiScans, tiktokApiReady } from "@/lib/tiktok-adlib";

/** Marketplaces, comparison sites and big platforms that show up as Google bidders but are not competing shops. */
const NOT_COMPETITORS = /(^|\.)(allegro\.pl|ceneo\.pl|erli\.pl|amazon\.[a-z.]+|aliexpress\.[a-z.]+|olx\.pl|temu\.com|shein\.com|skapiec\.pl|price\.tube|google\.[a-z.]+|youtube\.com|facebook\.com|ebay\.[a-z.]+|empik\.com|kaufland\.pl)$/;

/**
 * The shops bidding on a keyword in Google search, looked up on Google Ads Transparency by website, so their ads show up
 * under Competitor ads. Skips shops already waiting or checked in the last 14 days; at most 8 per keyword. Marketplaces and price-comparison sites are left out: they are not shops you compete with.
 */
export async function queueTransparency(admin: SupabaseClient, ws: string, categoryId: string | null, hosts: string[]) {
  const domains = [...new Set(hosts.map((h) => h.toLowerCase().replace(/^www\./, "")).filter((h) => /^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(h) && !NOT_COMPETITORS.test(h)))].slice(0, 8);
  if (!domains.length) return 0;
  const since = new Date(Date.now() - 14 * 86400e3).toISOString();
  const [{ data: waiting }, { data: recent }] = await Promise.all([
    admin.from("scan_request").select("keyword").eq("workspace_id", ws).eq("marketplace", "google_ads").in("status", ["pending", "claimed"]).in("keyword", domains),
    admin.from("market_snapshot").select("keyword").eq("workspace_id", ws).eq("marketplace", "google_ads").gte("scanned_at", since).in("keyword", domains),
  ]);
  const skip = new Set([...(waiting ?? []), ...(recent ?? [])].map((r) => String(r.keyword)));
  const rows = domains.filter((d) => !skip.has(d)).map((keyword) => ({ workspace_id: ws, category_id: categoryId, keyword, marketplace: "google_ads" }));
  if (rows.length) await admin.from("scan_request").insert(rows);
  return rows.length;
}

/**
 * The shops advertising a keyword on Meta, looked up on TikTok's ad library by name, so you see which real competitors also
 * advertise there. Skips names already waiting or checked in the last 14 days; at most 6 per keyword.
 */
export async function queueTikTokFollowUp(admin: SupabaseClient, ws: string, categoryId: string | null, names: string[]) {
  if (!names.length) return 0;
  const since = new Date(Date.now() - 14 * 86400e3).toISOString();
  const [{ data: waiting }, { data: recent }] = await Promise.all([
    admin.from("scan_request").select("keyword").eq("workspace_id", ws).eq("marketplace", "tiktok_ads").in("status", ["pending", "claimed"]).in("keyword", names),
    admin.from("market_snapshot").select("keyword").eq("workspace_id", ws).eq("marketplace", "tiktok_ads").gte("scanned_at", since).in("keyword", names),
  ]);
  const skip = new Set([...(waiting ?? []), ...(recent ?? [])].map((r) => String(r.keyword).toLowerCase()));
  const rows = names.filter((n) => !skip.has(n.toLowerCase())).map((keyword) => ({ workspace_id: ws, category_id: categoryId, keyword, marketplace: "tiktok_ads" }));
  if (!rows.length) return 0;
  await admin.from("scan_request").insert(rows);
  if (tiktokApiReady()) after(() => runTikTokApiScans(createAdminClient(), ws).then(() => undefined));
  return rows.length;
}
