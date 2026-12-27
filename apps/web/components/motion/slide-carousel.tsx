"use client";
import Link from "next/link";
import { Player, type PlayerRef } from "@remotion/player";
import { useEffect, useRef, useState, type ComponentType } from "react";
import { useNarrow } from "@/components/motion/player";
import { SLIDE } from "@/components/motion/overview-scenes";

/**
 * A looping Remotion carousel with real controls: ‹ › to step, it pauses while the pointer or focus is on it,
 * and "Open" goes to the page of the slide on screen. Reduced motion shows the first slide still, stepping by hand.
 */
export function SlideCarousel<P extends Record<string, unknown>>({ component, inputProps, count, links, label, wide, narrow }: {
  component: ComponentType<P>; inputProps: P; count: number; links: (string | null)[]; label: string; wide: [number, number]; narrow: [number, number];
}) {
  const ref = useRef<PlayerRef>(null);
  const [mounted, setMounted] = useState(false);
  const [i, setI] = useState(0);
  const [reduce, setReduce] = useState(false);
  const small = useNarrow();
  useEffect(() => { setMounted(true); setReduce(window.matchMedia("(prefers-reduced-motion: reduce)").matches); }, []);
  useEffect(() => {
    const p = ref.current;
    if (!p) return;
    const on = (e: { detail: { frame: number } }) => setI(Math.min(count - 1, Math.floor(e.detail.frame / SLIDE)));
    p.addEventListener("frameupdate", on);
    return () => p.removeEventListener("frameupdate", on);
  }, [mounted, small, count]);
  const go = (n: number) => { const k = (n + count) % count; setI(k); ref.current?.seekTo(k * SLIDE + (reduce ? 80 : 1)); };
  const hold = (on: boolean) => { if (reduce) return; const p = ref.current; if (!p) return; if (on) p.pause(); else p.play(); };
  const [w, h] = small ? narrow : wide;
  const link = links[i];
  if (!mounted) return <div className="mo-box" style={{ aspectRatio: `${wide[0]} / ${wide[1]}` }} aria-hidden="true" />;
  return (
    <div className="sc-wrap" onMouseEnter={() => hold(true)} onMouseLeave={() => hold(false)} onFocus={() => hold(true)} onBlur={() => hold(false)}>
      <div className="mo-box sc-stage" role="img" aria-label={label}>
        <Player
          key={`${w}x${h}`}
          ref={ref}
          component={component as unknown as ComponentType<Record<string, unknown>>}
          inputProps={inputProps}
          durationInFrames={Math.max(1, count) * SLIDE}
          initialFrame={reduce ? 80 : 0}
          fps={30}
          compositionWidth={w}
          compositionHeight={h}
          style={{ width: "100%", height: "auto", aspectRatio: `${w} / ${h}` }}
          autoPlay={!reduce}
          loop
          controls={false}
          clickToPlay={false}
          doubleClickToFullscreen={false}
          spaceKeyToPlayOrPause={false}
          acknowledgeRemotionLicense
        />
      </div>
      {count > 1 && (
        <div className="sc-bar">
          <button type="button" className="btn btn-sm btn-ghost" aria-label="Previous" onClick={() => go(i - 1)}>‹</button>
          <span className="muted tabnum">{i + 1} / {count}</span>
          <button type="button" className="btn btn-sm btn-ghost" aria-label="Next" onClick={() => go(i + 1)}>›</button>
          {link && <Link className="link sc-open" href={link}>Open →</Link>}
        </div>
      )}
      {count <= 1 && link && <div className="sc-bar"><Link className="link sc-open" href={link}>Open →</Link></div>}
    </div>
  );
}
