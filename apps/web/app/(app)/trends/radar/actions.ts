"use server";
import { revalidatePath } from "next/cache";
import { after } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { getWorkspaceContext, requireWriter } from "@/lib/workspace";
import { backfillForecasts, runRadar, scoreRadar, watchedTerms } from "@/lib/radar";
import { RADAR_ANALYSIS_SCHEMA, RADAR_ANALYSIS_SYSTEM, RADAR_BRIEF_SCHEMA, RADAR_BRIEF_SYSTEM, buildRadarAnalysisPrompt, buildRadarBriefPrompt, marketOf, parseRadarAnalysis, parseRadarBrief, radarTiming, type RiseShape } from "@acezilla/models";
import type { JsonSchema } from "@acezilla/llm";
import { getLlm } from "@/lib/llm";
import { friendlyAiError, takeAiQuota } from "@/lib/ai-guard";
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
    after(async () => { await runRadar(createAdminClient(), [{ id: workspace.id, country: workspace.country }], 270000); });
    return { ok: true, message: "Started. New finds appear in about 3 minutes; reload the page then." };
  } catch (e) { return fail(e, "Could not start the radar"); }
}

/** Forecasts the finds you ticked (up to 40 a press), in the background. */
export async function forecastSelected(terms: string[]): Promise<R> {
  try {
    const { workspace } = await requireWriter();
    const picked = [...new Set((Array.isArray(terms) ? terms : []).filter((t): t is string => typeof t === "string" && t.length > 0 && t.length <= 200))].slice(0, 40);
    if (!picked.length) return { ok: false, message: "Tick at least one find first." };
    after(async () => { await backfillForecasts(createAdminClient(), workspace.id, Date.now() + 280000, picked); });
    const mins = Math.max(1, Math.ceil((picked.length * 4) / 60));
    return { ok: true, message: `Forecasting ${picked.length} find${picked.length === 1 ? "" : "s"}. Reload in about ${mins} minute${mins === 1 ? "" : "s"}.` };
  } catch (e) { return fail(e, "Could not start the forecasts"); }
}

const todayIso = () => new Date().toISOString().slice(0, 10);

/** AI analysis of one find for selling and content: verdict, buyers, timing, sourcing, titles, video ideas, bundle, risks. */
export async function analyseRadarTerm(term: string): Promise<R> {
  try {
    const { workspace } = await requireWriter();
    const admin = createAdminClient();
    const { data: r } = await admin.from("radar_term").select("term,en,product_category,fits,level,best_growth,breakout,windows,shape").eq("workspace_id", workspace.id).eq("term", term).maybeSingle();
    if (!r) return { ok: false, message: "Unknown term" };
    if (!(await takeAiQuota(workspace.id, "market"))) return { ok: false, message: "Today's AI limit is reached. Try again tomorrow." };
    const shape = (r.shape as RiseShape | null) ?? null;
    const today = todayIso();
    const { niches } = await watchedTerms(admin, workspace.id);
    try {
      const analysis = await getLlm(marketOf(workspace.country)).generateJson({
        system: RADAR_ANALYSIS_SYSTEM, schema: RADAR_ANALYSIS_SCHEMA as unknown as JsonSchema, maxOutputTokens: 3000, temperature: 0.3, validate: parseRadarAnalysis,
        user: buildRadarAnalysisPrompt({ term: r.term as string, en: (r.en as string | null) ?? null, category: (r.product_category as string | null) ?? null, fitsShop: (r.fits as boolean | null) ?? null, level: r.level as string, growthPct: Number(r.best_growth), breakout: !!r.breakout, windows: (r.windows as string[]) ?? [], shape: shape ? { kind: shape.kind, growthPct: shape.growthPct, vsNormal: shape.vsNormal, yoyPct: shape.yoyPct, peakMonth: shape.peakMonth } : null, timing: radarTiming(shape, today), today, sellerNiches: niches }),
      });
      await admin.from("radar_term").update({ analysis, analysis_at: new Date().toISOString() }).eq("workspace_id", workspace.id).eq("term", term);
    } catch (e) { return { ok: false, message: friendlyAiError(e) }; }
    revalidatePath("/trends/radar");
    return { ok: true };
  } catch (e) { return fail(e, "Could not analyse it"); }
}

