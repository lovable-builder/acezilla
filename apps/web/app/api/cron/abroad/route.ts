import { NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { queueAbroad, sweepAbroad } from "@/lib/abroad";

export const maxDuration = 300;

/**
 * Daily: Coming from abroad. Reads Google's rising searches in every product category in the US and the UK (server, no
 * keywords), then for Polish and German workspaces whose Chrome scanner was active in the last two weeks turns the strongest
 * new ones into watched products and queues the scanner's five-year reads. Vercel Cron sends the secret.
 */
export async function GET(req: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret) return NextResponse.json({ error: "CRON_SECRET is not configured" }, { status: 500 });
  if (req.headers.get("authorization") !== `Bearer ${secret}`) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const admin = createAdminClient();
  const out: Record<string, unknown> = { sweep: await sweepAbroad(admin, Date.now() + 200_000) };
  const { data } = await admin.from("workspace").select("id,country");
  for (const w of data ?? []) {
    if (!["PL", "DE"].includes((w.country as string | null) ?? "PL")) continue;
    const { count } = await admin.from("scan_request").select("id", { count: "exact", head: true }).eq("workspace_id", w.id).eq("status", "done").gte("completed_at", new Date(Date.now() - 14 * 86400000).toISOString());
    if (!count) continue;
    try { out[w.id as string] = await queueAbroad(admin, w.id as string); } catch (e) { out[w.id as string] = { error: e instanceof Error ? e.message : "failed" }; }
  }
  return NextResponse.json(out);
}
