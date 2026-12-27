"use server";
import { revalidatePath } from "next/cache";
import { after } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { requireWriter } from "@/lib/workspace";
import { ensureCategories } from "@/lib/trends";
import { createScannerToken } from "@/lib/scanner";
import { runTikTokApiScans, tiktokApiReady } from "@/lib/tiktok-adlib";
import { runBingScans } from "@/lib/bing-adlib";
import { asDomain } from "@/lib/domain";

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

const MARKETS = ["allegro", "amazon", "aliexpress", "meta_ads", "google_ads", "google_search", "tiktok", "tiktok_ads", "bing_ads", "ceneo", "forums"] as const;
/** categoryId may be empty: the search is then not tied to a niche (a competitor looked up in general). */
export interface ScanItem { keyword: string; categoryId: string; marketplace: (typeof MARKETS)[number] }
const TIKTOK_KEYWORD = "Trending hashtags in Poland";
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
    if (rows.some((r) => r.marketplace === "bing_ads")) after(() => runBingScans(createAdminClient(), workspace.id).then(() => undefined));
    revalidatePath("/connections/scanner");
    return { ok: true, queued: rows.length };
  } catch (e) { return { ok: false, error: e instanceof Error ? e.message : "Could not queue the scan" }; }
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

/** One request: "retry" puts a failed or stuck search back in the queue, "cancel" removes it. Stored results are kept. */
export async function changeScanRequest(id: string, what: "retry" | "cancel"): Promise<{ ok: boolean; error?: string }> {
  try {
    const { workspace } = await requireWriter();
    const admin = createAdminClient();
    if (what === "cancel") await admin.from("scan_request").delete().eq("workspace_id", workspace.id).eq("id", id);
    else {
      const { data: back } = await admin.from("scan_request").update({ status: "pending", error: null, claimed_at: null, started_at: null, completed_at: null }).eq("workspace_id", workspace.id).eq("id", id).select("marketplace");
      if (back?.some((r) => r.marketplace === "bing_ads")) after(() => runBingScans(createAdminClient(), workspace.id).then(() => undefined));
      if (tiktokApiReady() && back?.some((r) => r.marketplace === "tiktok_ads")) after(() => runTikTokApiScans(createAdminClient(), workspace.id).then(() => undefined));
    }
    revalidatePath("/connections/scanner");
    revalidatePath("/trends/explore");
    return { ok: true };
  } catch (e) { return { ok: false, error: e instanceof Error ? e.message : "Could not change the request" }; }
}
