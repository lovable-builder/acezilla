/** Five years of weekly interest as an area chart with year marks. Server-rendered SVG, no chart library. */
export function TrendChart({ points, height = 180 }: { points: [string, number][]; height?: number }) {
  if (points.length < 2) return <p className="muted">Google Trends did not answer for this keyword (it sometimes blocks automated requests). Try again in a few minutes.</p>;
  const W = 900, H = height, pad = 24;
  const x = (i: number) => (i / (points.length - 1)) * (W - pad * 2) + pad;
  const y = (v: number) => H - 22 - (v / 100) * (H - 34);
  const line = points.map(([, v], i) => `${i ? "L" : "M"}${x(i).toFixed(1)},${y(v).toFixed(1)}`).join("");
  // A label where each year starts. The series usually begins a few weeks before a new year: that stub's label would sit on
  // top of the next one, so a label closer than 60 units to the one before is dropped (the full year's label wins).
  const starts = points.map(([d], i) => ({ i, y: d.slice(0, 4) })).filter((p, i, a) => i === 0 || p.y !== a[i - 1]!.y);
  const years = starts.filter((p, k) => { const next = starts[k + 1]; return !next || x(next.i) - x(p.i) >= 60; });
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="az-chart" role="img" aria-label="Google Trends interest in Poland, last 5 years">
      <defs><linearGradient id="azg" x1="0" x2="0" y1="0" y2="1"><stop offset="0" stopColor="var(--accent)" stopOpacity=".22" /><stop offset="1" stopColor="var(--accent)" stopOpacity="0" /></linearGradient></defs>
      {[0, 50, 100].map((v) => <g key={v}><line x1={pad} x2={W - pad} y1={y(v)} y2={y(v)} className="az-grid" /><text x={2} y={y(v) + 4} className="az-axis">{v}</text></g>)}
      <path d={`${line}L${x(points.length - 1)},${y(0)}L${x(0)},${y(0)}Z`} fill="url(#azg)" />
      <path d={line} fill="none" stroke="var(--accent)" strokeWidth="2" strokeLinejoin="round" />
      {years.map((p) => <text key={p.y} x={x(p.i)} y={H - 4} className="az-axis">{p.y}</text>)}
    </svg>
  );
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
export const monthName = (m: number) => MONTHS[m - 1] ?? "";

/** Average interest per calendar month: when in the year people search for it. */
export function MonthBars({ monthly, peak }: { monthly: { month: number; value: number }[]; peak: number | null }) {
  const max = Math.max(1, ...monthly.map((m) => m.value));
  return (
    <div className="az-months">
      {monthly.map((m) => (
        <div key={m.month} className={m.month === peak ? "peak" : ""} title={`${monthName(m.month)}: ${m.value}`}>
          <i style={{ height: `${Math.max(4, (m.value / max) * 100)}%` }} /><span>{monthName(m.month).slice(0, 1)}</span>
        </div>
      ))}
    </div>
  );
}
