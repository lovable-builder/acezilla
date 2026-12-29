import { MARKETS, type Market, parseRising, type RadarWindow, type RisingHit, addWeeks, averageSeries, bucketNews, parseTrendsWeekly, stripTrendsPrefix, weekStart, type VoiceComment, type VoiceVideo, type WeeklySeries } from "@acezilla/models";

/**
 * Free signals for the trend radar. Every fetcher returns an empty series when its source is unreachable or blocks us:
 * a missing signal lowers the confidence of a score, it never breaks the weekly job.
 */
const UA = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124 Safari/537.36";
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Google Trends cookie. The explore page itself answers 429 but still sets the cookie the data calls need. */
export async function trendsCookie(m: { code: string } = MARKETS.PL): Promise<string | null> {
  try {
    const res = await fetch(`https://trends.google.com/trends/explore?geo=${m.code}&q=x`, { headers: { "User-Agent": UA }, redirect: "manual", signal: AbortSignal.timeout(10000) });
    const raw = res.headers.getSetCookie?.() ?? [];
    const jar = raw.map((c) => c.split(";")[0]).filter(Boolean).join("; ");
    return jar || null;
  } catch { return null; }
}

/** Search interest in the market, weekly, for one phrase (0-100 against its own peak in the last year). */
async function trendsOne(keyword: string, cookie: string, time = "today 12-m", m: Market = MARKETS.PL): Promise<WeeklySeries> {
  const headers = { "User-Agent": UA, Cookie: cookie };
  const get = async (path: string, params: Record<string, string>) => {
    const res = await fetch(`https://trends.google.com/trends/api/${path}?${new URLSearchParams(params)}`, { headers, signal: AbortSignal.timeout(15000) });
    if (!res.ok) throw new Error(String(res.status));
    return JSON.parse(stripTrendsPrefix(await res.text()));
  };
  const req = JSON.stringify({ comparisonItem: [{ keyword, geo: m.code, time }], category: 0, property: "" });
  const ex = await get("explore", { hl: m.lang, tz: "-60", req });
  const w = (ex.widgets as { id: string; token: string; request: unknown }[]).find((x) => x.id === "TIMESERIES");
  if (!w) return new Map();
  const data = await get("widgetdata/multiline", { hl: m.lang, tz: "-60", req: JSON.stringify(w.request), token: w.token });
  return parseTrendsWeekly(data);
}

export async function googleTrendsWeekly(keywords: string[], m: Market = MARKETS.PL): Promise<WeeklySeries> {
  const cookie = await trendsCookie(m);
  if (!cookie) return new Map();
  const list: WeeklySeries[] = [];
  for (const k of keywords.slice(0, 4)) {
    try { const s = await trendsOne(k, cookie, "today 12-m", m); if (s.size) list.push(s); } catch { /* blocked or rate limited: skip this phrase */ }
    await sleep(1200); // be gentle: Google rate-limits quick bursts
  }
  return list.length ? averageSeries(list) : new Map();
}

/** What people type into Google for the phrase (autocomplete in the market's language). Shown on the niche page. */
export async function googleSuggestions(keyword: string, m: Market = MARKETS.PL): Promise<string[]> {
  try {
    const res = await fetch(`https://suggestqueries.google.com/complete/search?${new URLSearchParams({ client: "firefox", hl: m.lang, gl: m.code.toLowerCase(), q: keyword })}`, { headers: { "User-Agent": UA }, signal: AbortSignal.timeout(8000) });
    if (!res.ok) return [];
    const json = (await res.json()) as [string, string[]];
    return (json[1] ?? []).filter((s) => s !== keyword).slice(0, 8);
  } catch { return []; }
}

/** News articles in the market per week that mention the niche (Google News RSS). Dropped when the feed is too thin to mean anything. */
export async function newsWeekly(keywords: string[], lastWeek: string, m: Market = MARKETS.PL): Promise<WeeklySeries> {
  const q = keywords.slice(0, 4).map((k) => `"${k}"`).join(" OR ");
  try {
    const res = await fetch(`https://news.google.com/rss/search?${new URLSearchParams({ q: `${q} when:180d`, hl: m.lang, gl: m.code, ceid: `${m.code}:${m.lang}` })}`, { headers: { "User-Agent": UA }, signal: AbortSignal.timeout(12000) });
    if (!res.ok) return new Map();
    return bucketNews(await res.text(), lastWeek);
  } catch { return new Map(); }
}

