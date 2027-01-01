"use server";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { OPP_SOURCES } from "@acezilla/models";
import { createAdminClient } from "@/lib/supabase/admin";
import { requireWriter } from "@/lib/workspace";
import { AI_LIMITS, friendlyAiError, takeAiQuota } from "@/lib/ai-guard";
import { generateBrief, matchPrices, matchProducts, matchSuppliers, requestSupplierSearch } from "@/lib/opportunities";

const rethrow = (e: unknown) => { if ((e as { digest?: string })?.digest?.startsWith("NEXT_REDIRECT")) throw e; };
/** No #hash in the redirect (Next.js leaves the page blank until a refresh): the card id goes in go= and the page scrolls to it. */
function back(q: Record<string, string>, hash = ""): never { return redirect(`/trends/opportunities?${new URLSearchParams(hash ? { ...q, go: hash.replace(/^#/, "") } : q)}`); }
const STATUSES = ["tried", "sold", "flop", "skip"] as const;

/** Tried / Sold well / Didn't sell / Skip on one product. "clear" removes the mark. Read-only for acezilla: nothing leaves the app. */
export async function setFeedback(form: FormData) {
  const v = String(form.get("v") ?? "");
  const key = String(form.get("key") ?? "").slice(0, 120);
  try {
    const { workspace, user } = await requireWriter();
    const status = String(form.get("status") ?? "");
    const admin = createAdminClient();
    if (!key) back({ error: "Pick a product." });
    if (status === "clear") await admin.from("opportunity_feedback").delete().eq("workspace_id", workspace.id).eq("key", key);
    else if ((STATUSES as readonly string[]).includes(status)) {
      const signals = String(form.get("signals") ?? "").split(",").filter((s) => (OPP_SOURCES as string[]).includes(s));
      await admin.from("opportunity_feedback").upsert({
        workspace_id: workspace.id, key, name: String(form.get("name") ?? key).slice(0, 120), status, signals,
        score: Number(form.get("score")) || null, updated_at: new Date().toISOString(), updated_by: user.id,
      }, { onConflict: "workspace_id,key" });
    } else back({ error: "Unknown choice." });
  } catch (e) { rethrow(e); back({ error: e instanceof Error ? e.message.slice(0, 200) : "Could not save" }); }
  revalidatePath("/trends/opportunities");
  revalidatePath("/dashboard");
  back(v ? { v } : {}, `#op-${key.replace(/[^a-z0-9]+/gi, "-")}`);
}

/** Groups new names into products, then writes this week's brief again. */
export async function refreshBrief() {
  let note = "";
  try {
    const { workspace } = await requireWriter();
    const admin = createAdminClient();
    if (!(await takeAiQuota(workspace.id, "opportunities"))) back({ error: `You have written today's ${AI_LIMITS.opportunities} briefs for this workspace. It resets tomorrow.` });
    const m = await matchProducts(admin, workspace.id, 3);
    await matchPrices(admin, workspace.id, 3);
    try { const b = await generateBrief(admin, workspace.id); note = `New brief: ${b.moves.length} moves.${m.matched ? ` ${m.matched} names matched to products.` : ""}`; }
    catch (e) { rethrow(e); back({ error: e instanceof Error && !("kind" in e) ? e.message : friendlyAiError(e) }); }
  } catch (e) { rethrow(e); back({ error: e instanceof Error ? e.message.slice(0, 200) : "Could not write the brief" }); }
  revalidatePath("/trends/opportunities");
  revalidatePath("/dashboard");
  back({ note });
}

/** Matches names from different shops and languages to the same product now (AI, 40 names a call). */
export async function matchNow() {
  let note = "";
  try {
    const { workspace } = await requireWriter();
    const admin = createAdminClient();
    const m = await matchProducts(admin, workspace.id, 6);
    const pr = await matchPrices(admin, workspace.id, 4);
    note = m.calls + pr.calls === 0 ? "Nothing new to match, or the AI could not be reached / today's limit is used." : `Matched ${m.matched} names to products and checked prices for ${pr.priced} keywords${m.left || pr.left ? ` (${m.left + pr.left} left, press again)` : ""}.`;
  } catch (e) { rethrow(e); back({ error: e instanceof Error ? e.message.slice(0, 200) : "Could not match" }); }
  revalidatePath("/trends/opportunities");
  back({ note });
}

