import type { Confidence, Direction } from "@acezilla/models";

/** The three chart marks of the app: sparkline, direction (always icon + word) and confidence meter. */
export function Sparkline({ points, width = 120, height = 36 }: { points: number[]; width?: number; height?: number }) {
  if (points.length < 2) return <span className="spark-empty" style={{ width }}>no history yet</span>;
  const min = Math.min(...points), max = Math.max(...points), span = max - min || 1;
  const x = (i: number) => (i / (points.length - 1)) * (width - 6) + 3;
  const y = (v: number) => height - 4 - ((v - min) / span) * (height - 8);
  const d = points.map((v, i) => `${i ? "L" : "M"}${x(i).toFixed(1)} ${y(v).toFixed(1)}`).join(" ");
  const last = points.length - 1;
  return (
    <svg width={width} height={height} viewBox={`0 0 ${width} ${height}`} role="img" aria-label={`Trend over ${points.length} weeks, from ${points[0]} to ${points[last]}`}>
      <path d={d} fill="none" stroke="var(--ink2)" strokeWidth="1.5" strokeLinejoin="round" strokeLinecap="round" />
      <circle cx={x(last)} cy={y(points[last]!)} r="3" fill="var(--accent)" />
    </svg>
  );
}

const DIR = { rising: { icon: "▲", label: "Rising", cls: "pos" }, falling: { icon: "▼", label: "Falling", cls: "neg" }, flat: { icon: "▬", label: "Flat", cls: "flat" } } as const;
export function DirectionTag({ direction }: { direction: Direction }) {
  const d = DIR[direction];
  return <span className={`dir dir-${d.cls}`}><span aria-hidden="true">{d.icon}</span> {d.label}</span>;
}

export function ConfidenceMeter({ level }: { level: Confidence }) {
  const n = level === "high" ? 4 : level === "medium" ? 2 : 1;
  return (
    <span className="conf" title={`Confidence: ${level}`}>
      <span className="conf-bars" aria-hidden="true">{[1, 2, 3, 4].map((i) => <i key={i} className={i <= n ? "on" : ""} />)}</span>
      <span>{level[0]!.toUpperCase() + level.slice(1)}</span>
    </span>
  );
}

export function ScoreRing({ score }: { score: number }) {
  const r = 22, c = 2 * Math.PI * r;
  return (
    <span className="score" role="img" aria-label={`Trend score ${score} out of 100`}>
      <svg width="56" height="56" viewBox="0 0 56 56" aria-hidden="true">
        <circle cx="28" cy="28" r={r} fill="none" stroke="var(--line2)" strokeWidth="5" />
        <circle cx="28" cy="28" r={r} fill="none" stroke="var(--accent)" strokeWidth="5" strokeLinecap="round" strokeDasharray={`${(score / 100) * c} ${c}`} transform="rotate(-90 28 28)" />
      </svg>
      <b className="tabnum">{score}</b>
    </span>
  );
}
