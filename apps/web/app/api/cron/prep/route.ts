import { NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { runPrepAlerts } from "@/lib/prep-alerts";

export const maxDuration = 300;

/** Daily after the radar: email what to prepare (holidays + radar forecasts) per market. Vercel Cron sends the secret. */
export async function GET(req: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret) return NextResponse.json({ error: "CRON_SECRET is not configured" }, { status: 500 });
  if (req.headers.get("authorization") !== `Bearer ${secret}`) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  return NextResponse.json(await runPrepAlerts(createAdminClient()));
}
