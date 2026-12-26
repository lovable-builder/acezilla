"use client";
import { Player, Thumbnail, type PlayerRef } from "@remotion/player";
import { useEffect, useRef, useState, type ComponentType } from "react";

/** True on phones (below 640 px), so scenes can switch to a tall layout that stays readable. */
export function useNarrow(bp = 640) {
  const [n, setN] = useState(false);
  useEffect(() => {
    const m = window.matchMedia(`(max-width: ${bp}px)`);
    const f = () => setN(m.matches);
    f();
    m.addEventListener("change", f);
    return () => m.removeEventListener("change", f);
  }, [bp]);
  return n;
}

function useReducedMotion() {
  const [r, setR] = useState(false);
  useEffect(() => { setR(window.matchMedia("(prefers-reduced-motion: reduce)").matches); }, []);
  return r;
}

type Comp = ComponentType<Record<string, unknown>>;
const fallback = () => <div style={{ display: "grid", placeItems: "center", height: "100%", color: "var(--ink2)", fontSize: 14 }}>The animation could not play.</div>;

/**
 * One stage: plays the clip, and when a one-off clip ends it is replaced by a still of its last frame (nothing left
 * running, so nothing can fail after the end). Replay starts it again.
 */
function Stage({ component, inputProps, frames, size, loop, reduce }: { component: Comp; inputProps: Record<string, unknown>; frames: number; size: [number, number]; loop: boolean; reduce: boolean }) {
  const [ended, setEnded] = useState(reduce && !loop);
  const ref = useRef<PlayerRef>(null);
  const [w, h] = size;
  useEffect(() => {
    const p = ref.current;
    if (!p || loop) return;
    const on = () => setEnded(true);
    p.addEventListener("ended", on);
    return () => p.removeEventListener("ended", on);
  }, [ended, loop]);
  const style = { width: "100%", height: "auto", aspectRatio: `${w} / ${h}` } as const;
  if (ended) return (
    <div className="mo-wrap">
      <Thumbnail component={component} inputProps={inputProps} durationInFrames={frames} frameToDisplay={frames - 1} fps={30} compositionWidth={w} compositionHeight={h} style={style} errorFallback={fallback} />
      {!reduce && <button type="button" className="mo-replay" onClick={() => setEnded(false)}>↻ Replay</button>}
    </div>
  );
  return (
    <Player
      ref={ref}
      component={component}
      inputProps={inputProps}
      durationInFrames={frames}
      fps={30}
      compositionWidth={w}
      compositionHeight={h}
      style={style}
      autoPlay={!reduce}
      loop={loop && !reduce}
      controls={false}
      clickToPlay={false}
      doubleClickToFullscreen={false}
      spaceKeyToPlayOrPause={false}
      acknowledgeRemotionLicense
      errorFallback={fallback}
    />
  );
}

/**
 * A Remotion animation that renders in the browser only, scales to its box and inherits the page's colours.
 * Plays once and rests on its last frame, unless loop is set. With dock, a copy pins to the bottom corner of the screen
 * while the box itself is scrolled out of view, so it is seen wherever you are on the page.
 */
export function MotionPlayer<P extends Record<string, unknown>>({ component, inputProps, frames, wide, narrow, loop = false, label, dock = false }: {
  component: ComponentType<P>; inputProps: P; frames: number; wide: [number, number]; narrow: [number, number]; loop?: boolean; label: string; dock?: boolean;
}) {
  const [mounted, setMounted] = useState(false);
  const [away, setAway] = useState(false);
  const [dismissed, setDismissed] = useState(false);
  const small = useNarrow();
  const reduce = useReducedMotion();
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => setMounted(true), []);
  useEffect(() => {
    const el = box.current;
    if (!dock || !el) return;
    const io = new IntersectionObserver(([e]) => setAway(!!e && e.intersectionRatio < 0.35), { threshold: [0, 0.35, 1] });
    io.observe(el);
    return () => io.disconnect();
  }, [dock, mounted]);
  const size = small ? narrow : wide;
  const comp = component as unknown as Comp;
  if (!mounted) return <div className="mo-box" style={{ aspectRatio: `${wide[0]} / ${wide[1]}` }} aria-hidden="true" />;
  return (
    <>
      <div ref={box} className="mo-box" role="img" aria-label={label}>
        <Stage key={`${size[0]}x${size[1]}-${frames}-${component.name}`} component={comp} inputProps={inputProps} frames={frames} size={size} loop={loop} reduce={reduce} />
      </div>
      {dock && away && !dismissed && (
        <div className="mo-dock" role="img" aria-label={label}>
          <button type="button" className="mo-dock-x" aria-label="Close" onClick={() => setDismissed(true)}>×</button>
          <Stage key={`dock-${frames}-${component.name}`} component={comp} inputProps={inputProps} frames={frames} size={narrow} loop={loop} reduce={reduce} />
        </div>
      )}
    </>
  );
}
