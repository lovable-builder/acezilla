"use client";
import { AbsoluteFill, Img, interpolate, spring, useCurrentFrame, useVideoConfig } from "remotion";
import mark from "@/components/brand/logo-mark.png";

/*
 * The landing page story, drawn in the brand's dark theme (README dark tokens: --bg #111015, --surface #18171D,
 * --surface2 #222128, --ink #F2F1F4, --ink2 #B6B3BE, --accent #8C70FF, --accent-ink #B7A6FF, --pos, platform hues).
 * The landing is always dark, so the dark token values are used directly, as landing.css does. Sample data only.
 */
const T = {
  bg: "#111015", surface: "#18171D", surface2: "#222128", ink: "#F2F1F4", ink2: "#B6B3BE", ink3: "#827F8B",
  line: "rgba(255,255,255,.08)", line2: "rgba(255,255,255,.16)", accent: "#8C70FF", accentInk: "#B7A6FF", accentSoft: "rgba(124,92,255,.17)",
  pos: "oklch(0.74 0.13 155)", tt: "oklch(0.64 0.12 190)", me: "oklch(0.58 0.15 262)", go: "oklch(0.70 0.14 70)",
};
const MONO = "var(--font-mono), ui-monospace, monospace";
export const CHAPTER = 150;
export const STORY_CHAPTERS = 6;
export const STORY_FRAMES = CHAPTER * STORY_CHAPTERS;
export const STORY_WIDE: [number, number] = [1280, 720];
export const STORY_NARROW: [number, number] = [600, 920];

const cl = { extrapolateLeft: "clamp", extrapolateRight: "clamp" } as const;
const ease = (f: number, a: number, b: number) => interpolate(f, [a, b], [0, 1], cl);
const rnd = (i: number) => { const x = Math.sin(i * 127.1 + 311.7) * 43758.5453; return x - Math.floor(x); };

/* ---------- always-on backdrop: drifting glow, perspective grid, dust ---------- */
function Backdrop({ frame, W, H }: { frame: number; W: number; H: number }) {
  const t = frame / 30;
  const o1 = { x: W * (0.25 + Math.sin(t * 0.21) * 0.08), y: H * (0.3 + Math.cos(t * 0.17) * 0.08) };
  const o2 = { x: W * (0.78 + Math.cos(t * 0.15) * 0.07), y: H * (0.65 + Math.sin(t * 0.19) * 0.07) };
  const shift = (frame * 1.2) % 60;
  return (
    <AbsoluteFill style={{ background: T.bg, overflow: "hidden" }}>
      <div style={{ position: "absolute", left: o1.x - 360, top: o1.y - 360, width: 720, height: 720, borderRadius: "50%", background: "radial-gradient(circle, rgba(140,112,255,.30), rgba(140,112,255,0) 65%)", filter: "blur(10px)" }} />
      <div style={{ position: "absolute", left: o2.x - 300, top: o2.y - 300, width: 600, height: 600, borderRadius: "50%", background: "radial-gradient(circle, rgba(183,166,255,.16), rgba(183,166,255,0) 65%)" }} />
      <div style={{ position: "absolute", left: "-25%", right: "-25%", bottom: -H * 0.05, height: H * 0.48, transform: "perspective(500px) rotateX(62deg)", transformOrigin: "bottom",
        backgroundImage: `linear-gradient(${T.line2} 1px, transparent 1px), linear-gradient(90deg, ${T.line2} 1px, transparent 1px)`, backgroundSize: "60px 60px", backgroundPosition: `0 ${shift}px`,
        maskImage: "linear-gradient(to top, rgba(0,0,0,.9), transparent)", WebkitMaskImage: "linear-gradient(to top, rgba(0,0,0,.9), transparent)" }} />
      {Array.from({ length: 34 }, (_, i) => {
        const x = rnd(i) * W, y = (rnd(i + 50) * H - frame * (0.2 + rnd(i + 9) * 0.5) + H * 4) % H;
        return <div key={i} style={{ position: "absolute", left: x, top: y, width: 2, height: 2, borderRadius: 1, background: T.accentInk, opacity: 0.15 + rnd(i + 3) * 0.45 }} />;
      })}
    </AbsoluteFill>
  );
}

