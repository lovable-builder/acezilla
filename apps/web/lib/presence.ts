import "server-only";
import { unstable_cache } from "next/cache";
import { createAdminClient } from "@/lib/supabase/admin";

const CHECKS: [string, string][] = [
  ["/trends", "trend_scores"],
  ["/trends/best-sellers", "market_snapshot"],
  ["/decisions", "budget_recommendations"],
  ["/decisions/history", "approval"],
  ["/sales", "order_line"],
  ["/sales/hit-rate", "prediction_accuracy"],
  ["/attribution", "order"],
  ["/products", "store_product"],
  ["/seo", "seo_site"],
];

async function countPresence(ws: string): Promise<string[]> {
  const admin = createAdminClient();
  const results = await Promise.all(CHECKS.map(async ([href, table]) => {
    const { count, error } = await admin.from(table).select("*", { count: "exact", head: true }).eq("workspace_id", ws);
    return [href, !error && (count ?? 0) > 0] as const;
  }));
  return results.filter(([, ok]) => ok).map(([href]) => href);
}

/**
 * Which pages have something to show. A menu entry whose table is empty is hidden, so no page in the app opens on nothing.
 * Setup pages are always shown: they are where data comes from.
 * The 9 counts are remembered for 15 minutes per workspace: they ran on every page load (and every live-card refresh),
 * which was a large share of the Supabase request logs. `ws` must be a workspace the caller already belongs to.
 */
export function loadPresence(ws: string): Promise<string[]> {
  return unstable_cache(() => countPresence(ws), ["presence", ws], { revalidate: 900, tags: [`presence:${ws}`] })();
}
