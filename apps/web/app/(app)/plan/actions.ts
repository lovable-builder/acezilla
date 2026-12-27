"use server";
import { revalidatePath } from "next/cache";
import { createAdminClient } from "@/lib/supabase/admin";
import { getWorkspaceContext, requireWriter } from "@/lib/workspace";
import { friendlyAiError, takeAiQuota } from "@/lib/ai-guard";
import { loadCustomerVoice } from "@/lib/voice";
import { analyzeMarket, buildPlanContext, clampBudget, computePlan, loadAnalysis, parseScope, readEconomics, scopeKey, writeCampaigns, type Phase } from "@/lib/media-plan";

/** Writes the AI campaign plan for a niche or checked keyword. Advisory only: nothing is sent to any ad platform. */
export async function writeMediaPlan(scopeRaw: string, monthlyRaw: number, phaseRaw: string, econ: Record<string, string> = {}): Promise<{ ok: boolean; message: string }> {
  try {
    const { workspace } = await requireWriter();
    const { supabase, current } = await getWorkspaceContext();
    if (!current || current.id !== workspace.id) return { ok: false, message: "No workspace" };
    const scope = parseScope(scopeRaw);
    if (!scope) return { ok: false, message: "Pick a niche or keyword first." };
    const ctx = await buildPlanContext(supabase, { id: workspace.id, currency: current.currency ?? "PLN", country: current.country }, scope);
    if (!ctx) return { ok: false, message: "That niche or keyword no longer exists." };
    const monthly = clampBudget(monthlyRaw);
    const phase: Phase = phaseRaw === "scale" ? "scale" : "launch";
    const input = readEconomics(econ, ctx);
    const ai = econ.ai === "0" ? null : await loadAnalysis(supabase, workspace.id, scope);
    const { scores, budget, forecast, signals } = computePlan(ctx, monthly, phase, input, ai?.analysis ?? null);
    if (!budget.lines.length) return { ok: false, message: "The budget is too small for any platform's minimum. Raise it first." };
    if (!(await takeAiQuota(workspace.id, "media"))) return { ok: false, message: "Today's limit of AI media plans is reached. Try again tomorrow." };
    try {
      const plan = await writeCampaigns({ ...ctx, signals }, scores, budget, input.econ, forecast);
      await createAdminClient().from("ai_summary").upsert({ workspace_id: workspace.id, kind: `media:${scopeKey(scope)}`, day: new Date().toISOString().slice(0, 10), content: { plan, monthly, phase }, created_at: new Date().toISOString() }, { onConflict: "workspace_id,kind,day" });
    } catch (e) { return { ok: false, message: friendlyAiError(e) }; }
    revalidatePath("/plan");
    return { ok: true, message: "Plan written." };
  } catch (e) { return { ok: false, message: e instanceof Error ? e.message : "Could not write the plan" }; }
}

/**
 * Runs the AI market analysis for a niche or keyword: trend, what sells and competitors' ads, read with your economics, to
 * decide the budget and the platforms before the split. Advisory only: nothing is sent to any ad platform.
 */
export async function analyzeMediaMarket(scopeRaw: string, phaseRaw: string, econ: Record<string, string> = {}): Promise<{ ok: boolean; message: string }> {
  try {
    const { workspace } = await requireWriter();
    const { supabase, current } = await getWorkspaceContext();
    if (!current || current.id !== workspace.id) return { ok: false, message: "No workspace" };
    const scope = parseScope(scopeRaw);
    if (!scope) return { ok: false, message: "Pick a niche or keyword first." };
    const ctx = await buildPlanContext(supabase, { id: workspace.id, currency: current.currency ?? "PLN", country: current.country }, scope);
    if (!ctx) return { ok: false, message: "That niche or keyword no longer exists." };
    const phase: Phase = phaseRaw === "scale" ? "scale" : "launch";
    const input = readEconomics(econ, ctx);
    if (!(await takeAiQuota(workspace.id, "mediaAnalysis"))) return { ok: false, message: "Today's limit of AI market analyses is reached. Try again tomorrow." };
    try {
      const voice = await loadCustomerVoice(supabase, workspace.id, ctx.signals.keywords).catch(() => null);
      const analysis = await analyzeMarket(ctx, input, phase, voice);
      const now = new Date().toISOString();
      await createAdminClient().from("ai_summary").upsert({ workspace_id: workspace.id, kind: `media-ai:${scopeKey(scope)}`, day: now.slice(0, 10), content: { analysis, econ, phase }, created_at: now }, { onConflict: "workspace_id,kind,day" });
    } catch (e) { return { ok: false, message: friendlyAiError(e) }; }
    revalidatePath("/plan");
    return { ok: true, message: "Market analysed." };
  } catch (e) { return { ok: false, message: e instanceof Error ? e.message : "Could not analyse the market" }; }
}