/* ---------- chapter frame: eyebrow + headline, with a cinematic in/out (fade, lift, blur) ---------- */
function Chapter({ f, n, eyebrow, title, narrow, children }: { f: number; n: number; eyebrow: string; title: string; narrow: boolean; children: React.ReactNode }) {
  const inn = ease(f, 0, 22), out = ease(f, CHAPTER - 18, CHAPTER);
  const vis = inn * (1 - out);
  const words = title.split(" ");
  return (
    <AbsoluteFill style={{ opacity: vis, transform: `scale(${0.96 + inn * 0.04 + out * 0.04})`, filter: `blur(${(1 - inn) * 8 + out * 10}px)` }}>
      <div style={{ position: "absolute", left: narrow ? 32 : 72, top: narrow ? 40 : 56, right: narrow ? 32 : 72 }}>
        <div style={{ fontFamily: MONO, fontSize: narrow ? 14 : 15, letterSpacing: "0.14em", textTransform: "uppercase", color: T.accentInk }}>{String(n).padStart(2, "0")} / {eyebrow}</div>
        <div style={{ marginTop: 10, fontSize: narrow ? 40 : 52, fontWeight: 800, letterSpacing: "-0.035em", lineHeight: 1.04, color: T.ink, maxWidth: narrow ? undefined : 820 }}>
          {words.map((w, i) => { const k = ease(f, 4 + i * 3, 18 + i * 3); return <span key={i} style={{ display: "inline-block", marginRight: "0.25em", opacity: k, transform: `translateY(${(1 - k) * 22}px)` }}>{w}</span>; })}
        </div>
      </div>
      {children}
    </AbsoluteFill>
  );
}

const glass = { background: "linear-gradient(160deg, rgba(34,33,40,.92), rgba(24,23,29,.86))", border: `1px solid ${T.line2}`, borderRadius: 16, boxShadow: "0 30px 70px -30px rgba(0,0,0,.8), inset 0 1px 0 rgba(255,255,255,.06)" } as const;

