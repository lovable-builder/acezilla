"use client";
import { AbsoluteFill, interpolate, spring, useCurrentFrame, useVideoConfig } from "remotion";

/** Frames each slide stays on screen (5 seconds at 30 fps), shared by both Overview carousels and their dots. */
export const SLIDE = 150;
export const OVERVIEW_WIDE: [number, number] = [960, 330];
export const OVERVIEW_NARROW: [number, number] = [420, 600];

export interface MarketSlide {
  keyword: string;
  sellers: { name: string; market: string; price: number | null; units: number | null; recent: boolean; image: string | null }[];
  ads: number;
  interest: number[];
  growthPct: number | null;
}
export interface MarketCarouselProps extends Record<string, unknown> { slides: MarketSlide[]; currency: string }

export type RadarSlide =
  | { kind: "find"; term: string; en: string | null; level: string; growth: string; why: string; growthPct: number }
  | { kind: "board"; niches: { name: string; score: number; direction: string }[] };
export interface RadarCarouselProps extends Record<string, unknown> { slides: RadarSlide[] }

const short = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);
const clamp = { extrapolateLeft: "clamp", extrapolateRight: "clamp" } as const;

/** Slide index, frame inside the slide, and the fade-and-slide in/out every slide shares. */
function useSlide(count: number) {
  const frame = useCurrentFrame();
  const i = Math.min(count - 1, Math.floor(frame / SLIDE));
  const f = frame - i * SLIDE;
  const opacity = interpolate(f, [0, 12, SLIDE - 12, SLIDE], [0, 1, 1, 0], clamp);
  const x = interpolate(f, [0, 14, SLIDE - 12, SLIDE], [40, 0, 0, -40], clamp);
  return { i, f, opacity, x };
}

function Dots({ count, i, f, W }: { count: number; i: number; f: number; W: number }) {
  if (count < 2) return null;
  return (
    <div style={{ position: "absolute", left: 0, right: 0, bottom: 14, display: "flex", justifyContent: "center", gap: 6 }}>
      {Array.from({ length: count }, (_, k) => (
        <div key={k} style={{ width: k === i ? 34 : 8, height: 8, borderRadius: 4, background: "var(--surface2)", overflow: "hidden", border: "1px solid var(--line)" }}>
          {k === i && <div style={{ width: `${(f / SLIDE) * 100}%`, height: "100%", background: "var(--accent)" }} />}
          {k < i && <div style={{ width: "100%", height: "100%", background: "var(--accent)", opacity: 0.5 }} />}
        </div>
      ))}
      <span style={{ display: W < 600 ? "none" : undefined }} />
    </div>
  );
}

function Line({ pts, w, h, f }: { pts: number[]; w: number; h: number; f: number }) {
  if (pts.length < 2) return <div style={{ width: w, height: h, display: "grid", placeItems: "center", fontSize: 12, color: "var(--ink3)" }}>No Google data yet</div>;
  const max = Math.max(1, ...pts), min = Math.min(...pts);
  const xy = pts.map((v, k) => [(k / (pts.length - 1)) * w, h - 4 - ((v - min) / Math.max(1, max - min)) * (h - 8)] as const);
  const d = xy.map(([x, y], k) => `${k ? "L" : "M"}${x.toFixed(1)},${y.toFixed(1)}`).join("");
  const len = w * 2.2;
  const draw = interpolate(f, [10, 70], [len, 0], clamp);
  return (
    <svg width={w} height={h} viewBox={`0 0 ${w} ${h}`}>
      <path d={`${d} L${w},${h} L0,${h} Z`} fill="var(--accent-soft)" opacity={interpolate(f, [40, 80], [0, 1], clamp)} />
      <path d={d} fill="none" stroke="var(--accent)" strokeWidth={2.5} strokeDasharray={len} strokeDashoffset={draw} strokeLinejoin="round" />
    </svg>
  );
}

/**
 * Best sellers, one keyword at a time: the keyword, Google interest drawing in, the number of ads running,
 * then its top products sliding in with price and how many sold. Loops through every keyword you searched.
 */
