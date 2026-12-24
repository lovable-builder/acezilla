import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";

/**
 * Which pages have something to show. A menu entry whose table is empty is hidden, so no page in the app opens on nothing.
 * Setup pages are always shown: they are where data comes from.
 */
export async function loadPresence(supabase: SupabaseClient, ws: string): Promise<string[]> {
  const has = async (table: string) => {
    const { count } = await supabase.from(table).select("*", { count: "exact", head: true }).eq("workspace_id", ws);
    return (count ?? 0) > 0;
  };
  const checks: [string, string][] = [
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
  const results = await Promise.all(checks.map(async ([href, table]) => [href, await has(table).catch(() => false)] as const));
  return results.filter(([, ok]) => ok).map(([href]) => href);
}
