"use client";
import { AbsoluteFill, interpolate, spring, useCurrentFrame, useVideoConfig } from "remotion";
import { Backdrop, cl, ease, glass, MONO, T } from "@/components/motion/brand";

/*
 * Overview "pulse" cards on the brand stage. They animate in once, then keep breathing (backdrop, glows, a live dot)
 * for as long as the card is open: the player runs one very long loop so the entrance never replays by itself.
 */
export const PULSE_FRAMES = 30 * 60 * 30; // half an hour
export const PULSE_WIDE: [number, number] = [1120, 320];
export const PULSE_NARROW: [number, number] = [480, 640];
/** Half-width card for the two-column Overview on desktop. */
export const PULSE_HALF: [number, number] = [640, 400];

const NEG = "oklch(0.72 0.15 25)";
const HOT = "oklch(0.80 0.13 75)";
const FONT = "var(--font-ui), 'Plus Jakarta Sans', sans-serif";

function Eyebrow({ children }: { children: React.ReactNode }) {
  return <div style={{ fontFamily: MONO, fontSize: 13, letterSpacing: "0.14em", textTransform: "uppercase", color: T.accentInk }}>{children}</div>;
}
function Live({ frame }: { frame: number }) {
  return <span style={{ display: "inline-block", width: 8, height: 8, borderRadius: 4, marginRight: 8, background: T.pos, boxShadow: `0 0 ${6 + Math.sin(frame / 8) * 5}px ${T.pos}`, verticalAlign: "middle" }} />;
}
const Delta = ({ v, f }: { v: number | null; f: number }) => v === null ? null : (
  <span style={{ fontFamily: MONO, fontSize: 13, fontWeight: 600, color: v >= 0 ? T.pos : NEG, opacity: ease(f, 40, 56) }}>{v >= 0 ? "▲" : "▼"} {Math.abs(v)}% vs previous 30 days</span>
);

export interface RevenueProps extends Record<string, unknown> {
  currency: string; revenue: number; revPct: number | null; orders: number; ordPct: number | null; aov: number; aovPct: number | null; daily: number[];
}