export function MarketCarouselScene({ slides, currency }: MarketCarouselProps) {
  const { fps, width: W } = useVideoConfig();
  const { i, f, opacity, x } = useSlide(slides.length);
  const s = slides[i];
  if (!s) return null;
  const narrow = W < 600;
  const money = (v: number) => new Intl.NumberFormat("pl-PL", { style: "currency", currency, maximumFractionDigits: 0 }).format(v);
  const rows = s.sellers.slice(0, narrow ? 4 : 3);
  const maxU = Math.max(1, ...rows.map((r) => r.units ?? 0));
  const roll = (n: number) => Math.round(interpolate(f, [16, 50], [0, n], clamp));
  return (
    <AbsoluteFill style={{ fontFamily: "inherit", color: "var(--ink)", padding: narrow ? "20px 20px 40px" : "24px 30px 40px" }}>
      <div style={{ opacity, transform: `translateX(${x}px)`, display: "grid", gridTemplateColumns: narrow ? "1fr" : "300px 1fr", gap: narrow ? 16 : 30, height: "100%" }}>
        <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
          <div style={{ fontSize: 12, fontWeight: 700, letterSpacing: "0.08em", textTransform: "uppercase", color: "var(--accent)" }}>Market now · {i + 1} of {slides.length}</div>
          <div style={{ fontSize: 26, fontWeight: 800, letterSpacing: "-0.01em", lineHeight: 1.1 }}>{short(s.keyword, 34)}</div>
          <Line pts={s.interest} w={narrow ? 380 : 280} h={narrow ? 64 : 80} f={f} />
          <div style={{ display: "flex", gap: 22, fontVariantNumeric: "tabular-nums" }}>
            <div><div style={{ fontSize: 22, fontWeight: 800, color: s.growthPct === null ? "var(--ink3)" : s.growthPct >= 0 ? "var(--pos)" : "var(--neg)" }}>{s.growthPct === null ? "—" : `${s.growthPct >= 0 ? "+" : ""}${roll(s.growthPct)}%`}</div><div style={{ fontSize: 12, color: "var(--ink2)" }}>Google vs a year ago</div></div>
            <div><div style={{ fontSize: 22, fontWeight: 800 }}>{roll(s.ads)}</div><div style={{ fontSize: 12, color: "var(--ink2)" }}>ads found</div></div>
          </div>
        </div>
        <div style={{ display: "flex", flexDirection: "column", gap: 10, justifyContent: "center" }}>
          {rows.length === 0 && <div style={{ fontSize: 14, color: "var(--ink2)" }}>No shop results for this keyword yet. Scan it on Allegro, Amazon or AliExpress.</div>}
          {rows.map((r, k) => {
            const p = spring({ frame: f - 18 - k * 10, fps, config: { damping: 16 } });
            return (
              <div key={`${r.name}${k}`} style={{ opacity: p, transform: `translateY(${(1 - p) * 14}px)`, display: "grid", gridTemplateColumns: "48px 1fr auto", alignItems: "center", gap: 12, padding: "8px 10px", borderRadius: 12, background: "var(--surface2)", border: "1px solid var(--line)" }}>
                {r.image
                  // eslint-disable-next-line @next/next/no-img-element
                  ? <img src={r.image} alt="" referrerPolicy="no-referrer" style={{ width: 48, height: 48, objectFit: "contain", borderRadius: 8, background: "var(--surface)" }} />
                  : <div style={{ width: 48, height: 48, borderRadius: 8, background: "var(--surface)", display: "grid", placeItems: "center", fontWeight: 800, color: "var(--ink3)" }}>{k + 1}</div>}
                <div style={{ minWidth: 0 }}>
                  <div style={{ fontSize: 13.5, fontWeight: 700, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{r.name}</div>
                  <div style={{ marginTop: 5, height: 6, borderRadius: 3, background: "var(--surface)", overflow: "hidden" }}><div style={{ width: `${((r.units ?? 0) / maxU) * p * 100}%`, height: "100%", background: "var(--accent)" }} /></div>
                </div>
                <div style={{ textAlign: "right", fontVariantNumeric: "tabular-nums" }}>
                  <div style={{ fontSize: 14, fontWeight: 800 }}>{r.price !== null ? money(r.price) : "—"}</div>
                  <div style={{ fontSize: 11.5, color: "var(--ink2)" }}>{r.units !== null ? `${Math.round((r.units ?? 0) * p).toLocaleString("en-US")} ${r.recent ? "sold lately" : "sold"}` : r.market}</div>
                </div>
              </div>
            );
          })}
        </div>
      </div>
      <Dots count={slides.length} i={i} f={f} W={W} />
    </AbsoluteFill>
  );
}

const LEVEL: Record<string, string> = { breaking_out: "Breaking out", spike: "Spike", rising: "Rising" };
const DIR: Record<string, { t: string; c: string }> = { rising: { t: "▲ Rising", c: "var(--pos)" }, falling: { t: "▼ Falling", c: "var(--neg)" }, flat: { t: "▬ Flat", c: "var(--ink2)" } };

/** The radar as a carousel: each new find with its growth climbing, then every niche's trend score racing to its value. */
export function RadarCarouselScene({ slides }: RadarCarouselProps) {
  const { fps, width: W, height: H } = useVideoConfig();
  const { i, f, opacity, x } = useSlide(slides.length);
  const s = slides[i];
  if (!s) return null;
  const narrow = W < 600;
  return (
    <AbsoluteFill style={{ fontFamily: "inherit", color: "var(--ink)", padding: narrow ? "20px 20px 40px" : "24px 30px 40px" }}>
      <div style={{ opacity, transform: `translateX(${x}px)`, height: "100%" }}>
        {s.kind === "find" ? (() => {
          const pop = spring({ frame: f - 4, fps, config: { damping: 11 } });
          const g = interpolate(f, [12, 60], [0, Math.min(s.growthPct, 5000)], clamp);
          const bars = 14;
          return (
            <div style={{ display: "grid", gridTemplateColumns: narrow ? "1fr" : "1fr 360px", gap: narrow ? 18 : 30, height: "100%", alignItems: "center" }}>
              <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
                <div style={{ fontSize: 12, fontWeight: 700, letterSpacing: "0.08em", textTransform: "uppercase", color: "var(--accent)" }}>Trend radar · new find</div>
                <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
                  <span style={{ transform: `scale(${pop})`, padding: "3px 10px", borderRadius: 999, background: "var(--accent-soft)", color: "var(--accent-ink)", fontSize: 12.5, fontWeight: 700 }}>{LEVEL[s.level] ?? s.level}</span>
                  {s.en && <span style={{ fontSize: 13, color: "var(--ink2)" }}>{short(s.en, 40)}</span>}
                </div>
                <div style={{ fontSize: 28, fontWeight: 800, letterSpacing: "-0.01em", lineHeight: 1.1 }}>{short(s.term, 40)}</div>
                <div style={{ fontSize: 13.5, color: "var(--ink2)", lineHeight: 1.45, opacity: interpolate(f, [30, 50], [0, 1], clamp) }}>{short(s.why, narrow ? 170 : 210)}</div>
              </div>
              <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                <div style={{ fontSize: 40, fontWeight: 800, color: "var(--pos)", fontVariantNumeric: "tabular-nums" }}>{s.growth.startsWith("Breakout") ? (f > 50 ? "Breakout" : `+${Math.round(g).toLocaleString("en-US")}%`) : `+${Math.round(g).toLocaleString("en-US")}%`}</div>
                <div style={{ fontSize: 12.5, color: "var(--ink2)" }}>more Google searches in Poland</div>
                <div style={{ display: "flex", alignItems: "flex-end", gap: 5, height: 80 }}>
                  {Array.from({ length: bars }, (_, k) => {
                    const t = k / (bars - 1);
                    const target = 0.12 + Math.pow(t, 3) * 0.88;
                    const grow = spring({ frame: f - 10 - k * 3, fps, config: { damping: 14 } });
                    return <div key={k} style={{ flex: 1, height: `${target * grow * 100}%`, borderRadius: 3, background: k === bars - 1 ? "var(--accent)" : "var(--accent-soft)" }} />;
                  })}
                </div>
              </div>
            </div>
          );
        })() : (() => {
          const rows = s.niches.slice(0, narrow ? 8 : 5);
          const rowH = Math.min(40, (H - 120) / Math.max(1, rows.length));
          return (
            <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
              <div style={{ fontSize: 12, fontWeight: 700, letterSpacing: "0.08em", textTransform: "uppercase", color: "var(--accent)" }}>Your niches this week</div>
              <div style={{ fontSize: 22, fontWeight: 800 }}>Trend score, 0 to 100</div>
              {rows.map((n, k) => {
                const p = spring({ frame: f - 10 - k * 8, fps, config: { damping: 18 } });
                const d = DIR[n.direction] ?? DIR.flat!;
                return (
                  <div key={n.name} style={{ display: "grid", gridTemplateColumns: narrow ? "1fr 46px" : "230px 1fr 46px 90px", alignItems: "center", gap: 12, height: rowH, opacity: p }}>
                    <b style={{ fontSize: 14, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis", gridColumn: narrow ? "1 / 2" : undefined }}>{n.name}</b>
                    {!narrow && <div style={{ height: 12, borderRadius: 6, background: "var(--surface2)", overflow: "hidden" }}><div style={{ width: `${n.score * p}%`, height: "100%", borderRadius: 6, background: n.score >= 58 ? "var(--pos)" : n.score < 42 ? "var(--neg)" : "var(--accent)" }} /></div>}
                    <span style={{ fontSize: 16, fontWeight: 800, fontVariantNumeric: "tabular-nums", textAlign: "right" }}>{Math.round(n.score * p)}</span>
                    {!narrow && <span style={{ fontSize: 12.5, fontWeight: 700, color: d.c }}>{d.t}</span>}
                  </div>
                );
              })}
            </div>
          );
        })()}
      </div>
      <Dots count={slides.length} i={i} f={f} W={W} />
    </AbsoluteFill>
  );
}
