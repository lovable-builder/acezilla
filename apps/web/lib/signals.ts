import { addWeeks, averageSeries, bucketNews, parseTrendsWeekly, stripTrendsPrefix, weekStart, type WeeklySeries } from "@acezilla/models";

/**
 * Free signals for the trend radar. Every fetcher returns an empty series when its source is unreachable or blocks us:
 * a missing signal lowers the confidence of a score, it never breaks the weekly job.
 */
const UA = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124 Safari/537.36";
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Google Trends cookie. The explore page itself answers 429 but still sets the cookie the data calls need. */
async function trendsCookie(): Promise<string | null> {
  try {
    const res = await fetch("https://trends.google.com/trends/explore?geo=PL&q=x", { headers: { "User-Agent": UA }, redirect: "manual", signal: AbortSignal.timeout(10000) });
    const raw = res.headers.getSetCookie?.() ?? [];
    const jar = raw.map((c) => c.split(";")[0]).filter(Boolean).join("; ");
    return jar || null;
  } catch { return null; }
}

/** Search interest in Poland, weekly, for one phrase (0-100 against its own peak in the last year). */
async function trendsOne(keyword: string, cookie: string, time = "today 12-m"): Promise<WeeklySeries> {
  const headers = { "User-Agent": UA, Cookie: cookie };
  const get = async (path: string, params: Record<string, string>) => {
    const res = await fetch(`https://trends.google.com/trends/api/${path}?${new URLSearchParams(params)}`, { headers, signal: AbortSignal.timeout(15000) });
    if (!res.ok) throw new Error(String(res.status));
    return JSON.parse(stripTrendsPrefix(await res.text()));
  };
  const req = JSON.stringify({ comparisonItem: [{ keyword, geo: "PL", time }], category: 0, property: "" });
  const ex = await get("explore", { hl: "pl", tz: "-60", req });
  const w = (ex.widgets as { id: string; token: string; request: unknown }[]).find((x) => x.id === "TIMESERIES");
  if (!w) return new Map();
  const data = await get("widgetdata/multiline", { hl: "pl", tz: "-60", req: JSON.stringify(w.request), token: w.token });
  return parseTrendsWeekly(data);
}

export async function googleTrendsWeekly(keywords: string[]): Promise<WeeklySeries> {
  const cookie = await trendsCookie();
  if (!cookie) return new Map();
  const list: WeeklySeries[] = [];
  for (const k of keywords.slice(0, 4)) {
    try { const s = await trendsOne(k, cookie); if (s.size) list.push(s); } catch { /* blocked or rate limited: skip this phrase */ }
    await sleep(1200); // be gentle: Google rate-limits quick bursts
  }
  return list.length ? averageSeries(list) : new Map();
}

/** What people type into Google for the phrase (Polish autocomplete). Shown on the niche page. */
export async function googleSuggestions(keyword: string): Promise<string[]> {
  try {
    const res = await fetch(`https://suggestqueries.google.com/complete/search?${new URLSearchParams({ client: "firefox", hl: "pl", gl: "pl", q: keyword })}`, { headers: { "User-Agent": UA }, signal: AbortSignal.timeout(8000) });
    if (!res.ok) return [];
    const json = (await res.json()) as [string, string[]];
    return (json[1] ?? []).filter((s) => s !== keyword).slice(0, 8);
  } catch { return []; }
}

/** Polish news articles per week that mention the niche (Google News RSS). Dropped when the feed is too thin to mean anything. */
export async function newsWeekly(keywords: string[], lastWeek: string): Promise<WeeklySeries> {
  const q = keywords.slice(0, 4).map((k) => `"${k}"`).join(" OR ");
  try {
    const res = await fetch(`https://news.google.com/rss/search?${new URLSearchParams({ q: `${q} when:180d`, hl: "pl", gl: "PL", ceid: "PL:pl" })}`, { headers: { "User-Agent": UA }, signal: AbortSignal.timeout(12000) });
    if (!res.ok) return new Map();
    return bucketNews(await res.text(), lastWeek);
  } catch { return new Map(); }
}

/** Videos uploaded per week in Poland for the niche. Needs a YouTube Data API key (free quota); returns nothing without one. */
export async function youtubeWeekly(keywords: string[], lastWeek: string): Promise<WeeklySeries> {
  const key = process.env.YOUTUBE_API_KEY;
  const out: WeeklySeries = new Map();
  if (!key || !keywords.length) return out;
  const q = keywords.slice(0, 3).join("|");
  try {
    for (let i = 9; i >= 0; i--) {
      const from = addWeeks(lastWeek, -i), to = addWeeks(from, 1);
      const url = `https://www.googleapis.com/youtube/v3/search?${new URLSearchParams({ part: "id", type: "video", q, regionCode: "PL", relevanceLanguage: "pl", maxResults: "1", publishedAfter: `${from}T00:00:00Z`, publishedBefore: `${to}T00:00:00Z`, key })}`;
      const res = await fetch(url, { signal: AbortSignal.timeout(10000) });
      if (!res.ok) return new Map();
      const json = (await res.json()) as { pageInfo?: { totalResults?: number } };
      out.set(weekStart(from), json.pageInfo?.totalResults ?? 0);
    }
  } catch { return new Map(); }
  return out;
}

/** One keyword, 5 years of weekly Google Trends interest in Poland (0-100 against its own 5-year peak). Empty when Google blocks us. */
export async function googleTrends5y(keyword: string): Promise<WeeklySeries> {
  const cookie = await trendsCookie();
  if (!cookie) return new Map();
  for (let attempt = 0; attempt < 2; attempt++) {
    try { return await trendsOne(keyword, cookie, "today 5-y"); } catch { await sleep(1500); }
  }
  return new Map();
}

/** What Poland types after the keyword: the plain autocomplete plus a few common continuations, de-duplicated. */
export async function expandedSuggestions(keyword: string): Promise<string[]> {
  const k = keyword.trim().toLowerCase();
  const lists = await Promise.all(["", " ", " do", " z", " na", " led", " cena"].map((tail) => googleSuggestions(`${k}${tail}`)));
  return [...new Set(lists.flat().map((s) => s.toLowerCase()).filter((s) => s !== k))].slice(0, 30);
}

/** Videos uploaded in Poland about the keyword in the last 90 days and the 90 before. Null without a YouTube key. */
export async function youtubeMomentum(keyword: string): Promise<{ recent: number; before: number } | null> {
  const key = process.env.YOUTUBE_API_KEY;
  if (!key) return null;
  const now = Date.now(), day = 86400e3;
  const count = async (from: number, to: number) => {
    const url = `https://www.googleapis.com/youtube/v3/search?${new URLSearchParams({ part: "id", type: "video", q: keyword, regionCode: "PL", relevanceLanguage: "pl", maxResults: "1", publishedAfter: new Date(from).toISOString(), publishedBefore: new Date(to).toISOString(), key })}`;
    const res = await fetch(url, { signal: AbortSignal.timeout(10000) });
    if (!res.ok) throw new Error(String(res.status));
    return ((await res.json()) as { pageInfo?: { totalResults?: number } }).pageInfo?.totalResults ?? 0;
  };
  try { const [recent, before] = await Promise.all([count(now - 90 * day, now), count(now - 180 * day, now - 90 * day)]); return { recent, before }; } catch { return null; }
}
