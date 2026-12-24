import { getWorkspaceContext } from "@/lib/workspace";
import { DraftButtons } from "@/components/trends/buttons";

export const PLATFORM_NAME: Record<string, string> = { meta: "Meta", google: "Google", tiktok: "TikTok" };

export async function loadDrafts(history: boolean) {
  const { supabase, current } = await getWorkspaceContext();
  if (!current) return { current: null, items: [] as DraftRow[] };
  const q = supabase.from("budget_recommendations").select("id,week,platform,suggested_shift_pct,rationale,status,decided_at,reject_reason,categories(name)").eq("workspace_id", current.id).order("week", { ascending: false }).limit(100);
  const { data } = await (history ? q.in("status", ["approved", "applied", "rejected"]) : q.eq("status", "draft"));
  return { current, items: (data ?? []) as unknown as DraftRow[] };
}
export interface DraftRow { id: string; week: string; platform: string; suggested_shift_pct: number; rationale: string; status: "draft" | "approved" | "applied" | "rejected"; decided_at: string | null; reject_reason: string | null; categories: { name: string } | null }

export function DraftCard({ d }: { d: DraftRow }) {
  const pct = Number(d.suggested_shift_pct);
  return (
    <article className="draft">
      <div className="section-head"><h3>{d.categories?.name ?? "Niche"}</h3><span className={`status ${d.status}`}>{d.status}</span></div>
      <div><span className={`shift ${pct >= 0 ? "up" : "down"} tabnum`}>{pct > 0 ? "+" : ""}{pct}%</span> <b>{PLATFORM_NAME[d.platform] ?? d.platform}</b> budget <span className="muted">· week of {d.week}</span></div>
      <p style={{ margin: 0, color: "var(--ink2)" }}>{d.rationale}</p>
      {d.reject_reason && <p className="muted" style={{ margin: 0 }}>Rejected: {d.reject_reason}</p>}
      <DraftButtons id={d.id} status={d.status} />
    </article>
  );
}

