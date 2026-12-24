import { hitRate } from "@acezilla/models";
import type { Direction } from "@acezilla/models";
import { getWorkspaceContext } from "@/lib/workspace";
import { ensureCategories } from "@/lib/trends";
import { DirectionTag } from "@/components/trends/marks";
import { Card } from "@/components/ui/card";

export const metadata = { title: "Hit rate · acezilla" };
export const dynamic = "force-dynamic";

export default async function HitRate() {
  const { supabase, current } = await getWorkspaceContext();
  if (!current) return <Card>No workspace found for this account.</Card>;
  const cats = await ensureCategories(supabase, current.id);
  const { data } = await supabase.from("prediction_accuracy").select("category_id,week,predicted_direction,actual_direction,hit").eq("workspace_id", current.id).order("week", { ascending: false });
  const all = data ?? [];
  const overall = hitRate(all.map((r) => ({ predicted: r.predicted_direction as Direction, actual: r.actual_direction as Direction })), 4);
  return (
    <>
      <div><h1 className="page" style={{ margin: 0 }}>Was the call right?</h1><p className="sub">Each week's trend direction is compared with what sales did the week after. A move of 15% or more counts as rising or falling.</p></div>
      <div className="stat-row">
        <div className="stat"><span>Hit rate, all niches</span><b>{overall ? `${Math.round(overall.rate * 100)}%` : "Too early"}</b><span>{overall ? `${overall.judged} calls checked` : "Needs 4 or more calls with enough sales to judge"}</span></div>
        <div className="stat"><span>Calls checked</span><b className="tabnum">{all.length}</b></div>
      </div>
      <div className="trend-list">
        {cats.map((c) => {
          const mine = all.filter((r) => r.category_id === c.id);
          const h = hitRate(mine.map((r) => ({ predicted: r.predicted_direction as Direction, actual: r.actual_direction as Direction })), 4);
          const last = mine[0];
          return (
            <div key={c.id} className="trend-row" style={{ gridTemplateColumns: "minmax(200px,1.6fr) 150px 150px 150px" }}>
              <div><h3>{c.name}</h3><small>{mine.length} call{mine.length === 1 ? "" : "s"} checked</small></div>
              <span>{last ? <><span className="muted">Predicted</span><br /><DirectionTag direction={last.predicted_direction as Direction} /></> : <span className="muted">—</span>}</span>
              <span>{last ? <><span className="muted">Actual</span><br /><DirectionTag direction={last.actual_direction as Direction} /></> : <span className="muted">—</span>}</span>
              <b className="tabnum">{h ? `${Math.round(h.rate * 100)}%` : "Too early"}</b>
            </div>
          );
        })}
      </div>
      {all.length === 0 && <div className="empty"><b>No result yet</b>The first one appears once a trend score and a following week of sales both exist. It is never shown as 0%.</div>}
    </>
  );
}
