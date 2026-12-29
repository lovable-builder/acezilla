import { NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { sweepAbroad } from "@/lib/abroad";

export const maxDuration = 300;

/**
 * Weekly: Coming from abroad's free part only. Reads Google's rising searches in every product category in the US and the
 * UK (server, no Firecrawl credits). The paid five-year reads run only when you press Read now. Vercel Cron sends the secret.
 */
export async function GET(req: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret) return NextResponse.json({ error: "CRON_SECRET is not configured" }, { status: 500 });
  if (req.headers.get("authorization") !== `Bearer ${secret}`) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  return NextResponse.json({ sweep: await sweepAbroad(createAdminClient(), Date.now() + 200_000) });
}
