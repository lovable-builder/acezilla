import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";

export type NodeState = "ok" | "needs" | "waiting" | "problem";
export interface LoopNode { key: "signals" | "radar" | "decisions" | "sales"; label: string; href: string; state: NodeState; text: string }
export interface Loop { nodes: LoopNode[]; hitRate: number | null; week: string | null }

/** The four stages of the loop and one honest state for each. Reads only; every number comes from a table. */
export async function loadLoop(supabase: SupabaseClient, workspaceId: string): Promise<Loop> {
  const [conns, scores, drafts, lines, maps, acc] = await Promise.all([
    supabase.from("connection").select("platform,status,last_sync_at").eq("workspace_id", workspaceId),
    supabase.from("trend_scores").select("week").eq("workspace_id", workspaceId).order("week", { ascending: false }).limit(1),
    supabase.from("budget_recommendations").select("id", { count: "exact", head: true }).eq("workspace_id", workspaceId).eq("status", "draft"),
    supabase.from("order_line").select("platform,offer_id").eq("workspace_id", workspaceId).limit(5000),
    supabase.from("product_category").select("source,external_id").eq("workspace_id", workspaceId),
    supabase.from("prediction_accuracy").select("hit").eq("workspace_id", workspaceId),
  ]);
  const c = conns.data ?? [];
  const bad = c.filter((x) => x.status === "needs_reauth" || x.status === "error").length;
  const signals: LoopNode = c.length === 0
    ? { key: "signals", label: "Signals", href: "/connections", state: "needs", text: "Connect a source" }
    : bad > 0 ? { key: "signals", label: "Signals", href: "/connections", state: "problem", text: `${bad} need${bad === 1 ? "s" : ""} reconnecting` }
    : { key: "signals", label: "Signals", href: "/connections", state: "ok", text: `${c.length} connected` };
  const week = (scores.data?.[0]?.week as string | undefined) ?? null;
  const radar: LoopNode = week ? { key: "radar", label: "Radar", href: "/trends", state: "ok", text: `Week of ${week.slice(5)}` } : { key: "radar", label: "Radar", href: "/trends", state: "waiting", text: "No scores yet" };
  const nDrafts = drafts.count ?? 0;
  const decisions: LoopNode = nDrafts > 0 ? { key: "decisions", label: "Decisions", href: "/decisions", state: "needs", text: `${nDrafts} to review` } : { key: "decisions", label: "Decisions", href: "/decisions", state: week ? "ok" : "waiting", text: week ? "Nothing waiting" : "Waiting for scores" };
  const mapped = new Set((maps.data ?? []).map((m) => `${m.source}:${m.external_id}`));
  const offers = new Set((lines.data ?? []).map((l) => `${l.platform}:${l.offer_id}`));
  const unmapped = [...offers].filter((o) => !mapped.has(o)).length;
  const sales: LoopNode = offers.size === 0 ? { key: "sales", label: "Sales", href: "/sales", state: "waiting", text: "No sales yet" } : unmapped > 0 ? { key: "sales", label: "Sales", href: "/sales", state: "ok", text: "Tracking" } : { key: "sales", label: "Sales", href: "/sales", state: "ok", text: "Tracking" };
  const hits = acc.data ?? [];
  const hitRate = hits.length >= 4 ? hits.filter((h) => h.hit).length / hits.length : null;
  return { nodes: [signals, radar, decisions, sales], hitRate, week };
}
