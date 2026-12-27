"use client";
import { SlideCarousel } from "@/components/motion/slide-carousel";
import { MarketCarouselScene, OVERVIEW_NARROW, OVERVIEW_WIDE, RadarCarouselScene, type MarketSlide, type RadarSlide } from "@/components/motion/overview-scenes";

/** Overview: best sellers, one searched keyword per slide. */
export function MarketCarousel({ slides, currency }: { slides: MarketSlide[]; currency: string }) {
  return (
    <SlideCarousel component={MarketCarouselScene} inputProps={{ slides, currency }} count={slides.length}
      links={slides.map((s) => `/trends/explore?q=${encodeURIComponent(s.keyword)}`)}
      label={`Best sellers for ${slides.length} keywords you searched: ${slides.map((s) => s.keyword).join(", ")}.`}
      wide={OVERVIEW_WIDE} narrow={OVERVIEW_NARROW} />
  );
}

/** Overview: the radar's newest finds, then every niche's trend score. */
export function RadarCarousel({ slides, links }: { slides: RadarSlide[]; links: (string | null)[] }) {
  const finds = slides.filter((s) => s.kind === "find").map((s) => (s.kind === "find" ? s.term : ""));
  return (
    <SlideCarousel component={RadarCarouselScene} inputProps={{ slides }} count={slides.length} links={links}
      label={finds.length ? `Trend radar finds: ${finds.join(", ")}, then your niche scores.` : "Your niche trend scores this week."}
      wide={OVERVIEW_WIDE} narrow={OVERVIEW_NARROW} />
  );
}
