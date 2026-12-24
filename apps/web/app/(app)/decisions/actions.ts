"use server";
import { revalidatePath } from "next/cache";
import { createAdminClient } from "@/lib/supabase/admin";
import { requireWriter } from "@/lib/workspace";

/**
 * Suggest-only: these only record the person's decision in our own tables (suggestion, approval, audit_log).
 * Nothing here calls an ad platform. "Applied" is the person saying they made the change themselves.
 */
async function load(id: string) {
  const { supabase, workspace, user } = await requireWriter();
  const { data: rec } = await supabase.from("budget_recommendations").select("id,category_id,week,platform,suggested_shift_pct,rationale,status,suggestion_id").eq("id", id).eq("workspace_id", workspace.id).maybeSingle();
  if (!rec) throw new Error("Draft not found");
  return { rec, workspace, user, admin: createAdminClient() };
}

export async function approveDraft(id: string): Promise<{ ok: boolean; message?: string }> {
  try {
    const { rec, workspace, user, admin } = await load(id);
    if (rec.status !== "draft") return { ok: false, message: "This draft was already decided." };
    const { data: sug, error: e1 } = await admin.from("suggestion").insert({ workspace_id: workspace.id, source: "trend", payload: { recommendation_id: rec.id, platform: rec.platform, shift_pct: rec.suggested_shift_pct, week: rec.week }, confidence: null }).select("id").single();
    if (e1 || !sug) throw new Error(e1?.message ?? "Could not record the decision");
    const now = new Date().toISOString();
    await admin.from("approval").insert({ workspace_id: workspace.id, suggestion_id: sug.id, approver: user.id, status: "approved", decided_at: now, idempotency_key: `trend:${rec.id}:approve` });
    await admin.from("audit_log").insert({ workspace_id: workspace.id, actor: user.id, action: "trend.approve", detail: { recommendation_id: rec.id, platform: rec.platform, shift_pct: rec.suggested_shift_pct }, ok: true });
    await admin.from("budget_recommendations").update({ status: "approved", decided_by: user.id, decided_at: now, suggestion_id: sug.id }).eq("id", rec.id).eq("status", "draft");
    revalidatePath("/", "layout");
    return { ok: true };
  } catch (e) { return { ok: false, message: e instanceof Error ? e.message : "Failed" }; }
}

export async function rejectDraft(id: string, reason: string): Promise<{ ok: boolean; message?: string }> {
  try {
    const { rec, workspace, user, admin } = await load(id);
    if (rec.status !== "draft") return { ok: false, message: "This draft was already decided." };
    const now = new Date().toISOString();
    await admin.from("audit_log").insert({ workspace_id: workspace.id, actor: user.id, action: "trend.reject", detail: { recommendation_id: rec.id, reason: reason.slice(0, 300) }, ok: true });
    await admin.from("budget_recommendations").update({ status: "rejected", decided_by: user.id, decided_at: now, reject_reason: reason.slice(0, 300) || null }).eq("id", rec.id).eq("status", "draft");
    revalidatePath("/", "layout");
    return { ok: true };
  } catch (e) { return { ok: false, message: e instanceof Error ? e.message : "Failed" }; }
}

export async function markApplied(id: string): Promise<{ ok: boolean; message?: string }> {
  try {
    const { rec, workspace, user, admin } = await load(id);
    if (rec.status !== "approved") return { ok: false, message: "Approve the draft first." };
    const now = new Date().toISOString();
    await admin.from("audit_log").insert({ workspace_id: workspace.id, actor: user.id, action: "trend.applied", detail: { recommendation_id: rec.id }, ok: true });
    await admin.from("budget_recommendations").update({ status: "applied", applied_at: now }).eq("id", rec.id).eq("status", "approved");
    revalidatePath("/", "layout");
    return { ok: true };
  } catch (e) { return { ok: false, message: e instanceof Error ? e.message : "Failed" }; }
}
