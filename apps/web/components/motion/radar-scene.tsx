"use client";
import { AbsoluteFill, interpolate, spring, useCurrentFrame, useVideoConfig } from "remotion";

export type RadarMode = "run" | "forecast";
export interface RadarTop { term: string; liftPct: number | null; peakWeek: string | null; orderBy: string | null }
export interface RadarSweepProps extends Record<string, unknown> { mode: RadarMode; found: number; forecasted: number; target: number | null; terms: string[]; stage: number }
export interface RadarDoneProps extends Record<string, unknown> { mode: RadarMode; found: number; forecasted: number; top: RadarTop[] }

export const RADAR_WIDE: [number, number] = [960, 300];
export const RADAR_NARROW: [number, number] = [420, 540];

const STAGES: Record<RadarMode, string[]> = {
  run: ["Asking Google what Poland searches more", "Keeping the real products (AI)", "Reading 5 years of history", "Forecasting season, holidays and weather"],
  forecast: ["Reading 5 years of Google history", "Fitting season, holidays, weather and trend", "Testing it on the last 26 weeks", "Dating order, stock, content and ads"],
};
const short = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);
const hash = (s: string) => { let h = 2166136261; for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619); return (h >>> 0) / 4294967295; };
const day = (d: string | null) => (d ? new Date(`${d}T00:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" }) : "—");

/** While the radar works: a sweeping disc where each fresh find blinks as the beam passes, the step it is on, and live counts. Loops. */
export function RadarSweepScene({ mode, found, forecasted, target, terms, stage }: RadarSweepProps) {
  const frame = useCurrentFrame();
  const { durationInFrames, width: W, height: H } = useVideoConfig();
  const narrow = W < 600;
  const C = narrow ? { x: W / 2, y: 132, r: 112 } : { x: 170, y: H / 2, r: 124 };
  const ang = (frame / durationInFrames) * Math.PI * 4; // two turns per loop
  const deg = (ang * 180) / Math.PI;
  const blips = terms.slice(0, 10).map((t) => ({ t, a: hash(t) * Math.PI * 2, d: 0.3 + hash(`${t}#`) * 0.62 }))
    .map((b) => ({ ...b, since: (((ang - b.a) % (Math.PI * 2)) + Math.PI * 2) % (Math.PI * 2) }));
  const named = blips.reduce<string | null>((best, b) => (b.since < 1.6 && (!best || b.since < blips.find((x) => x.t === best)!.since) ? b.t : best), null); // only the find the beam just passed gets its name, so labels never pile up
  const stages = STAGES[mode];
  const cur = mode === "forecast" ? Math.floor(frame / 30) % stages.length : Math.min(stage, stages.length - 1);
  const list = narrow ? { left: 24, top: 268, width: W - 48 } : { left: 340, top: 36, width: W - 370 };
  return (
    <AbsoluteFill style={{ fontFamily: "inherit", color: "var(--ink)" }}>
      <svg width={W} height={H} viewBox={`0 0 ${W} ${H}`} style={{ position: "absolute", inset: 0 }}>
        <defs>
          <radialGradient id="rd-glow"><stop offset="0%" stopColor="var(--accent)" stopOpacity={0.4} /><stop offset="100%" stopColor="var(--accent)" stopOpacity={0} /></radialGradient>
        </defs>
        <circle cx={C.x} cy={C.y} r={C.r} fill="var(--surface2)" stroke="var(--line)" />
        {[0.33, 0.66].map((k) => <circle key={k} cx={C.x} cy={C.y} r={C.r * k} fill="none" stroke="var(--line)" />)}
        <line x1={C.x - C.r} x2={C.x + C.r} y1={C.y} y2={C.y} stroke="var(--line)" />
        <line x1={C.x} x2={C.x} y1={C.y - C.r} y2={C.y + C.r} stroke="var(--line)" />
        <g transform={`rotate(${deg} ${C.x} ${C.y})`}>
          <path d={`M${C.x},${C.y} L${C.x + C.r},${C.y} A${C.r},${C.r} 0 0,0 ${C.x + C.r * Math.cos(-0.8)},${C.y + C.r * Math.sin(-0.8)} Z`} fill="url(#rd-glow)" />
          <line x1={C.x} y1={C.y} x2={C.x + C.r} y2={C.y} stroke="var(--accent)" strokeWidth={2} />
        </g>
        {blips.map((b) => {
          const glow = Math.max(0, 1 - b.since / 2.2);
          const x = C.x + Math.cos(b.a) * C.r * b.d, y = C.y + Math.sin(b.a) * C.r * b.d;
          return (
            <g key={b.t} opacity={0.25 + glow * 0.75}>
              <circle cx={x} cy={y} r={4 + glow * 4} fill="var(--accent)" opacity={0.25} />
              <circle cx={x} cy={y} r={3.5} fill="var(--accent)" />
              {b.t === named && <text x={x + 9} y={y + 4} fontSize={11.5} fontWeight={600} fill="var(--ink)" opacity={glow}>{short(b.t, 22)}</text>}
            </g>
          );
        })}
        <circle cx={C.x} cy={C.y} r={5} fill="var(--accent)" />
      </svg>
      <div style={{ position: "absolute", ...list, display: "flex", flexDirection: "column", gap: 10 }}>
        <div style={{ fontSize: 15, fontWeight: 700 }}>{mode === "run" ? "The radar is reading the Polish market" : "Building the forecasts you picked"}</div>
        <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
          {stages.map((s, i) => {
            const on = i === cur, past = mode === "run" && i < cur;
            return (
              <div key={s} style={{ display: "flex", alignItems: "center", gap: 10, fontSize: 13.5, color: on ? "var(--ink)" : past ? "var(--ink2)" : "var(--ink3)", fontWeight: on ? 700 : 500 }}>
                <span style={{ width: 18, height: 18, borderRadius: 9, flex: "none", display: "grid", placeItems: "center", fontSize: 11, background: past ? "var(--pos)" : on ? "var(--accent)" : "var(--surface2)", color: past || on ? "var(--surface)" : "var(--ink3)", border: "1px solid var(--line)", transform: on ? `scale(${1 + Math.sin(frame / 5) * 0.08})` : undefined }}>{past ? "✓" : i + 1}</span>
                {s}
              </div>
            );
          })}
        </div>
        <div style={{ display: "flex", gap: 22, marginTop: 4, fontVariantNumeric: "tabular-nums" }}>
          {mode === "run" && <div><div style={{ fontSize: 30, fontWeight: 800 }}>{found}</div><div style={{ fontSize: 12.5, color: "var(--ink2)" }}>finds updated</div></div>}
          <div><div style={{ fontSize: 30, fontWeight: 800 }}>{forecasted}{target ? <span style={{ fontSize: 18, color: "var(--ink2)" }}> / {target}</span> : null}</div><div style={{ fontSize: 12.5, color: "var(--ink2)" }}>forecasts built</div></div>
        </div>
      </div>
    </AbsoluteFill>
  );
}

/** When the radar has finished: a tick, the totals, and the strongest forecast finds racing in, each with its lift, peak and order-by date. Plays once. */
export function RadarDoneScene({ mode, found, forecasted, top }: RadarDoneProps) {
  const frame = useCurrentFrame();
  const { fps, width: W } = useVideoConfig();
  const narrow = W < 600;
  const pop = spring({ frame, fps, config: { damping: 12 } });
  const rows = top.slice(0, narrow ? 5 : 4);
  const maxLift = Math.max(10, ...rows.map((r) => r.liftPct ?? 0));
  const roll = (n: number) => Math.round(interpolate(frame, [8, 40], [0, n], { extrapolateLeft: "clamp", extrapolateRight: "clamp" }));
  return (
    <AbsoluteFill style={{ fontFamily: "inherit", color: "var(--ink)", padding: narrow ? "20px 22px" : "24px 36px" }}>
      <div style={{ display: "flex", alignItems: "center", gap: 16 }}>
        <div style={{ width: 52, height: 52, flex: "none", borderRadius: 26, background: "var(--pos)", color: "var(--surface)", display: "grid", placeItems: "center", fontSize: 28, fontWeight: 800, transform: `scale(${pop})` }}>✓</div>
        <div>
          <div style={{ fontSize: 20, fontWeight: 800 }}>{mode === "run" ? "Radar finished" : "Forecasts ready"}</div>
          <div style={{ fontSize: 13.5, color: "var(--ink2)", fontVariantNumeric: "tabular-nums" }}>{mode === "run" ? `${roll(found)} finds updated · ` : ""}{roll(forecasted)} forecast{forecasted === 1 ? "" : "s"} built</div>
        </div>
      </div>
      <div style={{ marginTop: 16, display: "flex", flexDirection: "column", gap: narrow ? 12 : 10 }}>
        {rows.length === 0 && <div style={{ fontSize: 14, color: "var(--ink2)", opacity: interpolate(frame, [20, 35], [0, 1], { extrapolateLeft: "clamp", extrapolateRight: "clamp" }) }}>No new forecasts this time{mode === "run" ? ": tick finds below and press Forecast selected to get their dates." : ": Google may be limiting reads. Try again in an hour."}</div>}
        {rows.map((r, i) => {
          const k = spring({ frame: frame - 24 - i * 9, fps, config: { damping: 16 } });
          const w = ((r.liftPct ?? 0) / maxLift) * k;
          const meta = `${r.liftPct !== null ? `+${Math.round(r.liftPct)}%` : "steady"}${r.peakWeek ? ` · peak ${day(r.peakWeek)}` : ""}${r.orderBy ? ` · order by ${day(r.orderBy)}` : ""}`;
          return (
            <div key={r.term} style={{ opacity: k, transform: `translateY(${(1 - k) * 12}px)`, display: "grid", gridTemplateColumns: narrow ? "1fr" : "210px 1fr 270px", alignItems: "center", gap: narrow ? 4 : 14 }}>
              <b style={{ fontSize: 14, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{short(r.term, 30)}</b>
              <div style={{ height: 10, borderRadius: 5, background: "var(--surface2)", overflow: "hidden" }}><div style={{ width: `${w * 100}%`, height: "100%", borderRadius: 5, background: "var(--accent)" }} /></div>
              <span style={{ fontSize: 13, color: "var(--ink2)", fontVariantNumeric: "tabular-nums", textAlign: narrow ? "left" : "right" }}>{meta}</span>
            </div>
          );
        })}
      </div>
    </AbsoluteFill>
  );
}
