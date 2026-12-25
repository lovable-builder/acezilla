"use server";
import { revalidatePath } from "next/cache";
import { after } from "next/server";
import { buildVerdictPrompt, demandStats, keywordPotential, parseVerdict, VERDICT_SCHEMA, VERDICT_SYSTEM, type KeywordDemand } from "@acezilla/models";
import type { JsonSchema } from "@acezilla/llm";
import { createAdminClient } from "@/lib/supabase/admin";
import { getWorkspaceContext, requireWriter } from "@/lib/workspace";
import { fetchDemand, likeExact, loadKeywordMarket, normKeyword } from "@/lib/explorer";
import { ensureCategories } from "@/lib/trends";
import { friendlyAiError, takeAiQuota } from "@/lib/ai-guard";
import { getLlm } from "@/lib/llm";
import { runTikTokApiScans, tiktokApiReady } from "@/lib/tiktok-adlib";

/** With TikTok API keys set, TikTok scans are answered on the server right after the response instead of waiting for Chrome. */
const tiktokNow = (ws: string, rows: { marketplace: string }[]) => { if (tiktokApiReady() && rows.some((r) => r.marketplace === "tiktok_ads")) after(() => runTikTokApiScans(createAdminClient(), ws).then(() => undefined)); };

type R = { ok: true; id?: string; message?: string } | { ok: false; message: string };
const SCAN_MARKETS = ["allegro", "amazon", "aliexpress", "meta_ads", "tiktok_ads", "google_search"] as const;
const fail = (e: unknown, fallback: string): R => ({ ok: false, message: e instanceof Error ? e.message : fallback });

/** Checks one keyword: live demand now, and marketplace scans queued for the Chrome scanner (about a minute). */
export async function checkKeyword(raw: string, markets: string[]): Promise<R> {
  try {
    const { workspace } = await requireWriter();
    const keyword = normKeyword(raw);
    if (keyword.length < 2) return { ok: false, message: "Type a keyword first." };
    const admin = createAdminClient();
    const { count } = await admin.from("keyword_check").select("*", { count: "exact", head: true }).eq("workspace_id", workspace.id).gte("checked_at", new Date(Date.now() - 86400e3).toISOString());
    if ((count ?? 0) >= 60) return { ok: false, message: "60 checks today is the limit. Try again tomorrow." };
    const demand = await fetchDemand(keyword);
    const { data, error } = await admin.from("keyword_check").upsert({ workspace_id: workspace.id, keyword, demand, verdict: null, checked_at: new Date().toISOString() }, { onConflict: "workspace_id,keyword" }).select("id").single();
    if (error) throw new Error(error.message);
    const pick = SCAN_MARKETS.filter((m) => markets.includes(m));
    if (pick.length) {
      const { data: waiting } = await admin.from("scan_request").select("keyword,marketplace").eq("workspace_id", workspace.id).in("status", ["pending", "claimed"]);
      const busy = new Set((waiting ?? []).map((w) => `${w.marketplace}|${String(w.keyword).toLowerCase()}`));
      const rows = pick.filter((m) => !busy.has(`${m}|${keyword}`)).map((marketplace) => ({ workspace_id: workspace.id, category_id: null, keyword, marketplace }));
      if (rows.length && (waiting ?? []).length < 40) { await admin.from("scan_request").insert(rows); tiktokNow(workspace.id, rows); }
    }
    revalidatePath("/trends/explore");
    return { ok: true, id: data.id as string };
  } catch (e) { return fail(e, "Could not check the keyword"); }
}