/** Videos uploaded per week in the market for the niche. Needs a YouTube Data API key (free quota); returns nothing without one. */
export async function youtubeWeekly(keywords: string[], lastWeek: string, m: Market = MARKETS.PL): Promise<WeeklySeries> {
  const key = process.env.YOUTUBE_API_KEY;
  const out: WeeklySeries = new Map();
  if (!key || !keywords.length) return out;
  const q = keywords.slice(0, 3).join("|");
  try {
    for (let i = 9; i >= 0; i--) {
      const from = addWeeks(lastWeek, -i), to = addWeeks(from, 1);
      const url = `https://www.googleapis.com/youtube/v3/search?${new URLSearchParams({ part: "id", type: "video", q, regionCode: m.code, relevanceLanguage: m.lang, maxResults: "1", publishedAfter: `${from}T00:00:00Z`, publishedBefore: `${to}T00:00:00Z`, key })}`;
      const res = await fetch(url, { signal: AbortSignal.timeout(10000) });
      if (!res.ok) return new Map();
      const json = (await res.json()) as { pageInfo?: { totalResults?: number } };
      out.set(weekStart(from), json.pageInfo?.totalResults ?? 0);
    }
  } catch { return new Map(); }
  return out;
}

/** One keyword, 5 years of weekly Google Trends interest in the market (0-100 against its own 5-year peak). Empty when Google blocks us. */
export async function googleTrends5y(keyword: string, m: Market = MARKETS.PL): Promise<WeeklySeries> {
  const cookie = await trendsCookie(m);
  if (!cookie) return new Map();
  for (let attempt = 0; attempt < 2; attempt++) {
    try { return await trendsOne(keyword, cookie, "today 5-y", m); } catch { await sleep(1500); }
  }
  return new Map();
}

/** What the market types after the keyword: the plain autocomplete plus a few common continuations, de-duplicated. */
export async function expandedSuggestions(keyword: string, m: Market = MARKETS.PL): Promise<string[]> {
  const k = keyword.trim().toLowerCase();
  const lists = await Promise.all(m.suggestTails.map((tail) => googleSuggestions(`${k}${tail}`, m)));
  return [...new Set(lists.flat().map((s) => s.toLowerCase()).filter((s) => s !== k))].slice(0, 30);
}

/** Videos uploaded in the market about the keyword in the last 90 days and the 90 before. Null without a YouTube key. */
export async function youtubeMomentum(keyword: string, m: Market = MARKETS.PL): Promise<{ recent: number; before: number } | null> {
  const key = process.env.YOUTUBE_API_KEY;
  if (!key) return null;
  const now = Date.now(), day = 86400e3;
  const count = async (from: number, to: number) => {
    const url = `https://www.googleapis.com/youtube/v3/search?${new URLSearchParams({ part: "id", type: "video", q: keyword, regionCode: m.code, relevanceLanguage: m.lang, maxResults: "1", publishedAfter: new Date(from).toISOString(), publishedBefore: new Date(to).toISOString(), key })}`;
    const res = await fetch(url, { signal: AbortSignal.timeout(10000) });
    if (!res.ok) throw new Error(String(res.status));
    return ((await res.json()) as { pageInfo?: { totalResults?: number } }).pageInfo?.totalResults ?? 0;
  };
  try { const [recent, before] = await Promise.all([count(now - 90 * day, now), count(now - 180 * day, now - 90 * day)]); return { recent, before }; } catch { return null; }
}

/** What the market types after the niche keywords with a complaint or doubt word ("opinie", "nie działa", ...). Free, no scraping. */
export async function complaintSearches(keywords: string[], m: Market = MARKETS.PL): Promise<string[][]> {
  const ks = [...new Set(keywords.map((k) => k.trim().toLowerCase()).filter(Boolean))].slice(0, 2);
  return Promise.all(ks.flatMap((k) => m.complaintTails.map((t) => googleSuggestions(`${k} ${t}`, m))));
}

