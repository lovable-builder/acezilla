"use server";
import { revalidatePath } from "next/cache";
import { createAdminClient } from "@/lib/supabase/admin";
import { requireWriter } from "@/lib/workspace";
import { ensureCategories } from "@/lib/trends";
import { createScannerToken } from "@/lib/scanner";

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

const MARKETS = ["allegro", "amazon", "aliexpress", "meta_ads", "google_ads", "tiktok"] as const;
export interface ScanItem { keyword: string; categoryId: string; marketplace: (typeof MARKETS)[number] }
/** "https://www.Lampy.pl/sklep" -> "lampy.pl"; anything that is not a plain domain -> null. */
const asDomain = (s: string) => { const d = s.trim().toLowerCase().replace(/^https?:\/\//, "").replace(/^www\./, "").split(/[/?#]/)[0] ?? ""; return /^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(d) ? d : null; };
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
      if (keyword.length < 2 || !valid.has(i.categoryId) || seen.has(key)) return [];
      seen.add(key);
      return [{ workspace_id: workspace.id, category_id: i.categoryId, keyword, marketplace }];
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
    revalidatePath("/connections/scanner");
    return { ok: true, queued: rows.length };
  } catch (e) { return { ok: false, error: e instanceof Error ? e.message : "Could not queue the scan" }; }
}
