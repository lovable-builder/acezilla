"use server";
import { redirect } from "next/navigation";
import type { JsonSchema } from "@acezilla/llm";
import {
  AD_ADVICE_SCHEMA, AD_ADVICE_SYSTEM, LISTING_ADVICE_SCHEMA, LISTING_ADVICE_SYSTEM, LISTING_ANALYSIS_SCHEMA, LISTING_ANALYSIS_SYSTEM, buildListingAnalysisPrompt, parseListingAnalysis, readListingFacts, adBreakdown, adRef, buildAdAdvicePrompt, buildListingAdvicePrompt,
  compareListings, listingRef, parseAdAdvice, parseListingAdvice, type AdFacts, type LandingFacts, type ListingFacts,
} from "@acezilla/models";
import { AI_LIMITS, friendlyAiError, takeAiQuota } from "@/lib/ai-guard";
import { bingAdFacts, loadPickables, loadRead, queueRead, readMyListing, searchWords } from "@/lib/copy";
import { getLlm } from "@/lib/llm";
import { marketFor } from "@/lib/market";
import { createAdminClient } from "@/lib/supabase/admin";
import { requireWriter } from "@/lib/workspace";

/** Back to the page with the same picks, plus a message or the new brief. Only our own query keys are passed on. */
/** Back to the Copy page. `go` names the section to scroll to (a query value, never a #hash: see ScrollTo). */
function back(path: "/copy/listing" | "/copy/ad", form: FormData, extra: Record<string, string>, go = ""): never {
  const q = new URLSearchParams();
  for (const k of ["offer", "ad", "mine", "kw"]) { const v = form.get(k); if (typeof v === "string" && v) q.set(k, v.slice(0, 600)); }
  for (const [k, v] of Object.entries(extra)) q.set(k, v);
  if (go) q.set("go", go);
  redirect(`${path}?${q.toString()}`);
}
const rethrow = (e: unknown) => { if (e instanceof Error && (e.message === "NEXT_REDIRECT" || (e as { digest?: string }).digest?.startsWith("NEXT_REDIRECT"))) throw e; };

/** Asks the scanner to read the best seller's full listing. */
export async function readListing(form: FormData) {
  const { workspace } = await requireWriter();
  const ref = listingRef(String(form.get("offer") ?? ""));
  if (!ref) back("/copy/listing", form, { error: "Paste an Allegro, Amazon, AliExpress or Ceneo product address." });
  await queueRead(createAdminClient(), workspace.id, "listing", `${ref.source}:${ref.id}`, ref.url);
  back("/copy/listing", form, { offer: ref.url });
}

/** Asks the scanner to read one ad's library page (Meta, TikTok); a Bing ad is already complete, so only its website is read. */
export async function readAd(form: FormData) {
  const { workspace } = await requireWriter();
  const ref = adRef(String(form.get("ad") ?? ""));
  if (!ref) back("/copy/ad", form, { error: "Paste a Meta, TikTok or Bing ad library address." });
  const admin = createAdminClient();
  const key = `${ref.source}:${ref.id}`;
  if (ref.source === "bing_ad") {
    const pick = (await loadPickables(admin, workspace.id)).ads.find((a) => a.source === "bing_ad" && a.id === ref.id);
    const facts = pick ? bingAdFacts(pick) : null;
    if (!facts) back("/copy/ad", form, { error: "That Bing ad is not in your scans. Scan its keyword in Market research first." });
    await admin.from("listing_read").upsert({ workspace_id: workspace.id, source: "bing_ad", external_id: ref.id, url: ref.url, data: facts, read_at: new Date().toISOString() }, { onConflict: "workspace_id,source,external_id" });
    if (facts.landing) await queueRead(admin, workspace.id, "landing", key, facts.landing);
  } else {
    await queueRead(admin, workspace.id, "ad_detail", key, ref.url);
  }
  back("/copy/ad", form, { ad: ref.url });
}

/** Reads the ad's landing page again (after allowing landing pages in the scanner, or when the page changed). */
export async function readLanding(form: FormData) {
  const { workspace } = await requireWriter();
  const ref = adRef(String(form.get("ad") ?? ""));
  if (!ref) back("/copy/ad", form, {});
  const ad = await loadRead<AdFacts>(createAdminClient(), workspace.id, ref.source, ref.id);
  if (ad?.data.landing) await queueRead(createAdminClient(), workspace.id, "landing", `${ref.source}:${ref.id}`, ad.data.landing);
  back("/copy/ad", form, {});
}

const mine = (form: FormData) => { const [channel, id] = String(form.get("mine") ?? "").split(":"); return channel && id ? { channel, id } : null; };

