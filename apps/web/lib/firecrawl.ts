import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";

/**
 * Firecrawl, shared: the monthly credit budget (2,000 credits on our plan) and the Alexandria call used for Google Trends.
 * Every paid read is logged in firecrawl_usage, so a run stops before the month's budget is spent.
 */
export const MONTHLY_CREDITS = Number(process.env.FIRECRAWL_MONTHLY_CREDITS ?? 2000);
/** One Google Trends read (interest over time) costs 5 credits. */
export const TRENDS_CREDITS = 5;

const monthStart = () => { const d = new Date(); return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1)).toISOString(); };

/** Credits spent this calendar month (UTC), from the usage log. */
export async function creditsUsed(admin: SupabaseClient): Promise<number> {
  const { data } = await admin.from("firecrawl_usage").select("credits").gte("at", monthStart()).limit(5000);
  return (data ?? []).reduce((s, r) => s + Number(r.credits ?? 0), 0);
}

export async function logCredits(admin: SupabaseClient, kind: string, credits: number): Promise<void> {
  if (credits > 0) await admin.from("firecrawl_usage").insert({ kind, credits });
}

export class FirecrawlError extends Error { constructor(message: string, readonly status: number) { super(message); } }

/** Google Trends "interest over time" through Firecrawl: five years of weekly points for one phrase in one country. */
export async function trendsOverTime(key: string, phrase: string, geo: string): Promise<{ time: string; value: number[]; isPartial: boolean }[]> {
  const res = await fetch("https://api.firecrawl.dev/v2/scrape", {
    method: "POST",
    headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
    body: JSON.stringify({ alexandria: { provider: "firecrawl-trends", capability: "trends/interest_over_time", options: { geo, keywords: [phrase], time: "today 5-y" } } }),
    signal: AbortSignal.timeout(60_000),
  });
  if (!res.ok) throw new FirecrawlError(`Firecrawl ${res.status}: ${(await res.text()).slice(0, 200)}`, res.status);
  const body = (await res.json()) as { data?: { alexandria?: { data?: { points?: { timestamp: number; values: number[]; has_data?: boolean[]; partial?: boolean }[] }; error?: { message?: string } }[] } };
  const r = body.data?.alexandria?.[0];
  if (r?.error) throw new FirecrawlError(`Firecrawl: ${r.error.message ?? "error"}`, 500);
  // Same shape as Google's own timelineData, so parseTrendsWeekly reads it like the scanner's reads.
  return (r?.data?.points ?? []).filter((p) => p.has_data?.[0] !== false).map((p) => ({ time: String(p.timestamp), value: [p.values?.[0] ?? 0], isPartial: !!p.partial }));
}
