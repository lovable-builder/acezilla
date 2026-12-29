import Link from "next/link";
import { RadarTabs } from "@/components/app/view-switch";
import { ALERT_LEVELS, RADAR_CATEGORIES, marketOf, categoryHeat, parseRadarAnalysis, parseRadarBrief, radarTiming, trackRecord, type ForecastStats, type RadarLevel } from "@acezilla/models";
import { getWorkspaceContext } from "@/lib/workspace";
import { ago } from "@/lib/format";
import { AnalysisBlock, BriefBody, CAT, ForecastChart, HeatBars, LevelTag, TimingLine, fmtDay, growthText, radarWhy, type RadarRow } from "@/components/trends/radar-view";
import { Sparkline } from "@/components/trends/marks";
import { RadarRunMotion } from "@/components/trends/radar-motion";
import { AnalyseButton, BriefButton, ForecastPicker, RadarActions, RadarFilters, RunRadarButton } from "@/components/trends/radar-buttons";

export const maxDuration = 300;

type View = "alerts" | "seasonal" | "all" | "other" | "ignored";
const VIEWS: [View, string][] = [["alerts", "Alerts"], ["seasonal", "Seasonal"], ["all", "All products"], ["other", "Not products"], ["ignored", "Ignored"]];
const SPIKY: RadarLevel[] = ["spike", "breaking_out"];

