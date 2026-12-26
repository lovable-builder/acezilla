"use client";
import { useId } from "react";
import { AbsoluteFill, interpolate, spring, useCurrentFrame, useVideoConfig } from "remotion";
import type { ForecastClip } from "@/lib/forecast-clip";

export const FORECAST_WIDE: [number, number] = [960, 320];
export const FORECAST_NARROW: [number, number] = [420, 580];
export const FORECAST_FRAMES = 210;

const day = (d: string | null, ref?: string | null) => {
  if (!d) return "—";
  const t = new Date(`${d}T00:00:00Z`);
  const s = t.toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });
  return ref && d.slice(0, 4) !== ref.slice(0, 4) ? `${s} ${d.slice(0, 4)}` : s;
};
const path = (pts: [number, number][]) => pts.map(([x, y], i) => `${i ? "L" : "M"}${x.toFixed(1)},${y.toFixed(1)}`).join("");

/**
 * The forecast, told in about 7 seconds: the real searches draw in, the forecast and its likely range grow out of today,
 * the peak pops, then the dates that matter (rise, peak, order by) slide in.
 */
export function ForecastScene(c: ForecastClip) {
  const frame = useCurrentFrame();
  const { fps, width: W, height: H } = useVideoConfig();
  const id = useId().replace(/:/g, "");
  const narrow = W < 600;
  const box = narrow ? { x: 24, y: 48, w: W - 48, h: 200 } : { x: 40, y: 48, w: 560, h: 214 };
  const hN = c.history.length, fN = c.p50.length, N = Math.max(2, hN + fN);
  const yMax = Math.max(1, ...c.history, ...c.p90) * 1.08;
  const X = (i: number) => box.x + (i / (N - 1)) * box.w;
  const Y = (v: number) => box.y + box.h - (v / yMax) * box.h;
  const todayX = X(Math.max(0, hN - 1));
  const last = c.history[hN - 1] ?? c.now;

  const hist = path(c.history.map((v, i) => [X(i), Y(v)]));
  const p50 = path([[todayX, Y(last)], ...c.p50.map((v, i) => [X(hN + i), Y(v)] as [number, number])]);
  const band = `${path([[todayX, Y(last)], ...c.p90.map((v, i) => [X(hN + i), Y(v)] as [number, number])])}${c.p10.map((v, i) => [X(hN + i), Y(v)] as [number, number]).reverse().map(([x, y]) => `L${x.toFixed(1)},${y.toFixed(1)}`).join("")}Z`;

  const histP = interpolate(frame, [0, 45], [0, 1], { extrapolateLeft: "clamp", extrapolateRight: "clamp" });
  const fcP = interpolate(frame, [50, 110], [0, 1], { extrapolateLeft: "clamp", extrapolateRight: "clamp" });
  const pk = c.peakWeek ? c.weeks.indexOf(c.peakWeek) : -1;
  const rk = c.riseWeek ? c.weeks.indexOf(c.riseWeek) : -1;
  const pop = spring({ frame: frame - 108, fps, config: { damping: 10 } });
  const riseOn = interpolate(frame, [96, 112], [0, 1], { extrapolateLeft: "clamp", extrapolateRight: "clamp" });

  const origin = c.weeks[0] ?? null;
  const facts: { k: string; v: string; hot?: boolean }[] = [{ k: "Interest now", v: `${Math.round(c.now)}/100` }];
  if (c.riseWeek) facts.push({ k: "Starts rising", v: `week of ${day(c.riseWeek, origin)}` });
  if (c.peakWeek) facts.push({ k: "Peaks", v: `week of ${day(c.peakWeek, origin)}${c.liftPct !== null ? ` · +${Math.round(c.liftPct)}%` : ""}` });
  else facts.push({ k: "Next 12 months", v: "no clear peak: steady demand" });
  if (c.orderBy) facts.push({ k: "Order stock by", v: day(c.orderBy, origin), hot: true });
  else if (c.stockBy) facts.push({ k: "Stock ready by", v: day(c.stockBy, origin), hot: true });
  if (c.adsFrom) facts.push({ k: "Ads from", v: day(c.adsFrom, origin) });

  const factsBox = narrow ? { left: 24, top: box.y + box.h + 46, width: W - 48 } : { left: 640, top: 40, width: W - 664 };
  return (
    <AbsoluteFill style={{ fontFamily: "inherit", color: "var(--ink)" }}>
      <svg width={W} height={H} viewBox={`0 0 ${W} ${H}`} style={{ position: "absolute", inset: 0 }}>
        <defs>
          <clipPath id={`h${id}`}><rect x={box.x - 2} y={0} width={(todayX - box.x + 4) * histP} height={H} /></clipPath>
          <clipPath id={`f${id}`}><rect x={todayX} y={0} width={(box.x + box.w - todayX + 4) * fcP} height={H} /></clipPath>
        </defs>
        <text x={box.x} y={24} fontSize={15} fontWeight={700} fill="var(--ink)">{c.title}</text>
        {[0.25, 0.5, 0.75, 1].map((g) => <line key={g} x1={box.x} x2={box.x + box.w} y1={box.y + box.h - g * box.h} y2={box.y + box.h - g * box.h} stroke="var(--line)" strokeWidth={1} strokeOpacity={0.6} />)}
        <line x1={box.x} x2={box.x + box.w} y1={box.y + box.h} y2={box.y + box.h} stroke="var(--line)" strokeWidth={1.2} />
        <path d={hist} fill="none" stroke="var(--ink2)" strokeWidth={2} clipPath={`url(#h${id})`} strokeLinejoin="round" />
        <g clipPath={`url(#f${id})`}>
          <path d={band} fill="var(--accent-soft)" />
          <path d={p50} fill="none" stroke="var(--accent)" strokeWidth={2.5} strokeDasharray="6 4" strokeLinejoin="round" />
        </g>
        <g opacity={interpolate(frame, [40, 55], [0, 1], { extrapolateLeft: "clamp", extrapolateRight: "clamp" })}>
          <line x1={todayX} x2={todayX} y1={box.y - 6} y2={box.y + box.h} stroke="var(--ink3)" strokeDasharray="2 3" />
          <text x={todayX} y={box.y + box.h + 18} textAnchor="middle" fontSize={11.5} fill="var(--ink2)">today</text>
        </g>
        {rk >= 0 && (
          <g opacity={riseOn}>
            <line x1={X(hN + rk)} x2={X(hN + rk)} y1={box.y} y2={box.y + box.h} stroke="var(--warn)" strokeDasharray="3 3" />
            <text x={X(hN + rk)} y={box.y + box.h + 18} textAnchor="middle" fontSize={11.5} fill="var(--ink2)">rise</text>
          </g>
        )}
        {pk >= 0 && (
          <g transform={`translate(${X(hN + pk)} ${Y(c.p50[pk] ?? 0)}) scale(${Math.max(0, pop)})`}>
            <circle r={11} fill="var(--accent)" opacity={0.18} />
            <circle r={5.5} fill="var(--accent)" stroke="var(--surface)" strokeWidth={2} />
            <text y={-16} textAnchor="middle" fontSize={12} fontWeight={700} fill="var(--ink)">peak</text>
          </g>
        )}
        {c.historyFrom && <text x={box.x} y={box.y + box.h + 18} fontSize={11.5} fill="var(--ink3)">{day(c.historyFrom, origin)}</text>}
        {c.weeks.length > 0 && <text x={box.x + box.w} y={box.y + box.h + 18} textAnchor="end" fontSize={11.5} fill="var(--ink3)">{day(c.weeks[c.weeks.length - 1]!, c.historyFrom)}</text>}
        <g transform={`translate(${box.x} ${box.y + box.h + 36})`} fontSize={11.5} fill="var(--ink2)">
          <line x1={0} x2={18} y1={-4} y2={-4} stroke="var(--ink2)" strokeWidth={2} /><text x={24}>real searches</text>
          <line x1={118} x2={136} y1={-4} y2={-4} stroke="var(--accent)" strokeWidth={2.5} strokeDasharray="5 3" /><text x={142}>forecast</text>
          <rect x={210} y={-10} width={16} height={10} fill="var(--accent-soft)" /><text x={232}>likely range</text>
        </g>
      </svg>
      <div style={{ position: "absolute", ...factsBox, display: "flex", flexDirection: "column", gap: narrow ? 8 : 10 }}>
        {facts.map((f, i) => {
          const k = spring({ frame: frame - 92 - i * 12, fps, config: { damping: 16 } });
          return (
            <div key={f.k} style={{ opacity: k, transform: `translateX(${(1 - k) * 24}px)`, display: "flex", justifyContent: "space-between", alignItems: "baseline", gap: 12, padding: "8px 12px", borderRadius: 10, background: f.hot ? "var(--accent-soft)" : "var(--surface2)", border: f.hot ? "1px solid var(--accent)" : "1px solid var(--line)" }}>
              <span style={{ fontSize: 13, color: "var(--ink2)" }}>{f.k}</span>
              <b style={{ fontSize: 15, fontVariantNumeric: "tabular-nums", color: f.hot ? "var(--accent-ink)" : "var(--ink)", textAlign: "right" }}>{f.v}</b>
            </div>
          );
        })}
        <div style={{ fontSize: 12, color: "var(--ink2)", opacity: interpolate(frame, [92 + facts.length * 12, 110 + facts.length * 12], [0, 1], { extrapolateLeft: "clamp", extrapolateRight: "clamp" }) }}>
          {c.confidence} confidence{c.drivers.length ? ` · ${c.drivers.join(" · ")}` : ""}
        </div>
      </div>
    </AbsoluteFill>
  );
}
