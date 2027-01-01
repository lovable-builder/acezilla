"use server";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { flash } from "@/lib/flash";
import { forMarket, marketOf } from "@acezilla/models";
import { normKeyword } from "@/lib/explorer";
import { LEAD_GEOS, readAbroad, sweepAbroad } from "@/lib/abroad";
import { createAdminClient } from "@/lib/supabase/admin";
import { requireWriter } from "@/lib/workspace";
import { checkKeyword, toPolishKeyword } from "../explore/actions";

const rethrow = (e: unknown) => { if ((e as { digest?: string })?.digest?.startsWith("NEXT_REDIRECT")) throw e; };
const msgOf = (e: unknown, fallback: string) => e instanceof Error ? e.message.slice(0, 200) : fallback;
/** Errors for the research button only (it leaves this page when it works). */
function back(q: Record<string, string>): never { return redirect(`/trends/abroad?${new URLSearchParams(q)}`); }

/** Reads Google Trends in the US, the UK (and at home where missing) through Firecrawl, now. Reads under a week old are kept. */
export async function readAbroadNow() {
  let msg = "";
  try {
    const { workspace } = await requireWriter();
    const admin = createAdminClient();
    const s = await sweepAbroad(admin, Date.now() + 90_000);
    const r = await readAbroad(admin, workspace.id, Date.now() + 170_000);
    msg = !r.keywords ? "Track a keyword in Market research or add niche keywords first."
      : !r.todo ? "Everything was read in the last 7 days: nothing to read, no credits used."
      : `Read ${r.read} of ${r.todo} Google Trends series${r.failed ? ` (${r.failed} had too few searches)` : ""}${r.promoted ? `; ${r.promoted} new products rising abroad added` : ""}. Used ${r.credits} Firecrawl credits, ${Math.max(0, r.left)} left this month.${r.stopped ? ` Stopped by ${r.stopped}.` : ""}`;
    if (s.read) msg += ` Read ${s.read} product categories in the US and the UK.`;
  } catch (e) { rethrow(e); return flash(msgOf(e, "Could not read"), "error"); }
  revalidatePath("/trends/abroad");
  await flash(msg);
}

/** Your own phrase for how shoppers in the US / UK search for this product; the old reading is dropped and read again. */
export async function editTwin(form: FormData) {
  try {
    const { workspace } = await requireWriter();
    const keyword = normKeyword(String(form.get("keyword") ?? ""));
    const geo = String(form.get("geo") ?? "");
    const phrase = normKeyword(String(form.get("phrase") ?? ""));
    if (!keyword || !(LEAD_GEOS as string[]).includes(geo) || phrase.length < 2) return flash("Type the phrase shoppers there use.", "error");
    const admin = createAdminClient();
    await admin.from("keyword_twin").upsert({ workspace_id: workspace.id, keyword, geo, phrase, source: "user" }, { onConflict: "workspace_id,keyword,geo" });
    await admin.from("abroad_trend").delete().eq("workspace_id", workspace.id).eq("keyword", keyword).eq("geo", geo);
    await admin.from("scan_request").insert({ workspace_id: workspace.id, category_id: null, keyword, marketplace: "google_trends", search_term: phrase, geo });
  } catch (e) { rethrow(e); return flash(msgOf(e, "Could not save the phrase"), "error"); }
  revalidatePath("/trends/abroad");
  await flash("Saved. The scanner reads the new phrase next.");
}

/** A rising search from abroad, turned into the home market's phrase (Polish or German) and checked in Market research. */
export async function researchIdea(form: FormData) {
  let id = "";
  try {
    const query = String(form.get("query") ?? "").slice(0, 80);
    const { workspace } = await requireWriter();
    const m = marketOf(workspace.country);
    const pl = await toPolishKeyword(query);
    if (!pl.ok) back({ error: pl.message });
    const r = await checkKeyword(pl.polish, forMarket(["allegro", "ceneo", "aliexpress", "meta_ads", "tiktok_ads", "google_search"], m));
    if (!r.ok || !r.id) back({ error: r.message ?? "Could not start the research" });
    id = r.id;
  } catch (e) { rethrow(e); back({ error: e instanceof Error ? e.message.slice(0, 200) : "Could not start the research" }); }
  redirect(`/trends/explore?k=${id}`);
}
