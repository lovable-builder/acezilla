import type { RadarForecast, RadarTiming } from "@acezilla/models";

/** What the forecast animation needs: the recent real weeks, the 52 forecast weeks and the dates that matter. Small enough to send to the browser. */
export interface ForecastClip extends Record<string, unknown> {
  title: string;
  history: number[];
  historyFrom: string | null;
  weeks: string[];
  p10: number[]; p50: number[]; p90: number[];
  now: number;
  peakWeek: string | null; riseWeek: string | null; liftPct: number | null;
  orderBy: string | null; stockBy: string | null; adsFrom: string | null;
  confidence: RadarForecast["confidence"];
  drivers: string[];
}

const round = (v: number) => Math.round(v * 10) / 10;

/** Builds the clip from a weekly series (oldest first) and its forecast; keeps the last 78 real weeks. */
export function forecastClip(title: string, series: [string, number][], f: RadarForecast, t: RadarTiming | null): ForecastClip {
  const tail = series.slice(-78);
  return {
    title,
    history: tail.map(([, v]) => round(v)),
    historyFrom: tail[0]?.[0] ?? null,
    weeks: f.weeks, p10: f.p10.map(round), p50: f.p50.map(round), p90: f.p90.map(round),
    now: round(f.now),
    peakWeek: f.peakWeek, riseWeek: f.riseWeek, liftPct: f.liftPct,
    orderBy: t?.orderBy ?? null, stockBy: t?.stockBy ?? null, adsFrom: t?.adsFrom ?? null,
    confidence: f.confidence, drivers: f.drivers.slice(0, 3),
  };
}
