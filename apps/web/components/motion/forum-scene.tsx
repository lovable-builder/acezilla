"use client";
import { AbsoluteFill, interpolate, Sequence, spring, useCurrentFrame, useVideoConfig } from "remotion";

/** Inputs for the forum presentation: how many threads, where, what they talk about and the questions people ask. */
export interface ForumSceneProps extends Record<string, unknown> {
  keyword: string;
  total: number;
  sites: { site: string; count: number }[];
  themes: { label: string; count: number; share: number; example: string | null }[];
  questions: { title: string; site: string }[];
}

export const FORUM_WIDE: [number, number] = [960, 340];
export const FORUM_NARROW: [number, number] = [420, 560];
/** Four parts of 3 seconds: count, topics, questions, takeaway. */
export const FORUM_FRAMES = 360;
const PART = 90;

const short = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);
const fade = (f: number) => interpolate(f, [0, 10, PART - 10, PART], [0, 1, 1, 0], { extrapolateLeft: "clamp", extrapolateRight: "clamp" });
const pctTxt = (x: number) => `${Math.round(x * 100)}%`;

function Title({ eyebrow, text, f }: { eyebrow: string; text: string; f: number }) {
  return (
    <div style={{ opacity: interpolate(f, [0, 12], [0, 1], { extrapolateRight: "clamp" }) }}>
      <div style={{ fontSize: 12.5, fontWeight: 700, letterSpacing: "0.08em", textTransform: "uppercase", color: "var(--accent)" }}>{eyebrow}</div>
      <div style={{ fontSize: 22, fontWeight: 800, letterSpacing: "-0.01em", color: "var(--ink)", marginTop: 2 }}>{text}</div>
    </div>
  );
}

function Count({ keyword, total, sites }: ForumSceneProps) {
  const f = useCurrentFrame();
  const { fps } = useVideoConfig();
  const roll = Math.round(interpolate(f, [8, 40], [0, total], { extrapolateLeft: "clamp", extrapolateRight: "clamp" }));
  const max = Math.max(1, ...sites.map((s) => s.count));
  return (
    <AbsoluteFill style={{ padding: 28, opacity: fade(f), gap: 14 }}>
      <Title eyebrow="What the forums say" text={`“${short(keyword, 40)}”`} f={f} />
      <div style={{ fontSize: 44, fontWeight: 800, fontVariantNumeric: "tabular-nums", color: "var(--ink)" }}>{roll} <span style={{ fontSize: 17, fontWeight: 600, color: "var(--ink2)" }}>threads found</span></div>
      <div style={{ display: "flex", flexDirection: "column", gap: 8, maxWidth: 520 }}>
        {sites.slice(0, 4).map((s, i) => {
          const k = spring({ frame: f - 20 - i * 5, fps, config: { damping: 15 } });
          return (
            <div key={s.site} style={{ display: "grid", gridTemplateColumns: "110px 1fr 36px", alignItems: "center", gap: 10, fontSize: 13.5, color: "var(--ink2)" }}>
              <span style={{ fontWeight: 600, color: "var(--ink)" }}>{short(s.site, 14)}</span>
              <span style={{ height: 10, borderRadius: 5, background: "var(--surface2)" }}><span style={{ display: "block", height: 10, borderRadius: 5, background: "var(--accent)", width: `${(s.count / max) * 100 * k}%` }} /></span>
              <span style={{ fontVariantNumeric: "tabular-nums", textAlign: "right" }}>{s.count}</span>
            </div>
          );
        })}
      </div>
    </AbsoluteFill>
  );
}

function Topics({ themes }: ForumSceneProps) {
  const f = useCurrentFrame();
  const { fps } = useVideoConfig();
  return (
    <AbsoluteFill style={{ padding: 28, opacity: fade(f), gap: 14 }}>
      <Title eyebrow="What they talk about" text="Topics, share of threads" f={f} />
      <div style={{ display: "flex", flexDirection: "column", gap: 9, maxWidth: 640 }}>
        {themes.slice(0, 5).map((t, i) => {
          const k = spring({ frame: f - 8 - i * 6, fps, config: { damping: 15 } });
          return (
            <div key={t.label} style={{ display: "grid", gridTemplateColumns: "minmax(120px, 190px) 1fr 44px", alignItems: "center", gap: 10, fontSize: 13.5, opacity: k }}>
              <span style={{ fontWeight: 600, color: "var(--ink)" }}>{t.label}</span>
              <span style={{ height: 12, borderRadius: 6, background: "var(--surface2)" }}><span style={{ display: "block", height: 12, borderRadius: 6, background: i === 0 ? "var(--accent)" : "var(--ink3)", width: `${t.share * 100 * k}%` }} /></span>
              <span style={{ fontVariantNumeric: "tabular-nums", textAlign: "right", color: "var(--ink2)" }}>{pctTxt(t.share)}</span>
            </div>
          );
        })}
        {!themes.length && <div style={{ color: "var(--ink2)", fontSize: 14 }}>No clear topic yet: the threads talk about different things.</div>}
      </div>
    </AbsoluteFill>
  );
}

