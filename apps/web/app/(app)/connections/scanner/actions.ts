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

export interface ScanItem { keyword: string; categoryId: string; marketplace: "allegro" | "amazon" }

/** Queues exactly the searches the person ticked. The browser scanner picks them up while Chrome is open. */
export async function requestScan(items: ScanItem[]): Promise<Result> {
  try {
    const { workspace } = await requireWriter();
    const admin = createAdminClient();
    const cats = await ensureCategories(admin, workspace.id);
    const valid = new Set(cats.map((c) => c.id));
    const seen = new Set<string>();
    const rows = items.flatMap((i) => {
      const keyword = String(i.keyword ?? "").trim().replace(/\s+/g, " ").slice(0, 80);
      const marketplace = i.marketplace === "amazon" ? "amazon" : "allegro";
      const key = `${marketplace}|${keyword.toLowerCase()}`;
      if (keyword.length < 2 || !valid.has(i.categoryId) || seen.has(key)) return [];
      seen.add(key);
      return [{ workspace_id: workspace.id, category_id: i.categoryId, keyword, marketplace }];
    });
    if (!rows.length) return { ok: false, error: "Tick at least one search first." };
    if (rows.length > MAX_PENDING * 2) return { ok: false, error: `Pick at most ${MAX_PENDING * 2} searches at a time.` };
    const { count } = await admin.from("scan_request").select("id", { count: "exact", head: true }).eq("workspace_id", workspace.id).in("status", ["pending", "claimed"]);
    if ((count ?? 0) > 0) return { ok: false, error: "Searches are already waiting. Let the scanner finish them first." };
    const { error } = await admin.from("scan_request").insert(rows);
    if (error) throw new Error(error.message);
    revalidatePath("/connections/scanner");
    return { ok: true, queued: rows.length };
  } catch (e) { return { ok: false, error: e instanceof Error ? e.message : "Could not queue the scan" }; }
}
