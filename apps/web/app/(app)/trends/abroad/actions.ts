"use server";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { forMarket, marketOf } from "@acezilla/models";
import { normKeyword } from "@/lib/explorer";
import { LEAD_GEOS, queueAbroad, sweepAbroad } from "@/lib/abroad";
import { createAdminClient } from "@/lib/supabase/admin";
import { requireWriter } from "@/lib/workspace";
import { checkKeyword, toPolishKeyword } from "../explore/actions";

const rethrow = (e: unknown) => { if ((e as { digest?: string })?.digest?.startsWith("NEXT_REDIRECT")) throw e; };
function back(q: Record<string, string>): never { return redirect(`/trends/abroad?${new URLSearchParams(q)}`); }

/** Asks the Chrome scanner to read Google Trends in the US and the UK (and at home where missing) for the watched keywords now. */
export async function readAbroadNow() {
  let msg = "";
  try {
    const { workspace } = await requireWriter();
    const s = await sweepAbroad(createAdminClient(), Date.now() + 150_000);
    const r = await queueAbroad(createAdminClient(), workspace.id, true);
    msg = r.keywords ? (r.queued ? `${r.queued} Google Trends reads queued for ${r.keywords} keywords${r.promoted ? ` (${r.promoted} of them new: searches rising abroad, now checked at home too)` : ""}. Keep Chrome open; the scanner reads them one by one, up to 60 a day.` : "Everything is already read or waiting in the scanner.") + (s.read ? ` Read ${s.read} product categories in the US and the UK.` : "") : "Track a keyword in Market research or add niche keywords first.";
  } catch (e) { rethrow(e); back({ error: e instanceof Error ? e.message.slice(0, 200) : "Could not queue the reads" }); }
  revalidatePath("/trends/abroad");
  back({ note: msg });
}

/** Your own phrase for how shoppers in the US / UK search for this product; the old reading is dropped and read again. */
export async function editTwin(form: FormData) {
  try {
    const { workspace } = await requireWriter();
    const keyword = normKeyword(String(form.get("keyword") ?? ""));
    const geo = String(form.get("geo") ?? "");
    const phrase = normKeyword(String(form.get("phrase") ?? ""));
    if (!keyword || !(LEAD_GEOS as string[]).includes(geo) || phrase.length < 2) back({ error: "Type the phrase shoppers there use." });
    const admin = createAdminClient();
    await admin.from("keyword_twin").upsert({ workspace_id: workspace.id, keyword, geo, phrase, source: "user" }, { onConflict: "workspace_id,keyword,geo" });
    await admin.from("abroad_trend").delete().eq("workspace_id", workspace.id).eq("keyword", keyword).eq("geo", geo);
    await admin.from("scan_request").insert({ workspace_id: workspace.id, category_id: null, keyword, marketplace: "google_trends", search_term: phrase, geo });
  } catch (e) { rethrow(e); back({ error: e instanceof Error ? e.message.slice(0, 200) : "Could not save the phrase" }); }
  revalidatePath("/trends/abroad");
  back({ note: "Saved. The scanner reads the new phrase next." });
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
