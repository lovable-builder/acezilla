"use client";
import { Player } from "@remotion/player";
import { useEffect, useState, type ComponentType } from "react";
import { useNarrow } from "@/components/motion/player";
import { PULSE_FRAMES } from "@/components/motion/pulse-scenes";

/**
 * One Overview pulse card: animates in when the page opens, then keeps breathing. Pauses while the tab is hidden.
 * Reduced motion shows the finished card, still.
 */
export function BrandCard<P extends Record<string, unknown>>({ component, inputProps, label, wide, narrow }: {
  component: ComponentType<P>; inputProps: P; label: string; wide: [number, number]; narrow: [number, number];
}) {
  const [mounted, setMounted] = useState(false);
  const [reduce, setReduce] = useState(false);
  const small = useNarrow();
  useEffect(() => { setMounted(true); setReduce(window.matchMedia("(prefers-reduced-motion: reduce)").matches); }, []);
  const [w, h] = small ? narrow : wide;
  if (!mounted) return <div className="mo-box sc-stage" style={{ aspectRatio: `${wide[0]} / ${wide[1]}` }} aria-hidden="true" />;
  return (
    <div className="mo-box sc-stage" role="img" aria-label={label}>
      <Player key={`${w}x${h}`} component={component as unknown as ComponentType<Record<string, unknown>>} inputProps={inputProps}
        durationInFrames={PULSE_FRAMES} initialFrame={reduce ? 120 : 0} fps={30} compositionWidth={w} compositionHeight={h}
        style={{ width: "100%", height: "auto", aspectRatio: `${w} / ${h}` }} autoPlay={!reduce} loop controls={false}
        clickToPlay={false} doubleClickToFullscreen={false} spaceKeyToPlayOrPause={false} acknowledgeRemotionLicense />
    </div>
  );
}
