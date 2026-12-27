import { LEVEL_LABEL, RADAR_CATEGORIES, WINDOW_LABEL, type HeatRow, type RadarAnalysis, type RadarBrief, type RadarLevel, type RadarForecast, type RadarTiming, type RadarWindow, type RiseShape } from "@acezilla/models";
import { int } from "@/lib/format";

const MONTH = ["", "January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
export const CAT = new Map(RADAR_CATEGORIES.map((c) => [c.id, c.name]));

export interface RadarRow {
  term: string; en: string | null; product: boolean | null; product_category: string | null; fits: boolean | null; level: RadarLevel; status: string;
  best_growth: number; breakout: boolean; windows: RadarWindow[]; category_ids: number[]; days_seen: number; first_seen: string; last_seen: string; shape: RiseShape | null;
  analysis?: unknown; analysis_at?: string | null;
}

export const growthText = (r: Pick<RadarRow, "breakout" | "best_growth">) => (r.breakout ? "Breakout (over +5,000%)" : `+${int(r.best_growth)}%`);

/** One plain sentence on why the radar flagged it. */
export function radarWhy(r: RadarRow): string {
  const parts: string[] = [`Google searches ${growthText(r)} in the ${r.windows.map((w) => WINDOW_LABEL[w]).join(" and ")}`];
  if (r.days_seen > 1) parts.push(`on the rising list ${r.days_seen} days`);
  if (r.category_ids.length > 1) parts.push(`in ${r.category_ids.length} categories`);
  const s = r.shape;
  if (s?.kind === "new" && s.vsNormal !== null) parts.push(s.vsNormal >= 10 ? "barely searched before this year" : `${s.vsNormal}× its usual level for this time of year`);
  if (s?.kind === "seasonal") parts.push(`its normal yearly rise${s.peakMonth ? `, usually peaks in ${MONTH[s.peakMonth]}` : ""}`);
  if (s?.kind === "cooling") parts.push("already falling back from its peak (a fad fading)");
  if (s?.yoyPct !== null && s?.yoyPct !== undefined && s.kind !== "cooling") parts.push(s.yoyPct >= 999 ? "new compared with a year ago" : `${s.yoyPct >= 0 ? "+" : ""}${s.yoyPct}% against the same weeks last year`);
  return `${parts.join("; ")}.`;
}

const LEVEL_CLS: Record<RadarLevel, string> = { breaking_out: "rd-hot", spike: "rd-spike", rising: "rd-rise", seasonal: "rd-season", cooling: "rd-cool", quiet: "rd-quiet" };
export function LevelTag({ level }: { level: RadarLevel }) { return <span className={`rd-level ${LEVEL_CLS[level]}`}>{LEVEL_LABEL[level]}</span>; }


const D = (iso: string | null) => (iso ? new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" }) : "—");
export const fmtDay = D;

const CONF: Record<"high" | "medium" | "low", string> = { high: "high confidence", medium: "medium confidence", low: "low confidence: short or noisy history" };

/** Order / stock / content / ads dates for one find, and the forecast's reasons. */
export function TimingLine({ t }: { t: RadarTiming }) {
  if (t.kind === "unknown") return t.model ? <p className="rd-timing muted">{t.note}</p> : null;
  if (t.kind === "fading" || t.kind === "pending") return <p className="rd-timing muted">{t.note}</p>;
  return (
    <div className="rd-timing-wrap">
      <div className="rd-timing">
        <span className={`rd-when rd-when-${t.kind}`}>{t.kind === "now" ? "Act now" : t.kind === "late" ? "Too late this season" : `Peak ${D(t.peak)}`}</span>
        {t.orderBy && <span>Order by <b className="tabnum">{D(t.orderBy)}</b></span>}
        {t.riseFrom && t.kind !== "now" && <span>Rise from <b className="tabnum">{D(t.riseFrom)}</b></span>}
        <span>Stock by <b className="tabnum">{D(t.stockBy)}</b></span>
        <span>Content from <b className="tabnum">{D(t.contentFrom)}</b></span>
        <span>Ads from <b className="tabnum">{D(t.adsFrom)}</b></span>
      </div>
      {t.model && (
        <p className="rd-why-model muted">
          {t.note}{t.confidence ? ` Forecast: ${CONF[t.confidence]}.` : ""}
          {t.drivers && t.drivers.length > 0 && <> Why: {t.drivers.join("; ")}.</>}
        </p>
      )}
    </div>
  );
}

/** The last year of real interest and the model's next year: a line, then the forecast with its 80% band. */
export function ForecastChart({ points, f, width = 220, height = 56 }: { points: number[]; f: RadarForecast; width?: number; height?: number }) {
  const hist = points.slice(-52), ahead = f.p50.length;
  const total = hist.length + ahead;
  const max = Math.max(1, ...hist, ...f.p90);
  const X = (i: number) => (i / Math.max(1, total - 1)) * width;
  const Y = (v: number) => height - 2 - (v / max) * (height - 4);
  const line = (vals: number[], off: number) => vals.map((v, i) => `${i ? "L" : "M"}${X(i + off).toFixed(1)},${Y(v).toFixed(1)}`).join(" ");
  const off = hist.length;
  const band = `${f.p90.map((v, i) => `${i ? "L" : "M"}${X(i + off).toFixed(1)},${Y(v).toFixed(1)}`).join(" ")} ${[...f.p10].reverse().map((v, i) => `L${X(off + ahead - 1 - i).toFixed(1)},${Y(v).toFixed(1)}`).join(" ")} Z`;
  const peakI = f.peakWeek ? f.weeks.indexOf(f.peakWeek) : -1;
  return (
    <svg width={width} height={height} viewBox={`0 0 ${width} ${height}`} className="rd-fc" role="img" aria-label="Google interest: last 12 months and the forecast for the next 12">
      <path d={band} fill="var(--accent-soft)" stroke="none" />
      <path d={line(hist, 0)} fill="none" stroke="var(--ink2)" strokeWidth={1.5} />
      <path d={line([hist[hist.length - 1] ?? 0, ...f.p50], off - 1)} fill="none" stroke="var(--accent)" strokeWidth={1.5} strokeDasharray="4 3" />
      <line x1={X(off - 1)} x2={X(off - 1)} y1={0} y2={height} stroke="var(--line)" />
      {peakI >= 0 && <circle cx={X(off + peakI)} cy={Y(f.p50[peakI] ?? 0)} r={3} fill="var(--accent)"><title>{`Forecast peak: week of ${D(f.peakWeek)}`}</title></circle>}
    </svg>
  );
}

const VERDICT: Record<RadarAnalysis["verdict"], string> = { go: "Worth stocking", test: "Test a small batch", skip: "Skip" };
/** The AI analysis of one find, folded. */
export function AnalysisBlock({ a, at, shop = "Allegro" }: { a: RadarAnalysis; at: string | null; shop?: string }) {
  return (
    <details className="rd-analysis">
      <summary><span className={`rd-verdict rd-v-${a.verdict}`}>{VERDICT[a.verdict]}</span> AI analysis{at ? <small className="muted"> · {D(at.slice(0, 10))}</small> : null}</summary>
      <div className="rd-an-grid">
        <div><h4>What it is</h4><p>{a.summary}</p><h4>Who buys it</h4><p>{a.buyers}</p><h4>Timing</h4><p>{a.timing}</p><h4>Sourcing</h4><p>{a.sourcing}</p></div>
        <div>
          {a.titles.length > 0 && <><h4>Listing titles ({shop} / shop)</h4><ul>{a.titles.map((x) => <li key={x}>{x}</li>)}</ul></>}
          {a.content.length > 0 && <><h4>Video ideas</h4><ul>{a.content.map((x) => <li key={x}>{x}</li>)}</ul></>}
          {a.bundle.length > 0 && <><h4>Sell it with</h4><p>{a.bundle.join(", ")}</p></>}
          {a.risks.length > 0 && <><h4>Risks</h4><ul>{a.risks.map((x) => <li key={x}>{x}</li>)}</ul></>}
        </div>
      </div>
    </details>
  );
}

/** Categories heating up, as bars. Each links to the list filtered by it. */
export function HeatBars({ rows, hrefFor }: { rows: HeatRow[]; hrefFor: (cat: string) => string }) {
  const max = Math.max(1, ...rows.map((r) => r.finds));
  if (!rows.length) return <p className="muted" style={{ margin: 0 }}>Categories appear once finds are sorted.</p>;
  return (
    <div className="rd-heat">
      {rows.map((r) => (
        <a key={r.category} className="rd-heat-row" href={hrefFor(r.category)}>
          <span className="rd-heat-name">{r.category}</span>
          <span className="rd-heat-bar"><span style={{ width: `${Math.max(6, (r.finds / max) * 100)}%` }} /></span>
          <span className="rd-heat-num tabnum">{r.finds}{r.alerts ? <small className="pos"> · {r.alerts} alerts</small> : null}</span>
          <small className="rd-heat-terms muted">{r.terms.join(", ")}</small>
        </a>
      ))}
    </div>
  );
}

/** The market summary written by the AI. */
export function BriefBody({ b }: { b: RadarBrief }) {
  return (
    <div className="rd-brief">
      <p className="rd-headline">{b.headline}</p>
      <div className="rd-brief-grid">
        <div>
          <h4>Themes</h4>
          {b.themes.map((t) => <div key={t.title} className="rd-theme"><b>{t.title}</b><p>{t.why}</p>{t.terms.length > 0 && <small className="muted">{t.terms.join(" · ")}</small>}</div>)}
        </div>
        <div>
          <h4>Prepare</h4>
          <ul className="rd-plain">{b.prepare.map((p) => <li key={p.what}><b>{p.what}</b> <span className="tag">{p.when}</span><br /><small className="muted">{p.why}</small></li>)}</ul>
          <h4>Content calendar</h4>
          <ul className="rd-plain">{b.content.map((c) => <li key={c.idea}><span className="tag">{c.when}</span> {c.idea}</li>)}</ul>
          {b.watchOut.length > 0 && <><h4>Watch out</h4><ul className="rd-plain">{b.watchOut.map((w) => <li key={w}>{w}</li>)}</ul></>}
        </div>
      </div>
    </div>
  );
}
