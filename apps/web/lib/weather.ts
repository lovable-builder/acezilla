import "server-only";
import type { WeatherDay } from "@acezilla/models";

/** Poland's six biggest cities: the forecast is their average, which is where most orders come from. */
const CITIES = [[52.23, 21.01], [50.06, 19.94], [51.11, 17.03], [52.41, 16.93], [54.35, 18.65], [51.76, 19.46]] as const;

/**
 * The 14-day forecast of the day's highest temperature, averaged over the six cities. Open-Meteo is free and needs no key;
 * the answer is cached for 6 hours. Returns [] when the service does not answer, so pages never break on the weather.
 */
export async function polandForecast(): Promise<WeatherDay[]> {
  const url = `https://api.open-meteo.com/v1/forecast?latitude=${CITIES.map((c) => c[0]).join(",")}&longitude=${CITIES.map((c) => c[1]).join(",")}&daily=temperature_2m_max&timezone=Europe%2FWarsaw&forecast_days=14&past_days=2`;
  try {
    const res = await fetch(url, { next: { revalidate: 21600 }, signal: AbortSignal.timeout(6000) });
    if (!res.ok) return [];
    const json = (await res.json()) as { daily?: { time?: string[]; temperature_2m_max?: (number | null)[] } }[];
    const by = new Map<string, number[]>();
    for (const city of Array.isArray(json) ? json : [json]) {
      const t = city.daily?.time ?? [], v = city.daily?.temperature_2m_max ?? [];
      t.forEach((d, i) => { const x = v[i]; if (typeof x === "number") by.set(d, [...(by.get(d) ?? []), x]); });
    }
    return [...by.entries()].map(([date, xs]) => ({ date, max: Math.round((xs.reduce((a, b) => a + b, 0) / xs.length) * 10) / 10 })).sort((a, b) => a.date.localeCompare(b.date));
  } catch { return []; }
}

/** Today in Poland, as YYYY-MM-DD. */
export const todayPL = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Warsaw" }).format(new Date());
