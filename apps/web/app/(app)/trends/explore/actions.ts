"use server";
import { revalidatePath } from "next/cache";
import { after } from "next/server";
import { metaAdvertisers, buildVerdictPrompt, demandStats, keywordPotential, parsePolishKeywords, parseVerdict, POLISH_KW_SCHEMA, POLISH_KW_SYSTEM, surelyPolish, VERDICT_SCHEMA, VERDICT_SYSTEM, type KeywordDemand } from "@acezilla/models";
import type { JsonSchema } from "@acezilla/llm";
import { createAdminClient } from "@/lib/supabase/admin";
import { getWorkspaceContext, requireWriter } from "@/lib/workspace";
import { fetchDemand, likeExact, loadKeywordMarket, normKeyword } from "@/lib/explorer";
import { ensureCategories } from "@/lib/trends";
import { friendlyAiError, takeAiQuota } from "@/lib/ai-guard";
import { getLlm } from "@/lib/llm";
import { queueTikTokFollowUp, queueTransparency } from "@/lib/scan-followups";
import { runTikTokApiScans, tiktokApiReady } from "@/lib/tiktok-adlib";
import { asDomain, NICHE_SOURCES, STALE_DAYS, termFor, WEBSITE_LIBRARIES, type WebsiteLibrary } from "@/lib/domain";

/** With TikTok API keys set, TikTok scans are answered on the server right after the response instead of waiting for Chrome. */
const tiktokNow = (ws: string, rows: { marketplace: string }[]) => { if (tiktokApiReady() && rows.some((r) => r.marketplace === "tiktok_ads")) after(() => runTikTokApiScans(createAdminClient(), ws).then(() => undefined)); };

type R = { ok: true; id?: string; message?: string } | { ok: false; message: string };
const SCAN_MARKETS = ["allegro", "amazon", "aliexpress", "ceneo", "meta_ads", "tiktok_ads", "google_search", "forums"] as const;
const fail = (e: unknown, fallback: string): R => ({ ok: false, message: e instanceof Error ? e.message : fallback });

/**
 * A keyword typed in English (or any language but Polish) becomes the phrase Polish shoppers type, plus a few other common
 * Polish phrases. Polish keywords come back unchanged. If the AI does not answer, the keyword is used as typed.
 */
export async function toPolishKeyword(raw: string): Promise<{ ok: true; polish: string; alternatives: string[]; translated: boolean } | { ok: false; message: string }> {
  try {
    await requireWriter();
    const keyword = normKeyword(raw);
    if (keyword.length < 2) return { ok: false, message: "Type a keyword first." };
    if (surelyPolish(keyword)) return { ok: true, polish: keyword, alternatives: [], translated: false };
    try {
      const r = await getLlm().generateJson({ system: POLISH_KW_SYSTEM, user: JSON.stringify({ keyword }), schema: POLISH_KW_SCHEMA as unknown as JsonSchema, maxOutputTokens: 400, temperature: 0, validate: parsePolishKeywords });
      if (r.language === "pl" || r.polish === keyword) return { ok: true, polish: keyword, alternatives: [], translated: false };
      return { ok: true, polish: normKeyword(r.polish), alternatives: r.alternatives.map(normKeyword).filter((a) => a.length >= 2), translated: true };
    } catch { return { ok: true, polish: keyword, alternatives: [], translated: false }; }
  } catch (e) { return { ok: false, message: e instanceof Error ? e.message : "Could not read the keyword" }; }
}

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

const MAX_WAITING = 40;
async function queueRows(ws: string, rows: { keyword: string; marketplace: string; category_id: string | null }[]): Promise<{ queued: number; full: boolean }> {
  const admin = createAdminClient();
  const { data: waiting } = await admin.from("scan_request").select("keyword,marketplace").eq("workspace_id", ws).in("status", ["pending", "claimed"]);
  const busy = new Set((waiting ?? []).map((w) => `${w.marketplace}|${String(w.keyword).toLowerCase()}`));
  const room = Math.max(0, MAX_WAITING - (waiting ?? []).length);
  const fresh = rows.filter((r) => !busy.has(`${r.marketplace}|${r.keyword.toLowerCase()}`)).slice(0, room).map((r) => ({ ...r, workspace_id: ws }));
  if (fresh.length) { const { error } = await admin.from("scan_request").insert(fresh); if (error) throw new Error(error.message); tiktokNow(ws, fresh); }
  return { queued: fresh.length, full: room < rows.length };
}

/**
 * A competitor looked up by website, no keyword needed: Google Ads Transparency by domain, the Meta Ad Library for ads that
 * mention the website, the TikTok Ad Library by the brand name in the domain.
 */
export async function checkWebsite(raw: string, libraries: string[]): Promise<R> {
  try {
    const { workspace } = await requireWriter();
    const domain = asDomain(raw);
    if (!domain) return { ok: false, message: "Type a website like lampy.pl." };
    const libs = WEBSITE_LIBRARIES.filter((l) => libraries.includes(l));
    if (!libs.length) return { ok: false, message: "Tick at least one ad library." };
    await queueRows(workspace.id, libs.map((l: WebsiteLibrary) => ({ keyword: termFor(l, domain), marketplace: l, category_id: null })));
    revalidatePath("/trends/explore");
    return { ok: true, id: domain };
  } catch (e) { return fail(e, "Could not look up the website"); }
}

