"use server";
import { revalidatePath } from "next/cache";
import { requireWriter } from "@/lib/workspace";
import { ensureCategories, runTrendJob } from "@/lib/trends";
import { buildMarketEvidence, writeMarketBrief } from "@/lib/market-brief";
import { friendlyAiError, takeAiQuota } from "@/lib/ai-guard";
import { createAdminClient } from "@/lib/supabase/admin";
import { getWorkspaceContext } from "@/lib/workspace";
import { likeExact } from "@/lib/explorer";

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
    const evidence = await buildMarketEvidence(supabase, { id: workspace.id, currency: current.currency, country: current.country }, cat);
    if (!evidence.topSellers.length && !evidence.metaAds.length && !evidence.autocomplete.length) return { ok: false, message: "Nothing scanned for this niche yet. Scan a few of its keywords first." };
    try {
      const brief = await writeMarketBrief(evidence);
      await createAdminClient().from("ai_summary").upsert({ workspace_id: workspace.id, kind: `market:${cat.id}`, day: new Date().toISOString().slice(0, 10), content: { brief, basedOn: { sellers: evidence.topSellers.length, metaKeywords: evidence.metaAds.length, competitors: evidence.googleCompetitors.length, hashtags: evidence.tiktokHashtags.length } }, created_at: new Date().toISOString() }, { onConflict: "workspace_id,kind,day" });
    } catch (e) { return { ok: false, message: friendlyAiError(e) }; }
    revalidatePath(`/trends/${cat.slug}`);
    return { ok: true, message: "Brief written." };
  } catch (e) { return { ok: false, message: e instanceof Error ? e.message : "Could not write the brief" }; }
}

type R = { ok: boolean; message?: string };
const fail = (e: unknown, m: string): R => ({ ok: false, message: e instanceof Error ? e.message : m });
const clean = (s: string) => s.replace(/\s+/g, " ").trim();
const slugOf = (s: string) => s.toLowerCase().normalize("NFKD").replace(/[\u0300-\u036f]/g, "").replace(/ł/g, "l").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40) || "niche";

/** A slug no other niche of the workspace uses: "materac-dmuchany", then "materac-dmuchany-2" and so on. */
async function freeSlug(ws: string, name: string): Promise<string> {
  const base = slugOf(name);
  const { data } = await createAdminClient().from("categories").select("slug").eq("workspace_id", ws).like("slug", `${base}%`);
  const used = new Set((data ?? []).map((r) => r.slug as string));
  if (!used.has(base)) return base;
  for (let i = 2; ; i++) if (!used.has(`${base}-${i}`)) return `${base}-${i}`;
}

function bump(slug?: string) {
  revalidatePath("/trends"); revalidatePath("/trends/explore");
  if (slug) revalidatePath(`/trends/${slug}`);
}

/** A new niche on the Trends board, with its first tracked words. Scored by the next refresh. */
export async function createNiche(rawName: string, rawKeywords: string[] = []): Promise<R & { slug?: string; id?: string }> {
  try {
    const { workspace } = await requireWriter();
    const name = clean(rawName).slice(0, 60);
    if (name.length < 2) return { ok: false, message: "Give the niche a name." };
    const admin = createAdminClient();
    await ensureCategories(admin, workspace.id);
    const keywords = [...new Set(rawKeywords.map((k) => clean(k).toLowerCase()).filter((k) => k.length >= 2))].slice(0, 30);
    const slug = await freeSlug(workspace.id, name);
    const { data, error } = await admin.from("categories").insert({ workspace_id: workspace.id, slug, name, keywords, wiki_articles: [] }).select("id").single();
    if (error) throw new Error(error.message);
    bump(slug);
    return { ok: true, message: `Niche “${name}” added`, slug, id: data.id as string };
  } catch (e) { return fail(e, "Could not add the niche"); }
}

export async function renameNiche(id: string, rawName: string): Promise<R> {
  try {
    const { workspace } = await requireWriter();
    const name = clean(rawName).slice(0, 60);
    if (name.length < 2) return { ok: false, message: "Give the niche a name." };
    const { data } = await createAdminClient().from("categories").update({ name }).eq("id", id).eq("workspace_id", workspace.id).select("slug").maybeSingle();
    bump(data?.slug as string | undefined);
    return { ok: true, message: "Renamed" };
  } catch (e) { return fail(e, "Could not rename"); }
}

