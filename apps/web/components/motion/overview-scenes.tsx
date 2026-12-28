"use client";
import { AbsoluteFill, interpolate, spring, useCurrentFrame, useVideoConfig } from "remotion";
import { Backdrop, cl, ease, glass, MONO, T } from "@/components/motion/brand";

/** Frames each slide stays on screen (5 seconds at 30 fps), shared by both Overview carousels and their controls. */
export const SLIDE = 150;
export const OVERVIEW_WIDE: [number, number] = [1120, 400];
export const OVERVIEW_NARROW: [number, number] = [480, 720];
/** Half-width carousel for the two-column Overview on desktop. */
export const OVERVIEW_HALF: [number, number] = [640, 440];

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
const MARKET: Record<string, string> = { allegro: "Allegro", amazon: "Amazon.pl", aliexpress: "AliExpress" };

/** Slide index, frame inside it, and the shared cinematic in/out (fade, lift, blur). */
function useSlide(count: number) {
  const frame = useCurrentFrame();
  const i = Math.min(count - 1, Math.floor(frame / SLIDE));
  const f = frame - i * SLIDE;
  const inn = ease(f, 0, 18), out = count > 1 ? ease(f, SLIDE - 14, SLIDE) : 0;
  return { frame, i, f, style: { opacity: inn * (1 - out), transform: `translateY(${(1 - inn) * 18 - out * 12}px) scale(${0.97 + inn * 0.03})`, filter: `blur(${(1 - inn) * 6 + out * 8}px)` } };
}

function Eyebrow({ children }: { children: React.ReactNode }) {
  return <div style={{ fontFamily: MONO, fontSize: 13, letterSpacing: "0.14em", textTransform: "uppercase", color: T.accentInk }}>{children}</div>;
}

function Title({ text, f, size }: { text: string; f: number; size: number }) {
  return (
    <div style={{ fontSize: size, fontWeight: 800, letterSpacing: "-0.035em", lineHeight: 1.05, color: T.ink }}>
      {text.split(" ").map((w, k) => { const a = ease(f, 3 + k * 3, 16 + k * 3); return <span key={k} style={{ display: "inline-block", marginRight: "0.25em", opacity: a, transform: `translateY(${(1 - a) * 18}px)` }}>{w}</span>; })}
    </div>
  );
}

function Progress({ count, i, f, narrow }: { count: number; i: number; f: number; narrow: boolean }) {
  if (count < 2) return null;
  return (
    <div style={{ position: "absolute", left: narrow ? 28 : 44, right: narrow ? 28 : 44, bottom: 18, display: "flex", gap: 6 }}>
      {Array.from({ length: count }, (_, k) => (
        <div key={k} style={{ flex: 1, height: 3, borderRadius: 2, background: T.line2, overflow: "hidden" }}>
          <div style={{ width: `${k < i ? 100 : k === i ? (f / SLIDE) * 100 : 0}%`, height: "100%", background: T.accent, boxShadow: `0 0 8px ${T.accent}` }} />
        </div>
      ))}
    </div>
  );
}