function Questions({ questions }: ForumSceneProps) {
  const f = useCurrentFrame();
  const { fps, width } = useVideoConfig();
  const narrow = width < 600;
  return (
    <AbsoluteFill style={{ padding: 28, opacity: fade(f), gap: 14 }}>
      <Title eyebrow="What people ask" text="Top questions" f={f} />
      <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
        {questions.slice(0, 3).map((q, i) => {
          const k = spring({ frame: f - 8 - i * 12, fps, config: { damping: 14 } });
          return (
            <div key={q.title} style={{ transform: `translateX(${(1 - k) * 30}px)`, opacity: k, padding: "9px 14px", borderRadius: 10, border: "1px solid var(--line)", background: "var(--surface)", fontSize: 14.5, color: "var(--ink)", display: "flex", justifyContent: "space-between", gap: 12 }}>
              <span>“{short(q.title, narrow ? 70 : 90)}”</span>
              <span style={{ color: "var(--ink3)", fontSize: 12.5, flex: "none" }}>{q.site}</span>
            </div>
          );
        })}
      </div>
    </AbsoluteFill>
  );
}

function Takeaway({ themes, total }: ForumSceneProps) {
  const f = useCurrentFrame();
  const { fps } = useVideoConfig();
  const top = themes[0];
  const pop = spring({ frame: f, fps, config: { damping: 12 } });
  const advice: Record<string, string> = {
    "Problems and faults": "Answer reliability up front: warranty, tested parts, easy returns.",
    Noise: "Lead with how quiet it is, with a dB figure if you have one.",
    "Price, is it worth it": "Show the price next to what it saves or replaces.",
    "Which one to buy": "People are still choosing: a clear comparison wins them.",
    "Installation and wiring": "Show how easy the fitting is: a short how-to video sells.",
    "Quality and opinions": "Put reviews and photos from real buyers first.",
  };
  return (
    <AbsoluteFill style={{ padding: 28, alignItems: "flex-start", justifyContent: "center", gap: 10, opacity: interpolate(f, [0, 10], [0, 1], { extrapolateRight: "clamp" }) }}>
      <div style={{ fontSize: 12.5, fontWeight: 700, letterSpacing: "0.08em", textTransform: "uppercase", color: "var(--accent)" }}>Takeaway</div>
      {top ? (
        <>
          <div style={{ fontSize: 26, fontWeight: 800, color: "var(--ink)", transform: `scale(${0.9 + 0.1 * pop})`, transformOrigin: "left center" }}>
            <span style={{ fontVariantNumeric: "tabular-nums", color: "var(--accent)" }}>{pctTxt(top.share)}</span> of {total} threads: {top.label.toLowerCase()}
          </div>
          <div style={{ fontSize: 15.5, color: "var(--ink2)", maxWidth: 640 }}>{advice[top.label] ?? ""}</div>
        </>
      ) : <div style={{ fontSize: 20, fontWeight: 700, color: "var(--ink)" }}>Read the threads below for what buyers ask.</div>}
    </AbsoluteFill>
  );
}

/** The forum presentation: four short parts that play once and rest on the takeaway. */
export function ForumScene(p: ForumSceneProps) {
  return (
    <AbsoluteFill style={{ fontFamily: "inherit" }}>
      <Sequence durationInFrames={PART}><Count {...p} /></Sequence>
      <Sequence from={PART} durationInFrames={PART}><Topics {...p} /></Sequence>
      <Sequence from={PART * 2} durationInFrames={PART}><Questions {...p} /></Sequence>
      <Sequence from={PART * 3}><Takeaway {...p} /></Sequence>
    </AbsoluteFill>
  );
}
