"use client";
import { Player, type PlayerRef } from "@remotion/player";
import { useEffect, useRef, useState } from "react";
import { AbsoluteFill, Sequence } from "remotion";
import { useNarrow } from "@/components/motion/player";
import { ScanDoneScene, ScanningScene, type ScanSceneProps } from "@/components/motion/scan-scene";
import { MarketCarouselScene, SLIDE } from "@/components/motion/overview-scenes";
import { ForecastScene, FORECAST_FRAMES } from "@/components/motion/forecast-scene";
import { RadarDoneScene } from "@/components/motion/radar-scene";
import { ForumScene, FORUM_FRAMES } from "@/components/motion/forum-scene";
import type { ForecastClip } from "@/lib/forecast-clip";

/* ---------- sample data (clearly labelled on the page), so the story plays without anyone's account ---------- */
const KW = "wentylator sufitowy z oświetleniem";
const SITES = ["Allegro", "Amazon.pl", "AliExpress", "Ceneo", "Meta ads", "TikTok ads", "Google search ads", "Bing ads", "Forums"];
const scanning: ScanSceneProps = { keyword: KW, sites: SITES.map((label, i) => ({ label, status: i < 3 ? "done" : i === 3 ? "claimed" : "pending", read: i < 3 ? 40 + i * 7 : null })) };
const scanned: ScanSceneProps = { keyword: KW, sites: SITES.map((label, i) => ({ label, status: "done", read: [48, 31, 60, 22, 18, 9, 12, 24, 14][i] ?? 10 })) };
const season = (w: number) => 34 + 30 * Math.max(0, Math.sin(((w % 52) - 8) / 52 * Math.PI * 2)) + (w / 78) * 8;
const weeks = Array.from({ length: 52 }, (_, i) => new Date(Date.UTC(2027, 0, 4 + i * 7)).toISOString().slice(0, 10));
const p50 = weeks.map((_, i) => Math.round(season(78 + i) * 1.12));
const forecast: ForecastClip = {
  title: KW, history: Array.from({ length: 78 }, (_, i) => Math.round(season(i) + ((i * 37) % 7) - 3)), historyFrom: "2025-07-07",
  weeks, p50, p10: p50.map((v) => Math.round(v * 0.78)), p90: p50.map((v) => Math.round(v * 1.24)), now: 36,
  peakWeek: weeks[24] ?? null, riseWeek: weeks[12] ?? null, liftPct: 86, orderBy: "2027-02-08", stockBy: "2027-03-22", adsFrom: "2027-03-29",
  confidence: "medium", drivers: ["summer heat", "yearly season"],
};
const market = { currency: "PLN", slides: [{ keyword: KW, ads: 54, growthPct: 23, interest: forecast.history.slice(-52), sellers: [
  { name: "Wentylator sufitowy LED 42\" z pilotem, 3 barwy", market: "allegro", price: 349, units: 412, recent: true, image: null },
  { name: "Lampa wentylator sufitowy 106 cm, ściemniacz", market: "allegro", price: 529, units: 268, recent: true, image: null },
  { name: "Ceiling fan with light, DC motor, 6 speeds", market: "amazon", price: 689, units: 143, recent: false, image: null },
] }] };
const radar = { mode: "run" as const, found: 37, forecasted: 12, top: [
  { term: "wentylator sufitowy", liftPct: 86, peakWeek: "2027-06-21", orderBy: "2027-02-08" },
  { term: "klimatyzator przenośny", liftPct: 140, peakWeek: "2027-07-12", orderBy: "2027-03-01" },
  { term: "taśma led rgb gaming", liftPct: 44, peakWeek: "2027-11-29", orderBy: "2027-08-16" },
  { term: "lampka nocna dla dzieci", liftPct: 31, peakWeek: "2027-12-13", orderBy: "2027-09-06" },
] };
const forum = { keyword: KW, total: 63, sites: [{ site: "elektroda.pl", count: 28 }, { site: "reddit.com", count: 17 }, { site: "wykop.pl", count: 11 }, { site: "forum.muratordom.pl", count: 7 }],
  themes: [{ label: "Noise", count: 19, share: 0.3, example: "Czy wentylator sufitowy szumi w nocy?" }, { label: "Installation", count: 15, share: 0.24, example: "Montaż na niskim suficie" }, { label: "Remote and lights", count: 12, share: 0.19, example: "Pilot przestał działać" }, { label: "Price", count: 9, share: 0.14, example: null }],
  questions: [{ title: "Który wentylator sufitowy jest najcichszy?", site: "elektroda.pl" }, { title: "Wentylator z lampą do sypialni 12 m², jaki rozmiar?", site: "reddit.com" }, { title: "Czy DC jest wart dopłaty?", site: "wykop.pl" }] };

