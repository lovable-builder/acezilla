"use client";
import { Player, type PlayerRef } from "@remotion/player";
import { useEffect, useRef, useState } from "react";
import { useNarrow } from "@/components/motion/player";
import { StoryScene, STORY_FRAMES, STORY_NARROW, STORY_WIDE } from "@/components/landing/story-scene";

/**
 * The landing page's "see it work" story: a tall dark section whose Remotion film is pinned to the screen and scrubbed
 * by the scroll position (scroll down plays it, scroll up rewinds). Sample data. Reduced motion: no pinning, it plays on its own.
 */
export function ScrollStory() {
  const sec = useRef<HTMLElement>(null);
  const ref = useRef<PlayerRef>(null);
  const [mounted, setMounted] = useState(false);
  const [reduce, setReduce] = useState(false);
  const small = useNarrow(800);
  useEffect(() => { setMounted(true); setReduce(window.matchMedia("(prefers-reduced-motion: reduce)").matches); }, []);
  useEffect(() => {
    if (!mounted || reduce) return;
    let raf = 0, cur = 0, target = 0;
    // Eases toward the scroll position so the film glides instead of jumping between wheel ticks.
    const step = () => {
      cur += (target - cur) * 0.18;
      if (Math.abs(target - cur) < 0.5) cur = target;
      ref.current?.seekTo(Math.round(cur));
      if (cur !== target) raf = requestAnimationFrame(step); else raf = 0;
    };
    const on = () => {
      const el = sec.current;
      if (!el) return;
      const r = el.getBoundingClientRect();
      const p = Math.min(1, Math.max(0, -r.top / Math.max(1, r.height - window.innerHeight)));
      target = p * (STORY_FRAMES - 1);
      if (!raf) raf = requestAnimationFrame(step);
    };
    on();
    window.addEventListener("scroll", on, { passive: true });
    window.addEventListener("resize", on);
    return () => { cancelAnimationFrame(raf); window.removeEventListener("scroll", on); window.removeEventListener("resize", on); };
  }, [mounted, reduce, small]);
  const [w, h] = small ? STORY_NARROW : STORY_WIDE;
  return (
    <section ref={sec} id="see-it" className={`lp-story${reduce ? " lp-story-still" : ""}`} aria-label="What acezilla does: scan, what sells, forecast, radar, what buyers ask, your plan">
      <div className="lp-story-pin">
        <div className="lp-story-stage" style={{ aspectRatio: `${w} / ${h}` }}>
          {mounted && (
            <Player key={`${w}x${h}`} ref={ref} component={StoryScene} durationInFrames={STORY_FRAMES} fps={30} compositionWidth={w} compositionHeight={h}
              style={{ width: "100%", height: "100%" }} autoPlay={reduce} loop={reduce} controls={false}
              clickToPlay={false} doubleClickToFullscreen={false} spaceKeyToPlayOrPause={false} acknowledgeRemotionLicense />
          )}
        </div>
        <p className="lp-story-hint mono">{reduce ? "Sample data" : "Scroll to play · sample data"}</p>
      </div>
    </section>
  );
}
