import Link from "next/link";
import { addWeeks, weekStart } from "@acezilla/models";
import { getWorkspaceContext } from "@/lib/workspace";
import { ensureCategories, loadCategorySales } from "@/lib/trends";
import { Sparkline } from "@/components/trends/marks";
import { int, money } from "@/lib/format";
import { Card } from "@/components/ui/card";

export const metadata = { title: "Sales · acezilla" };
export const dynamic = "force-dynamic";

export default async function Sales() {
  const { supabase, current } = await getWorkspaceContext();
  if (!current) return <Card>No workspace found for this account.</Card>;
  const cats = await ensureCategories(supabase, current.id);
  const s = await loadCategorySales(supabase, current.id, cats);
  const thisWeek = weekStart(new Date()), last = addWeeks(thisWeek, -1), prev = addWeeks(thisWeek, -2);
  const weeks = Array.from({ length: 12 }, (_, i) => addWeeks(last, i - 11));
  const cur = current.currency;
  const { data: wooOrders } = await supabase.from("order").select("revenue").eq("workspace_id", current.id).like("external_id", "woo%").limit(1);
  return (
    <>
      <div><h1 className="page" style={{ margin: 0 }}>What actually sold</h1><p className="sub">Weekly sales per niche from your Allegro orders, net of VAT. This is the truth the trend scores are checked against.</p></div>
      {s.lineCount === 0 ? (
        <div className="empty"><b>No Allegro order lines yet</b>Connect Allegro in Setup and the first sync fills this page.<Link href="/connections" className="link">Go to Connections</Link></div>
      ) : (
        <div className="trend-list">
          {cats.map((c) => {
            const m = s.byCat.get(c.id);
            const a = m?.get(last)?.revenue ?? 0, b = m?.get(prev)?.revenue ?? 0;
            const change = b > 0 ? a / b - 1 : null;
            return (
              <div key={c.id} className="trend-row" style={{ gridTemplateColumns: "minmax(200px,1.6fr) 150px 150px 120px 140px" }}>
                <div><h3>{c.name}</h3><small>{m ? `${int([...m.values()].reduce((x, v) => x + v.units, 0))} units in 26 weeks` : "No sales matched to this niche"}</small></div>
                <span><span className="muted">Last week</span><br /><b className="tabnum">{money(a, cur)}</b></span>
                <span><span className="muted">Week before</span><br /><b className="tabnum">{money(b, cur)}</b></span>
                <span className={`dir ${change === null ? "dir-flat" : change >= 0 ? "dir-pos" : "dir-neg"}`}>{change === null ? "—" : `${change >= 0 ? "▲" : "▼"} ${Math.abs(Math.round(change * 100))}%`}</span>
                <Sparkline points={weeks.map((w) => m?.get(w)?.revenue ?? 0)} />
              </div>
            );
          })}
        </div>
      )}
      <p className="muted">{s.autoMapped > 0 ? `${s.autoMapped} offers were matched to a niche by name just now. ` : ""}Wrong niche for a product? Fix it in <Link href="/setup" className="link">Setup › Categories</Link>. {wooOrders?.length ? "WooCommerce orders do not carry product lines yet, so they are not split by niche." : ""}</p>
    </>
  );
}
