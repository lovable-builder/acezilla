"use client";
import { SlideCarousel } from "@/components/motion/slide-carousel";
import { BrandCard } from "@/components/motion/brand-card";
import { PULSE_NARROW, PULSE_WIDE, PrepScene, RevenueScene, SeoScene, WeatherScene, type PrepProps, type RevenueProps, type SeoProps, type WeatherProps } from "@/components/motion/pulse-scenes";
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

/** Overview: revenue, orders and average order with the last 30 days as a glowing skyline. */
export function RevenuePulse(p: RevenueProps) {
  return <BrandCard component={RevenueScene} inputProps={p} wide={PULSE_WIDE} narrow={PULSE_NARROW}
    label={`Revenue in the last 30 days: ${Math.round(p.revenue)} ${p.currency}${p.revPct !== null ? `, ${p.revPct >= 0 ? "up" : "down"} ${Math.abs(p.revPct)}%` : ""}; ${p.orders} orders.`} />;
}

/** Overview: the heat forecast for the fan niches and what to do with the budget. */
export function WeatherPulse(p: WeatherProps) {
  return <BrandCard component={WeatherScene} inputProps={p} wide={PULSE_WIDE} narrow={PULSE_NARROW} label={`Weather: ${p.advice}`} />;
}

/** Overview: SEO, AI-answer and snippet scores per website. */
export function SeoPulse(p: SeoProps) {
  return <BrandCard component={SeoScene} inputProps={p} wide={PULSE_WIDE} narrow={PULSE_NARROW}
    label={`Search visibility: ${p.sites.map((s) => `${s.host} SEO ${s.seo}, GEO ${s.geo}, AEO ${s.aeo}`).join("; ")}.`} />;
}

/** Overview: what to prepare next (shopping days and radar forecasts) on a countdown track. */
export function PrepPulse(p: PrepProps) {
  return <BrandCard component={PrepScene} inputProps={p} wide={PULSE_WIDE} narrow={PULSE_NARROW}
    label={`Coming up in ${p.market}: ${p.moments.map((m) => `${m.stepLabel} for ${m.subject} in ${m.days} days`).join("; ")}.`} />;
}
