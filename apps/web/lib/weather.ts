import "server-only";
import { MARKETS, type Market, type WeatherDay } from "@acezilla/models";

/* Each market's six biggest cities (markets.ts): the forecast is their average, which is where most orders come from. */
const tz = (m: Market) => encodeURIComponent(m.timeZone);

/**
 * The 14-day forecast of the day's highest temperature, averaged over the six cities. Open-Meteo is free and needs no key;
 * the answer is cached for 6 hours. Returns [] when the service does not answer, so pages never break on the weather.
 */
export async function marketForecast(m: Market = MARKETS.PL): Promise<WeatherDay[]> {
  const url = `https://api.open-meteo.com/v1/forecast?latitude=${m.cities.map((c) => c[0]).join(",")}&longitude=${m.cities.map((c) => c[1]).join(",")}&daily=temperature_2m_max&timezone=${tz(m)}&forecast_days=14&past_days=2`;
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

/** Today in Poland (and Germany: same time zone), as YYYY-MM-DD. */
export const todayPL = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Warsaw" }).format(new Date());

/** Average the six cities' daily highs from one Open-Meteo answer (one entry per city). */
function averageCities(json: unknown): WeatherDay[] {
  const by = new Map<string, number[]>();
  for (const city of (Array.isArray(json) ? json : [json]) as { daily?: { time?: string[]; temperature_2m_max?: (number | null)[] } }[]) {
    const t = city.daily?.time ?? [], v = city.daily?.temperature_2m_max ?? [];
    t.forEach((d, i) => { const x = v[i]; if (typeof x === "number") by.set(d, [...(by.get(d) ?? []), x]); });
  }
  return [...by.entries()].map(([date, xs]) => ({ date, max: Math.round((xs.reduce((a, b) => a + b, 0) / xs.length) * 10) / 10 })).sort((a, b) => a.date.localeCompare(b.date));
}

/**
 * Daily highs for the market (six-city average) for the last 5.5 years plus the 14-day forecast, for the radar forecaster to
 * learn how weather moves each term. Open-Meteo's free archive, cached for a day. [] when the service does not answer.
 */
export async function marketTempHistory(m: Market = MARKETS.PL): Promise<WeatherDay[]> {
  const lat = m.cities.map((c) => c[0]).join(","), lon = m.cities.map((c) => c[1]).join(",");
  const end = new Date(Date.now() - 6 * 86400e3).toISOString().slice(0, 10);
  const start = new Date(Date.now() - 2010 * 86400e3).toISOString().slice(0, 10);
  const get = async (url: string, ttl: number) => {
    try {
      const res = await fetch(url, { next: { revalidate: ttl }, signal: AbortSignal.timeout(15000) });
      return res.ok ? averageCities(await res.json()) : [];
    } catch { return []; }
  };
  const [past, recent] = await Promise.all([
    get(`https://archive-api.open-meteo.com/v1/archive?latitude=${lat}&longitude=${lon}&start_date=${start}&end_date=${end}&daily=temperature_2m_max&timezone=${tz(m)}`, 86400),
    get(`https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lon}&daily=temperature_2m_max&timezone=${tz(m)}&forecast_days=14&past_days=10`, 21600),
  ]);
  const by = new Map(past.map((d) => [d.date, d]));
  for (const d of recent) by.set(d.date, d);
  return [...by.values()].sort((a, b) => a.date.localeCompare(b.date));
}
