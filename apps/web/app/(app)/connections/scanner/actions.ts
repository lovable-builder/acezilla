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

/** Queues one search per niche keyword (the first two of each). The browser scanner picks them up while Chrome is open. */
export async function requestScan(): Promise<Result> {
  try {
    const { workspace } = await requireWriter();
    const admin = createAdminClient();
    const { count } = await admin.from("scan_request").select("id", { count: "exact", head: true }).eq("workspace_id", workspace.id).in("status", ["pending", "claimed"]);
    if ((count ?? 0) > 0) return { ok: false, error: "A scan is already waiting. Open Chrome with the scanner and let it finish." };
    const cats = await ensureCategories(admin, workspace.id);
    const rows = cats.flatMap((c) => c.keywords.filter((k) => k.trim().length >= 3).slice(0, 2).map((k) => ({ workspace_id: workspace.id, category_id: c.id, keyword: k.trim().slice(0, 80) }))).slice(0, MAX_PENDING);
    if (!rows.length) return { ok: false, error: "No keywords yet. Add some in Setup › Categories." };
    const { error } = await admin.from("scan_request").insert(rows);
    if (error) throw new Error(error.message);
    revalidatePath("/connections/scanner");
    return { ok: true, queued: rows.length };
  } catch (e) { return { ok: false, error: e instanceof Error ? e.message : "Could not queue the scan" }; }
}
