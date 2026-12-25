"use server";
import { revalidatePath } from "next/cache";
import { after } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { requireWriter } from "@/lib/workspace";
import { runRadar, scoreRadar } from "@/lib/radar";
import { checkKeyword, setTracked } from "../explore/actions";

type R = { ok: true; message?: string; href?: string } | { ok: false; message: string };
const fail = (e: unknown, fallback: string): R => ({ ok: false, message: e instanceof Error ? e.message : fallback });
const WATCH_MARKETS = ["allegro", "aliexpress", "ceneo", "meta_ads", "google_search"];

/** Moves a radar find to the watched keywords: checked now, scanned on the markets, refreshed every week. */
export async function watchRadarTerm(term: string): Promise<R> {
  try {
    const { workspace } = await requireWriter();
    const admin = createAdminClient();
    const { data: row } = await admin.from("radar_term").select("term").eq("workspace_id", workspace.id).eq("term", term).maybeSingle();
    if (!row) return { ok: false, message: "Unknown term" };
    const checked = await checkKeyword(term, WATCH_MARKETS);
    if (!checked.ok) return checked;
    if (checked.id) { const t = await setTracked(checked.id, true); if (!t.ok) return t; }
    await admin.from("radar_term").update({ status: "watched" }).eq("workspace_id", workspace.id).eq("term", term);
    revalidatePath("/trends/radar");
    return { ok: true, message: "Watching. The market scan is queued.", href: checked.id ? `/trends/explore?k=${checked.id}` : "/trends/explore" };
  } catch (e) { return fail(e, "Could not watch it"); }
}

/** Ignore (or bring back) a radar find. */
export async function setRadarStatus(term: string, status: "new" | "ignored"): Promise<R> {
  try {
    const { workspace } = await requireWriter();
    await createAdminClient().from("radar_term").update({ status }).eq("workspace_id", workspace.id).eq("term", term);
    revalidatePath("/trends/radar");
    return { ok: true };
  } catch (e) { return fail(e, "Could not change it"); }
}

/** Runs the radar now (normally every morning at 7:00). Google is asked at most once every 3 hours; it works in the background for about 2-4 minutes. */
export async function runRadarNow(): Promise<R> {
  try {
    const { workspace } = await requireWriter();
    const admin = createAdminClient();
    const { data: last } = await admin.from("radar_term").select("updated_at").eq("workspace_id", workspace.id).order("updated_at", { ascending: false }).limit(1).maybeSingle();
    if (last && Date.now() - new Date(last.updated_at as string).getTime() < 3 * 3600e3) {
      // Google was asked less than 3 hours ago: only finish the AI sorting and the 5-year history for what was collected.
      after(async () => { await scoreRadar(createAdminClient(), workspace.id, [], Date.now() + 270000); });
      return { ok: true, message: "Google was asked less than 3 hours ago, so this finishes sorting and reading history for today's finds. Reload in about 3 minutes." };
    }
    after(async () => { await runRadar(createAdminClient(), [workspace.id], 270000); });
    return { ok: true, message: "Started. New finds appear in about 3 minutes; reload the page then." };
  } catch (e) { return fail(e, "Could not start the radar"); }
}