/** The AI verdict on one checked keyword, from the score, demand and whatever the scanner found. */
export async function writeVerdict(id: string): Promise<R> {
  try {
    const { workspace } = await requireWriter();
    const { supabase } = await getWorkspaceContext();
    const { data: row } = await supabase.from("keyword_check").select("keyword,demand").eq("id", id).eq("workspace_id", workspace.id).maybeSingle();
    if (!row) return { ok: false, message: "Unknown keyword" };
    if (!(await takeAiQuota(workspace.id, "market"))) return { ok: false, message: "Today's AI limit is reached. Try again tomorrow." };
    const demand = row.demand as KeywordDemand;
    const stats = demandStats(demand.trend ?? []);
    const { market, products } = await loadKeywordMarket(supabase, workspace.id, row.keyword as string);
    const potential = keywordPotential(stats, market, demand);
    try {
      const verdict = await getLlm().generateJson({ system: VERDICT_SYSTEM, user: buildVerdictPrompt(row.keyword as string, stats, potential, demand, market, products.map((p) => ({ title: p.name, pieces: p.units, price: p.price, market: p.market }))), schema: VERDICT_SCHEMA as unknown as JsonSchema, maxOutputTokens: 1500, temperature: 0.3, validate: parseVerdict });
      await createAdminClient().from("keyword_check").update({ verdict: { ...verdict, score: potential.score, at: new Date().toISOString() } }).eq("id", id).eq("workspace_id", workspace.id);
    } catch (e) { return { ok: false, message: friendlyAiError(e) }; }
    revalidatePath("/trends/explore");
    return { ok: true };
  } catch (e) { return fail(e, "Could not write the verdict"); }
}

/** Removes a checked keyword from the list. With alsoScans, its scanner results and queued searches go too. */
export async function deleteCheck(id: string, alsoScans: boolean): Promise<R> {
  try {
    const { workspace } = await requireWriter();
    const admin = createAdminClient();
    const { data: row } = await admin.from("keyword_check").select("keyword").eq("id", id).eq("workspace_id", workspace.id).maybeSingle();
    if (!row) return { ok: true };
    await admin.from("keyword_check").delete().eq("id", id).eq("workspace_id", workspace.id);
    if (alsoScans) await deleteKeywordScans(admin, workspace.id, row.keyword as string, null);
    revalidatePath("/trends/explore"); revalidatePath("/trends/ads"); revalidatePath("/trends/best-sellers");
    return { ok: true };
  } catch (e) { return fail(e, "Could not delete"); }
}

async function deleteKeywordScans(admin: ReturnType<typeof createAdminClient>, ws: string, keyword: string, marketplace: string | null) {
  let snaps = admin.from("market_snapshot").delete().eq("workspace_id", ws).ilike("keyword", likeExact(keyword));
  // Running scans go too: when the scanner later sends their result, the request is gone and the result is refused.
  let reqs = admin.from("scan_request").delete().eq("workspace_id", ws).ilike("keyword", likeExact(keyword));
  if (marketplace) { snaps = snaps.eq("marketplace", marketplace); reqs = reqs.eq("marketplace", marketplace); }
  const [a, b] = await Promise.all([snaps, reqs]);
  if (a.error) throw new Error(a.error.message);
  if (b.error) throw new Error(b.error.message);
}

/** Deletes old scanner searches: one keyword on one market, or everything scanned before a number of days ago. */
export async function deleteScans(input: { keyword?: string; marketplace?: string; olderThanDays?: number }): Promise<R> {
  try {
    const { workspace } = await requireWriter();
    const admin = createAdminClient();
    if (input.olderThanDays && input.olderThanDays >= 1) {
      const cut = new Date(Date.now() - input.olderThanDays * 86400e3).toISOString();
      const [a, b] = await Promise.all([
        admin.from("market_snapshot").delete().eq("workspace_id", workspace.id).lt("scanned_at", cut),
        admin.from("scan_request").delete().eq("workspace_id", workspace.id).in("status", ["done", "failed"]).lt("created_at", cut),
      ]);
      if (a.error || b.error) throw new Error((a.error ?? b.error)!.message);
    } else if (input.keyword) {
      await deleteKeywordScans(admin, workspace.id, input.keyword, input.marketplace ?? null);
    } else return { ok: false, message: "Nothing to delete" };
    revalidatePath("/connections/scanner"); revalidatePath("/trends/explore"); revalidatePath("/trends/best-sellers"); revalidatePath("/trends/ads");
    return { ok: true };
  } catch (e) { return fail(e, "Could not delete"); }
}