export default async function Radar({ searchParams }: { searchParams: Promise<{ v?: string; fit?: string; cat?: string; sort?: string; n?: string }> }) {
  const { v, fit, cat, sort, n } = await searchParams;
  const PAGE = 30;
  const shown = Math.min(800, Math.max(PAGE, Math.floor(Number(n) || PAGE)));
  const view: View = (VIEWS.map((x) => x[0]) as string[]).includes(v ?? "") ? (v as View) : "alerts";
  const onlyFit = fit === "1";
  const { supabase, current } = await getWorkspaceContext();
  if (!current) return null;
  const mk = marketOf(current.country);
  // Each find opens a normal Google search in that market (google.pl / google.de, in its language) in a new tab.
  const google = (term: string) => `https://${mk.googleHost}/search?q=${encodeURIComponent(term)}&hl=${mk.lang}`;
  const canWrite = true; // actions check the role again (requireWriter)
  const [{ data }, { data: briefRow }, { data: modelRow }] = await Promise.all([
    supabase.from("radar_term").select("term,en,product,product_category,fits,level,status,best_growth,breakout,windows,category_ids,days_seen,first_seen,last_seen,shape,analysis,analysis_at,updated_at")
      .eq("workspace_id", current.id).order("rank", { ascending: false }).limit(800),
    supabase.from("radar_brief").select("brief,created_at").eq("workspace_id", current.id).order("created_at", { ascending: false }).limit(1).maybeSingle(),
    supabase.from("radar_model").select("stats").eq("workspace_id", current.id).maybeSingle(),
  ]);
  const record = trackRecord((modelRow?.stats as ForecastStats | null) ?? null);
  const today = new Date().toISOString().slice(0, 10);
  const all = (data ?? []) as (RadarRow & { updated_at: string })[];
  const lastRun = all.reduce<string | null>((m, r) => (!m || r.updated_at > m ? r.updated_at : m), null);
  const live = all.filter((r) => r.status !== "ignored");
  const products = live.filter((r) => r.product === true);
  const unsorted = live.filter((r) => r.product === null).length;
  const count = (l: RadarLevel) => products.filter((r) => r.level === l && r.status === "new").length;
  const timing = new Map(products.map((r) => [r.term, radarTiming(r.shape, today)]));
  const brief = briefRow ? parseRadarBrief(briefRow.brief) : null;

  // Dashboard: categories heating up, and what has to be ready soonest.
  const heat = categoryHeat(products.filter((r) => r.level !== "quiet"), ALERT_LEVELS).slice(0, 8);
  const horizon = new Date(Date.now() + 120 * 86400e3).toISOString().slice(0, 10);
  const prepare = products
    .filter((r) => r.level !== "quiet" && r.level !== "cooling")
    .map((r) => ({ r, t: timing.get(r.term)! }))
    .filter(({ t }) => (t.kind === "upcoming" || t.kind === "now") && t.stockBy && t.stockBy <= horizon)
    .sort((a, b) => { const ka = a.t.orderBy ?? a.t.stockBy!, kb = b.t.orderBy ?? b.t.stockBy!; return ka < kb ? -1 : ka > kb ? 1 : Number(b.r.fits) - Number(a.r.fits); })
    .slice(0, 8);
  const categories = [...new Set(products.map((r) => r.product_category).filter((c): c is string => !!c))].sort();

  let rows = view === "alerts" ? products.filter((r) => ALERT_LEVELS.includes(r.level))
    : view === "seasonal" ? products.filter((r) => r.level === "seasonal")
    : view === "all" ? products
    : view === "other" ? live.filter((r) => r.product === false)
    : all.filter((r) => r.status === "ignored");
  if (onlyFit) rows = rows.filter((r) => r.fits);
  if (cat) rows = rows.filter((r) => r.product_category === cat);
  if (sort === "growth") rows = [...rows].sort((a, b) => b.best_growth - a.best_growth);
  else if (sort === "spikes") rows = [...rows].sort((a, b) => Number(SPIKY.includes(b.level)) - Number(SPIKY.includes(a.level)) || b.best_growth - a.best_growth);
  else if (sort === "new") rows = [...rows].sort((a, b) => (a.first_seen < b.first_seen ? 1 : a.first_seen > b.first_seen ? -1 : b.best_growth - a.best_growth));
  else if (sort === "soon") rows = [...rows].sort((a, b) => (timing.get(a.term)?.stockBy ?? "9999") .localeCompare(timing.get(b.term)?.stockBy ?? "9999"));
  const href = (q: Record<string, string | undefined>) => {
    const p = new URLSearchParams();
    const merged = { v: view, fit: onlyFit ? "1" : undefined, cat, sort, ...q };
    for (const [k, val] of Object.entries(merged)) if (val) p.set(k, val);
    return `/trends/radar?${p.toString()}`;
  };

  return (
    <>
      <header className="az-pagehead">
        <div>
          <div className="eyebrow">Intelligence</div>
          <h1 className="page">Trend radar</h1>
          <p className="sub">What the {mk.adjective} market starts to want before you watch it. Every morning it reads Google&apos;s rising searches in {RADAR_CATEGORIES.length} product categories, keeps real products, tells a new trend from the normal season, and says when stock, content and ads have to be ready.</p>
        </div>
        {canWrite && <RunRadarButton />}
      </header>
      <RadarTabs on="here" />
      {canWrite && <RadarRunMotion only="run" />}

      <div className="az-kpis">
        <div className="az-kpi"><span>Breaking out</span><b className={`tabnum ${count("breaking_out") ? "pos" : ""}`}>{count("breaking_out")}</b><small className="muted">above its normal level, confirmed</small></div>
        <div className="az-kpi"><span>Spikes</span><b className="tabnum">{count("spike")}</b><small className="muted">sudden jump in the last month</small></div>
        <div className="az-kpi"><span>Rising</span><b className="tabnum">{count("rising")}</b><small className="muted">growing over 3 months</small></div>
        <div className="az-kpi"><span>Seasonal</span><b className="tabnum">{count("seasonal")}</b><small className="muted">normal yearly rise</small></div>
        <div className="az-kpi"><span>Last run</span><b className="tabnum" style={{ fontSize: 18 }}>{lastRun ? ago(lastRun) : "—"}</b><small className="muted">daily at 7:00</small></div>
      </div>

      {unsorted > 0 && <div className="card az-callout"><span><b className="tabnum">{unsorted}</b> finds are still waiting for the AI to sort them into products or not. They are sorted on the next run{canWrite ? " (or press “Run the radar now”)" : ""}.</span></div>}

      {products.length > 0 && (
        <section className="card">
          <div className="az-card-head">
            <h3>Market summary</h3>
            <small className="muted">{briefRow ? `written ${ago(briefRow.created_at as string)} by the AI from the finds below` : "the AI reads all finds and says what to prepare and post"}</small>
          </div>
          {brief ? <BriefBody b={brief} /> : <p className="muted" style={{ marginTop: 0 }}>No summary yet. It groups the finds into themes and gives a plan for stock and content with dates.</p>}
          {canWrite && <BriefButton has={!!brief} />}
        </section>
      )}

      {products.length > 0 && (
        <div className="rd-dash">
          <section className="card">
            <div className="az-card-head"><h3>Heating up by category</h3><small className="muted">product finds in the last 2 weeks</small></div>
            <HeatBars rows={heat} hrefFor={(c) => href({ cat: c, v: "all" })} />
          </section>
          <section className="card">
            <div className="az-card-head"><h3>Prepare now</h3><small className="muted">{record ? `forecast checked on ${record.weeks} real weeks: typical miss ±${record.missPct}%, ${Math.round(record.inside * 100)}% inside the band` : "dates from each find's own forecast"}</small></div>
            {prepare.length ? (
              <ol className="rd-prep">
                {prepare.map(({ r, t }) => (
                  <li key={r.term}>
                    <span className="rd-prep-date tabnum">{fmtDay(t.orderBy ?? t.stockBy)}<small className="muted">{t.orderBy ? "order by" : "stock by"}</small></span>
                    <span className="rd-prep-what"><a className="rd-google" href={google(r.term)} target="_blank" rel="noopener noreferrer" title={`Search “${r.term}” on Google`}><b>{r.term}</b><span aria-hidden="true"> ↗</span></a>{r.en && r.en.toLowerCase() !== r.term ? <span className="muted"> · {r.en}</span> : null}<br /><small className="muted">{t.kind === "now" ? `rising now: test with local stock${t.peak ? ` · top around ${fmtDay(t.peak)}` : ""}` : `${t.riseFrom ? `rises from ${fmtDay(t.riseFrom)} · ` : ""}peak ${fmtDay(t.peak)}${t.liftPct ? ` (+${t.liftPct}%)` : ""} · stock by ${fmtDay(t.stockBy)} · ads from ${fmtDay(t.adsFrom)}`}</small></span>
                    {r.fits && <span className="tag rd-fit">Fits</span>}
                  </li>
                ))}
              </ol>
            ) : <p className="muted" style={{ margin: 0 }}>Nothing to prepare yet. Dates appear once a find is forecast: tick finds below and press “Forecast selected”.</p>}
          </section>
        </div>
      )}

      <div className="rd-bar">
        <div className="az-seg" role="tablist" aria-label="Radar view">
          {VIEWS.map(([id, label]) => <Link key={id} href={href({ v: id })} role="tab" aria-selected={view === id} className={view === id ? "on" : ""} scroll={false}>{label}</Link>)}
        </div>
        <RadarFilters categories={categories} />
      </div>
      {cat && <p className="muted" style={{ margin: "0 0 10px" }}>Showing {cat}. <Link className="link" href={href({ cat: undefined })}>Show all categories</Link></p>}

      {!all.length ? (
        <section className="card"><p className="muted" style={{ margin: 0 }}>The radar has not run yet. It runs every morning at 7:00{canWrite ? ", or press “Run the radar now”" : ""}. The first run takes about 3 minutes.</p></section>
      ) : !rows.length ? (
        <section className="card"><p className="muted" style={{ margin: 0 }}>{view === "alerts" ? "No alerts with these filters. Nothing new is breaking out beyond the normal season." : "Nothing here with these filters."}</p></section>
      ) : (
        <>{canWrite && view !== "other" && view !== "ignored" && <><ForecastPicker /><RadarRunMotion only="forecast" /></>}
        <section className="card rd-list">
          {rows.slice(0, shown).map((r) => {
            const t = timing.get(r.term);
            const analysis = r.analysis ? parseRadarAnalysis(r.analysis) : null;
            return (
              <article key={r.term} className="rd-row">
                <div className="rd-main">
                  <div className="rd-title">
                    {canWrite && r.product === true && <input type="checkbox" className="rd-pick" value={r.term} aria-label={`Forecast ${r.term}`} title={r.shape?.forecast ? "Tick to update its forecast" : "Tick to forecast it"} />}
                    <a className="rd-google" href={google(r.term)} target="_blank" rel="noopener noreferrer" title={`Search “${r.term}” on Google`}><b className="rd-term">{r.term}</b><span aria-hidden="true"> ↗</span></a>
                    {r.en && r.en.toLowerCase() !== r.term && <span className="muted"> · {r.en}</span>}
                  </div>
                  <div className="rd-tags">
                    <LevelTag level={r.level} />
                    {r.product_category && <span className="tag">{r.product_category}</span>}
                    {r.fits && <span className="tag rd-fit">Fits your shop</span>}
                    {r.category_ids.slice(0, 2).map((c) => <span key={c} className="tag">{CAT.get(c) ?? `Google category ${c}`}</span>)}
                  </div>
                  <p className="rd-why">{radarWhy(r)}</p>
                  {t && r.product && <TimingLine t={t} />}
                  {analysis && <AnalysisBlock a={analysis} at={r.analysis_at ?? null} shop={mk.mainShop} />}
                </div>
                <div className="rd-chart">
                  {r.shape?.forecast && r.shape.points?.length ? <><ForecastChart points={r.shape.points} f={r.shape.forecast} width={180} height={48} /><small className="muted">last 12 months · forecast next 12 (shaded: 8 in 10 chance)</small></>
                    : r.shape?.points?.length ? <><Sparkline points={r.shape.points} width={160} height={44} /><small className="muted">Google interest, last 12 months</small></> : <small className="muted">{r.product ? "history is read on the next run" : ""}</small>}
                </div>
                <div className="rd-num">
                  <b className="tabnum pos">{growthText(r)}</b>
                  <small className="muted">search growth · first seen {fmtDay(r.first_seen)}</small>
                  {canWrite && r.product !== false && <RadarActions term={r.term} status={r.status} />}
                  {canWrite && r.product === true && <div className="rd-actions"><AnalyseButton term={r.term} again={!!analysis} /></div>}
                </div>
              </article>
            );
          })}
        </section></>
      )}
      {rows.length > shown && (
        <div className="rd-more">
          <span className="muted">Showing <span className="tabnum">{shown}</span> of <span className="tabnum">{rows.length}</span></span>
          <Link className="btn btn-ghost" href={href({ n: String(shown + PAGE) })} scroll={false}>Show {Math.min(PAGE, rows.length - shown)} more</Link>
        </div>
      )}
      <p className="muted" style={{ fontSize: 13 }}>Growth is Google&apos;s own figure for how much more {mk.name} searches the term than in the period before: it shows interest taking off, not units sold. Dates come from each find's own forecast: a model fitted on its 5 years of Google interest that knows the season, the big shopping days (Easter and Black Friday on their real dates, Christmas, Mother&apos;s Day, back to school and more), how warm or cold weeks moved it, and its recent trend. The radar forecasts the strongest finds it reads each morning by itself; tick any other find and press “Forecast selected” to forecast it (each one reads 5 years of Google history, so only what you tick is read). Every time a find is read again, the earlier forecast is scored against what happened and the model corrects its bias and band. Stock in a week before demand starts rising, imported stock ordered 6 weeks before that, content 3 weeks ahead, ads from the week before. “Watch it” moves a find to Market research and scans {mk.code === "PL" ? "Allegro, AliExpress, Ceneo" : "AliExpress"}, Meta ads and Google ads for it every week.</p>
    </>
  );
}