/** Revenue: the total counts up, 30 daily bars rise like a skyline with the best day glowing, orders and average order beside it. */
export function RevenueScene({ currency, revenue, revPct, orders, ordPct, aov, aovPct, daily }: RevenueProps) {
  const frame = useCurrentFrame();
  const { fps, width: W, height: H } = useVideoConfig();
  const mid = W >= 600 && W < 900, narrow = W < 600;
  const money = (v: number) => new Intl.NumberFormat("pl-PL", { style: "currency", currency, maximumFractionDigits: 0 }).format(v);
  const roll = (n: number) => n * interpolate(frame, [8, 60], [0, 1], { ...cl, easing: (t) => 1 - Math.pow(1 - t, 3) });
  const max = Math.max(1, ...daily);
  const best = daily.indexOf(max);
  const chart = narrow ? { x: 28, y: 330, w: W - 56, h: 190 } : mid ? { x: 300, y: 70, w: W - 328, h: 270 } : { x: 520, y: 58, w: W - 564, h: 200 };
  const bw = chart.w / Math.max(1, daily.length);
  const scan = (frame % 150) / 150; // a light sweep across the bars every 5 s
  return (
    <AbsoluteFill style={{ fontFamily: FONT, color: T.ink }}>
      <Backdrop frame={frame} W={W} H={H} dust={14} />
      <div style={{ position: "absolute", left: narrow || mid ? 28 : 44, top: narrow || mid ? 28 : 40, width: narrow ? W - 56 : mid ? 250 : 440, display: "flex", flexDirection: "column", gap: 10 }}>
        <Eyebrow><Live frame={frame} />{mid ? "Last 30 days" : "Your shops · last 30 days"}</Eyebrow>
        <div style={{ fontSize: narrow ? 46 : mid ? 38 : 56, fontWeight: 800, letterSpacing: "-0.04em", fontVariantNumeric: "tabular-nums", textShadow: "0 0 40px rgba(140,112,255,.35)" }}>{money(roll(revenue))}</div>
        <Delta v={revPct} f={frame} />
        <div style={{ display: "flex", gap: mid ? 10 : 14, marginTop: mid ? 4 : 8 }}>
          {[{ k: "Orders", v: Math.round(roll(orders)).toLocaleString("en-US"), d: ordPct }, { k: "Average order", v: money(roll(aov)), d: aovPct }].map((s, i) => {
            const p = spring({ frame: frame - 24 - i * 8, fps, config: { damping: 15 } });
            return (
              <div key={s.k} style={{ ...glass, flex: 1, minWidth: 0, padding: mid ? "10px 12px" : "12px 14px", opacity: p, transform: `translateY(${(1 - p) * 16}px)` }}>
                <div style={{ fontFamily: MONO, fontSize: mid ? 10.5 : 11.5, letterSpacing: "0.08em", color: T.ink2, textTransform: "uppercase", whiteSpace: "nowrap" }}>{s.k}</div>
                <div style={{ fontSize: mid ? 20 : 24, fontWeight: 800, fontVariantNumeric: "tabular-nums", marginTop: 2, whiteSpace: "nowrap" }}>{s.v}</div>
                {s.d !== null && <div style={{ fontFamily: MONO, fontSize: 12, color: s.d >= 0 ? T.pos : NEG }}>{s.d >= 0 ? "▲" : "▼"} {Math.abs(s.d)}%</div>}
              </div>
            );
          })}
        </div>
      </div>
      <svg width={W} height={H} style={{ position: "absolute", inset: 0 }}>
        <defs>
          <linearGradient id="rv-bar" x1="0" x2="0" y1="0" y2="1"><stop offset="0" stopColor={T.accentInk} /><stop offset="1" stopColor={T.accent} stopOpacity="0.25" /></linearGradient>
          <linearGradient id="rv-best" x1="0" x2="0" y1="0" y2="1"><stop offset="0" stopColor={T.pos} /><stop offset="1" stopColor={T.pos} stopOpacity="0.25" /></linearGradient>
          <filter id="rv-glow"><feGaussianBlur stdDeviation="4" result="b" /><feMerge><feMergeNode in="b" /><feMergeNode in="SourceGraphic" /></feMerge></filter>
        </defs>
        <line x1={chart.x} x2={chart.x + chart.w} y1={chart.y + chart.h} y2={chart.y + chart.h} stroke={T.line2} />
        {daily.map((v, i) => {
          const g = spring({ frame: frame - 14 - i * 1.6, fps, config: { damping: 14 } });
          const h = Math.max(2, (v / max) * chart.h * g);
          const near = Math.max(0, 1 - Math.abs(scan - i / daily.length) * 12);
          return (
            <rect key={i} x={chart.x + i * bw + bw * 0.18} y={chart.y + chart.h - h} width={bw * 0.64} height={h} rx={Math.min(4, bw * 0.3)}
              fill={i === best ? "url(#rv-best)" : "url(#rv-bar)"} opacity={0.55 + near * 0.45} filter={i === best ? "url(#rv-glow)" : undefined} />
          );
        })}
        {best >= 0 && max > 0 && (
          <g opacity={ease(frame, 70, 90)}>
            <text x={Math.min(chart.x + chart.w - 4, Math.max(chart.x + 4, chart.x + best * bw + bw / 2))} y={chart.y + chart.h - (max / max) * chart.h - 10} textAnchor="middle" fill={T.pos} fontSize={13} fontWeight={700} fontFamily={MONO}>BEST DAY {money(max)}</text>
          </g>
        )}
        <text x={chart.x} y={chart.y + chart.h + 20} fill={T.ink3} fontSize={12} fontFamily={MONO}>30 DAYS AGO</text>
        <text x={chart.x + chart.w} y={chart.y + chart.h + 20} fill={T.ink3} fontSize={12} fontFamily={MONO} textAnchor="end">TODAY</text>
      </svg>
    </AbsoluteFill>
  );
}

