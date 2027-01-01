import "server-only";
import { cache } from "react";
import { unstable_cache } from "next/cache";
import type { SupabaseClient } from "@supabase/supabase-js";
import { createAdminClient } from "@/lib/supabase/admin";
import { loadBestSellers } from "@/lib/best-sellers";
import { loadCompetitorAds } from "@/lib/competitor-ads";
import type { ChartSource } from "@acezilla/connectors";
import { loadCharts } from "@/lib/charts";
import { loadBoard } from "@/lib/trends";
import { loadOrders } from "@/lib/data";
import { loadOpportunities } from "@/lib/opportunities";
import { timed } from "@/lib/perf";

/**
 * Page cache. Each workspace has a counter (data_version, migration 0057) that database triggers raise whenever
 * best sellers, ads, trend scores, categories or orders change ('*' for the shared Everything lists).
 * A cached read is kept until its counter moves, so opening a tab again costs one tiny query instead of the full read,
 * and new data shows the moment it is saved. If the counter cannot be read, the data is read directly.
 *
 * Callers must pass a workspace the signed-in user belongs to (getWorkspaceContext already checks this):
 * the reads run with the service role so they can be shared between requests.
 */
const dataVersion = cache(async (scope: string): Promise<number | null> => {
  const { data, error } = await createAdminClient().from("data_version").select("v").eq("scope", scope).maybeSingle();
  if (error) return null;
  return Number(data?.v ?? 0);
});

async function cachedRead<T>(name: string, scope: string, args: (string | number)[], read: (db: SupabaseClient) => Promise<T>): Promise<T> {
  const db = createAdminClient();
  const v = await dataVersion(scope);
  if (v === null) return timed(name, read(db));
  // Kept at most a day even when nothing changes, so windows like "last 30 days" still move on.
  return timed(name, unstable_cache(() => read(db), ["read", name, scope, String(v), ...args.map(String)], { revalidate: 86400 })());
}

export const cachedBestSellers = (ws: string, days: number) => cachedRead("best-sellers", ws, [days], (db) => loadBestSellers(db, ws, days));
export const cachedCompetitorAds = (ws: string, days: number) => cachedRead("competitor-ads", ws, [days], (db) => loadCompetitorAds(db, ws, days));
export const cachedBoard = (ws: string) => cachedRead("board", ws, [], (db) => loadBoard(db, ws));
export const cachedCharts = (source: ChartSource) => cachedRead("charts", "*", [source], (db) => loadCharts(db, source));
export const cachedOrders = (ws: string, since: string, end?: string) => cachedRead("orders", ws, [since, end ?? ""], (db) => loadOrders(db, ws, since, end));
/** Opportunities read the workspace's data and the shared Everything lists, so both counters are in the key. */
export async function cachedOpportunities(ws: string) {
  const db = createAdminClient();
  const [a, b] = await Promise.all([dataVersion(ws), dataVersion("*")]);
  if (a === null || b === null) return timed("opportunities", loadOpportunities(db, ws));
  return timed("opportunities", unstable_cache(() => loadOpportunities(db, ws), ["read", "opportunities-v3", ws, String(a), String(b)], { revalidate: 86400 })());
}
