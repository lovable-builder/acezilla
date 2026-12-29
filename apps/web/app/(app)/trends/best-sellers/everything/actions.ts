"use server";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { createAdminClient } from "@/lib/supabase/admin";
import { requireWriter } from "@/lib/workspace";
import { runCharts } from "@/lib/charts";

const rethrow = (e: unknown) => { if ((e as { digest?: string })?.digest?.startsWith("NEXT_REDIRECT")) throw e; };

/** Reads every Everything list now through Firecrawl (at most once every 20 hours, to protect the credits). */
export async function readChartsNow(form: FormData) {
  const s = String(form.get("s") ?? "");
  let q: Record<string, string> = {};
  try {
    await requireWriter();
    const r = await runCharts(createAdminClient(), 20);
    q = r.skipped && !r.read ? { error: r.skipped.startsWith("read ") ? `Already ${r.skipped}. The lists change slowly; read again tomorrow or wait for Monday.` : r.skipped }
      : { note: `${r.read} lists read${r.failed ? `, ${r.failed} failed (see below)` : ""}.${r.skipped ? ` Stopped early: ${r.skipped}` : ""}` };
  } catch (e) { rethrow(e); q = { error: e instanceof Error ? e.message.slice(0, 200) : "Could not read the lists" }; }
  revalidatePath("/trends/best-sellers/everything");
  redirect(`/trends/best-sellers/everything?${new URLSearchParams({ ...(s ? { s } : {}), ...q })}`);
}
