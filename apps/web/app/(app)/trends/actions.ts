"use server";
import { revalidatePath } from "next/cache";
import { requireWriter } from "@/lib/workspace";
import { runTrendJob } from "@/lib/trends";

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