/* ---------- chapters: [from, frames, caption] ---------- */
const CH = [
  { from: 0, len: 120, t: "Scans the market for you", d: "Type a keyword. acezilla reads Allegro, Amazon, AliExpress, Ceneo, Meta, TikTok, Google and Bing ads and the forums, in your own browser." },
  { from: 120, len: 90, t: "…every site at once", d: "Each site is ticked off with what it read, so you see the whole market in one place." },
  { from: 210, len: SLIDE, t: "Shows what really sells", d: "Best sellers with prices and units sold, Google interest against last year, and how many ads are running." },
  { from: 360, len: FORECAST_FRAMES, t: "Forecasts the season", d: "Five years of Google demand, weather and holidays turned into a 12-month forecast, with the date to order stock." },
  { from: 570, len: 150, t: "Spots what is taking off", d: "The trend radar finds products Poland is suddenly searching for, before the marketplaces fill up." },
  { from: 720, len: FORUM_FRAMES, t: "Hears what buyers say", d: "Forum threads grouped into topics and the questions people ask, so your ads answer them." },
] as const;
const TOTAL = CH[CH.length - 1]!.from + CH[CH.length - 1]!.len;

function Story() {
  return (
    <AbsoluteFill style={{ background: "var(--surface)" }}>
      <Sequence from={0} durationInFrames={120}><ScanningScene {...scanning} /></Sequence>
      <Sequence from={120} durationInFrames={90}><ScanDoneScene {...scanned} /></Sequence>
      <Sequence from={210} durationInFrames={SLIDE}><MarketCarouselScene {...market} /></Sequence>
      <Sequence from={360} durationInFrames={FORECAST_FRAMES}><ForecastScene {...forecast} /></Sequence>
      <Sequence from={570} durationInFrames={150}><RadarDoneScene {...radar} /></Sequence>
      <Sequence from={720} durationInFrames={FORUM_FRAMES}><ForumScene {...forum} /></Sequence>
    </AbsoluteFill>
  );
}

/**
 * The landing page's "what it does" story: a tall section whose Remotion clip is pinned to the screen and driven by the
 * scroll position, so scrolling plays it forwards and backwards. Built only from the app's own scenes, with sample data.
 * Reduced motion: no pinning, just the chapters as text and the clip playing on its own.
 */
export function ScrollStory() {
  const sec = useRef<HTMLElement>(null);
  const ref = useRef<PlayerRef>(null);
  const [mounted, setMounted] = useState(false);
  const [reduce, setReduce] = useState(false);
  const [ch, setCh] = useState(0);
  const small = useNarrow(900);
  useEffect(() => { setMounted(true); setReduce(window.matchMedia("(prefers-reduced-motion: reduce)").matches); }, []);
  useEffect(() => {
    if (!mounted || reduce) return;
    let raf = 0;
    const on = () => {
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(() => {
        const el = sec.current;
        if (!el) return;
        const r = el.getBoundingClientRect();
        const p = Math.min(1, Math.max(0, -r.top / Math.max(1, r.height - window.innerHeight)));
        const f = Math.round(p * (TOTAL - 1));
        ref.current?.seekTo(f);
        setCh(CH.reduce((k, c, i) => (f >= c.from ? i : k), 0));
      });
    };
    on();
    window.addEventListener("scroll", on, { passive: true });
    window.addEventListener("resize", on);
    return () => { cancelAnimationFrame(raf); window.removeEventListener("scroll", on); window.removeEventListener("resize", on); };
  }, [mounted, reduce, small]);
  const [w, h] = small ? [420, 600] : [960, 360];
  return (
    <section ref={sec} id="see-it" className={`lp-story${reduce ? " lp-story-still" : ""}`} aria-label="What acezilla does, step by step">
      <div className="lp-story-pin">
        <div className="lp-wrap lp-story-grid">
          <div className="lp-story-copy">
            <p className="lp-kicker mono">See it work · scroll</p>
            <ol>
              {CH.map((c, i) => (
                <li key={c.t} className={i === ch ? "on" : i < ch ? "past" : ""}>
                  <h3>{c.t}</h3>
                  <p>{c.d}</p>
                </li>
              ))}
            </ol>
          </div>
          <div className="lp-story-stage">
            {mounted
              ? <Player key={`${w}x${h}`} ref={ref} component={Story} durationInFrames={TOTAL} fps={30} compositionWidth={w} compositionHeight={h}
                  style={{ width: "100%", height: "auto", aspectRatio: `${w} / ${h}` }} autoPlay={reduce} loop={reduce} controls={false}
                  clickToPlay={false} doubleClickToFullscreen={false} spaceKeyToPlayOrPause={false} acknowledgeRemotionLicense />
              : <div style={{ aspectRatio: `${w} / ${h}` }} />}
            <div className="lp-story-bar" aria-hidden="true"><i style={{ width: `${((ch + 1) / CH.length) * 100}%` }} /></div>
            <p className="lp-caption">Sample data. The real thing uses your keywords and your market.</p>
          </div>
        </div>
      </div>
    </section>
  );
}