/** Google interest as a glowing line that draws in, with a soft fill under it. */
function Neon({ pts, w, h, f, id }: { pts: number[]; w: number; h: number; f: number; id: string }) {
  if (pts.length < 2) return <div style={{ width: w, height: h, display: "grid", placeItems: "center", fontFamily: MONO, fontSize: 12, color: T.ink3, border: `1px dashed ${T.line2}`, borderRadius: 12 }}>GOOGLE DATA ON ITS WAY</div>;
  const max = Math.max(1, ...pts), min = Math.min(...pts);
  const xy = pts.map((v, k) => [(k / (pts.length - 1)) * w, h - 6 - ((v - min) / Math.max(1, max - min)) * (h - 14)] as const);
  const d = xy.map(([x, y], k) => `${k ? "L" : "M"}${x.toFixed(1)},${y.toFixed(1)}`).join("");
  const L = w * 3, draw = ease(f, 10, 60);
  const [lx, ly] = xy[Math.max(0, Math.round((xy.length - 1) * draw))]!;
  return (
    <svg width={w} height={h} viewBox={`0 0 ${w} ${h}`} style={{ overflow: "visible" }}>
      <defs>
        <linearGradient id={`n${id}`} x1="0" x2="1"><stop offset="0" stopColor={T.accentInk} /><stop offset="1" stopColor={T.accent} /></linearGradient>
        <linearGradient id={`f${id}`} x1="0" x2="0" y1="0" y2="1"><stop offset="0" stopColor={T.accent} stopOpacity="0.35" /><stop offset="1" stopColor={T.accent} stopOpacity="0" /></linearGradient>
        <filter id={`g${id}`}><feGaussianBlur stdDeviation="4" result="b" /><feMerge><feMergeNode in="b" /><feMergeNode in="SourceGraphic" /></feMerge></filter>
      </defs>
      <path d={`${d} L${w},${h} L0,${h} Z`} fill={`url(#f${id})`} opacity={ease(f, 40, 70)} />
      <path d={d} fill="none" stroke={`url(#n${id})`} strokeWidth={3} strokeLinejoin="round" filter={`url(#g${id})`} strokeDasharray={L} strokeDashoffset={L * (1 - draw)} />
      <circle cx={lx} cy={ly} r={5} fill={T.ink} stroke={T.accent} strokeWidth={3} opacity={draw > 0.02 ? 1 : 0} />
    </svg>
  );
}

/**
 * Best sellers, one keyword at a time, on the brand stage: the keyword, Google interest glowing in, growth and ads,
 * then its top products rising in as glass cards with price and units sold. Loops through every keyword you searched.
 */
