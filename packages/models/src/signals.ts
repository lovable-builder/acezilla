/**
 * Parsers for the free trend signals. Pure functions: the network calls live in the web app.
 * Every series is weekly, keyed by the Monday (UTC) of the week, like the rest of the trend maths.
 */
import { addWeeks, weekStart } from "./trend";

export type WeeklySeries = Map<string, number>;

/** Google Trends answers with ")]}'" followed by JSON. Strip the prefix. */
export function stripTrendsPrefix(body: string): string {
  const i = body.indexOf("{");
  return i < 0 ? "" : body.slice(i);
}

/**
 * Weekly points from a Google Trends "multiline" answer.
 * Google's weeks run Sunday to Saturday and are stamped with the Sunday, so each point moves one day on to land in the Monday week.
 * The newest point is usually still being counted (isPartial) and is dropped, because a half week would look like a collapse.
 */
export function parseTrendsWeekly(json: unknown): WeeklySeries {
  const out: WeeklySeries = new Map();
  const rows = (json as { default?: { timelineData?: { time: string; value: number[]; isPartial?: boolean }[] } })?.default?.timelineData ?? [];
  for (const r of rows) {
    if (r.isPartial) continue;
    const t = Number(r.time);
    const v = r.value?.[0];
    if (!Number.isFinite(t) || typeof v !== "number") continue;
    const day = new Date((t + 86400) * 1000).toISOString().slice(0, 10);
    out.set(weekStart(day), v);
  }
  return out;
}

/** Several keywords of one niche become one series: the mean of the keywords' own 0-100 interest. */
export function averageSeries(list: WeeklySeries[]): WeeklySeries {
  const sum = new Map<string, { s: number; n: number }>();
  for (const m of list) for (const [w, v] of m) { const c = sum.get(w) ?? { s: 0, n: 0 }; c.s += v; c.n += 1; sum.set(w, c); }
  const out: WeeklySeries = new Map();
  for (const [w, c] of sum) out.set(w, c.s / list.length);
  return out;
}

const decode = (t: string) => t.replace(/<!\[CDATA\[|\]\]>/g, "").replace(/&amp;/g, "&").replace(/&quot;/g, '"').replace(/&#39;/g, "'").trim();

/**
 * Articles per week from a Google News RSS feed. The same story from the same title counts once.
 * The feed only reaches back so far, so a series needs enough articles and enough weeks of reach to mean anything; otherwise it is dropped.
 */
export function bucketNews(rss: string, lastWeek: string, opts: { minItems?: number; minWeeks?: number } = {}): WeeklySeries {
  const minItems = opts.minItems ?? 12, minWeeks = opts.minWeeks ?? 8;
  const seen = new Set<string>();
  const dates: string[] = [];
  for (const m of rss.matchAll(/<item>([\s\S]*?)<\/item>/g)) {
    const block = m[1] ?? "";
    const title = decode(/<title>([\s\S]*?)<\/title>/.exec(block)?.[1] ?? "");
    const pub = /<pubDate>([\s\S]*?)<\/pubDate>/.exec(block)?.[1];
    const d = pub ? new Date(decode(pub)) : null;
    if (!title || !d || Number.isNaN(d.getTime()) || seen.has(title)) continue;
    seen.add(title);
    dates.push(d.toISOString().slice(0, 10));
  }
  if (dates.length < minItems) return new Map();
  const first = weekStart(dates.reduce((a, b) => (a < b ? a : b)));
  const out: WeeklySeries = new Map();
  let reach = 0;
  for (let w = first; w <= lastWeek; w = addWeeks(w, 1)) { out.set(w, 0); reach++; }
  if (reach < minWeeks) return new Map();
  for (const d of dates) {
    const w = weekStart(d);
    if (w > lastWeek) continue;
    out.set(w, (out.get(w) ?? 0) + 1);
  }
  return out;
}
