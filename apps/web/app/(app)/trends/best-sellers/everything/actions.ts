"use server";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { createAdminClient } from "@/lib/supabase/admin";
import { requireWriter } from "@/lib/workspace";
import { CHART_SOURCES, type ChartSource } from "@acezilla/connectors";
import { runCharts } from "@/lib/charts";

const rethrow = (e: unknown) => { if ((e as { digest?: string })?.digest?.startsWith("NEXT_REDIRECT")) throw e; };

/** Reads the ticked shops' lists not read well in the last 20 hours (so pressing it again only redoes the failed ones). */
export async function readChartsNow(form: FormData) {
  const s = String(form.get("s") ?? "");
  let q: Record<string, string> = {};
  try {
    await requireWriter();
    const only = form.getAll("src").map(String).filter((v): v is ChartSource => CHART_SOURCES.includes(v as ChartSource));
    if (!only.length) throw new Error("Tick at least one shop to read.");
    const r = await runCharts(createAdminClient(), 20, only);
    q = r.skipped && !r.read ? { error: r.skipped.startsWith("every list") ? "The ticked shops were all read in the last 20 hours. The lists change slowly; wait for Monday's read." : r.skipped }
      : { note: `${r.read} lists read${r.failed ? `, ${r.failed} failed (see below)` : ""}.${r.skipped ? ` Stopped early: ${r.skipped}` : ""}` };
  } catch (e) { rethrow(e); q = { error: e instanceof Error ? e.message.slice(0, 200) : "Could not read the lists" }; }
  revalidatePath("/trends/best-sellers/everything");
  redirect(`/trends/best-sellers/everything?${new URLSearchParams({ ...(s ? { s } : {}), ...q })}`);
}
