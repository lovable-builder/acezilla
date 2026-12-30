import { NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { generateBrief, matchPrices, matchProducts } from "@/lib/opportunities";
import { takeAiQuota } from "@/lib/ai-guard";

export const maxDuration = 300;

/**
 * Monday, after the abroad, Everything and trend reads: match new names to products, then write each workspace's
 * "best moves this week" brief. Reads saved data only (no scanner jobs, no Firecrawl). Vercel Cron sends the secret.
 */
export async function GET(req: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret) return NextResponse.json({ error: "CRON_SECRET is not configured" }, { status: 500 });
  if (req.headers.get("authorization") !== `Bearer ${secret}`) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const admin = createAdminClient();
  const { data } = await admin.from("workspace").select("id");
  const out: Record<string, unknown> = {};
  for (const w of data ?? []) {
    const id = w.id as string;
    try {
      const m = await matchProducts(admin, id, 8);
      const pr = await matchPrices(admin, id, 8);
      const brief = (await takeAiQuota(id, "opportunities")) ? await generateBrief(admin, id) : null;
      out[id] = { matched: m.matched, priced: pr.priced, moves: brief?.moves.length ?? 0 };
    } catch (e) { out[id] = { error: e instanceof Error ? e.message : "failed" }; }
  }
  return NextResponse.json(out);
}