export function MarketCarouselScene({ slides, currency }: MarketCarouselProps) {
  const { fps, width: W, height: H } = useVideoConfig();
  const { frame, i, f, style } = useSlide(slides.length);
  const s = slides[i];
  if (!s) return null;
  const mid = W >= 600 && W < 900, narrow = W < 600;
  const money = (v: number) => new Intl.NumberFormat("pl-PL", { style: "currency", currency, maximumFractionDigits: 0 }).format(v);
  const img = mid ? 44 : 56;
  const rows = s.sellers.slice(0, 3);
  const maxU = Math.max(1, ...rows.map((r) => r.units ?? 0));
  const roll = (n: number) => Math.round(interpolate(f, [16, 56], [0, n], cl));
  return (
    <AbsoluteFill style={{ fontFamily: "var(--font-ui), 'Plus Jakarta Sans', sans-serif", color: T.ink }}>
      <Backdrop frame={frame} W={W} H={H} dust={18} />
      <div style={{ position: "absolute", inset: narrow ? "26px 28px 40px" : mid ? "26px 26px 36px" : "34px 44px 40px", display: "grid", gridTemplateColumns: narrow ? "1fr" : mid ? "236px 1fr" : "400px 1fr", gap: narrow ? 18 : mid ? 20 : 40, ...style }}>
        <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
          <Eyebrow>Market now · {i + 1} / {slides.length}</Eyebrow>
          <Title text={short(s.keyword, 40)} f={f} size={narrow ? 32 : mid ? 28 : 38} />
          <Neon pts={s.interest} w={narrow ? W - 56 : mid ? 230 : 390} h={narrow ? 80 : 96} f={f} id={`m${i}`} />
          <div style={{ display: "flex", gap: mid ? 18 : 30, fontVariantNumeric: "tabular-nums" }}>
            <div><div style={{ fontSize: 30, fontWeight: 800, letterSpacing: "-0.02em", color: s.growthPct === null ? T.ink3 : s.growthPct >= 0 ? T.pos : "oklch(0.72 0.15 25)" }}>{s.growthPct === null ? "—" : `${s.growthPct >= 0 ? "+" : "−"}${Math.abs(roll(s.growthPct))}%`}</div><div style={{ fontFamily: MONO, fontSize: 11.5, color: T.ink2, letterSpacing: "0.08em" }}>GOOGLE VS A YEAR AGO</div></div>
            <div><div style={{ fontSize: 30, fontWeight: 800, letterSpacing: "-0.02em" }}>{roll(s.ads)}</div><div style={{ fontFamily: MONO, fontSize: 11.5, color: T.ink2, letterSpacing: "0.08em" }}>ADS FOUND</div></div>
          </div>
        </div>
        <div style={{ display: "flex", flexDirection: "column", gap: 12, justifyContent: "center" }}>
          {rows.length === 0 && <div style={{ ...glass, padding: 20, fontSize: 15, color: T.ink2 }}>No shop results for this keyword yet. Scan it on Allegro, Amazon or AliExpress.</div>}
          {rows.map((r, k) => {
            const p = spring({ frame: f - 16 - k * 9, fps, config: { damping: 15 } });
            return (
              <div key={`${r.name}${k}`} style={{ ...glass, opacity: p, transform: `perspective(900px) translateX(${(1 - p) * 60}px) rotateY(${(1 - p) * -25}deg)`, display: "grid", gridTemplateColumns: `${img}px 1fr auto`, alignItems: "center", gap: mid ? 10 : 14, padding: mid ? "8px 10px" : "10px 14px", borderColor: k === 0 ? T.accent : T.line2, boxShadow: k === 0 ? `0 0 40px rgba(140,112,255,.28), ${glass.boxShadow}` : glass.boxShadow }}>
                {r.image
                  // eslint-disable-next-line @next/next/no-img-element
                  ? <img src={r.image} alt="" referrerPolicy="no-referrer" style={{ width: img, height: img, objectFit: "contain", borderRadius: 10, background: T.ink }} />
                  : <div style={{ width: img, height: img, borderRadius: 10, background: T.surface2, display: "grid", placeItems: "center", fontWeight: 800, fontSize: 20, color: T.accentInk }}>#{k + 1}</div>}
                <div style={{ minWidth: 0 }}>
                  <div style={{ fontFamily: MONO, fontSize: 11, color: T.accentInk, letterSpacing: "0.08em" }}>#{k + 1} · {(MARKET[r.market] ?? r.market).toUpperCase()}</div>
                  <div style={{ fontSize: mid ? 13.5 : 15, fontWeight: 700, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis", marginTop: 2 }}>{r.name}</div>
                  <div style={{ marginTop: 7, height: 5, borderRadius: 3, background: T.surface2, overflow: "hidden" }}><div style={{ width: `${((r.units ?? 0) / maxU) * p * 100}%`, height: "100%", background: `linear-gradient(90deg, ${T.accent}, ${T.accentInk})`, boxShadow: `0 0 10px ${T.accent}` }} /></div>
                </div>
                <div style={{ textAlign: "right", fontVariantNumeric: "tabular-nums" }}>
                  <div style={{ fontSize: mid ? 16 : 19, fontWeight: 800 }}>{r.price !== null ? money(r.price) : "—"}</div>
                  <div style={{ fontSize: 12, color: T.ink2 }}>{r.units !== null ? `${Math.round((r.units ?? 0) * p).toLocaleString("en-US")} ${r.recent ? "sold lately" : "sold"}` : "units not shown"}</div>
                </div>
              </div>
            );
          })}
        </div>
      </div>
      <Progress count={slides.length} i={i} f={f} narrow={narrow} />
    </AbsoluteFill>
  );
}

const LEVEL: Record<string, string> = { breaking_out: "Breaking out", spike: "Spike", rising: "Rising" };
const DIR: Record<string, { t: string; c: string }> = { rising: { t: "▲ Rising", c: T.pos }, falling: { t: "▼ Falling", c: "oklch(0.72 0.15 25)" }, flat: { t: "▬ Flat", c: T.ink2 } };

/** The radar as a carousel on the brand stage: each new find with a sweep and its growth climbing, then every niche's score racing in. */
export function RadarCarouselScene({ slides }: RadarCarouselProps) {
  const { fps, width: W, height: H } = useVideoConfig();
  const { frame, i, f, style } = useSlide(slides.length);
  const s = slides[i];
  if (!s) return null;
  const mid = W >= 600 && W < 900, narrow = W < 600;
  return (
    <AbsoluteFill style={{ fontFamily: "var(--font-ui), 'Plus Jakarta Sans', sans-serif", color: T.ink }}>
      <Backdrop frame={frame} W={W} H={H} dust={18} />
      <div style={{ position: "absolute", inset: narrow ? "26px 28px 40px" : mid ? "26px 26px 36px" : "34px 44px 40px", ...style }}>
        {s.kind === "find" ? (() => {
          const pop = spring({ frame: f - 4, fps, config: { damping: 10 } });
          const g = interpolate(f, [14, 64], [0, Math.min(s.growthPct, 5000)], cl);
          const C = narrow ? { r: 92 } : mid ? { r: 78 } : { r: 128 };
          const ang = (frame / 60) * Math.PI * 2;
          return (
            <div style={{ display: "grid", gridTemplateColumns: narrow ? "1fr" : mid ? "1fr 160px" : "1fr 300px", gap: narrow ? 20 : mid ? 16 : 40, height: "100%", alignItems: "center" }}>
              <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
                <div style={{ display: "flex", alignItems: "center", gap: 12, flexWrap: "wrap" }}>
                  <Eyebrow>Trend radar · new find</Eyebrow>
                  <span style={{ transform: `scale(${pop})`, padding: "4px 12px", borderRadius: 999, background: T.accentSoft, color: T.accentInk, border: `1px solid ${T.accent}`, fontSize: 12.5, fontWeight: 700 }}>{LEVEL[s.level] ?? s.level}</span>
                </div>
                <Title text={short(s.term, 42)} f={f} size={narrow ? 34 : mid ? 30 : 44} />
                {s.en && <div style={{ fontSize: 15, color: T.ink2, opacity: ease(f, 16, 30) }}>{short(s.en, 60)}</div>}
                <div style={{ fontSize: narrow ? 52 : mid ? 46 : 64, fontWeight: 800, letterSpacing: "-0.03em", color: T.pos, fontVariantNumeric: "tabular-nums", textShadow: "0 0 30px rgba(120,220,170,.3)" }}>{s.growth.startsWith("Breakout") && f > 64 ? "Breakout" : `+${Math.round(g).toLocaleString("en-US")}%`}</div>
                <div style={{ fontSize: 14, color: T.ink2, lineHeight: 1.45, maxWidth: 560, opacity: ease(f, 34, 54) }}>{short(s.why, narrow ? 150 : mid ? 130 : 200)}</div>
              </div>
              <div style={{ position: "relative", width: C.r * 2, height: C.r * 2, justifySelf: "center", borderRadius: "50%", border: `1px solid ${T.line2}`, overflow: "hidden", background: "var(--st-radar, radial-gradient(circle, rgba(140,112,255,.14), rgba(17,16,21,.2) 70%))", backdropFilter: "var(--st-blur, none)", WebkitBackdropFilter: "var(--st-blur, none)", boxShadow: "var(--st-glass-shadow, none)", order: narrow ? -1 : 0, transform: narrow ? "scale(.8)" : undefined }}>
                {[0.33, 0.66].map((k) => <div key={k} style={{ position: "absolute", inset: (1 - k) * C.r, borderRadius: "50%", border: `1px solid ${T.line}` }} />)}
                <div style={{ position: "absolute", inset: 0, borderRadius: "50%", background: `conic-gradient(from ${(ang * 180) / Math.PI}deg, rgba(140,112,255,.6), rgba(140,112,255,0) 70deg, transparent 360deg)` }} />
                <div style={{ position: "absolute", left: C.r * 1.38 - 7, top: C.r * 0.52 - 7, width: 14, height: 14, borderRadius: 7, background: T.pos, boxShadow: `0 0 ${14 + Math.sin(frame / 5) * 8}px ${T.pos}`, transform: `scale(${pop})` }} />
              </div>
            </div>
          );
        })() : (() => {
          const rows = s.niches.slice(0, narrow ? 7 : mid ? 6 : 5);
          return (
            <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
              <Eyebrow>Your niches this week</Eyebrow>
              <Title text="Trend score, 0 to 100" f={f} size={narrow || mid ? 28 : 34} />
              <div style={{ display: "flex", flexDirection: "column", gap: narrow ? 10 : 9, marginTop: 6 }}>
                {rows.map((n, k) => {
                  const p = spring({ frame: f - 14 - k * 8, fps, config: { damping: 18 } });
                  const d = DIR[n.direction] ?? DIR.flat!;
                  const c = n.score >= 58 ? T.pos : n.score < 42 ? "oklch(0.72 0.15 25)" : T.accent;
                  return (
                    <div key={n.name} style={{ display: "grid", gridTemplateColumns: narrow ? "1fr 44px" : mid ? "160px 1fr 40px 84px" : "260px 1fr 50px 96px", alignItems: "center", gap: mid ? 10 : 14, opacity: p, transform: `translateX(${(1 - p) * 30}px)` }}>
                      <b style={{ fontSize: 15.5, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{n.name}</b>
                      {!narrow && <div style={{ height: 12, borderRadius: 6, background: T.surface2, overflow: "hidden" }}><div style={{ width: `${n.score * p}%`, height: "100%", borderRadius: 6, background: c, boxShadow: `0 0 12px ${c}` }} /></div>}
                      <span style={{ fontSize: 20, fontWeight: 800, fontVariantNumeric: "tabular-nums", textAlign: "right" }}>{Math.round(n.score * p)}</span>
                      {!narrow && <span style={{ fontFamily: MONO, fontSize: 12, fontWeight: 600, color: d.c }}>{d.t}</span>}
                    </div>
                  );
                })}
              </div>
            </div>
          );
        })()}
      </div>
      <Progress count={slides.length} i={i} f={f} narrow={narrow} />
    </AbsoluteFill>
  );
}

/* ---------- Coming up: one upcoming occasion per slide ---------- */
export interface PrepStepView { step: string; label: string; date: string; days: number }
export interface PrepSlide { key: string; emoji: string; name: string; date: string | null; daysTo: number | null; radar: boolean; sells?: string; steps: PrepStepView[] }
export interface PrepCarouselProps extends Record<string, unknown> { slides: PrepSlide[]; market: string }
export const PREP_HALF: [number, number] = [640, 400];

const P_HOT = "oklch(0.80 0.13 75)", P_NEG = "oklch(0.72 0.15 25)";
const P_COLOR: Record<string, string> = { order: P_HOT, ads: P_NEG, breakout: P_NEG, content: "var(--st-accent-ink, #B7A6FF)", peak: "var(--st-pos, oklch(0.74 0.13 155))" };
const inDays = (n: number) => (n <= 0 ? "today" : n === 1 ? "tomorrow" : `in ${n} days`);
const dm = (d: string) => `${d.slice(8)}.${d.slice(5, 7)}`;

/** Each slide: the occasion, a countdown to its next step, and its remaining steps on a glowing track (next one pulses). */
export function PrepCarouselScene({ slides, market }: PrepCarouselProps) {
  const { fps, width: W } = useVideoConfig();
  const { frame, i, f, style } = useSlide(slides.length);
  const s = slides[i];
  if (!s) return null;
  const narrow = W < 600;
  const next = s.steps.find((x) => x.days >= 0) ?? s.steps[s.steps.length - 1]!;
  const c = P_COLOR[next.step] ?? T.accentInk;
  const count = Math.round(Math.max(0, next.days) * ease(f, 8, 40));
  const grow = ease(f, 20, 70);
  return (
    <AbsoluteFill style={{ fontFamily: "var(--font-ui), 'Plus Jakarta Sans', sans-serif", color: T.ink }}>
      <Backdrop frame={frame} W={W} H={narrow ? 640 : 400} dust={14} />
      <div style={{ position: "absolute", inset: narrow ? "26px 26px 30px" : "26px 30px 26px", display: "flex", flexDirection: "column", gap: narrow ? 14 : 10, ...style }}>
        <Eyebrow>Coming up · {market} · {i + 1}/{slides.length}</Eyebrow>
        <Title text={short(`${s.emoji} ${s.name}`, narrow ? 40 : 44)} f={f} size={narrow ? 30 : 30} />
        <div style={{ display: "flex", alignItems: "flex-end", gap: 16, flexWrap: "wrap" }}>
          <div style={{ display: "flex", alignItems: "baseline", gap: 8 }}>
            <span style={{ fontSize: narrow ? 58 : 56, lineHeight: 1, fontWeight: 800, letterSpacing: "-0.04em", color: c, fontVariantNumeric: "tabular-nums", textShadow: `0 0 34px ${c}` }}>{next.days <= 0 ? "Now" : count}</span>
            {next.days > 0 && <span style={{ fontSize: 18, fontWeight: 700, color: T.ink2 }}>{next.days === 1 ? "day" : "days"}</span>}
          </div>
          <div style={{ display: "flex", flexDirection: "column", gap: 2, paddingBottom: 4, opacity: ease(f, 14, 32) }}>
            <span style={{ fontSize: 17, fontWeight: 800, color: c }}>{next.label}</span>
            <span style={{ fontFamily: MONO, fontSize: 11.5, color: T.ink3, letterSpacing: "0.06em" }}>
              {s.date ? `${s.radar ? "PEAK" : "ON"} ${dm(s.date)}${s.daysTo !== null ? ` · ${s.daysTo} DAYS AWAY` : ""}` : s.radar ? "TREND RADAR" : "SHOPPING DAY"}
            </span>
          </div>
        </div>
        {s.sells && <div style={{ fontSize: 13.5, color: T.ink2, lineHeight: 1.4, opacity: ease(f, 24, 44) }}>Sells: {short(s.sells, narrow ? 110 : 90)}</div>}
        <div style={{ marginTop: "auto", position: "relative", paddingTop: 8 }}>
          <div style={{ position: "absolute", left: 14, right: 14, top: 22, height: 3, borderRadius: 2, background: T.line2 }} />
          <div style={{ position: "absolute", left: 14, top: 22, height: 3, borderRadius: 2, width: `calc((100% - 28px) * ${grow})`, background: `linear-gradient(90deg, ${T.accentInk}, ${T.accent})`, boxShadow: `0 0 12px ${T.accent}` }} />
          <div style={{ display: "grid", gridTemplateColumns: `repeat(${s.steps.length}, 1fr)`, position: "relative" }}>
            {s.steps.map((x, k) => {
              const col = P_COLOR[x.step] ?? T.accentInk;
              const isNext = x === next;
              const p = spring({ frame: f - 26 - k * 7, fps, config: { damping: 14 } });
              return (
                <div key={x.step + x.date} style={{ display: "flex", flexDirection: "column", alignItems: k === 0 ? "flex-start" : k === s.steps.length - 1 ? "flex-end" : "center", gap: 6, opacity: p, transform: `translateY(${(1 - p) * 10}px)` }}>
                  <span style={{ width: 30, height: 30, borderRadius: 15, background: T.bg, border: `3px solid ${col}`, boxShadow: isNext ? `0 0 ${10 + Math.sin(frame / 6) * 6}px ${col}` : "none", display: "grid", placeItems: "center" }}>
                    <span style={{ width: 10, height: 10, borderRadius: 5, background: isNext ? col : "transparent" }} />
                  </span>
                  <span style={{ fontSize: 13, fontWeight: 700, color: isNext ? col : T.ink, textAlign: k === 0 ? "left" : k === s.steps.length - 1 ? "right" : "center", maxWidth: 130 }}>{x.label}</span>
                  <span style={{ fontFamily: MONO, fontSize: 11, color: T.ink3, fontVariantNumeric: "tabular-nums" }}>{dm(x.date)} · {inDays(x.days)}</span>
                </div>
              );
            })}
          </div>
        </div>
      </div>
    </AbsoluteFill>
  );
}