/** Adds the keyword to a niche's tracked words, so the weekly radar and the scanner pick it up. */
export async function trackInNiche(keyword: string, categoryId: string): Promise<R> {
  try {
    const { workspace } = await requireWriter();
    const admin = createAdminClient();
    const cat = (await ensureCategories(admin, workspace.id)).find((c) => c.id === categoryId);
    if (!cat) return { ok: false, message: "Unknown niche" };
    const k = normKeyword(keyword);
    if (cat.keywords.map((x) => x.toLowerCase()).includes(k)) return { ok: true, message: `Already tracked in ${cat.name}` };
    const { error } = await admin.from("categories").update({ keywords: [...cat.keywords, k] }).eq("id", cat.id).eq("workspace_id", workspace.id);
    if (error) throw new Error(error.message);
    await admin.from("market_snapshot").update({ category_id: cat.id }).eq("workspace_id", workspace.id).ilike("keyword", likeExact(k)).is("category_id", null);
    revalidatePath("/trends/explore"); revalidatePath(`/trends/${cat.slug}`);
    return { ok: true, message: `Now tracked in ${cat.name}` };
  } catch (e) { return fail(e, "Could not add it"); }
}

/**
 * Queues the scanner again for one keyword on the given sites (a failed one, a site you skipped, or all of them for fresh numbers).
 * Results are stored under the same keyword, so they show up on that keyword's page by themselves.
 */
export async function rescanKeyword(rawKeyword: string, markets: string[]): Promise<R> {
  try {
    const { workspace } = await requireWriter();
    const keyword = normKeyword(rawKeyword);
    const pick = SCAN_MARKETS.filter((m) => markets.includes(m));
    if (keyword.length < 2 || !pick.length) return { ok: false, message: "Nothing to scan." };
    const admin = createAdminClient();
    const { data: waiting } = await admin.from("scan_request").select("keyword,marketplace").eq("workspace_id", workspace.id).in("status", ["pending", "claimed"]);
    if ((waiting ?? []).length >= 40) return { ok: false, message: "40 scans are already waiting. Let the scanner catch up first." };
    const busy = new Set((waiting ?? []).map((w) => `${w.marketplace}|${String(w.keyword).toLowerCase()}`));
    const rows = pick.filter((m) => !busy.has(`${m}|${keyword}`)).map((marketplace) => ({ workspace_id: workspace.id, category_id: null, keyword, marketplace }));
    if (rows.length) { await admin.from("scan_request").insert(rows); tiktokNow(workspace.id, rows); }
    revalidatePath("/trends/explore");
    return { ok: true, message: rows.length ? "Queued" : "Already in the queue" };
  } catch (e) { return fail(e, "Could not queue the scan"); }
}

/** Track a keyword: it stays at the top of your list and is rescanned and re-checked every week. */
export async function setTracked(id: string, tracked: boolean): Promise<R> {
  try {
    const { workspace } = await requireWriter();
    const admin = createAdminClient();
    if (tracked) {
      const { count } = await admin.from("keyword_check").select("*", { count: "exact", head: true }).eq("workspace_id", workspace.id).eq("tracked", true);
      if ((count ?? 0) >= 25) return { ok: false, message: "You can track up to 25 keywords. Untrack one first." };
    }
    await admin.from("keyword_check").update({ tracked, tracked_at: tracked ? new Date().toISOString() : null }).eq("id", id).eq("workspace_id", workspace.id);
    revalidatePath("/trends/explore");
    return { ok: true };
  } catch (e) { return fail(e, "Could not change tracking"); }
}

/** Deletes several checked keywords at once (the chosen ones, or every one you do not track), optionally with their scan results. */
export async function deleteChecks(target: { ids: string[] } | { untracked: true }, alsoScans: boolean): Promise<R> {
  try {
    const { workspace } = await requireWriter();
    const admin = createAdminClient();
    let q = admin.from("keyword_check").select("id,keyword").eq("workspace_id", workspace.id);
    q = "ids" in target ? q.in("id", target.ids.slice(0, 200)) : q.eq("tracked", false);
    const { data: rows } = await q;
    const list = rows ?? [];
    if (!list.length) return { ok: true, message: "Nothing to delete" };
    await admin.from("keyword_check").delete().eq("workspace_id", workspace.id).in("id", list.map((r) => r.id as string));
    if (alsoScans) for (const r of list) await deleteKeywordScans(admin, workspace.id, r.keyword as string, null);
    revalidatePath("/trends/explore"); revalidatePath("/trends/ads"); revalidatePath("/trends/best-sellers");
    return { ok: true, message: `Deleted ${list.length}` };
  } catch (e) { return fail(e, "Could not delete"); }
}
