"use client";
import { AbsoluteFill, interpolate, spring, useCurrentFrame, useVideoConfig } from "remotion";

/** Inputs for the Market research scan animation: the keyword and each site's live state. */
export interface ScanSceneProps extends Record<string, unknown> {
  keyword: string;
  sites: { label: string; status: "pending" | "claimed" | "done" | "failed"; read: number | null }[];
}

export const SCAN_WIDE: [number, number] = [960, 300];
export const SCAN_NARROW: [number, number] = [420, 460];

const COLOR = { pending: "var(--ink3)", claimed: "var(--accent)", done: "var(--pos)", failed: "var(--neg)" } as const;
const short = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

/** Where the keyword hub and each site sit: an arc on wide screens, two columns under the hub on phones. */
function layout(n: number, W: number) {
  const narrow = W < 600;
  const hub = { x: W / 2, y: narrow ? 108 : 132, r: narrow ? 80 : 94 };
  const pts = Array.from({ length: n }, (_, i) => {
    if (narrow) return { x: i % 2 ? W * 0.75 : W * 0.25, y: 236 + Math.floor(i / 2) * 46 };
    // Half the sites in a column left of the hub, half on the right, so the pills never overlap.
    const half = Math.ceil(n / 2), left = i < half, row = left ? i : i - half, rows = left ? half : n - half;
    const top = 40, span = 200;
    return { x: left ? 150 : W - 150, y: top + (rows > 1 ? (row * span) / (rows - 1) : span / 2) };
  });
  return { narrow, hub, pts };
}

/** While scanning: a radar sweep around the keyword, pulses travelling to the site being read, finished sites ticked. Loops. */
export function ScanningScene({ keyword, sites }: ScanSceneProps) {
  const frame = useCurrentFrame();
  const { durationInFrames, width: W, height: H } = useVideoConfig();
  const { narrow, hub, pts } = layout(sites.length, W);
  const { x: CX, y: CY, r: R } = hub;
  const sweep = (frame / durationInFrames) * 360;
  const done = sites.filter((s) => s.status === "done" || s.status === "failed").length;
  const pct = sites.length ? done / sites.length : 0;
  const reading = sites.find((s) => s.status === "claimed");
  const barW = narrow ? 340 : 400;
  return (
    <AbsoluteFill style={{ fontFamily: "inherit" }}>
      <svg width={W} height={H} viewBox={`0 0 ${W} ${H}`}>
        <defs>
          <radialGradient id="sc-glow"><stop offset="0%" stopColor="var(--accent)" stopOpacity={0.35} /><stop offset="100%" stopColor="var(--accent)" stopOpacity={0} /></radialGradient>
        </defs>
        {[R * 0.5, R * 0.75, R].map((r, i) => <circle key={r} cx={CX} cy={CY} r={r + Math.sin((frame + i * 10) / 12) * 2} fill="none" stroke="var(--line)" strokeWidth={1} />)}
        <g transform={`rotate(${sweep} ${CX} ${CY})`}>
          <path d={`M${CX},${CY} L${CX + R},${CY} A${R},${R} 0 0,0 ${CX + R * Math.cos(-0.7)},${CY + R * Math.sin(-0.7)} Z`} fill="url(#sc-glow)" />
          <line x1={CX} y1={CY} x2={CX + R} y2={CY} stroke="var(--accent)" strokeWidth={2} strokeOpacity={0.8} />
        </g>
        {sites.map((s, i) => {
          const p = pts[i]!;
          const active = s.status === "claimed";
          const t = ((frame + i * 9) % 40) / 40;
          return (
            <g key={s.label}>
              <line x1={CX} y1={CY} x2={p.x} y2={p.y} stroke={COLOR[s.status]} strokeOpacity={s.status === "pending" ? 0.25 : 0.55} strokeWidth={active ? 2 : 1} strokeDasharray={s.status === "pending" ? "3 5" : undefined} />
              {active && [0, 0.33, 0.66].map((o) => { const k = (t + o) % 1; return <circle key={o} cx={CX + (p.x - CX) * k} cy={CY + (p.y - CY) * k} r={3.5} fill="var(--accent)" opacity={1 - k * 0.6} />; })}
            </g>
          );
        })}
        <circle cx={CX} cy={CY} r={(narrow ? 30 : 34) + Math.sin(frame / 8) * 1.5} fill="var(--accent)" />
        <text x={CX} y={CY + 5} textAnchor="middle" fontSize={14} fontWeight={700} fill="var(--surface)" style={{ fontVariantNumeric: "tabular-nums" }}>{Math.round(pct * 100)}%</text>
        <text x={CX} y={narrow ? 20 : CY + 62} textAnchor="middle" fontSize={15} fontWeight={600} fill="var(--ink)">“{short(keyword, narrow ? 34 : 44)}”</text>
        {sites.map((s, i) => {
          const p = pts[i]!;
          const active = s.status === "claimed";
          const scale = active ? 1 + Math.sin(frame / 5) * 0.05 : 1;
          const end = s.status === "done" || s.status === "failed";
          return (
            <g key={`n-${s.label}`} transform={`translate(${p.x} ${p.y}) scale(${scale})`}>
              <rect x={-60} y={-17} width={120} height={34} rx={17} fill="var(--surface)" stroke={COLOR[s.status]} strokeWidth={active ? 2 : 1.2} />
              <text x={end ? -8 : 0} y={5} textAnchor="middle" fontSize={12.5} fontWeight={600} fill={s.status === "pending" ? "var(--ink3)" : "var(--ink)"}>{short(s.label, 14)}</text>
              {s.status === "done" && <text x={45} y={5} textAnchor="middle" fontSize={13} fontWeight={800} fill="var(--pos)">✓</text>}
              {s.status === "failed" && <text x={45} y={5} textAnchor="middle" fontSize={13} fontWeight={800} fill="var(--neg)">!</text>}
            </g>
          );
        })}
        <rect x={W / 2 - barW / 2} y={H - 34} width={barW} height={6} rx={3} fill="var(--surface2)" />
        <rect x={W / 2 - barW / 2} y={H - 34} width={barW * pct} height={6} rx={3} fill="var(--accent)" />
        <text x={W / 2} y={H - 10} textAnchor="middle" fontSize={12.5} fill="var(--ink2)" style={{ fontVariantNumeric: "tabular-nums" }}>
          {done} of {sites.length} sites read{reading ? ` · reading ${reading.label} now` : ""}
        </text>
      </svg>
    </AbsoluteFill>
  );
}

