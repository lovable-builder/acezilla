"use server";
import { revalidatePath } from "next/cache";
import { requireWriter } from "@/lib/workspace";
import { ensureCategories, runTrendJob } from "@/lib/trends";
import { buildMarketEvidence, writeMarketBrief } from "@/lib/market-brief";
import { friendlyAiError, takeAiQuota } from "@/lib/ai-guard";
import { createAdminClient } from "@/lib/supabase/admin";
import { getWorkspaceContext } from "@/lib/workspace";

/** "Refresh now": the same job the weekly cron runs, for the active workspace only. */
export async function refreshTrends(): Promise<{ ok: boolean; message: string }> {
  try {
    const { workspace } = await requireWriter();
    const r = await runTrendJob(workspace.id);
    revalidatePath("/", "layout");
    return { ok: true, message: `${r.scores} weekly scores, ${r.drafts} new draft${r.drafts === 1 ? "" : "s"}, ${r.judged} past call${r.judged === 1 ? "" : "s"} checked.` };
  } catch (e) {
    return { ok: false, message: e instanceof Error ? e.message : "Could not refresh" };
  }
}

/** Writes the AI market brief for one niche and keeps it, so opening the page never costs a model call. Suggest-only. */
export async function generateMarketBrief(categoryId: string): Promise<{ ok: boolean; message: string }> {
  try {
    const { workspace } = await requireWriter();
    const { supabase, current } = await getWorkspaceContext();
    if (!current || current.id !== workspace.id) return { ok: false, message: "No workspace" };
    const cat = (await ensureCategories(supabase, workspace.id)).find((c) => c.id === categoryId);
    if (!cat) return { ok: false, message: "Unknown niche" };
    if (!(await takeAiQuota(workspace.id, "market"))) return { ok: false, message: "Today's limit of AI briefs is reached. Try again tomorrow." };
    const evidence = await buildMarketEvidence(supabase, { id: workspace.id, currency: current.currency }, cat);
    if (!evidence.topSellers.length && !evidence.metaAds.length && !evidence.autocomplete.length) return { ok: false, message: "Nothing scanned for this niche yet. Scan a few of its keywords first." };
    try {
      const brief = await writeMarketBrief(evidence);
      await createAdminClient().from("ai_summary").upsert({ workspace_id: workspace.id, kind: `market:${cat.id}`, day: new Date().toISOString().slice(0, 10), content: { brief, basedOn: { sellers: evidence.topSellers.length, metaKeywords: evidence.metaAds.length, competitors: evidence.googleCompetitors.length, hashtags: evidence.tiktokHashtags.length } }, created_at: new Date().toISOString() }, { onConflict: "workspace_id,kind,day" });
    } catch (e) { return { ok: false, message: friendlyAiError(e) }; }
    revalidatePath(`/trends/${cat.slug}`);
    return { ok: true, message: "Brief written." };
  } catch (e) { return { ok: false, message: e instanceof Error ? e.message : "Could not write the brief" }; }
}
