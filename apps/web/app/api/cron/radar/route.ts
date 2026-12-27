import { NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { runRadar } from "@/lib/radar";

export const maxDuration = 300;

/** Daily: sweep Google's rising searches per product category and score what nobody is watching yet. Vercel Cron sends the secret. */
export async function GET(req: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret) return NextResponse.json({ error: "CRON_SECRET is not configured" }, { status: 500 });
  if (req.headers.get("authorization") !== `Bearer ${secret}`) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const admin = createAdminClient();
  const { data } = await admin.from("workspace").select("id,country");
  return NextResponse.json(await runRadar(admin, (data ?? []).map((w) => ({ id: w.id as string, country: (w.country as string | null) ?? null }))));
}