/** AI market summary over the strongest product finds: themes, what to prepare and when, content ideas, warnings. */
export async function writeRadarBrief(): Promise<R> {
  try {
    const { workspace } = await requireWriter();
    const admin = createAdminClient();
    const { data } = await admin.from("radar_term").select("term,en,product_category,fits,level,best_growth,breakout,shape").eq("workspace_id", workspace.id).eq("product", true).neq("status", "ignored").neq("level", "quiet").order("rank", { ascending: false }).limit(60);
    if (!data?.length) return { ok: false, message: "No product finds yet. Run the radar first." };
    if (!(await takeAiQuota(workspace.id, "market"))) return { ok: false, message: "Today's AI limit is reached. Try again tomorrow." };
    const today = todayIso();
    const finds = data.map((r) => {
      const shape = (r.shape as RiseShape | null) ?? null;
      const t = radarTiming(shape, today);
      return { term: r.term, en: r.en, category: r.product_category, fitsShop: r.fits, level: r.level, growthPct: r.best_growth, breakout: r.breakout, trendKind: shape?.kind ?? "history not read yet", timing: { kind: t.kind, peak: t.peak, stockBy: t.stockBy, contentFrom: t.contentFrom, adsFrom: t.adsFrom } };
    });
    const { niches } = await watchedTerms(admin, workspace.id);
    try {
      const brief = await getLlm(marketOf(workspace.country)).generateJson({ system: RADAR_BRIEF_SYSTEM, user: buildRadarBriefPrompt(finds, niches, today), schema: RADAR_BRIEF_SCHEMA as unknown as JsonSchema, maxOutputTokens: 4000, temperature: 0.3, validate: parseRadarBrief });
      await admin.from("radar_brief").insert({ workspace_id: workspace.id, brief });
    } catch (e) { return { ok: false, message: friendlyAiError(e) }; }
    revalidatePath("/trends/radar");
    return { ok: true };
  } catch (e) { return fail(e, "Could not write the summary"); }
}

export interface RadarProgress { found: number; forecasted: number; terms: string[]; top: { term: string; liftPct: number | null; peakWeek: string | null; orderBy: string | null }[] }

/** What the radar has done since a moment: finds it updated, forecasts it built, and the strongest new forecasts (for the animation). */
export async function radarProgress(since: string, only: string[] | null): Promise<RadarProgress | null> {
  try {
    const { supabase, current } = await getWorkspaceContext();
    if (!current || Number.isNaN(Date.parse(since))) return null;
    const picked = Array.isArray(only) ? only.filter((t): t is string => typeof t === "string").slice(0, 40) : null;
    let shaped = supabase.from("radar_term").select("term,shape").eq("workspace_id", current.id).gte("shape_at", since).limit(80);
    if (picked) shaped = shaped.in("term", picked);
    const [{ count }, { data: fresh }, { data: forecasts }] = await Promise.all([
      supabase.from("radar_term").select("term", { count: "exact", head: true }).eq("workspace_id", current.id).gte("updated_at", since),
      supabase.from("radar_term").select("term").eq("workspace_id", current.id).eq("product", true).gte("updated_at", since).order("rank", { ascending: false }).limit(10),
      shaped,
    ]);
    const today = todayIso();
    const top = (forecasts ?? []).flatMap((r) => {
      const shape = (r.shape as RiseShape | null) ?? null;
      const f = shape?.forecast;
      if (!f) return [];
      const t = radarTiming(shape, today);
      return [{ term: r.term as string, liftPct: f.liftPct, peakWeek: f.peakWeek, orderBy: t.orderBy ?? t.stockBy ?? null }];
    }).sort((a, b) => (b.liftPct ?? -1) - (a.liftPct ?? -1)).slice(0, 5);
    return { found: picked ? 0 : count ?? 0, forecasted: (forecasts ?? []).filter((r) => (r.shape as RiseShape | null)?.forecast).length, terms: picked ?? (fresh ?? []).map((r) => r.term as string), top };
  } catch { return null; }
}
