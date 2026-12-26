"use client";
import { MotionPlayer } from "@/components/motion/player";
import { FORECAST_FRAMES, FORECAST_NARROW, FORECAST_WIDE, ForecastScene } from "@/components/motion/forecast-scene";
import type { ForecastClip } from "@/lib/forecast-clip";

/** The 12-month forecast for a keyword as a short animation; it plays each time a keyword is opened. */
export function KeywordForecast({ clip }: { clip: ForecastClip }) {
  return (
    <MotionPlayer
      component={ForecastScene}
      inputProps={clip}
      frames={FORECAST_FRAMES}
      wide={FORECAST_WIDE}
      narrow={FORECAST_NARROW}
      label={`Forecast for ${clip.title}: ${clip.peakWeek ? `peaks the week of ${clip.peakWeek}` : "no clear peak"}${clip.orderBy ? `, order stock by ${clip.orderBy}` : ""}.`}
    />
  );
}
