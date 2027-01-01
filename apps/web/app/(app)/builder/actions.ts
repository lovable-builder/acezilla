"use server";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { flash } from "@/lib/flash";
import { buildBuilderPrompt, buildSpec, BUILDER_MAX_TOKENS, BUILDER_SCHEMA, builderSystem, cleanBuilderInput, parseBuilderResponse } from "@acezilla/models";
import type { JsonSchema } from "@acezilla/llm";
import { AI_LIMITS, friendlyAiError, takeAiQuota } from "@/lib/ai-guard";
import { getLlm } from "@/lib/llm";
import { createAdminClient } from "@/lib/supabase/admin";
import { requireWriter } from "@/lib/workspace";

const back = (qs: string) => redirect(`/builder?${qs}`);
/** Errors stay on the page you are on (no reload: what you typed and opened stays) and show as a toast. */
const err = (msg: string) => flash(msg, "error");

/** Drafts a campaign plan and saves it as a draft. Suggest-only: nothing is sent to any ad platform. */
export async function createDraft(formData: FormData) {
  let id: string;
  try {
    const { workspace, user } = await requireWriter();
    const parsed = cleanBuilderInput({ ...Object.fromEntries(formData.entries()), items: formData.getAll("items").map(String) });
    if (!parsed.ok) return err(parsed.error);
    // Uploaded files must live in this workspace's own folder. Anything else is dropped.
    const input = { ...parsed.value, assets: parsed.value.assets.filter((x) => x.path.startsWith(`${workspace.id}/`)), cards: parsed.value.cards.filter((c) => !c.path || c.path.startsWith(`${workspace.id}/`)) };
    if (!(await takeAiQuota(workspace.id, "builder"))) return err(`You have used today's ${AI_LIMITS.builder} drafts for this workspace. It resets tomorrow.`);
    const output = await getLlm().generateJson({
      system: builderSystem(input.platform, input.format), user: buildBuilderPrompt(input), schema: BUILDER_SCHEMA as unknown as JsonSchema,
      maxOutputTokens: BUILDER_MAX_TOKENS, temperature: 0.7, validate: (raw) => parseBuilderResponse(input.platform, raw, input.format),
    });
    const withSpec = { ...output, spec: buildSpec(input, workspace.currency) };
    const { data, error } = await createAdminClient().from("campaign_draft").insert({ workspace_id: workspace.id, created_by: user.id, platform: input.platform, title: output.campaignName, brief: input, output: withSpec }).select("id").single();
    if (error || !data) throw new Error("Could not save the draft");
    id = data.id as string;
  } catch (e) {
    if (e instanceof Error && e.message === "NEXT_REDIRECT") throw e;
    return err(friendlyAiError(e));
  }
  revalidatePath("/builder");
  back(`draft=${id}`);
}

/** Records that a person reviewed and approved the draft. It still goes nowhere by itself: they copy it into the ad platform. */
export async function approveDraft(formData: FormData) {
  const id = String(formData.get("id") ?? "");
  try {
    const { workspace, user } = await requireWriter();
    if (!/^[0-9a-f-]{36}$/.test(id)) throw new Error("Unknown draft");
    const { error } = await createAdminClient().from("campaign_draft").update({ status: "approved", approved_by: user.id, approved_at: new Date().toISOString() }).eq("id", id).eq("workspace_id", workspace.id);
    if (error) throw new Error(error.message);
  } catch (e) { return err(e instanceof Error ? e.message : "Could not approve"); }
  revalidatePath("/builder");
  await flash("Draft approved. Copy it into the ad platform when you are ready.");
}

export async function deleteDraft(formData: FormData) {
  const id = String(formData.get("id") ?? "");
  try {
    const { workspace } = await requireWriter();
    if (!/^[0-9a-f-]{36}$/.test(id)) throw new Error("Unknown draft");
    const admin = createAdminClient();
    // Remove the files uploaded for the draft too, so nothing is left behind.
    const { data: d } = await admin.from("campaign_draft").select("brief").eq("id", id).eq("workspace_id", workspace.id).maybeSingle();
    const paths = ((d?.brief as { assets?: { path: string }[] } | null)?.assets ?? []).map((x) => x.path).filter((p) => p.startsWith(`${workspace.id}/`));
    if (paths.length) await admin.storage.from("creatives").remove(paths);
    const { error: delErr } = await admin.from("campaign_draft").delete().eq("id", id).eq("workspace_id", workspace.id);
    if (delErr) throw new Error(delErr.message);
  } catch (e) { return err(e instanceof Error ? e.message : "Could not delete"); }
  revalidatePath("/builder");
  back("notice=Draft+deleted");
}