/** When every site has finished: a tick, the listings read rolling up, and one chip per site popping in. Plays once. */
export function ScanDoneScene({ keyword, sites }: ScanSceneProps) {
  const frame = useCurrentFrame();
  const { fps, width: W } = useVideoConfig();
  const narrow = W < 600;
  const ok = sites.filter((s) => s.status === "done");
  const failed = sites.length - ok.length;
  const total = ok.reduce((t, s) => t + (s.read ?? 0), 0);
  const pop = spring({ frame, fps, config: { damping: 12 } });
  const roll = Math.round(interpolate(frame, [10, 45], [0, total], { extrapolateLeft: "clamp", extrapolateRight: "clamp" }));
  return (
    <AbsoluteFill style={{ alignItems: "center", justifyContent: "center", color: "var(--ink)", fontFamily: "inherit", padding: 24 }}>
      <div style={{ display: "flex", flexDirection: narrow ? "column" : "row", alignItems: "center", gap: narrow ? 18 : 28, textAlign: narrow ? "center" : "left" }}>
        <div style={{ width: 92, height: 92, flex: "none", borderRadius: 46, background: ok.length ? "var(--pos)" : "var(--neg)", color: "var(--surface)", display: "grid", placeItems: "center", fontSize: 48, fontWeight: 800, transform: `scale(${pop})` }}>{ok.length ? "✓" : "!"}</div>
        <div>
          <div style={{ fontSize: 15, color: "var(--ink2)", opacity: interpolate(frame, [0, 12], [0, 1], { extrapolateRight: "clamp" }) }}>Scan finished for “{short(keyword, 40)}”</div>
          <div style={{ fontSize: narrow ? 34 : 40, fontWeight: 800, letterSpacing: "-0.02em", fontVariantNumeric: "tabular-nums" }}>{roll.toLocaleString("en-US")} <span style={{ fontSize: 18, fontWeight: 600, color: "var(--ink2)" }}>listings and ads read</span></div>
          <div style={{ fontSize: 14, color: failed ? "var(--neg)" : "var(--ink2)", marginTop: 2, fontVariantNumeric: "tabular-nums" }}>{ok.length} of {sites.length} sites{failed ? ` · ${failed} failed, retry below` : " · all read"}</div>
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginTop: 12, maxWidth: 640, justifyContent: narrow ? "center" : "flex-start" }}>
            {sites.map((s, i) => {
              const k = spring({ frame: frame - 18 - i * 4, fps, config: { damping: 14 } });
              return (
                <span key={s.label} style={{ transform: `translateY(${(1 - k) * 14}px)`, opacity: k, padding: "4px 10px", borderRadius: 999, fontSize: 13, fontWeight: 600, border: `1px solid ${s.status === "done" ? "var(--pos)" : "var(--neg)"}`, background: "var(--surface)", fontVariantNumeric: "tabular-nums" }}>
                  {s.label} {s.status === "done" ? (s.read !== null ? s.read : "✓") : "failed"}
                </span>
              );
            })}
          </div>
        </div>
      </div>
    </AbsoluteFill>
  );
}