/**
 * Comments under the most relevant YouTube videos in the market for the niche (official YouTube Data API: one search = 100 quota
 * units, each comment page and the stats call = 1). Empty without a key or when the API refuses.
 */
export async function youtubeVoice(keyword: string, videosMax = 6, perVideo = 30, m: Market = MARKETS.PL): Promise<{ videos: VoiceVideo[]; comments: VoiceComment[] }> {
  const key = process.env.YOUTUBE_API_KEY;
  const empty = { videos: [], comments: [] };
  if (!key || !keyword.trim()) return empty;
  const get = async (path: string, p: Record<string, string>) => {
    const res = await fetch(`https://www.googleapis.com/youtube/v3/${path}?${new URLSearchParams({ ...p, key })}`, { signal: AbortSignal.timeout(10000) });
    if (!res.ok) throw new Error(String(res.status));
    return res.json() as Promise<{ items?: unknown[] }>;
  };
  try {
    const search = await get("search", { part: "snippet", type: "video", q: keyword, regionCode: m.code, relevanceLanguage: m.lang, order: "relevance", maxResults: String(videosMax) });
    const found = (search.items ?? []).map((i) => i as { id?: { videoId?: string }; snippet?: { title?: string } }).filter((i) => i.id?.videoId).map((i) => ({ id: i.id!.videoId!, title: i.snippet?.title ?? "" }));
    if (!found.length) return empty;
    const stats = await get("videos", { part: "statistics", id: found.map((f) => f.id).join(",") }).catch(() => ({ items: [] }));
    const st = new Map((stats.items ?? []).map((i) => { const x = i as { id: string; statistics?: { viewCount?: string; commentCount?: string } }; return [x.id, x.statistics] as const; }));
    const num = (v?: string) => (v !== undefined && Number.isFinite(Number(v)) ? Number(v) : null);
    const videos = found.map((f) => ({ title: f.title, views: num(st.get(f.id)?.viewCount), comments: num(st.get(f.id)?.commentCount) }));
    const pages = await Promise.all(found.map((f) => get("commentThreads", { part: "snippet", videoId: f.id, maxResults: String(perVideo), order: "relevance", textFormat: "plainText" }).catch(() => ({ items: [] }))));
    const comments: VoiceComment[] = pages.flatMap((p, i) => (p.items ?? []).map((it) => {
      const s = (it as { snippet?: { topLevelComment?: { snippet?: { textDisplay?: string; likeCount?: number } } } }).snippet?.topLevelComment?.snippet;
      return { text: (s?.textDisplay ?? "").slice(0, 500), likes: typeof s?.likeCount === "number" ? s.likeCount : 0, video: found[i]?.title ?? "" };
    }).filter((c) => c.text.trim().length >= 8));
    return { videos, comments };
  } catch { return empty; }
}

/**
 * Rising searches in the market for one Google product category and time window (the "Rising" list under related queries).
 * Throws on a block or rate limit so the radar can back off.
 */
export async function trendsRising(cookie: string, categoryId: number, window: RadarWindow, m: { code: string; lang: string } = MARKETS.PL): Promise<RisingHit[]> {
  const headers = { "User-Agent": UA, Cookie: cookie };
  const get = async (path: string, params: Record<string, string>) => {
    const res = await fetch(`https://trends.google.com/trends/api/${path}?${new URLSearchParams(params)}`, { headers, signal: AbortSignal.timeout(15000) });
    if (!res.ok) throw new Error(String(res.status));
    return JSON.parse(stripTrendsPrefix(await res.text()));
  };
  const req = JSON.stringify({ comparisonItem: [{ keyword: "", geo: m.code, time: window }], category: categoryId, property: "" });
  const ex = await get("explore", { hl: m.lang, tz: "-60", req });
  const w = (ex.widgets as { id: string; token: string; request: unknown }[]).find((x) => x.id === "RELATED_QUERIES");
  if (!w) return [];
  const data = await get("widgetdata/relatedsearches", { hl: m.lang, tz: "-60", req: JSON.stringify(w.request), token: w.token });
  return parseRising(data, window, categoryId);
}