/* ---------- 1. scan: type a keyword, every source lights up around it ---------- */
const SOURCES = [
  { n: "Allegro", c: T.go, v: 48 }, { n: "Amazon.pl", c: T.go, v: 31 }, { n: "AliExpress", c: T.go, v: 60 }, { n: "Ceneo", c: T.go, v: 22 },
  { n: "Meta ads", c: T.me, v: 18 }, { n: "TikTok ads", c: T.tt, v: 9 }, { n: "Google ads", c: T.go, v: 12 }, { n: "Bing ads", c: T.tt, v: 24 }, { n: "Forums", c: T.accentInk, v: 63 },
];
function Scan({ f, W, H, narrow, fps }: { f: number; W: number; H: number; narrow: boolean; fps: number }) {
  const kw = "wentylator sufitowy";
  const typed = kw.slice(0, Math.floor(interpolate(f, [14, 50], [0, kw.length], cl)));
  const C = { x: W / 2, y: narrow ? H * 0.56 : H * 0.6 };
  const R = narrow ? 215 : 300, ry = narrow ? 250 : 190;
  return (
    <>
      <svg width={W} height={H} style={{ position: "absolute", inset: 0 }}>
        <defs><linearGradient id="beam" x1="0" x2="1"><stop offset="0" stopColor={T.accent} stopOpacity="0.9" /><stop offset="1" stopColor={T.accentInk} stopOpacity="0.1" /></linearGradient></defs>
        {SOURCES.map((s, i) => {
          const a = (i / SOURCES.length) * Math.PI * 2 - Math.PI / 2;
          const k = spring({ frame: f - 52 - i * 4, fps, config: { damping: 15 } });
          const x = C.x + Math.cos(a) * R * k, y = C.y + Math.sin(a) * ry * k;
          const pulse = ((f - 60 - i * 4) % 40) / 40;
          return (
            <g key={s.n} opacity={k}>
              <line x1={C.x} y1={C.y} x2={x} y2={y} stroke="url(#beam)" strokeWidth={1.5} />
              {f > 60 + i * 4 && <circle cx={C.x + (x - C.x) * pulse} cy={C.y + (y - C.y) * pulse} r={3} fill={T.accentInk} />}
            </g>
          );
        })}
      </svg>
      {SOURCES.map((s, i) => {
        const a = (i / SOURCES.length) * Math.PI * 2 - Math.PI / 2;
        const k = spring({ frame: f - 52 - i * 4, fps, config: { damping: 15 } });
        const x = C.x + Math.cos(a) * R * k, y = C.y + Math.sin(a) * ry * k;
        const done = ease(f, 80 + i * 4, 96 + i * 4);
        return (
          <div key={s.n} style={{ position: "absolute", left: x, top: y, transform: `translate(-50%,-50%) scale(${0.6 + k * 0.4})`, opacity: k, ...glass, borderRadius: 999, padding: narrow ? "7px 12px" : "9px 16px", display: "flex", alignItems: "center", gap: 8, whiteSpace: "nowrap", borderColor: done > 0.5 ? s.c : T.line2 }}>
            <span style={{ width: 8, height: 8, borderRadius: 4, background: s.c, boxShadow: `0 0 12px ${s.c}` }} />
            <span style={{ fontSize: narrow ? 13 : 15, fontWeight: 700, color: T.ink }}>{s.n}</span>
            <span style={{ fontFamily: MONO, fontSize: narrow ? 12 : 13, color: T.ink2, fontVariantNumeric: "tabular-nums" }}>{done > 0 ? Math.round(s.v * done) : "·"}</span>
          </div>
        );
      })}
      <div style={{ position: "absolute", left: C.x, top: C.y, transform: "translate(-50%,-50%)", ...glass, borderRadius: 999, padding: narrow ? "14px 22px" : "18px 30px", display: "flex", alignItems: "center", gap: 12, borderColor: T.accent, boxShadow: `0 0 0 ${6 + Math.sin(f / 6) * 3}px rgba(140,112,255,.12), 0 0 60px rgba(140,112,255,.45)` }}>
        <svg width="20" height="20" viewBox="0 0 20 20"><circle cx="8.5" cy="8.5" r="6" stroke={T.accentInk} strokeWidth="2" fill="none" /><path d="M13 13l5 5" stroke={T.accentInk} strokeWidth="2" strokeLinecap="round" /></svg>
        <span style={{ fontSize: narrow ? 20 : 24, fontWeight: 700, color: T.ink, minWidth: narrow ? 210 : 250 }}>{typed}<span style={{ opacity: Math.floor(f / 8) % 2 ? 1 : 0, color: T.accent }}>|</span></span>
      </div>
    </>
  );
}