/** Queues every niche keyword on every source it has not been scanned on in the last 14 days. */
export async function scanNicheMissing(categoryId: string): Promise<R> {
  try {
    const { workspace } = await requireWriter();
    const admin = createAdminClient();
    const cats = await ensureCategories(admin, workspace.id);
    const cat = cats.find((c) => c.id === categoryId);
    if (!cat) return { ok: false, message: "That niche no longer exists." };
    const since = new Date(Date.now() - STALE_DAYS * 86400e3).toISOString();
    const kws = cat.keywords.map((k) => normKeyword(k)).filter((k) => k.length >= 2);
    const { data: fresh } = await admin.from("market_snapshot").select("keyword,marketplace").eq("workspace_id", workspace.id).gte("scanned_at", since).in("marketplace", [...NICHE_SOURCES]).limit(5000);
    const have = new Set((fresh ?? []).map((r) => `${r.marketplace}|${String(r.keyword).toLowerCase()}`));
    const rows = kws.flatMap((keyword) => NICHE_SOURCES.filter((m) => !have.has(`${m}|${keyword}`)).map((marketplace) => ({ keyword, marketplace, category_id: cat.id })));
    if (!rows.length) return { ok: true, message: "Everything in this niche is fresh." };
    const r = await queueRows(workspace.id, rows);
    revalidatePath("/trends/explore");
    return { ok: true, message: r.queued ? `${r.queued} scan${r.queued === 1 ? "" : "s"} queued${r.full ? "; the queue is full, press again when it empties" : ""}.` : "Those scans are already waiting." };
  } catch (e) { return fail(e, "Could not queue the niche"); }
}

/** Where a brand is checked: who sells it on Allegro and Ceneo, and what people say about it on the forums. */
const BRAND_SOURCES = ["allegro", "ceneo", "forums"] as const;
const cleanBrand = (s: string) => s.trim().replace(/\s+/g, " ").slice(0, 40);

export async function addBrand(raw: string): Promise<R> {
  try {
    const { workspace } = await requireWriter();
    const brand = cleanBrand(raw);
    if (brand.length < 2) return { ok: false, message: "Type a brand name of 2 letters or more." };
    const admin = createAdminClient();
    const { count } = await admin.from("brand_watch").select("brand", { count: "exact", head: true }).eq("workspace_id", workspace.id);
    if ((count ?? 0) >= 10) return { ok: false, message: "Up to 10 brands can be watched." };
    await admin.from("brand_watch").upsert({ workspace_id: workspace.id, brand }, { onConflict: "workspace_id,brand", ignoreDuplicates: true });
    await queueRows(workspace.id, BRAND_SOURCES.map((marketplace) => ({ keyword: normKeyword(brand), marketplace, category_id: null })));
    revalidatePath("/trends/explore");
    return { ok: true, message: `Watching ${brand}: checked on Allegro, Ceneo and the forums now, then every week.` };
  } catch (e) { return fail(e, "Could not add the brand"); }
}

export async function removeBrand(brand: string): Promise<R> {
  try {
    const { workspace } = await requireWriter();
    await createAdminClient().from("brand_watch").delete().eq("workspace_id", workspace.id).eq("brand", brand);
    revalidatePath("/trends/explore");
    return { ok: true };
  } catch (e) { return fail(e, "Could not remove the brand"); }
}

export async function scanBrands(): Promise<R> {
  try {
    const { workspace } = await requireWriter();
    const { data } = await createAdminClient().from("brand_watch").select("brand").eq("workspace_id", workspace.id);
    const rows = (data ?? []).flatMap((b) => BRAND_SOURCES.map((marketplace) => ({ keyword: normKeyword(String(b.brand)), marketplace, category_id: null })));
    if (!rows.length) return { ok: false, message: "Add a brand first." };
    const r = await queueRows(workspace.id, rows);
    revalidatePath("/trends/explore");
    return { ok: true, message: r.queued ? `${r.queued} checks queued.` : "Those checks are already waiting." };
  } catch (e) { return fail(e, "Could not queue the brand checks"); }
}

/**
 * On request only: look up a keyword's competitors elsewhere. "google" checks the shops bidding on it in Google search on
 * Google Ads Transparency (marketplaces left out, at most 8); "tiktok" checks its Meta advertisers in TikTok's ad library (at most 6).
 */
export async function checkCompetitorAds(rawKeyword: string, kind: "google" | "tiktok"): Promise<R> {
  try {
    const { workspace } = await requireWriter();
    const keyword = normKeyword(rawKeyword);
    const admin = createAdminClient();
    const { data: snap } = await admin.from("market_snapshot").select("offers").eq("workspace_id", workspace.id).eq("marketplace", kind === "google" ? "google_search" : "meta_ads").ilike("keyword", likeExact(keyword)).order("scanned_at", { ascending: false }).limit(1).maybeSingle();
    const offers = ((snap?.offers as { id: string; name?: string }[] | null) ?? []);
    if (!snap) return { ok: false, message: kind === "google" ? "Scan Google search ads for this keyword first." : "Scan Meta ads for this keyword first." };
    const n = kind === "google" ? await queueTransparency(admin, workspace.id, null, offers.map((o) => o.id)) : await queueTikTokFollowUp(admin, workspace.id, null, metaAdvertisers(offers as never));
    revalidatePath("/trends/explore");
    return { ok: true, message: n ? `${n} shop${n === 1 ? "" : "s"} queued for the scanner.` : "Nothing new to check: those shops were checked in the last 14 days, are already waiting, or are marketplaces." };
  } catch (e) { return fail(e, "Could not queue the check"); }
}