/** Compares the two listings and has the AI write what to copy. Saved as a brief; nothing is changed on Allegro or the shop. */
/** The AI's look at their product page on its own: why it sells, where a new seller could beat it. Saved as a brief. */
export async function analyseListing(form: FormData) {
  let id = "";
  try {
    const { workspace } = await requireWriter();
    const admin = createAdminClient();
    const ref = listingRef(String(form.get("offer") ?? ""));
    if (!ref) back("/copy/listing", form, { error: "Pick their listing first." });
    const theirs = await loadRead<ListingFacts>(admin, workspace.id, ref.source, ref.id);
    if (!theirs) back("/copy/listing", form, { error: "Their listing has not been read yet. Keep Chrome open; the scanner reads it." });
    const kw = String(form.get("kw") ?? "") || null;
    const facts = readListingFacts(theirs.data, await searchWords(admin, workspace.id, kw), { titleMax: ref.source === "allegro" ? 75 : 200 });
    if (!(await takeAiQuota(workspace.id, "copy"))) back("/copy/listing", form, { error: `You have used today's ${AI_LIMITS.copy} Copy suggestions for this workspace. It resets tomorrow.` });
    const ai = await getLlm(await marketFor(admin, workspace.id)).generateJson({ system: LISTING_ANALYSIS_SYSTEM, user: buildListingAnalysisPrompt(theirs.data, facts, kw ?? theirs.data.title), schema: LISTING_ANALYSIS_SCHEMA as unknown as JsonSchema, maxOutputTokens: 1500, temperature: 0.3, validate: parseListingAnalysis });
    const { data, error } = await admin.from("copy_brief").insert({ workspace_id: workspace.id, kind: "listing_read", subject: { theirs: `${ref.source}:${ref.id}` }, facts, ai }).select("id").single();
    if (error || !data) throw new Error("Could not save the analysis");
    id = data.id as string;
  } catch (e) {
    rethrow(e);
    back("/copy/listing", form, { error: e instanceof Error && !("kind" in e) ? e.message.slice(0, 200) : friendlyAiError(e) });
  }
  back("/copy/listing", form, { read: id }, "cp-analysis");
}

export async function adviseListing(form: FormData) {
  let id = "";
  try {
    const { workspace } = await requireWriter();
    const admin = createAdminClient();
    const ref = listingRef(String(form.get("offer") ?? ""));
    const me = mine(form);
    if (!ref || !me) back("/copy/listing", form, { error: "Pick their listing and yours first." });
    const theirs = await loadRead<ListingFacts>(admin, workspace.id, ref.source, ref.id);
    if (!theirs) back("/copy/listing", form, { error: "Their listing has not been read yet. Press Read the full listing and keep Chrome open." });
    const shopWs = workspace.market_of ?? workspace.id;
    const yours = await readMyListing(admin, shopWs, me.channel, me.id);
    const kw = String(form.get("kw") ?? "") || null;
    const cmp = compareListings(theirs.data, yours, await searchWords(admin, workspace.id, kw), { titleMax: me.channel === "allegro" ? 75 : 120 });
    if (!(await takeAiQuota(workspace.id, "copy"))) back("/copy/listing", form, { error: `You have used today's ${AI_LIMITS.copy} Copy suggestions for this workspace. It resets tomorrow.` });
    const market = await marketFor(admin, workspace.id);
    const ai = await getLlm(market).generateJson({ system: LISTING_ADVICE_SYSTEM, user: buildListingAdvicePrompt(theirs.data, yours, cmp, kw ?? theirs.data.title), schema: LISTING_ADVICE_SCHEMA as unknown as JsonSchema, maxOutputTokens: 3000, temperature: 0.4, validate: parseListingAdvice });
    const { data, error } = await admin.from("copy_brief").insert({ workspace_id: workspace.id, kind: "listing", subject: { theirs: `${ref.source}:${ref.id}`, mine: `${me.channel}:${me.id}` }, facts: { comparison: cmp, yours: { title: yours.title, price: yours.price } }, ai }).select("id").single();
    if (error || !data) throw new Error("Could not save the suggestions");
    id = data.id as string;
  } catch (e) {
    rethrow(e);
    back("/copy/listing", form, { error: e instanceof Error && !("kind" in e) ? e.message.slice(0, 200) : friendlyAiError(e) });
  }
  back("/copy/listing", form, { brief: id }, "cp-suggestions");
}

/** Breaks the ad down and has the AI write your version for one of your products. Saved as a brief; nothing goes to any ad platform. */
export async function adviseAd(form: FormData) {
  let id = "";
  try {
    const { workspace } = await requireWriter();
    const admin = createAdminClient();
    const ref = adRef(String(form.get("ad") ?? ""));
    const me = mine(form);
    if (!ref || !me) back("/copy/ad", form, { error: "Pick the ad and your product first." });
    const ad = await loadRead<AdFacts>(admin, workspace.id, ref.source, ref.id);
    if (!ad) back("/copy/ad", form, { error: "The ad has not been read yet. Press Read this ad and keep Chrome open." });
    const landing = (await loadRead<LandingFacts>(admin, workspace.id, "landing", `${ref.source}:${ref.id}`))?.data ?? null;
    const b = adBreakdown(ad.data, landing);
    const product = await readMyListing(admin, workspace.market_of ?? workspace.id, me.channel, me.id);
    if (!(await takeAiQuota(workspace.id, "copy"))) back("/copy/ad", form, { error: `You have used today's ${AI_LIMITS.copy} Copy suggestions for this workspace. It resets tomorrow.` });
    const market = await marketFor(admin, workspace.id);
    const kw = String(form.get("kw") ?? "") || product.title;
    const ai = await getLlm(market).generateJson({ system: AD_ADVICE_SYSTEM, user: buildAdAdvicePrompt(ad.data, landing, b, { title: product.title, price: product.price, description: product.description, delivery: product.delivery, url: product.url }, kw), schema: AD_ADVICE_SCHEMA as unknown as JsonSchema, maxOutputTokens: 3000, temperature: 0.6, validate: parseAdAdvice });
    const { data, error } = await admin.from("copy_brief").insert({ workspace_id: workspace.id, kind: "ad", subject: { theirs: `${ref.source}:${ref.id}`, mine: `${me.channel}:${me.id}` }, facts: { breakdown: b, product: { title: product.title, price: product.price } }, ai }).select("id").single();
    if (error || !data) throw new Error("Could not save the suggestions");
    id = data.id as string;
  } catch (e) {
    rethrow(e);
    back("/copy/ad", form, { error: e instanceof Error && !("kind" in e) ? e.message.slice(0, 200) : friendlyAiError(e) });
  }
  back("/copy/ad", form, { brief: id }, "cp-suggestions");
}