export interface WeatherProps extends Record<string, unknown> { niches: string[]; advice: string; urgent: boolean; days: { date: string; max: number }[] }

/** Weather: a sun that glows with the heat, the next two weeks as a temperature ribbon, hot days burning orange, and what to do with the budget. */
export function WeatherScene({ niches, advice, urgent, days }: WeatherProps) {
  const frame = useCurrentFrame();
  const { fps, width: W, height: H } = useVideoConfig();
  const mid = W >= 600 && W < 900, narrow = W < 600;
  const peak = Math.max(...days.map((d) => d.max));
  const heat = Math.max(0, Math.min(1, (peak - 10) / 20)); // 10 °C cold … 30 °C hot
  const sun = { x: narrow ? W - 80 : mid ? W - 74 : 110, y: narrow ? 80 : mid ? 70 : H / 2, r: (mid ? 22 : 34) + heat * (mid ? 8 : 14) };
  const area = narrow ? { x: 28, y: 300, w: W - 56, h: 220 } : mid ? { x: 300, y: 130, w: W - 328, h: 250 } : { x: 600, y: 52, w: W - 644, h: 210 };
  const top = Math.max(30, peak), bottom = Math.min(0, ...days.map((d) => d.max));
  const X = (i: number) => area.x + (i + 0.5) * (area.w / Math.max(1, days.length));
  const Y = (v: number) => area.y + area.h - 34 - ((v - bottom) / Math.max(1, top - bottom)) * (area.h - 60);
  const draw = ease(frame, 18, 70);
  const d = days.map((x, i) => `${i ? "L" : "M"}${X(i).toFixed(1)},${Y(x.max).toFixed(1)}`).join("");
  const sunColor = heat > 0.65 ? HOT : T.accentInk;
  return (
    <AbsoluteFill style={{ fontFamily: FONT, color: T.ink }}>
      <Backdrop frame={frame} W={W} H={H} dust={12} />
      <svg width={W} height={H} style={{ position: "absolute", inset: 0 }}>
        <defs>
          <radialGradient id="wx-sun"><stop offset="0" stopColor={sunColor} stopOpacity="0.9" /><stop offset="0.45" stopColor={sunColor} stopOpacity="0.35" /><stop offset="1" stopColor={sunColor} stopOpacity="0" /></radialGradient>
          <linearGradient id="wx-line" x1="0" x2="1"><stop offset="0" stopColor={T.accentInk} /><stop offset="1" stopColor={heat > 0.65 ? HOT : T.accent} /></linearGradient>
          <filter id="wx-glow"><feGaussianBlur stdDeviation="4" result="b" /><feMerge><feMergeNode in="b" /><feMergeNode in="SourceGraphic" /></feMerge></filter>
        </defs>
        <circle cx={sun.x} cy={sun.y} r={sun.r * (2.4 + Math.sin(frame / 20) * 0.15)} fill="url(#wx-sun)" opacity={ease(frame, 0, 20)} />
        <g transform={`rotate(${frame * 0.4} ${sun.x} ${sun.y})`} opacity={ease(frame, 4, 24)}>
          {Array.from({ length: 12 }, (_, k) => { const a = (k / 12) * Math.PI * 2; return <line key={k} x1={sun.x + Math.cos(a) * (sun.r + 8)} y1={sun.y + Math.sin(a) * (sun.r + 8)} x2={sun.x + Math.cos(a) * (sun.r + 20)} y2={sun.y + Math.sin(a) * (sun.r + 20)} stroke={sunColor} strokeWidth={3} strokeLinecap="round" />; })}
        </g>
        <circle cx={sun.x} cy={sun.y} r={sun.r * spring({ frame, fps, config: { damping: 10 } })} fill={sunColor} />
        <path d={d} fill="none" stroke="url(#wx-line)" strokeWidth={3} filter="url(#wx-glow)" style={{ clipPath: `inset(0 ${(1 - draw) * 100}% 0 0)` }} />
        {days.map((x, i) => {
          const p = spring({ frame: frame - 20 - i * 3, fps, config: { damping: 13 } });
          const hot = x.max >= 27;
          return (
            <g key={x.date} opacity={p}>
              <circle cx={X(i)} cy={Y(x.max)} r={hot ? 6 + Math.sin(frame / 6 + i) * 1.5 : 4} fill={hot ? HOT : T.ink} stroke={hot ? HOT : T.accent} strokeWidth={2} />
              <text x={X(i)} y={Y(x.max) - 12} textAnchor="middle" fill={hot ? HOT : T.ink} fontSize={13} fontWeight={700} style={{ fontVariantNumeric: "tabular-nums" }}>{Math.round(x.max)}°</text>
              <text x={X(i)} y={area.y + area.h - 8} textAnchor="middle" fill={T.ink3} fontSize={11} fontFamily={MONO}>{x.date.slice(8)}</text>
            </g>
          );
        })}
      </svg>
      <div style={{ position: "absolute", left: narrow || mid ? 28 : 200, top: narrow || mid ? 28 : 46, width: narrow ? W - 150 : mid ? 256 : 370, display: "flex", flexDirection: "column", gap: 10 }}>
        <Eyebrow>Weather · {niches.join(", ")}</Eyebrow>
        <div style={{ fontSize: narrow ? 40 : mid ? 38 : 48, fontWeight: 800, letterSpacing: "-0.035em", color: heat > 0.65 ? HOT : T.ink, fontVariantNumeric: "tabular-nums" }}>up to {Math.round(peak * ease(frame, 6, 40))}°C</div>
        <div style={{ ...glass, padding: "12px 14px", fontSize: mid ? 13.5 : 14.5, lineHeight: 1.45, color: T.ink, borderColor: urgent ? HOT : T.line2, boxShadow: urgent ? `0 0 30px rgba(255,190,90,.25), ${glass.boxShadow}` : glass.boxShadow, opacity: ease(frame, 30, 50), transform: `translateY(${(1 - ease(frame, 30, 50)) * 12}px)` }}>{advice}</div>
        <div style={{ fontFamily: MONO, fontSize: 11, color: T.ink3, letterSpacing: "0.08em" }}>OPEN-METEO · 6 BIGGEST CITIES · NEXT {days.length} DAYS</div>
      </div>
    </AbsoluteFill>
  );
}

