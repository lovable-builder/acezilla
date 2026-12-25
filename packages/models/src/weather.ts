/**
 * Weather as a buying signal. Fans, coolers and air conditioners sell when it gets hot: a media buyer raises their budget a few
 * days before a heat wave, while clicks are still cheap, and lowers it when the heat ends. Plain maths over a forecast.
 */

/** One day of the forecast: the date and the day's highest temperature, averaged over Poland's big cities. */
export interface WeatherDay { date: string; max: number }
export interface HeatWave { start: string; end: string; days: number; peak: number }

/** Words that mark a niche whose sales follow the heat. */
const HEAT_WORDS = /(wentylator|wiatrak|went\b|fan\b|fans\b|klimatyz|klimatyzer|chłodz|chlodz|cooler|cooling|air ?condition|nawilż)/i;
export const isHeatNiche = (keywords: string[], name = "") => [name, ...keywords].some((k) => HEAT_WORDS.test(k));

/** A hot day in Poland: 27 °C or more on average over the big cities. */
export const HOT_DAY = 27;

/** Runs of at least `minDays` hot days in a row. */
export function heatWaves(days: WeatherDay[], hot = HOT_DAY, minDays = 3): HeatWave[] {
  const out: HeatWave[] = [];
  let run: WeatherDay[] = [];
  const close = () => { if (run.length >= minDays) out.push({ start: run[0]!.date, end: run[run.length - 1]!.date, days: run.length, peak: Math.round(Math.max(...run.map((d) => d.max))) }); run = []; };
  for (const d of [...days].sort((a, b) => a.date.localeCompare(b.date))) { if (d.max >= hot) run.push(d); else close(); }
  close();
  return out;
}

const addDays = (iso: string, n: number) => { const d = new Date(`${iso}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };

/** Raise the budget this many days before the heat starts: people search and compare before they buy. */
export const LEAD_DAYS = 4;

export interface WeatherAdvice { action: "raise" | "keep_high" | "lower" | "none"; text: string; wave: HeatWave | null; raiseFrom: string | null }

/**
 * What to do with a heat niche's budget now:
 *  - a heat wave starts within the forecast → raise from LEAD_DAYS before it (or today, if that is already past);
 *  - it is hot today → keep the higher budget until the wave ends;
 *  - the wave ended in the last 2 days and nothing hot is coming → go back to the normal budget;
 *  - otherwise nothing to do.
 */
export function weatherAdvice(days: WeatherDay[], today: string): WeatherAdvice {
  const waves = heatWaves(days);
  const now = waves.find((w) => w.start <= today && w.end >= today);
  if (now) return { action: "keep_high", wave: now, raiseFrom: null, text: `Heat wave now: ${now.days} days at up to ${now.peak} °C until ${now.end}. Keep the higher budget for fans until then, and lower it the day after.` };
  const next = waves.find((w) => w.start > today);
  if (next) {
    const raiseFrom = addDays(next.start, -LEAD_DAYS) < today ? today : addDays(next.start, -LEAD_DAYS);
    return { action: "raise", wave: next, raiseFrom, text: `Heat wave forecast from ${next.start}: ${next.days} days at up to ${next.peak} °C. Raise the budget for fans from ${raiseFrom}, ${LEAD_DAYS} days before it starts, while clicks are still cheap. Shoppers compare before the heat and buy on the first hot days.` };
  }
  const recent = days.filter((d) => d.date < today && d.date >= addDays(today, -2) && d.max >= HOT_DAY);
  if (recent.length) return { action: "lower", wave: null, raiseFrom: null, text: "The heat has ended and no new heat wave is forecast for the next 2 weeks: go back to the normal budget for fans." };
  const top = days.length ? Math.round(Math.max(...days.map((d) => d.max))) : null;
  return { action: "none", wave: null, raiseFrom: null, text: top === null ? "No forecast available." : `No heat wave in the next ${days.length} days (warmest day about ${top} °C). Keep the normal budget.` };
}
