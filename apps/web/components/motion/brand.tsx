"use client";
import { AbsoluteFill, interpolate } from "remotion";

/*
 * The brand stage shared by the landing film and the Overview carousels: the brand's dark theme (README dark tokens: --bg #111015, --surface #18171D,
 * --surface2 #222128, --ink #F2F1F4, --ink2 #B6B3BE, --accent #8C70FF, --accent-ink #B7A6FF, --pos, platform hues).
 * The landing is always dark, so the dark token values are used directly, as landing.css does. Sample data only.
 */
// Each token reads a --st-* variable with the dark value as fallback: the landing film (always dark) and the dark theme use the fallbacks;
// the app's light theme sets the variables on .sc-stage to a frosted "liquid glass" look (globals.css, "Brand stage in light mode").
const v = (name: string, dark: string) => `var(--st-${name}, ${dark})`;
export const T = {
  bg: v("bg", "#111015"), surface: v("surface", "#18171D"), surface2: v("surface2", "#222128"), ink: v("ink", "#F2F1F4"), ink2: v("ink2", "#B6B3BE"), ink3: v("ink3", "#827F8B"),
  line: v("line", "rgba(255,255,255,.08)"), line2: v("line2", "rgba(255,255,255,.16)"), accent: v("accent", "#8C70FF"), accentInk: v("accent-ink", "#B7A6FF"), accentSoft: v("accent-soft", "rgba(124,92,255,.17)"),
  pos: v("pos", "oklch(0.74 0.13 155)"), tt: "oklch(0.64 0.12 190)", me: "oklch(0.58 0.15 262)", go: "oklch(0.70 0.14 70)",
};
export const MONO = "var(--font-mono), ui-monospace, monospace";

export const cl = { extrapolateLeft: "clamp", extrapolateRight: "clamp" } as const;
export const ease = (f: number, a: number, b: number) => interpolate(f, [a, b], [0, 1], cl);
export const rnd = (i: number) => { const x = Math.sin(i * 127.1 + 311.7) * 43758.5453; return x - Math.floor(x); };

/* ---------- always-on backdrop: drifting glow, perspective grid, dust ---------- */
export function Backdrop({ frame, W, H, dust = 34 }: { frame: number; W: number; H: number; dust?: number }) {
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
      {Array.from({ length: dust }, (_, i) => {
        const x = rnd(i) * W, y = (rnd(i + 50) * H - frame * (0.2 + rnd(i + 9) * 0.5) + H * 4) % H;
        return <div key={i} style={{ position: "absolute", left: x, top: y, width: 2, height: 2, borderRadius: 1, background: T.accentInk, opacity: 0.15 + rnd(i + 3) * 0.45 }} />;
      })}
    </AbsoluteFill>
  );
}

export const glass = {
  background: "var(--st-glass, linear-gradient(160deg, rgba(34,33,40,.92), rgba(24,23,29,.86)))", border: "var(--st-glass-border, 1px solid rgba(255,255,255,.16))", borderRadius: 16,
  boxShadow: "var(--st-glass-shadow, 0 30px 70px -30px rgba(0,0,0,.8), inset 0 1px 0 rgba(255,255,255,.06))",
  backdropFilter: "var(--st-blur, none)", WebkitBackdropFilter: "var(--st-blur, none)",
} as const;
