"use server";
import { revalidatePath } from "next/cache";
import { OPP_SOURCES } from "@acezilla/models";
import { createAdminClient } from "@/lib/supabase/admin";
import { requireWriter } from "@/lib/workspace";
import { flash } from "@/lib/flash";
import { AI_LIMITS, friendlyAiError, takeAiQuota } from "@/lib/ai-guard";
import { generateBrief, matchPrices, matchProducts, matchSuppliers, requestSupplierSearch } from "@/lib/opportunities";

const STATUSES = ["tried", "sold", "flop", "skip"] as const;
const msg = (e: unknown, fallback: string) => (e instanceof Error ? e.message.slice(0, 200) : fallback);
/** No redirect after a press: the data is saved, the page updates in place (no jump to the top, open sections stay open). */
function refresh() { revalidatePath("/trends/opportunities"); revalidatePath("/dashboard"); }

/** Tried / Sold well / Didn't sell / Skip on one product. "clear" removes the mark. Read-only for acezilla: nothing leaves the app. */
export async function setFeedback(form: FormData) {
  const key = String(form.get("key") ?? "").slice(0, 120);
  try {
    const { workspace, user } = await requireWriter();
    const status = String(form.get("status") ?? "");
    const admin = createAdminClient();
    if (!key) return void (await flash("Pick a product.", "error"));
    if (status === "clear") await admin.from("opportunity_feedback").delete().eq("workspace_id", workspace.id).eq("key", key);
    else if ((STATUSES as readonly string[]).includes(status)) {
      const signals = String(form.get("signals") ?? "").split(",").filter((s) => (OPP_SOURCES as string[]).includes(s));
      await admin.from("opportunity_feedback").upsert({
        workspace_id: workspace.id, key, name: String(form.get("name") ?? key).slice(0, 120), status, signals,
        score: Number(form.get("score")) || null, updated_at: new Date().toISOString(), updated_by: user.id,
      }, { onConflict: "workspace_id,key" });
    } else return void (await flash("Unknown choice.", "error"));
  } catch (e) { return void (await flash(msg(e, "Could not save"), "error")); }
  refresh();
}

/** Groups new names into products, then writes this week's brief again. */
export async function refreshBrief() {
  try {
    const { workspace } = await requireWriter();
    const admin = createAdminClient();
    if (!(await takeAiQuota(workspace.id, "opportunities"))) return void (await flash(`You have written today's ${AI_LIMITS.opportunities} briefs for this workspace. It resets tomorrow.`, "error"));
    const m = await matchProducts(admin, workspace.id, 3);
    await matchPrices(admin, workspace.id, 3);
    try { const b = await generateBrief(admin, workspace.id); await flash(`New brief: ${b.moves.length} moves.${m.matched ? ` ${m.matched} names matched to products.` : ""}`); }
    catch (e) { await flash(e instanceof Error && !("kind" in e) ? e.message : friendlyAiError(e), "error"); }
  } catch (e) { await flash(msg(e, "Could not write the brief"), "error"); }
  refresh();
}

/** Matches names from different shops and languages to the same product now (AI, 40 names a call), and prices researched keywords. */
export async function matchNow() {
  try {
    const { workspace } = await requireWriter();
    const admin = createAdminClient();
    const m = await matchProducts(admin, workspace.id, 6);
    const pr = await matchPrices(admin, workspace.id, 4);
    await flash(m.calls + pr.calls === 0 ? "Nothing new to match, or the AI could not be reached / today's limit is used." : `Matched ${m.matched} names to products and checked prices for ${pr.priced} keywords${m.left || pr.left ? ` (${m.left + pr.left} left, press again)` : ""}.`);
  } catch (e) { await flash(msg(e, "Could not match"), "error"); }
  refresh();
}

/** Your own sourcing for one product (typed in by hand, or "Use this" on a 1688 offer). Saved in acezilla only; nothing is sent anywhere. */
export async function saveSourcing(form: FormData) {
  const key = String(form.get("key") ?? "").slice(0, 120);
  const n = (name: string) => { const t = String(form.get(name) ?? "").trim().replace(",", "."); return t === "" ? null : Number(t); };
  const fail = async (text: string) => { await flash(text, "error"); };
  try {
    const { workspace, user } = await requireWriter();
    const admin = createAdminClient();
    if (!key) return fail("Pick a product.");
    if (form.get("remove")) {
      await admin.from("product_sourcing").delete().eq("workspace_id", workspace.id).eq("key", key);
      await flash("Sourcing removed.");
    } else {
      const price = n("price"), qty = n("qty") ?? 1;
      const currency = String(form.get("currency") ?? "CNY");
      if (!(price && price > 0 && Number.isFinite(price))) return fail("Enter the supplier price for one piece.");
      if (!Number.isInteger(qty) || qty < 1) return fail("Pieces in the order must be a whole number, 1 or more.");
      if (!["CNY", "USD", "EUR", "PLN"].includes(currency)) return fail("Pick a currency.");
      const money = ["shipping", "other", "delivery", "sell"].map((f) => [f, n(f)] as const);
      const pcts = ["agent_pct", "duty_pct"].map((f) => [f, n(f)] as const);
      if ([...money, ...pcts].some(([, x]) => x !== null && (!Number.isFinite(x) || x < 0))) return fail("Costs and percentages cannot be negative.");
      if (pcts.some(([, x]) => x !== null && x > 100)) return fail("Percentages must be 0 to 100.");
      const url = String(form.get("url") ?? "").trim().slice(0, 500);
      if (url && !/^https?:\/\//i.test(url)) return fail("The supplier link must start with http:// or https://");
      const get = (f: string) => [...money, ...pcts].find(([k]) => k === f)?.[1] ?? null;
      await admin.from("product_sourcing").upsert({
        workspace_id: workspace.id, key, name: String(form.get("name") ?? key).slice(0, 120), url: url || null, price, currency, qty,
        agent_pct: get("agent_pct") ?? 0, shipping: get("shipping") ?? 0, duty_pct: get("duty_pct") ?? 0, other: get("other") ?? 0,
        delivery: get("delivery") ?? 0, sell: get("sell") || null, updated_at: new Date().toISOString(), updated_by: user.id,
      }, { onConflict: "workspace_id,key" });
      await flash(`Sourcing saved for “${String(form.get("name") ?? key).slice(0, 60)}”.`);
    }
  } catch (e) { return fail(msg(e, "Could not save")); }
  refresh();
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
