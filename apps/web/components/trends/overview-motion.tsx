"use client";
import { SlideCarousel } from "@/components/motion/slide-carousel";
import { BrandCard } from "@/components/motion/brand-card";
import { PULSE_HALF, PULSE_NARROW, RevenueScene, SeoScene, WeatherScene, type RevenueProps, type SeoProps, type WeatherProps } from "@/components/motion/pulse-scenes";
import { MarketCarouselScene, OVERVIEW_HALF, OVERVIEW_NARROW, PREP_HALF, PrepCarouselScene, RadarCarouselScene, type MarketSlide, type PrepSlide, type RadarSlide } from "@/components/motion/overview-scenes";

/** Overview: best sellers, one searched keyword per slide. */
export function MarketCarousel({ slides, currency }: { slides: MarketSlide[]; currency: string }) {
  return (
    <SlideCarousel component={MarketCarouselScene} inputProps={{ slides, currency }} count={slides.length}
      links={slides.map((s) => `/trends/explore?q=${encodeURIComponent(s.keyword)}`)}
      label={`Best sellers for ${slides.length} keywords you searched: ${slides.map((s) => s.keyword).join(", ")}.`}
      wide={OVERVIEW_HALF} narrow={OVERVIEW_NARROW} />
  );
}

/** Overview: the radar's newest finds, then every niche's trend score. */
export function RadarCarousel({ slides, links }: { slides: RadarSlide[]; links: (string | null)[] }) {
  const finds = slides.filter((s) => s.kind === "find").map((s) => (s.kind === "find" ? s.term : ""));
  return (
    <SlideCarousel component={RadarCarouselScene} inputProps={{ slides }} count={slides.length} links={links}
      label={finds.length ? `Trend radar finds: ${finds.join(", ")}, then your niche scores.` : "Your niche trend scores this week."}
      wide={OVERVIEW_HALF} narrow={OVERVIEW_NARROW} />
  );
}

/** Overview: revenue, orders and average order with the last 30 days as a glowing skyline. */
export function RevenuePulse(p: RevenueProps) {
  return <BrandCard component={RevenueScene} inputProps={p} wide={PULSE_HALF} narrow={PULSE_NARROW}
    label={`Revenue in the last 30 days: ${Math.round(p.revenue)} ${p.currency}${p.revPct !== null ? `, ${p.revPct >= 0 ? "up" : "down"} ${Math.abs(p.revPct)}%` : ""}; ${p.orders} orders.`} />;
}

/** Overview: the heat forecast for the fan niches and what to do with the budget. */
export function WeatherPulse(p: WeatherProps) {
  return <BrandCard component={WeatherScene} inputProps={p} wide={PULSE_HALF} narrow={PULSE_NARROW} label={`Weather: ${p.advice}`} />;
}

/** Overview: SEO, AI-answer and snippet scores per website. */
export function SeoPulse(p: SeoProps) {
  return <BrandCard component={SeoScene} inputProps={p} wide={PULSE_HALF} narrow={PULSE_NARROW}
    label={`Search visibility: ${p.sites.map((s) => `${s.host} SEO ${s.seo}, GEO ${s.geo}, AEO ${s.aeo}`).join("; ")}.`} />;
}

/** Overview: one upcoming occasion per slide (shopping days and radar forecasts) with its remaining steps. */
export function PrepCarousel({ slides, market }: { slides: PrepSlide[]; market: string }) {
  return (
    <SlideCarousel component={PrepCarouselScene} inputProps={{ slides, market }} count={slides.length}
      links={slides.map((s) => (s.radar ? "/trends/radar" : "/trends"))}
      label={`Coming up in ${market}: ${slides.map((s) => `${s.name}, next step ${s.steps.find((x) => x.days >= 0)?.label ?? ""}`).join("; ")}.`}
      wide={PREP_HALF} narrow={[480, 640]} />
  );
}
