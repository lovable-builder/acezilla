import { NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { runTrendJob } from "@/lib/trends";
import { refreshTrackedKeywords } from "@/lib/explorer";
import { runTikTokApiScans } from "@/lib/tiktok-adlib";
import { runBingScans } from "@/lib/bing-adlib";
import { queueAbroad } from "@/lib/abroad";

export const maxDuration = 300;

/** Weekly: fetch signals, score the categories, draft budget ideas, judge past calls. Vercel Cron sends the secret. */
export async function GET(req: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret) return NextResponse.json({ error: "CRON_SECRET is not configured" }, { status: 500 });
  if (req.headers.get("authorization") !== `Bearer ${secret}`) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const { data } = await createAdminClient().from("workspace").select("id,country,market_of");
  const out: Record<string, unknown> = {};
  for (const w of data ?? []) {
    try { out[w.id as string] = await runTrendJob(w.id as string); } catch (e) { out[w.id as string] = { error: e instanceof Error ? e.message : "failed" }; }
    try { out[`${w.id as string}:tracked`] = await refreshTrackedKeywords(createAdminClient(), w.id as string); } catch (e) { out[`${w.id as string}:tracked`] = { error: e instanceof Error ? e.message : "failed" }; }
    try { out[`${w.id as string}:tiktok`] = await runTikTokApiScans(createAdminClient(), w.id as string, 25); } catch (e) { out[`${w.id as string}:tiktok`] = { error: e instanceof Error ? e.message : "failed" }; }
    // Coming from abroad: Polish and German workspaces (shop or market) whose Chrome scanner finished a job in the last two weeks (nobody else would read them).
    if (["PL", "DE"].includes((w.country as string | null) ?? "PL")) {
      const { count } = await createAdminClient().from("scan_request").select("id", { count: "exact", head: true }).eq("workspace_id", w.id).eq("status", "done").gte("completed_at", new Date(Date.now() - 14 * 86400000).toISOString());
      if (count) { try { out[`${w.id as string}:abroad`] = await queueAbroad(createAdminClient(), w.id as string); } catch (e) { out[`${w.id as string}:abroad`] = { error: e instanceof Error ? e.message : "failed" }; } }
    }
    try { out[`${w.id as string}:bing`] = await runBingScans(createAdminClient(), w.id as string, 40); } catch (e) { out[`${w.id as string}:bing`] = { error: e instanceof Error ? e.message : "failed" }; }
  }
  return NextResponse.json(out);
}
