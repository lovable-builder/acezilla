import Link from "next/link";
import { ALERT_LEVELS, RADAR_CATEGORIES, type RadarLevel } from "@acezilla/models";
import { getWorkspaceContext } from "@/lib/workspace";
import { ago } from "@/lib/format";
import { CAT, LevelTag, growthText, radarWhy, type RadarRow } from "@/components/trends/radar-view";
import { Sparkline } from "@/components/trends/marks";
import { RadarActions, RunRadarButton } from "@/components/trends/radar-buttons";

export const maxDuration = 300;

type View = "alerts" | "seasonal" | "all" | "other" | "ignored";
const VIEWS: [View, string][] = [["alerts", "Alerts"], ["seasonal", "Seasonal"], ["all", "All products"], ["other", "Not products"], ["ignored", "Ignored"]];
export default async function Radar({ searchParams }: { searchParams: Promise<{ v?: string; fit?: string }> }) {
  const { v, fit } = await searchParams;
  const view: View = (VIEWS.map((x) => x[0]) as string[]).includes(v ?? "") ? (v as View) : "alerts";
  const onlyFit = fit === "1";
  const { supabase, current } = await getWorkspaceContext();
  if (!current) return null;
  const canWrite = true; // actions check the role again (requireWriter)
  const { data } = await supabase.from("radar_term").select("term,en,product,product_category,fits,level,status,best_growth,breakout,windows,category_ids,days_seen,first_seen,last_seen,shape,updated_at")
    .eq("workspace_id", current.id).order("rank", { ascending: false }).limit(600);
  const all = (data ?? []) as (RadarRow & { updated_at: string })[];
  const lastRun = all.reduce<string | null>((m, r) => (!m || r.updated_at > m ? r.updated_at : m), null);
  const live = all.filter((r) => r.status !== "ignored");
  const products = live.filter((r) => r.product === true);
  const unsorted = live.filter((r) => r.product === null).length;
  const count = (l: RadarLevel) => products.filter((r) => r.level === l && r.status === "new").length;

  let rows = view === "alerts" ? products.filter((r) => ALERT_LEVELS.includes(r.level))
    : view === "seasonal" ? products.filter((r) => r.level === "seasonal")
    : view === "all" ? products
    : view === "other" ? live.filter((r) => r.product === false)
    : all.filter((r) => r.status === "ignored");
  if (onlyFit) rows = rows.filter((r) => r.fits);
  const href = (nv: View, nf = onlyFit) => `/trends/radar?v=${nv}${nf ? "&fit=1" : ""}`;

  return (
    <>
      <header className="az-pagehead">
        <div>
          <div className="eyebrow">Intelligence</div>
          <h1 className="page">Trend radar</h1>
          <p className="sub">Products you don&apos;t watch yet that start to grow or spike in Poland. Every morning it reads Google&apos;s rising searches in {RADAR_CATEGORIES.length} product categories, keeps only real products, and checks 5 years of history to tell a new trend from the normal yearly peak.</p>
        </div>
        {canWrite && <RunRadarButton />}
      </header>

      <div className="az-kpis">
        <div className="az-kpi"><span>Breaking out</span><b className={`tabnum ${count("breaking_out") ? "pos" : ""}`}>{count("breaking_out")}</b><small className="muted">rising in several lists, above normal</small></div>
        <div className="az-kpi"><span>Spikes</span><b className="tabnum">{count("spike")}</b><small className="muted">sudden jump in the last month</small></div>
        <div className="az-kpi"><span>Rising</span><b className="tabnum">{count("rising")}</b><small className="muted">growing over 3 months</small></div>
        <div className="az-kpi"><span>Seasonal</span><b className="tabnum">{count("seasonal")}</b><small className="muted">normal yearly rise</small></div>
        <div className="az-kpi"><span>Last run</span><b className="tabnum" style={{ fontSize: 18 }}>{lastRun ? ago(lastRun) : "—"}</b><small className="muted">daily at 7:00</small></div>
      </div>

      <div className="rd-bar">
        <div className="az-seg" role="tablist" aria-label="Radar view">
          {VIEWS.map(([id, label]) => <Link key={id} href={href(id)} role="tab" aria-selected={view === id} className={view === id ? "on" : ""} scroll={false}>{label}</Link>)}
        </div>
        <Link className={`btn btn-sm ${onlyFit ? "" : "btn-ghost"}`} href={href(view, !onlyFit)} scroll={false}>{onlyFit ? "✓ Fits my shop only" : "Fits my shop only"}</Link>
      </div>

      {unsorted > 0 && <div className="card az-callout"><span><b className="tabnum">{unsorted}</b> finds are still waiting for the AI to sort them into products or not. They are sorted on the next run{canWrite ? " (or press “Run the radar now”)" : ""}.</span></div>}
      {!all.length ? (
        <section className="card"><p className="muted" style={{ margin: 0 }}>The radar has not run yet. It runs every morning at 7:00{canWrite ? ", or press “Run the radar now”" : ""}. The first run takes about 3 minutes.</p></section>
      ) : !rows.length ? (
        <section className="card"><p className="muted" style={{ margin: 0 }}>{view === "alerts" ? "No alerts right now. Nothing new is breaking out beyond the normal season." : "Nothing here."}</p></section>
      ) : (
        <section className="card rd-list">
          {rows.slice(0, 150).map((r) => (
            <article key={r.term} className="rd-row">
              <div className="rd-main">
                <div className="rd-title">
                  <b className="rd-term">{r.term}</b>
                  {r.en && r.en.toLowerCase() !== r.term && <span className="muted"> · {r.en}</span>}
                </div>
                <div className="rd-tags">
                  <LevelTag level={r.level} />
                  {r.product_category && <span className="tag">{r.product_category}</span>}
                  {r.fits && <span className="tag rd-fit">Fits your shop</span>}
                  {r.category_ids.slice(0, 2).map((c) => <span key={c} className="tag">{CAT.get(c) ?? `Google category ${c}`}</span>)}
                </div>
                <p className="rd-why">{radarWhy(r)}</p>
                <small className="muted">First seen {r.first_seen}{r.last_seen !== r.first_seen ? `, last seen ${r.last_seen}` : ""}</small>
              </div>
              <div className="rd-chart">
                {r.shape?.points?.length ? <><Sparkline points={r.shape.points} width={160} height={44} /><small className="muted">Google interest, last 12 months</small></> : <small className="muted">{r.product ? "history is read on the next run" : ""}</small>}
              </div>
              <div className="rd-num">
                <b className="tabnum pos">{growthText(r)}</b>
                <small className="muted">search growth</small>
                {canWrite && r.product !== false && <RadarActions term={r.term} status={r.status} />}
              </div>
            </article>
          ))}
        </section>
      )}
      <p className="muted" style={{ fontSize: 13 }}>Growth is Google&apos;s own figure for how much more Poland searches the term than in the period before. It shows that interest is taking off, not how many units would sell. “Watch it” moves a find to Market research, scans Allegro, AliExpress, Ceneo, Meta ads and Google ads for it, and refreshes it every week.</p>
    </>
  );
}
