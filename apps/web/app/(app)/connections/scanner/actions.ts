"use server";
import { revalidatePath } from "next/cache";
import { after } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { requireWriter } from "@/lib/workspace";
import { ensureCategories } from "@/lib/trends";
import { createScannerToken } from "@/lib/scanner";
import { runTikTokApiScans, tiktokApiReady } from "@/lib/tiktok-adlib";

type TokenResult = { ok: true; token: string } | { ok: false; error: string };
type Result = { ok: true; queued: number } | { ok: false; error: string };
const MAX_PENDING = 8;

/** Makes a new scanner token. The value is returned once and never stored in readable form. */
export async function makeScannerToken(): Promise<TokenResult> {
  try {
    const { workspace } = await requireWriter();
    const token = await createScannerToken(workspace.id);
    revalidatePath("/connections/scanner");
    return { ok: true, token };
  } catch (e) { return { ok: false, error: e instanceof Error ? e.message : "Could not create a token" }; }
}

export async function revokeScannerTokens(): Promise<{ ok: boolean }> {
  try {
    const { workspace } = await requireWriter();
    await createAdminClient().from("scanner_token").update({ revoked_at: new Date().toISOString() }).eq("workspace_id", workspace.id).is("revoked_at", null);
    revalidatePath("/connections/scanner");
    return { ok: true };
  } catch { return { ok: false }; }
}

const MARKETS = ["allegro", "amazon", "aliexpress", "meta_ads", "google_ads", "google_search", "tiktok", "tiktok_ads"] as const;
/** categoryId may be empty: the search is then not tied to a niche (a competitor looked up in general). */
export interface ScanItem { keyword: string; categoryId: string; marketplace: (typeof MARKETS)[number] }
/** "https://www.Lampy.pl/sklep" -> "lampy.pl"; anything that is not a plain domain -> null. */
const asDomain = (s: string) => { const d = s.trim().toLowerCase().replace(/^https?:\/\//, "").replace(/^www\./, "").split(/[/?#]/)[0] ?? ""; return /^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(d) ? d : null; };
const TIKTOK_KEYWORD = "Trending hashtags in Poland";
const SECOND_LEVEL = new Set(["com", "co", "net", "org", "edu", "gov", "biz", "info"]);
/** The brand inside a domain: "lampy.pl" -> "lampy", "sklep.rofhaus.com.pl" -> "rofhaus". TikTok searches advertisers by name. */
const brandOf = (domain: string) => { const l = domain.split("."); const i = l.length >= 3 && SECOND_LEVEL.has(l[l.length - 2]!) ? l.length - 3 : l.length - 2; return l[Math.max(0, i)] ?? domain; };

/** Queues exactly the searches the person ticked. The browser scanner picks them up while Chrome is open. */
export async function requestScan(items: ScanItem[]): Promise<Result> {
  try {
    const { workspace } = await requireWriter();
    const admin = createAdminClient();
    const cats = await ensureCategories(admin, workspace.id);
    const valid = new Set(cats.map((c) => c.id));
    const seen = new Set<string>();
    const rows = items.flatMap((i) => {
      const marketplace = (MARKETS as readonly string[]).includes(i.marketplace) ? i.marketplace : "allegro";
      // Google Ads Transparency is searched by competitor website; TikTok reads one list for all of Poland.
      const keyword = marketplace === "google_ads" ? asDomain(String(i.keyword ?? "")) ?? "" : marketplace === "tiktok" ? TIKTOK_KEYWORD : String(i.keyword ?? "").trim().replace(/\s+/g, " ").slice(0, 80);
      const key = `${marketplace}|${keyword.toLowerCase()}`;
      if (keyword.length < 2 || (i.categoryId && !valid.has(i.categoryId)) || seen.has(key)) return [];
      seen.add(key);
      return [{ workspace_id: workspace.id, category_id: i.categoryId || null, keyword, marketplace }];
    });
    if (!rows.length) return { ok: false, error: items.some((i) => i.marketplace === "google_ads") ? "Type a website like lampy.pl." : "Tick at least one search first." };
    if (rows.length > MAX_PENDING * 4) return { ok: false, error: `Pick at most ${MAX_PENDING * 4} searches at a time.` };
    // New searches join the queue behind the ones still running; the same search is never queued twice.
    const { data: waiting } = await admin.from("scan_request").select("keyword,marketplace").eq("workspace_id", workspace.id).in("status", ["pending", "claimed"]);
    const busy = new Set((waiting ?? []).map((w) => `${w.marketplace}|${String(w.keyword).toLowerCase()}`));
    if ((waiting ?? []).length >= 40) return { ok: false, error: "40 searches are already waiting. Let the scanner catch up first." };
    const fresh = rows.filter((r) => !busy.has(`${r.marketplace}|${r.keyword.toLowerCase()}`));
    if (!fresh.length) return { ok: false, error: "Those searches are already waiting in the queue." };
    rows.splice(0, rows.length, ...fresh);
    const { error } = await admin.from("scan_request").insert(rows);
    if (error) throw new Error(error.message);
    // With TikTok API keys set, TikTok ad searches are answered on the server right away instead of waiting for Chrome.
    if (tiktokApiReady() && rows.some((r) => r.marketplace === "tiktok_ads")) after(() => runTikTokApiScans(createAdminClient(), workspace.id).then(() => undefined));
    revalidatePath("/connections/scanner");
    return { ok: true, queued: rows.length };
  } catch (e) { return { ok: false, error: e instanceof Error ? e.message : "Could not queue the scan" }; }
}

export type AdLibrary = "google_ads" | "meta_ads" | "tiktok_ads";
/**
 * Looks a competitor up by website on every ticked ad library, without a keyword: Google Ads Transparency by domain, the
 * Meta Ad Library for ads that mention the website, and the TikTok Ad Library by advertiser name (the brand in the domain).
 * The niche is optional.
 */
export async function requestWebsiteScan(sites: string[], libraries: AdLibrary[], categoryId = ""): Promise<Result> {
  const domains = [...new Set(sites.map(asDomain).filter((d): d is string => !!d))].slice(0, 10);
  if (!domains.length) return { ok: false, error: "Type a website like lampy.pl." };
  const libs = libraries.filter((l) => l === "google_ads" || l === "meta_ads" || l === "tiktok_ads");
  if (!libs.length) return { ok: false, error: "Tick at least one ad library." };
  return requestScan(domains.flatMap((d) => libs.map((marketplace) => ({ keyword: marketplace === "tiktok_ads" ? brandOf(d) : d, categoryId, marketplace }))));
}

/**
 * Clears the request list. "waiting" cancels searches not finished yet (the scanner stops picking them up), "finished"
 * clears done and failed ones, "all" both. Scan results already stored are kept.
 */
export async function clearScanRequests(which: "waiting" | "finished" | "all"): Promise<{ ok: true; removed: number } | { ok: false; error: string }> {
  try {
    const { workspace } = await requireWriter();
    const statuses = which === "waiting" ? ["pending", "claimed"] : which === "finished" ? ["done", "failed"] : ["pending", "claimed", "done", "failed"];
    const { data, error } = await createAdminClient().from("scan_request").delete().eq("workspace_id", workspace.id).in("status", statuses).select("id");
    if (error) throw new Error(error.message);
    revalidatePath("/connections/scanner");
    return { ok: true, removed: (data ?? []).length };
  } catch (e) { return { ok: false, error: e instanceof Error ? e.message : "Could not clear the requests" }; }
}
