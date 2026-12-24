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

// ---- Allegro market scans (from the companion browser extension) ----

export interface ScanOffer { id: string; sold: number | null; /** "recent" = purchases in a rolling recent window ("5 people recently purchased"); "total" = a running total ("Sprzedano 120 szt."). */ kind?: "recent" | "total" | null }
export interface ScanSnapshot { keyword: string; week: string; scannedAt: string; offers: ScanOffer[] }

/**
 * Weekly demand across the offers a keyword search shows, from what Allegro prints on each card.
 * - A "recently purchased" figure is already a rate, so its level is the signal: the sum over the offers read that week.
 * - A running total only ever grows, so its level means nothing. Its growth between two scans of the same keyword is the signal,
 *   counted for offers seen in both scans, ignoring totals that went down, and divided by the weeks between the scans.
 * Keywords add up in the same week. One scan per keyword per week counts: the last one.
 */
export function weeklySoldGain(snapshots: ScanSnapshot[]): WeeklySeries {
  const out: WeeklySeries = new Map();
  const add = (w: string, v: number) => out.set(w, (out.get(w) ?? 0) + v);
  const byKeyword = new Map<string, ScanSnapshot[]>();
  for (const s of snapshots) (byKeyword.get(s.keyword) ?? byKeyword.set(s.keyword, []).get(s.keyword)!).push(s);
  for (const list of byKeyword.values()) {
    const perWeek = new Map<string, ScanSnapshot>();
    for (const s of [...list].sort((a, b) => a.scannedAt.localeCompare(b.scannedAt))) perWeek.set(s.week, s);
    const ordered = [...perWeek.values()].sort((a, b) => a.week.localeCompare(b.week));
    for (let i = 0; i < ordered.length; i++) {
      const cur = ordered[i]!;
      const recent = cur.offers.filter((o) => o.kind === "recent" && o.sold !== null);
      if (recent.length) add(cur.week, recent.reduce((s, o) => s + (o.sold as number), 0));
      if (i === 0) continue;
      const prev = ordered[i - 1]!;
      const before = new Map(prev.offers.filter((o) => o.kind !== "recent" && o.sold !== null).map((o) => [o.id, o.sold as number]));
      let gain = 0, matched = 0;
      for (const o of cur.offers) {
        if (o.kind === "recent") continue;
        const was = before.get(o.id);
        if (was === undefined || o.sold === null || o.sold < was) continue;
        gain += o.sold - was; matched++;
      }
      if (!matched) continue;
      const gap = Math.max(1, Math.round((Date.parse(cur.week) - Date.parse(prev.week)) / (7 * 86400000)));
      add(cur.week, gain / gap);
    }
  }
  return out;
}

/** A count read once per scan (active ads for a keyword, ads of a competitor). Per week each keyword keeps its highest reading; keywords add up. */
export function weeklyLevel(readings: { keyword: string; week: string; total: number | null }[]): WeeklySeries {
  const best = new Map<string, number>();
  for (const r of readings) {
    if (r.total === null || !Number.isFinite(r.total)) continue;
    const k = `${r.week}\u0000${r.keyword.toLowerCase()}`;
    best.set(k, Math.max(best.get(k) ?? 0, r.total));
  }
  const out: WeeklySeries = new Map();
  for (const [k, v] of best) { const week = k.split("\u0000")[0]!; out.set(week, (out.get(week) ?? 0) + v); }
  return out;
}

const fold = (s: string) => s.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/ł/g, "l").replace(/[^a-z0-9]/g, "");

/**
 * Views of trending TikTok hashtags in Poland that belong to a niche. A hashtag belongs when it contains one of the niche's
 * keywords with the spaces taken out ("#ledlights" matches "led lights"; "#wentylatorsufitowy" matches "wentylator sufitowy").
 * Keywords shorter than 4 letters are ignored so "led" does not match every hashtag that happens to contain those letters.
 */
export function nicheHashtagViews(snapshots: { week: string; tags: { tag: string; views: number | null }[] }[], keywords: string[]): WeeklySeries {
  const keys = [...new Set(keywords.map(fold).filter((k) => k.length >= 4))];
  const perWeek = new Map<string, Map<string, number>>();
  for (const s of snapshots) {
    const m = perWeek.get(s.week) ?? new Map<string, number>();
    for (const t of s.tags) {
      const f = fold(t.tag);
      if (t.views === null || !keys.some((k) => f.includes(k))) continue;
      m.set(f, Math.max(m.get(f) ?? 0, t.views));
    }
    perWeek.set(s.week, m);
  }
  const out: WeeklySeries = new Map();
  for (const [week, m] of perWeek) out.set(week, [...m.values()].reduce((a, b) => a + b, 0));
  return out;
}

/**
 * Monthly search counts (Keyword Planner) spread over Monday weeks: each day gets its month's count divided by the days in that month,
 * and a week sums its seven days. Weeks that touch a month with no figure are left out rather than guessed.
 */
export function monthlyToWeekly(months: { year: number; month: number; searches: number }[], fromWeek: string, toWeek: string): WeeklySeries {
  const byMonth = new Map(months.map((m) => [`${m.year}-${m.month}`, m.searches]));
  const out: WeeklySeries = new Map();
  for (let t = Date.parse(`${fromWeek}T00:00:00Z`); t <= Date.parse(`${toWeek}T00:00:00Z`); t += 7 * 86400000) {
    let sum = 0, complete = true;
    for (let d = 0; d < 7; d++) {
      const day = new Date(t + d * 86400000);
      const y = day.getUTCFullYear(), m = day.getUTCMonth() + 1;
      const v = byMonth.get(`${y}-${m}`);
      if (v === undefined) { complete = false; break; }
      sum += v / new Date(Date.UTC(y, m, 0)).getUTCDate();
    }
    if (complete) out.set(new Date(t).toISOString().slice(0, 10), Math.round(sum));
  }
  return out;
}