/** Your own sourcing for one product (typed in by hand). Saved in acezilla only; nothing is sent anywhere. */
export async function saveSourcing(form: FormData) {
  const v = String(form.get("v") ?? "");
  const key = String(form.get("key") ?? "").slice(0, 120);
  const hash = `#op-${key.replace(/[^a-z0-9]+/gi, "-")}`;
  const n = (name: string) => { const t = String(form.get(name) ?? "").trim().replace(",", "."); return t === "" ? null : Number(t); };
  try {
    const { workspace, user } = await requireWriter();
    const admin = createAdminClient();
    if (!key) back({ error: "Pick a product." });
    if (form.get("remove")) {
      await admin.from("product_sourcing").delete().eq("workspace_id", workspace.id).eq("key", key);
    } else {
      const price = n("price"), qty = n("qty") ?? 1;
      const currency = String(form.get("currency") ?? "CNY");
      if (!(price && price > 0 && Number.isFinite(price))) back({ error: "Enter the supplier price for one piece." }, hash);
      if (!Number.isInteger(qty) || qty < 1) back({ error: "Pieces in the order must be a whole number, 1 or more." }, hash);
      if (!["CNY", "USD", "EUR", "PLN"].includes(currency)) back({ error: "Pick a currency." }, hash);
      const money = ["shipping", "other", "delivery", "sell"].map((f) => [f, n(f)] as const);
      const pcts = ["agent_pct", "duty_pct"].map((f) => [f, n(f)] as const);
      if ([...money, ...pcts].some(([, x]) => x !== null && (!Number.isFinite(x) || x < 0))) back({ error: "Costs and percentages cannot be negative." }, hash);
      if (pcts.some(([, x]) => x !== null && x > 100)) back({ error: "Percentages must be 0 to 100." }, hash);
      const url = String(form.get("url") ?? "").trim().slice(0, 500);
      if (url && !/^https?:\/\//i.test(url)) back({ error: "The supplier link must start with http:// or https://" }, hash);
      const get = (f: string) => [...money, ...pcts].find(([k]) => k === f)?.[1] ?? null;
      await admin.from("product_sourcing").upsert({
        workspace_id: workspace.id, key, name: String(form.get("name") ?? key).slice(0, 120), url: url || null, price, currency, qty,
        agent_pct: get("agent_pct") ?? 0, shipping: get("shipping") ?? 0, duty_pct: get("duty_pct") ?? 0, other: get("other") ?? 0,
        delivery: get("delivery") ?? 0, sell: get("sell") || null, updated_at: new Date().toISOString(), updated_by: user.id,
      }, { onConflict: "workspace_id,key" });
    }
  } catch (e) { rethrow(e); back({ error: e instanceof Error ? e.message.slice(0, 200) : "Could not save" }, hash); }
  revalidatePath("/trends/opportunities");
  revalidatePath("/dashboard");
  back(v ? { v, note: "Sourcing saved." } : { note: "Sourcing saved." }, hash);
}

/**
 * Find on 1688: the AI writes the Chinese search for this product and your Chrome scanner reads 1688 with it (logged in,
 * in your own browser). When the result arrives the AI keeps only the offers that are the same product. Nothing is bought.
 */
export async function findOn1688(key: string, name: string, examples: string[]): Promise<{ ok: boolean; message: string }> {
  try {
    const { workspace } = await requireWriter();
    const k = String(key).slice(0, 120), n = String(name).slice(0, 120);
    if (!k || !n) return { ok: false, message: "Pick a product." };
    const ex = (Array.isArray(examples) ? examples : []).map((e) => String(e).slice(0, 160)).slice(0, 5);
    const r = await requestSupplierSearch(createAdminClient(), workspace.id, k, n, ex);
    revalidatePath("/trends/opportunities");
    return r.ok ? { ok: true, message: `Searching 1688 for “${r.query}”.` } : { ok: false, message: r.message };
  } catch (e) { return { ok: false, message: e instanceof Error ? e.message.slice(0, 200) : "Could not start the 1688 search" }; }
}

/** Checks finished 1688 searches now (the page also does this on its own). */
export async function checkSuppliers(): Promise<number> {
  const { workspace } = await requireWriter();
  const n = await matchSuppliers(createAdminClient(), workspace.id, 3);
  if (n) revalidatePath("/trends/opportunities");
  return n;
}
