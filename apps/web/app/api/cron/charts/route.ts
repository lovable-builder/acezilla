import { NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { runCharts } from "@/lib/charts";

export const maxDuration = 300;

/** Weekly: Best sellers → Everything (AliExpress PL/DE, Amazon.de, Amazon US) through Firecrawl. Vercel Cron sends the secret. */
export async function GET(req: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret) return NextResponse.json({ error: "CRON_SECRET is not configured" }, { status: 500 });
  if (req.headers.get("authorization") !== `Bearer ${secret}`) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  return NextResponse.json(await runCharts(createAdminClient()));
}