/* ---------- 2. what sells: product cards fan in, counters run ---------- */
const PRODUCTS = [
  { n: "Wentylator sufitowy LED 42\" z pilotem", p: "349 zł", u: 412, m: "Allegro" },
  { n: "Lampa wentylator 106 cm, ściemniacz", p: "529 zł", u: 268, m: "Allegro" },
  { n: "Ceiling fan with light, DC motor", p: "689 zł", u: 143, m: "Amazon.pl" },
];
function Sells({ f, W, H, narrow, fps }: { f: number; W: number; H: number; narrow: boolean; fps: number }) {
  const cw = narrow ? 300 : 330, ch = narrow ? 170 : 220;
  const base = narrow ? { x: W / 2, y: 330 } : { x: W * 0.36, y: H * 0.62 };
  return (
    <>
      {PRODUCTS.map((p, i) => {
        const k = spring({ frame: f - 18 - i * 9, fps, config: { damping: 14, mass: 0.9 } });
        const fan = narrow ? { x: 0, y: i * (ch * 0.62), r: 0 } : { x: (i - 1) * 250, y: Math.abs(i - 1) * 26, r: (i - 1) * 7 };
        const units = Math.round(p.u * ease(f, 30 + i * 9, 80 + i * 9));
        return (
          <div key={p.n} style={{ position: "absolute", left: base.x + fan.x * k - cw / 2, top: base.y + fan.y * k - (narrow ? 0 : ch / 2) + (1 - k) * 160, width: cw, height: ch,
            transform: `perspective(900px) rotateY(${(1 - k) * -40}deg) rotate(${fan.r * k}deg)`, opacity: k, ...glass, padding: narrow ? 16 : 22, display: "flex", flexDirection: "column", gap: narrow ? 8 : 12, zIndex: i === 1 ? 2 : 1 }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
              <span style={{ fontFamily: MONO, fontSize: 13, color: T.accentInk }}>#{i + 1} · {p.m}</span>
              <span style={{ fontSize: narrow ? 20 : 24, fontWeight: 800, color: T.ink, fontVariantNumeric: "tabular-nums" }}>{p.p}</span>
            </div>
            <div style={{ fontSize: narrow ? 15 : 17, fontWeight: 700, color: T.ink, lineHeight: 1.25 }}>{p.n}</div>
            <div style={{ marginTop: "auto" }}>
              <div style={{ fontSize: narrow ? 26 : 34, fontWeight: 800, color: T.ink, fontVariantNumeric: "tabular-nums", letterSpacing: "-0.02em" }}>{units}<span style={{ fontSize: 14, fontWeight: 600, color: T.ink2 }}> sold lately</span></div>
              <div style={{ marginTop: 8, height: 6, borderRadius: 3, background: T.surface2, overflow: "hidden" }}><div style={{ width: `${(units / 412) * 100}%`, height: "100%", background: `linear-gradient(90deg, ${T.accent}, ${T.accentInk})`, boxShadow: `0 0 14px ${T.accent}` }} /></div>
            </div>
          </div>
        );
      })}
      <div style={{ position: "absolute", ...(narrow ? { left: 32, right: 32, bottom: 40 } : { right: 72, top: H * 0.4, width: 280 }), display: "flex", flexDirection: narrow ? "row" : "column", gap: narrow ? 28 : 30 }}>
        {[{ v: `+${Math.round(23 * ease(f, 50, 90))}%`, k: "Google interest vs last year", c: T.pos }, { v: `${Math.round(54 * ease(f, 60, 100))}`, k: "ads running right now", c: T.ink }].map((s, i) => (
          <div key={s.k} style={{ opacity: ease(f, 46 + i * 8, 62 + i * 8) }}>
            <div style={{ fontSize: narrow ? 40 : 60, fontWeight: 800, letterSpacing: "-0.03em", color: s.c, fontVariantNumeric: "tabular-nums", textShadow: i === 0 ? "0 0 30px rgba(120,220,170,.35)" : undefined }}>{s.v}</div>
            <div style={{ fontFamily: MONO, fontSize: 13, color: T.ink2, textTransform: "uppercase", letterSpacing: "0.08em" }}>{s.k}</div>
          </div>
        ))}
      </div>
    </>
  );
}

/* ---------- 3. forecast: a neon line draws, the peak bursts, the dates land ---------- */
function Forecast({ f, W, H, narrow }: { f: number; W: number; H: number; narrow: boolean }) {
  const box = narrow ? { x: 32, y: 250, w: W - 64, h: 330 } : { x: 72, y: 230, w: W * 0.6, h: 380 };
  const N = 90, today = 60;
  const val = (i: number) => 0.28 + 0.5 * Math.max(0, Math.sin(((i % 52) - 10) / 52 * Math.PI * 2)) * (i >= today ? 1.25 : 1) + Math.sin(i * 1.7) * 0.025;
  const X = (i: number) => box.x + (i / (N - 1)) * box.w, Y = (v: number) => box.y + box.h - v * box.h * 0.95;
  const pts = Array.from({ length: N }, (_, i) => [X(i), Y(val(i))] as const);
  const d = (a: number, b: number) => pts.slice(a, b).map(([x, y], i) => `${i ? "L" : "M"}${x.toFixed(1)},${y.toFixed(1)}`).join("");
  const peak = pts.slice(today).reduce((b, p, i) => (p[1] < b.p[1] ? { p, i: i + today } : b), { p: pts[today]!, i: today });
  const hist = ease(f, 10, 55), fc = ease(f, 55, 95), burst = ease(f, 92, 120);
  const L = 2400;
  const chips = [{ k: "Starts rising", v: "22 Mar" }, { k: "Peak", v: "21 Jun · +86%" }, { k: "Order stock by", v: "8 Feb", hot: true }];
  return (
    <>
      <svg width={W} height={H} style={{ position: "absolute", inset: 0 }}>
        <defs>
          <linearGradient id="neon" x1="0" x2="1"><stop offset="0" stopColor={T.accentInk} /><stop offset="1" stopColor={T.accent} /></linearGradient>
          <linearGradient id="fill" x1="0" x2="0" y1="0" y2="1"><stop offset="0" stopColor={T.accent} stopOpacity="0.35" /><stop offset="1" stopColor={T.accent} stopOpacity="0" /></linearGradient>
          <filter id="glow"><feGaussianBlur stdDeviation="5" result="b" /><feMerge><feMergeNode in="b" /><feMergeNode in="SourceGraphic" /></feMerge></filter>
        </defs>
        {[0.25, 0.5, 0.75].map((g) => <line key={g} x1={box.x} x2={box.x + box.w} y1={box.y + box.h * g} y2={box.y + box.h * g} stroke={T.line} />)}
        <path d={`${d(0, today + 1)} L${X(today)},${box.y + box.h} L${box.x},${box.y + box.h} Z`} fill="url(#fill)" opacity={hist} />
        <path d={d(0, today + 1)} fill="none" stroke="url(#neon)" strokeWidth={3} filter="url(#glow)" strokeDasharray={L} strokeDashoffset={L * (1 - hist)} />
        <path d={d(today, N)} fill="none" stroke={T.accentInk} strokeWidth={3} strokeDasharray="8 8" opacity={fc} filter="url(#glow)" style={{ clipPath: `inset(0 ${(1 - fc) * 100}% 0 0)` }} />
        <line x1={X(today)} x2={X(today)} y1={box.y - 10} y2={box.y + box.h} stroke={T.line2} strokeDasharray="3 5" opacity={hist} />
        <text x={X(today) + 8} y={box.y + 4} fill={T.ink2} fontSize={13} fontFamily={MONO} opacity={hist}>TODAY</text>
        {burst > 0 && [0, 1, 2].map((r) => <circle key={r} cx={peak.p[0]} cy={peak.p[1]} r={8 + ((burst * 60 + r * 20) % 60)} fill="none" stroke={T.accent} opacity={Math.max(0, 1 - ((burst * 60 + r * 20) % 60) / 60)} />)}
        {burst > 0 && <circle cx={peak.p[0]} cy={peak.p[1]} r={7} fill={T.ink} stroke={T.accent} strokeWidth={3} />}
      </svg>
      <div style={{ position: "absolute", ...(narrow ? { left: 32, right: 32, top: box.y + box.h + 30 } : { left: box.x + box.w + 50, top: 250, width: W - box.x - box.w - 120 }), display: "flex", flexDirection: "column", gap: 12 }}>
        {chips.map((c, i) => {
          const k = ease(f, 98 + i * 9, 116 + i * 9);
          return (
            <div key={c.k} style={{ ...glass, opacity: k, transform: `translateX(${(1 - k) * 40}px)`, padding: narrow ? "10px 14px" : "14px 18px", display: "flex", justifyContent: "space-between", alignItems: "baseline", borderColor: c.hot ? T.accent : T.line2, boxShadow: c.hot ? "0 0 40px rgba(140,112,255,.35)" : glass.boxShadow }}>
              <span style={{ fontFamily: MONO, fontSize: 13, textTransform: "uppercase", letterSpacing: "0.08em", color: c.hot ? T.accentInk : T.ink2 }}>{c.k}</span>
              <span style={{ fontSize: narrow ? 18 : 22, fontWeight: 800, color: T.ink }}>{c.v}</span>
            </div>
          );
        })}
      </div>
    </>
  );
}

/* ---------- 4. radar: a sweep, blips flare, the finds race in ---------- */
const FINDS = [{ t: "klimatyzator przenośny", g: 140 }, { t: "wentylator sufitowy", g: 86 }, { t: "taśma led rgb gaming", g: 44 }, { t: "lampka nocna dla dzieci", g: 31 }];
function Radar({ f, W, H, narrow, fps }: { f: number; W: number; H: number; narrow: boolean; fps: number }) {
  const C = narrow ? { x: W / 2, y: 370, r: 150 } : { x: W * 0.3, y: H * 0.62, r: 200 };
  const ang = (f / CHAPTER) * Math.PI * 3.2;
  return (
    <>
      <div style={{ position: "absolute", left: C.x - C.r, top: C.y - C.r, width: C.r * 2, height: C.r * 2, borderRadius: "50%", border: `1px solid ${T.line2}`, overflow: "hidden",
        background: `radial-gradient(circle, rgba(140,112,255,.12), rgba(17,16,21,.2) 70%)` }}>
        {[0.33, 0.66].map((k) => <div key={k} style={{ position: "absolute", inset: `${(1 - k) * C.r}px`, borderRadius: "50%", border: `1px solid ${T.line}` }} />)}
        <div style={{ position: "absolute", inset: 0, borderRadius: "50%", background: `conic-gradient(from ${(ang * 180) / Math.PI}deg, rgba(140,112,255,.55), rgba(140,112,255,0) 70deg, transparent 360deg)` }} />
      </div>
      {FINDS.concat(FINDS.map((x) => ({ ...x, t: `${x.t} ` }))).map((b, i) => {
        const a = rnd(i + 7) * Math.PI * 2, dist = 0.3 + rnd(i + 21) * 0.6;
        const since = (((ang - a) % (Math.PI * 2)) + Math.PI * 2) % (Math.PI * 2);
        const glow = Math.max(0, 1 - since / 2);
        return <div key={i} style={{ position: "absolute", left: C.x + Math.cos(a) * C.r * dist - 5, top: C.y + Math.sin(a) * C.r * dist - 5, width: 10, height: 10, borderRadius: 5, background: T.accentInk, opacity: 0.3 + glow * 0.7, boxShadow: `0 0 ${6 + glow * 18}px ${T.accent}` }} />;
      })}
      <div style={{ position: "absolute", ...(narrow ? { left: 32, right: 32, top: C.y + C.r + 30 } : { left: W * 0.52, right: 72, top: 260 }), display: "flex", flexDirection: "column", gap: narrow ? 10 : 14 }}>
        {FINDS.map((r, i) => {
          const k = spring({ frame: f - 30 - i * 12, fps, config: { damping: 15 } });
          return (
            <div key={r.t} style={{ ...glass, opacity: k, transform: `translateY(${(1 - k) * 30}px)`, padding: narrow ? "10px 14px" : "14px 20px", display: "grid", gridTemplateColumns: "1fr auto", alignItems: "center", gap: 14 }}>
              <div>
                <div style={{ fontSize: narrow ? 15 : 18, fontWeight: 700, color: T.ink }}>{r.t}</div>
                <div style={{ marginTop: 6, height: 4, borderRadius: 2, background: T.surface2 }}><div style={{ width: `${(r.g / 140) * 100 * k}%`, height: "100%", borderRadius: 2, background: T.pos }} /></div>
              </div>
              <span style={{ fontSize: narrow ? 20 : 26, fontWeight: 800, color: T.pos, fontVariantNumeric: "tabular-nums" }}>+{Math.round(r.g * k)}%</span>
            </div>
          );
        })}
      </div>
    </>
  );
}

/* ---------- 5. buyers: questions float up as chat bubbles, topics fill ---------- */
const QUESTIONS = ["Który wentylator sufitowy jest najcichszy?", "Montaż na niskim suficie, da radę?", "Czy silnik DC jest wart dopłaty?", "Pilot przestał działać po roku", "Jaki rozmiar do sypialni 12 m²?", "Czy da się podłączyć do starej lampy?"];
const TOPICS = [{ t: "Noise", s: 30 }, { t: "Installation", s: 24 }, { t: "Remote & lights", s: 19 }, { t: "Price", s: 14 }];
function Buyers({ f, W, H, narrow }: { f: number; W: number; H: number; narrow: boolean }) {
  const colW = narrow ? W - 64 : W * 0.5;
  return (
    <>
      {QUESTIONS.map((q, i) => {
        const start = 8 + i * 14;
        const k = ease(f, start, start + 16);
        const rise = interpolate(f, [start, CHAPTER], [0, narrow ? 120 : 150], cl);
        const left = i % 2 === 0;
        const y = (narrow ? 250 : 260) + i * (narrow ? 52 : 62) - rise;
        return (
          <div key={q} style={{ position: "absolute", left: narrow ? 32 + (left ? 0 : 50) : 72 + (left ? 0 : 90), top: y, maxWidth: colW, opacity: k * interpolate(y, [180, 240], [0, 1], cl), transform: `scale(${0.85 + k * 0.15})`, transformOrigin: left ? "left" : "right",
            ...glass, borderRadius: left ? "18px 18px 18px 4px" : "18px 18px 4px 18px", padding: narrow ? "10px 14px" : "12px 18px", fontSize: narrow ? 15 : 18, fontWeight: 600, color: T.ink }}>{q}</div>
        );
      })}
      <div style={{ position: "absolute", ...(narrow ? { left: 32, right: 32, bottom: 44 } : { right: 72, top: 260, width: 360 }), ...glass, padding: narrow ? 16 : 24 }}>
        <div style={{ fontFamily: MONO, fontSize: 13, color: T.accentInk, textTransform: "uppercase", letterSpacing: "0.1em" }}>63 threads · what they talk about</div>
        {TOPICS.map((t, i) => {
          const k = ease(f, 30 + i * 10, 70 + i * 10);
          return (
            <div key={t.t} style={{ marginTop: 14 }}>
              <div style={{ display: "flex", justifyContent: "space-between", fontSize: narrow ? 14 : 16, color: T.ink, fontWeight: 600 }}><span>{t.t}</span><span style={{ fontVariantNumeric: "tabular-nums", color: T.ink2 }}>{Math.round(t.s * k)}%</span></div>
              <div style={{ marginTop: 6, height: 6, borderRadius: 3, background: T.surface2 }}><div style={{ width: `${(t.s / 30) * 100 * k}%`, height: "100%", borderRadius: 3, background: `linear-gradient(90deg, ${T.accent}, ${T.accentInk})` }} /></div>
            </div>
          );
        })}
      </div>
    </>
  );
}

/* ---------- 6. the plan: everything lands in one card, the mark pops ---------- */
function Plan({ f, W, H, narrow, fps }: { f: number; W: number; H: number; narrow: boolean; fps: number }) {
  const k = spring({ frame: f - 10, fps, config: { damping: 16 } });
  const logo = spring({ frame: f - 4, fps, config: { damping: 9 } });
  const cw = narrow ? W - 64 : 720;
  const split = [{ n: "Meta", s: 45, c: T.me }, { n: "Google", s: 35, c: T.go }, { n: "TikTok", s: 20, c: T.tt }];
  const lines = [{ k: "Order 300 units by", v: "8 Feb" }, { k: "Stock ready by", v: "22 Mar" }, { k: "Ads from", v: "29 Mar" }];
  return (
    <div style={{ position: "absolute", left: (W - cw) / 2, top: narrow ? 250 : 220, width: cw, opacity: k, transform: `translateY(${(1 - k) * 50}px) perspective(1000px) rotateX(${(1 - k) * 18}deg)`, ...glass, padding: narrow ? 22 : 32, borderColor: T.accent, boxShadow: "0 0 80px rgba(140,112,255,.35), 0 40px 80px -30px rgba(0,0,0,.8)" }}>
      <div style={{ display: "flex", alignItems: "center", gap: 14 }}>
        <Img src={mark.src} style={{ width: 52, height: 52, borderRadius: 12, transform: `scale(${logo}) rotate(${(1 - logo) * -30}deg)` }} />
        <div>
          <div style={{ fontFamily: MONO, fontSize: 13, color: T.accentInk, textTransform: "uppercase", letterSpacing: "0.1em" }}>Your plan · suggest-only</div>
          <div style={{ fontSize: narrow ? 22 : 28, fontWeight: 800, color: T.ink, letterSpacing: "-0.02em" }}>Ceiling fans, summer 2027</div>
        </div>
      </div>
      <div style={{ display: "grid", gridTemplateColumns: narrow ? "1fr" : "1fr 1fr 1fr", gap: 12, marginTop: 22 }}>
        {lines.map((l, i) => { const a = ease(f, 28 + i * 8, 44 + i * 8); return (
          <div key={l.k} style={{ opacity: a, background: T.surface2, borderRadius: 12, padding: "12px 14px", border: `1px solid ${T.line}` }}>
            <div style={{ fontSize: 13, color: T.ink2 }}>{l.k}</div><div style={{ fontSize: narrow ? 20 : 24, fontWeight: 800, color: T.ink }}>{l.v}</div>
          </div>); })}
      </div>
      <div style={{ marginTop: 22, fontFamily: MONO, fontSize: 13, color: T.ink2, textTransform: "uppercase", letterSpacing: "0.08em" }}>Budget split</div>
      <div style={{ marginTop: 8, display: "flex", height: 14, borderRadius: 7, overflow: "hidden", background: T.surface2 }}>
        {split.map((s, i) => <div key={s.n} style={{ width: `${s.s * ease(f, 56 + i * 8, 80 + i * 8)}%`, background: s.c }} />)}
      </div>
      <div style={{ marginTop: 10, display: "flex", gap: 18, flexWrap: "wrap" }}>
        {split.map((s, i) => <span key={s.n} style={{ opacity: ease(f, 64 + i * 8, 80 + i * 8), fontSize: 14, color: T.ink, fontWeight: 600 }}><span style={{ display: "inline-block", width: 9, height: 9, borderRadius: 3, background: s.c, marginRight: 6 }} />{s.n} {s.s}%</span>)}
      </div>
      <div style={{ marginTop: 20, fontSize: 14, color: T.ink2, opacity: ease(f, 90, 110) }}>Nothing changes in your ad accounts until you approve it.</div>
    </div>
  );
}

const TITLES = [
  { e: "Scan", t: "One keyword. Every marketplace." },
  { e: "Sell", t: "See what really sells." },
  { e: "Forecast", t: "Know the season before it starts." },
  { e: "Radar", t: "Spot what Poland is starting to want." },
  { e: "Buyers", t: "Hear what buyers actually ask." },
  { e: "Plan", t: "Get the next move, ready to approve." },
];

/** The whole story: six chapters of CHAPTER frames on one moving backdrop. Scrubbed by the scroll position. */
export function StoryScene() {
  const frame = useCurrentFrame();
  const { fps, width: W, height: H } = useVideoConfig();
  const narrow = W < 800;
  const i = Math.min(STORY_CHAPTERS - 1, Math.floor(frame / CHAPTER));
  const f = frame - i * CHAPTER;
  const p = { f, W, H, narrow, fps };
  const body = [<Scan key="s" {...p} />, <Sells key="b" {...p} />, <Forecast key="f" {...p} />, <Radar key="r" {...p} />, <Buyers key="q" {...p} />, <Plan key="p" {...p} />][i];
  const title = TITLES[i]!;
  return (
    <AbsoluteFill style={{ fontFamily: "var(--font-ui), 'Plus Jakarta Sans', sans-serif", color: T.ink }}>
      <Backdrop frame={frame} W={W} H={H} />
      <Chapter f={i === STORY_CHAPTERS - 1 ? Math.min(f, CHAPTER - 19) : f} n={i + 1} eyebrow={title.e} title={title.t} narrow={narrow}>{body}</Chapter>
      <div style={{ position: "absolute", left: narrow ? 32 : 72, right: narrow ? 32 : 72, bottom: narrow ? 16 : 26, display: "flex", gap: 6 }}>
        {TITLES.map((t, k) => <div key={t.e} style={{ flex: 1, height: 3, borderRadius: 2, background: T.line2, overflow: "hidden" }}><div style={{ width: `${k < i ? 100 : k === i ? (f / CHAPTER) * 100 : 0}%`, height: "100%", background: T.accent }} /></div>)}
      </div>
    </AbsoluteFill>
  );
}