/**
 * Deletes a niche with its scores, signals, budget drafts and track record.
 * Scan results stay (they belong to the keywords); they are just no longer tied to this niche.
 */
export async function deleteNiche(id: string): Promise<R> {
  try {
    const { workspace } = await requireWriter();
    const admin = createAdminClient();
    const { count } = await admin.from("categories").select("*", { count: "exact", head: true }).eq("workspace_id", workspace.id);
    if ((count ?? 0) <= 1) return { ok: false, message: "Keep at least one niche. Add another first, then delete this one." };
    const { error } = await admin.from("categories").delete().eq("id", id).eq("workspace_id", workspace.id);
    if (error) throw new Error(error.message);
    bump();
    return { ok: true, message: "Niche deleted" };
  } catch (e) { return fail(e, "Could not delete the niche"); }
}

/** Adds or removes one tracked word of a niche. */
export async function setNicheKeyword(id: string, rawKeyword: string, on: boolean): Promise<R> {
  try {
    const { workspace } = await requireWriter();
    const admin = createAdminClient();
    const { data: cat } = await admin.from("categories").select("slug,keywords").eq("id", id).eq("workspace_id", workspace.id).maybeSingle();
    if (!cat) return { ok: false, message: "Unknown niche" };
    const k = clean(rawKeyword).toLowerCase();
    if (k.length < 2) return { ok: false, message: "Type a word or phrase." };
    const have = (cat.keywords as string[]) ?? [];
    const next = on ? (have.some((x) => x.toLowerCase() === k) ? have : [...have, k]) : have.filter((x) => x.toLowerCase() !== k);
    if (next.length > 30) return { ok: false, message: "A niche can hold up to 30 words." };
    await admin.from("categories").update({ keywords: next }).eq("id", id).eq("workspace_id", workspace.id);
    if (on) await admin.from("market_snapshot").update({ category_id: id }).eq("workspace_id", workspace.id).ilike("keyword", likeExact(k)).is("category_id", null);
    bump(cat.slug as string);
    return { ok: true };
  } catch (e) { return fail(e, "Could not change the words"); }
}

/**
 * Tracks a checked keyword and files it under a niche on the Trends board in one step:
 * an existing niche (its id) or "new" (a niche named after the keyword). Untracking leaves the niche alone.
 */
export async function trackKeyword(checkId: string, tracked: boolean, niche?: string): Promise<R & { slug?: string }> {
  try {
    const { workspace } = await requireWriter();
    const admin = createAdminClient();
    const { data: row } = await admin.from("keyword_check").select("keyword").eq("id", checkId).eq("workspace_id", workspace.id).maybeSingle();
    if (!row) return { ok: false, message: "Unknown keyword" };
    if (tracked) {
      const { count } = await admin.from("keyword_check").select("*", { count: "exact", head: true }).eq("workspace_id", workspace.id).eq("tracked", true);
      if ((count ?? 0) >= 25) return { ok: false, message: "You can track up to 25 keywords. Untrack one first." };
    }
    await admin.from("keyword_check").update({ tracked, tracked_at: tracked ? new Date().toISOString() : null }).eq("id", checkId).eq("workspace_id", workspace.id);
    let slug: string | undefined;
    let message: string | undefined;
    if (tracked && niche) {
      const kw = row.keyword as string;
      if (niche === "new") {
        const r = await createNiche(kw, [kw]);
        if (!r.ok) return r;
        slug = r.slug; message = `Tracked, and added to the Trends board as “${kw}”`;
      } else {
        const r = await setNicheKeyword(niche, kw, true);
        if (!r.ok) return r;
        const { data: c } = await admin.from("categories").select("slug,name").eq("id", niche).maybeSingle();
        slug = c?.slug as string | undefined; message = `Tracked, in the niche “${c?.name as string}”`;
      }
    }
    bump(slug);
    return { ok: true, message, slug };
  } catch (e) { return fail(e, "Could not change tracking"); }
}
