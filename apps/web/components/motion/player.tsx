"use client";
import { Player, type PlayerRef } from "@remotion/player";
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

/**
 * A Remotion player that renders in the browser only, scales to its box, has no controls and inherits the page's colours.
 * Plays once (with a Replay button) unless loop is set; with reduced motion it shows the last frame straight away.
 */
export function MotionPlayer<P extends Record<string, unknown>>({ component, inputProps, frames, wide, narrow, loop = false, label }: {
  component: ComponentType<P>; inputProps: P; frames: number; wide: [number, number]; narrow: [number, number]; loop?: boolean; label: string;
}) {
  const [mounted, setMounted] = useState(false);
  const small = useNarrow();
  const reduce = useReducedMotion();
  const ref = useRef<PlayerRef>(null);
  useEffect(() => setMounted(true), []);
  const [w, h] = small ? narrow : wide;
  if (!mounted) return <div className="mo-box" style={{ aspectRatio: `${wide[0]} / ${wide[1]}` }} aria-hidden="true" />;
  return (
    <div className="mo-wrap">
      <div className="mo-box" role="img" aria-label={label}>
        <Player
          key={`${w}x${h}`}
          ref={ref}
          component={component as ComponentType<Record<string, unknown>>}
          inputProps={inputProps}
          durationInFrames={frames}
          fps={30}
          compositionWidth={w}
          compositionHeight={h}
          style={{ width: "100%", height: "auto", aspectRatio: `${w} / ${h}` }}
          autoPlay={!reduce}
          initialFrame={reduce ? frames - 1 : 0}
          loop={loop && !reduce}
          controls={false}
          clickToPlay={false}
          doubleClickToFullscreen={false}
          spaceKeyToPlayOrPause={false}
          acknowledgeRemotionLicense
        />
      </div>
      {!loop && !reduce && <button type="button" className="mo-replay" onClick={() => { ref.current?.seekTo(0); ref.current?.play(); }}>↻ Replay</button>}
    </div>
  );
}
