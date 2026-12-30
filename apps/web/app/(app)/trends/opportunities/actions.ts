"use server";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { OPP_SOURCES } from "@acezilla/models";
import { createAdminClient } from "@/lib/supabase/admin";
import { requireWriter } from "@/lib/workspace";
import { AI_LIMITS, friendlyAiError, takeAiQuota } from "@/lib/ai-guard";
import { generateBrief, matchPrices, matchProducts } from "@/lib/opportunities";

const rethrow = (e: unknown) => { if ((e as { digest?: string })?.digest?.startsWith("NEXT_REDIRECT")) throw e; };
function back(q: Record<string, string>, hash = ""): never { return redirect(`/trends/opportunities?${new URLSearchParams(q)}${hash}`); }
const STATUSES = ["tried", "sold", "flop", "skip"] as const;

/** Tried / Sold well / Didn't sell / Skip on one product. "clear" removes the mark. Read-only for acezilla: nothing leaves the app. */
export async function setFeedback(form: FormData) {
  const v = String(form.get("v") ?? "");
  const key = String(form.get("key") ?? "").slice(0, 120);
  try {
    const { workspace, user } = await requireWriter();
    const status = String(form.get("status") ?? "");
    const admin = createAdminClient();
    if (!key) back({ error: "Pick a product." });
    if (status === "clear") await admin.from("opportunity_feedback").delete().eq("workspace_id", workspace.id).eq("key", key);
    else if ((STATUSES as readonly string[]).includes(status)) {
      const signals = String(form.get("signals") ?? "").split(",").filter((s) => (OPP_SOURCES as string[]).includes(s));
      await admin.from("opportunity_feedback").upsert({
        workspace_id: workspace.id, key, name: String(form.get("name") ?? key).slice(0, 120), status, signals,
        score: Number(form.get("score")) || null, updated_at: new Date().toISOString(), updated_by: user.id,
      }, { onConflict: "workspace_id,key" });
    } else back({ error: "Unknown choice." });
  } catch (e) { rethrow(e); back({ error: e instanceof Error ? e.message.slice(0, 200) : "Could not save" }); }
  revalidatePath("/trends/opportunities");
  revalidatePath("/dashboard");
  back(v ? { v } : {}, `#op-${key.replace(/[^a-z0-9]+/gi, "-")}`);
}

/** Groups new names into products, then writes this week's brief again. */
export async function refreshBrief() {
  let note = "";
  try {
    const { workspace } = await requireWriter();
    const admin = createAdminClient();
    if (!(await takeAiQuota(workspace.id, "opportunities"))) back({ error: `You have written today's ${AI_LIMITS.opportunities} briefs for this workspace. It resets tomorrow.` });
    const m = await matchProducts(admin, workspace.id, 3);
    await matchPrices(admin, workspace.id, 3);
    try { const b = await generateBrief(admin, workspace.id); note = `New brief: ${b.moves.length} moves.${m.matched ? ` ${m.matched} names matched to products.` : ""}`; }
    catch (e) { rethrow(e); back({ error: e instanceof Error && !("kind" in e) ? e.message : friendlyAiError(e) }); }
  } catch (e) { rethrow(e); back({ error: e instanceof Error ? e.message.slice(0, 200) : "Could not write the brief" }); }
  revalidatePath("/trends/opportunities");
  revalidatePath("/dashboard");
  back({ note });
}

/** Matches names from different shops and languages to the same product now (AI, 40 names a call). */
export async function matchNow() {
  let note = "";
  try {
    const { workspace } = await requireWriter();
    const admin = createAdminClient();
    const m = await matchProducts(admin, workspace.id, 6);
    const pr = await matchPrices(admin, workspace.id, 4);
    note = m.calls + pr.calls === 0 ? "Nothing new to match, or the AI could not be reached / today's limit is used." : `Matched ${m.matched} names to products and checked prices for ${pr.priced} keywords${m.left || pr.left ? ` (${m.left + pr.left} left, press again)` : ""}.`;
  } catch (e) { rethrow(e); back({ error: e instanceof Error ? e.message.slice(0, 200) : "Could not match" }); }
  revalidatePath("/trends/opportunities");
  back({ note });
}