export interface SeoProps extends Record<string, unknown> { sites: { host: string; seo: number; geo: number; aeo: number }[] }

const RING: { k: "seo" | "geo" | "aeo"; label: string }[] = [{ k: "seo", label: "Google" }, { k: "geo", label: "AI answers" }, { k: "aeo", label: "Voice & snippets" }];

/** Search visibility: each website with three rings filling to its Google, AI-answer and snippet scores. */
export function SeoScene({ sites }: SeoProps) {
  const frame = useCurrentFrame();
  const { fps, width: W, height: H } = useVideoConfig();
  const mid = W >= 600 && W < 900, narrow = W < 600;
  // More sites than fit: flip through them, a page every 5 seconds; each page animates in again.
  const per = mid ? 2 : 3, pages = Math.max(1, Math.ceil(sites.length / per)), PAGE = 150;
  const page = pages > 1 ? Math.floor(frame / PAGE) % pages : 0;
  const pf = pages > 1 ? frame % PAGE : frame;
  const fade = pages > 1 ? 1 - ease(pf, PAGE - 12, PAGE) : 1;
  const rows = sites.slice(page * per, page * per + per);
  const r = narrow ? 28 : 30;
  const color = (v: number) => (v >= 7 ? T.pos : v >= 4.5 ? HOT : NEG); // scores are out of 10
  return (
    <AbsoluteFill style={{ fontFamily: FONT, color: T.ink }}>
      <Backdrop frame={frame} W={W} H={H} dust={12} />
      <div style={{ position: "absolute", inset: narrow || mid ? "28px 28px" : "36px 44px", display: "flex", flexDirection: "column", gap: 14 }}>
        <Eyebrow>Search visibility · SEO, GEO, AEO{pages > 1 ? ` · ${page + 1}/${pages}` : ""}</Eyebrow>
        <div style={{ display: "grid", gridTemplateColumns: narrow || mid ? "1fr" : `repeat(${rows.length}, 1fr)`, gap: 14 }}>
          {rows.map((s, i) => {
            const p = spring({ frame: pf - 8 - i * 10, fps, config: { damping: 15 } });
            return (
              <div key={s.host} style={{ ...glass, padding: narrow ? "14px 16px" : "16px 18px", opacity: p * fade, transform: `translateY(${(1 - p) * 20}px)` }}>
                <div style={{ display: mid ? "flex" : "block", alignItems: "center", gap: 16 }}>
                <div style={{ fontSize: 17, fontWeight: 800, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis", flex: mid ? 1 : undefined, minWidth: 0 }}>{s.host}</div>
                <div style={{ display: "flex", justifyContent: "space-between", gap: mid ? 14 : 0, marginTop: mid ? 0 : 12 }}>
                  {RING.map((g, k) => {
                    const v = s[g.k];
                    const fill = ease(pf, 20 + i * 10 + k * 6, 70 + i * 10 + k * 6);
                    const C = 2 * Math.PI * r;
                    return (
                      <div key={g.k} style={{ display: "flex", flexDirection: "column", alignItems: "center", gap: 4 }}>
                        <svg width={r * 2 + 10} height={r * 2 + 10}>
                          <circle cx={r + 5} cy={r + 5} r={r} fill="none" stroke={T.surface2} strokeWidth={6} />
                          <circle cx={r + 5} cy={r + 5} r={r} fill="none" stroke={color(v)} strokeWidth={6} strokeLinecap="round" strokeDasharray={C} strokeDashoffset={C * (1 - Math.min(1, v / 10) * fill)} transform={`rotate(-90 ${r + 5} ${r + 5})`} style={{ filter: `drop-shadow(0 0 6px ${color(v)})` }} />
                          <text x={r + 5} y={r + 10} textAnchor="middle" fill={T.ink} fontSize={17} fontWeight={800} style={{ fontVariantNumeric: "tabular-nums" }}>{Math.round(v * fill * 10) / 10}<tspan fontSize={10} fill={T.ink3}>/10</tspan></text>
                        </svg>
                        <span style={{ fontFamily: MONO, fontSize: 10.5, color: T.ink2, letterSpacing: "0.06em", textTransform: "uppercase" }}>{g.label}</span>
                      </div>
                    );
                  })}
                </div>
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </AbsoluteFill>
  );
}

export interface PrepMoment { key: string; emoji: string; subject: string; step: string; stepLabel: string; days: number; date: string; radar: boolean }
export interface PrepProps extends Record<string, unknown> { moments: PrepMoment[]; market: string }

const STEP_COLOR: Record<string, string> = { order: HOT, ads: NEG, breakout: NEG, content: "var(--st-accent-ink, #B7A6FF)", peak: "var(--st-pos, oklch(0.74 0.13 155))" };
const when = (n: number) => (n <= 0 ? "Today" : n === 1 ? "Tomorrow" : `In ${n} days`);

/** Coming up: the next step counts down on the left; the next weeks run as a glowing track with each moment's card pinned to its day. */
export function PrepScene({ moments, market }: PrepProps) {
  const frame = useCurrentFrame();
  const { fps, width: W, height: H } = useVideoConfig();
  const mid = W >= 600 && W < 900, narrow = W < 600;
  const next = moments[0];
  if (!next) return <AbsoluteFill><Backdrop frame={frame} W={W} H={H} dust={12} /></AbsoluteFill>;
  const c0 = STEP_COLOR[next.step] ?? T.accentInk;
  const count = Math.round(next.days * ease(frame, 6, 40));
  const head = (
    <div style={{ position: "absolute", left: narrow || mid ? 28 : 44, top: narrow || mid ? 28 : 40, width: narrow ? W - 56 : mid ? 220 : 360, display: "flex", flexDirection: "column", gap: 8 }}>
      <Eyebrow><Live frame={frame} />Coming up · {market}</Eyebrow>
      <div style={{ display: "flex", alignItems: "baseline", gap: 10 }}>
        <span style={{ fontSize: narrow || mid ? 52 : 64, fontWeight: 800, letterSpacing: "-0.04em", color: c0, fontVariantNumeric: "tabular-nums", textShadow: `0 0 36px ${c0}` }}>{next.days <= 0 ? "Now" : count}</span>
        {next.days > 0 && <span style={{ fontSize: 20, fontWeight: 700, color: T.ink2 }}>{next.days === 1 ? "day" : "days"}</span>}
      </div>
      <div style={{ fontSize: narrow || mid ? 18 : 21, fontWeight: 800, letterSpacing: "-0.02em", opacity: ease(frame, 14, 34) }}>{next.stepLabel}</div>
      <div style={{ fontSize: 15, color: T.ink2, opacity: ease(frame, 20, 40), whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{next.emoji} {next.subject}</div>
      <div style={{ fontFamily: MONO, fontSize: 11, color: T.ink3, letterSpacing: "0.08em", opacity: ease(frame, 30, 50) }}>SHOPPING DAYS + TREND RADAR · EMAILED AHEAD</div>
    </div>
  );

  if (narrow) {
    const list = moments.slice(0, 4);
    const top = 300, rowH = 78, lineX = 40;
    return (
      <AbsoluteFill style={{ fontFamily: FONT, color: T.ink }}>
        <Backdrop frame={frame} W={W} H={H} dust={12} />
        {head}
        <div style={{ position: "absolute", left: lineX, top: top + 10, width: 2, height: (list.length - 1) * rowH * ease(frame, 20, 60), background: `linear-gradient(${T.accent}, ${T.accentInk})`, boxShadow: `0 0 10px ${T.accent}` }} />
        {list.map((m, i) => {
          const p = spring({ frame: frame - 24 - i * 8, fps, config: { damping: 15 } });
          const c = STEP_COLOR[m.step] ?? T.accentInk;
          return (
            <div key={m.key} style={{ position: "absolute", left: 28, top: top + i * rowH, width: W - 56, display: "flex", gap: 14, alignItems: "center", opacity: p, transform: `translateX(${(1 - p) * 20}px)` }}>
              <span style={{ width: 26, height: 26, borderRadius: 13, flex: "0 0 auto", background: T.bg, border: `2px solid ${c}`, boxShadow: `0 0 ${8 + Math.sin(frame / 9 + i) * 4}px ${c}` }} />
              <div style={{ ...glass, flex: 1, padding: "10px 12px", minWidth: 0 }}>
                <div style={{ fontFamily: MONO, fontSize: 11, color: c, letterSpacing: "0.06em", textTransform: "uppercase" }}>{when(m.days)} · {m.stepLabel}</div>
                <div style={{ fontSize: 15, fontWeight: 700, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{m.emoji} {m.subject}</div>
              </div>
            </div>
          );
        })}
      </AbsoluteFill>
    );
  }

  const list = moments.slice(0, mid ? 2 : 4);
  const x0 = mid ? 270 : 450, x1 = W - (mid ? 28 : 44), trackY = mid ? 330 : 262;
  const span = Math.max(28, (list[list.length - 1]?.days ?? 0) + 6);
  const nodeX = (d: number) => x0 + 10 + (Math.max(0, d) / span) * (x1 - x0 - 20);
  const gap = 12, cw = (x1 - x0 - gap * (list.length - 1)) / list.length, cardTop = mid ? 34 : 40, cardH = mid ? 190 : 140;
  const grow = ease(frame, 10, 60);
  const pulse = (frame % 120) / 120;
  return (
    <AbsoluteFill style={{ fontFamily: FONT, color: T.ink }}>
      <Backdrop frame={frame} W={W} H={H} dust={14} />
      {head}
      <svg width={W} height={H} style={{ position: "absolute", inset: 0 }}>
        <defs>
          <linearGradient id="pp-track" x1="0" x2="1"><stop offset="0" stopColor={T.accentInk} /><stop offset="1" stopColor={T.accent} stopOpacity="0.2" /></linearGradient>
          <filter id="pp-glow"><feGaussianBlur stdDeviation="4" result="b" /><feMerge><feMergeNode in="b" /><feMergeNode in="SourceGraphic" /></feMerge></filter>
        </defs>
        <line x1={x0} x2={x0 + (x1 - x0) * grow} y1={trackY} y2={trackY} stroke="url(#pp-track)" strokeWidth={3} filter="url(#pp-glow)" />
        <circle cx={x0 + (x1 - x0) * pulse} cy={trackY} r={3} fill={T.accentInk} opacity={grow * (1 - pulse)} />
        {Array.from({ length: Math.floor(span / 14) + 1 }, (_, k) => k * 14).map((d) => (
          <g key={d} opacity={ease(frame, 30, 50)}>
            <line x1={nodeX(d)} x2={nodeX(d)} y1={trackY - 5} y2={trackY + 5} stroke={T.line2} />
            <text x={nodeX(d)} y={trackY + 24} textAnchor="middle" fill={T.ink3} fontSize={11} fontFamily={MONO}>{d === 0 ? "TODAY" : `+${d / 7}W`}</text>
          </g>
        ))}
        {list.map((m, i) => {
          const p = ease(frame, 34 + i * 8, 54 + i * 8);
          const c = STEP_COLOR[m.step] ?? T.accentInk;
          const cx = x0 + i * (cw + gap) + cw / 2, nx = nodeX(m.days);
          return (
            <g key={m.key} opacity={p}>
              <path d={`M${cx},${cardTop + cardH} C${cx},${cardTop + cardH + 34} ${nx},${trackY - 40} ${nx},${trackY - 8}`} fill="none" stroke={c} strokeOpacity={0.55} strokeWidth={1.5} strokeDasharray="4 4" />
              <circle cx={nx} cy={trackY} r={6 + (m.days <= 7 ? Math.sin(frame / 6 + i) * 1.8 : 0)} fill={T.bg} stroke={c} strokeWidth={3} filter="url(#pp-glow)" />
            </g>
          );
        })}
      </svg>
      {list.map((m, i) => {
        const p = spring({ frame: frame - 20 - i * 8, fps, config: { damping: 15 } });
        const c = STEP_COLOR[m.step] ?? T.accentInk;
        const urgent = m.days <= 7 && (m.step === "order" || m.step === "ads" || m.step === "breakout");
        return (
          <div key={m.key} style={{ ...glass, position: "absolute", left: x0 + i * (cw + gap), top: cardTop, width: cw, height: cardH, padding: "14px 14px", display: "flex", flexDirection: "column", gap: 6,
            borderColor: urgent ? c : undefined, boxShadow: urgent ? `0 0 26px -6px ${c}, ${glass.boxShadow}` : glass.boxShadow, opacity: p, transform: `translateY(${(1 - p) * 18}px)` }}>
            <span style={{ alignSelf: "flex-start", fontFamily: MONO, fontSize: 11, fontWeight: 700, color: "#111015", background: c, borderRadius: 999, padding: "3px 9px", fontVariantNumeric: "tabular-nums" }}>{when(m.days)}</span>
            <div style={{ fontSize: 15.5, fontWeight: 800, lineHeight: 1.25, display: "-webkit-box", WebkitLineClamp: 2, WebkitBoxOrient: "vertical", overflow: "hidden" }}>{m.emoji} {m.subject}</div>
            <div style={{ fontFamily: MONO, fontSize: 11, color: c, letterSpacing: "0.05em", textTransform: "uppercase", marginTop: "auto" }}>{m.stepLabel}</div>
            <div style={{ fontFamily: MONO, fontSize: 10.5, color: T.ink3 }}>{m.radar ? "RADAR FORECAST" : "SHOPPING DAY"} · {m.date.slice(8)}.{m.date.slice(5, 7)}</div>
          </div>
        );
      })}
    </AbsoluteFill>
  );
}
