import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import {
  actualDirection, addWeeks, buildAttribution, buildDashboard, composite, confidenceOf, directionOf, scoreSeries, suggestShifts, targets, weekStart,
  type Confidence, type Direction, type SignalScore, type SignalSource,
} from "@acezilla/models";
import { weeklySoldGain, weeklyLevel, nicheHashtagViews, monthlyToWeekly, type ScanSnapshot } from "@acezilla/models";
import { fetchKeywordVolumes, listGoogleAdAccounts, refreshGoogleAccessToken, type KeywordVolume } from "@acezilla/connectors";
import { decryptToken } from "@/lib/crypto";
import { googleSuggestions, googleTrendsWeekly, newsWeekly, youtubeWeekly } from "@/lib/signals";
import { marketFor } from "@/lib/market";
import { createAdminClient } from "@/lib/supabase/admin";
import { loadAdRows, loadOrders, loadVatRate } from "@/lib/data";

export interface Category { id: string; slug: string; name: string; keywords: string[]; wiki_articles: string[]; launch_date: string | null }

/** The four niches from the brief. Keywords drive product matching and the search-demand signal; wiki articles drive the free interest signal. */
const SEED = [
  { slug: "ceiling-fans", name: "Ceiling fans with LED", keywords: ["wentylator sufitowy", "ceiling fan", "wentylator z oświetleniem"], wiki: ["Ceiling_fan"], launch: "2027-04-01" },
  { slug: "gaming-lighting", name: "Gaming lighting", keywords: ["oświetlenie gaming", "gaming led", "rgb gaming", "gamer"], wiki: ["Gaming_computer", "RGB_color_model"], launch: null },
  { slug: "tv-ambient", name: "TV & ambient lighting", keywords: ["podświetlenie tv", "ambilight", "tv backlight", "podświetlenie telewizora"], wiki: ["Ambilight", "Bias_lighting"], launch: null },
  { slug: "other-led", name: "Other electronics & LED", keywords: ["taśma led", "żarówka led", "lampa led", "led strip"], wiki: ["LED_lamp", "Light-emitting_diode"], launch: null },
] as const;

/** The same four niches for Germany: what German shoppers type. */
const SEED_DE: Record<string, string[]> = {
  "ceiling-fans": ["deckenventilator", "deckenventilator mit licht", "ceiling fan"],
  "gaming-lighting": ["gaming beleuchtung", "gaming led", "rgb gaming", "gamer"],
  "tv-ambient": ["tv hintergrundbeleuchtung", "ambilight", "tv backlight", "led tv beleuchtung"],
  "other-led": ["led streifen", "led lampe", "led birne", "led strip"],
};
/** The starter niches in a market's language (Germany gets German keywords). */
export const seedNiches = (country: string) => SEED.map((s) => ({ slug: s.slug, name: s.name, keywords: country === "DE" ? SEED_DE[s.slug] ?? [...s.keywords] : [...s.keywords], wiki_articles: [...s.wiki], launch_date: s.launch }));

const FALLBACK_SLUG = "other-led";
const WEEKS = 26;

/** Create the four niches for a workspace the first time it is opened. */
export async function ensureCategories(supabase: SupabaseClient, workspaceId: string): Promise<Category[]> {
  const read = async () => ((await supabase.from("categories").select("id,slug,name,keywords,wiki_articles,launch_date").eq("workspace_id", workspaceId).order("created_at")).data ?? []) as Category[];
  const have = await read();
  if (have.length) return have;
  const market = await marketFor(supabase, workspaceId);
  await createAdminClient().from("categories").upsert(
    seedNiches(market.code).map((s) => ({ workspace_id: workspaceId, ...s })),
    { onConflict: "workspace_id,slug", ignoreDuplicates: true },
  );
  return read();
}

const norm = (s: string) => s.toLowerCase().normalize("NFKD").replace(/[\u0300-\u036f]/g, "").replace(/ł/g, "l");
const words = (s: string) => norm(s).split(/[^a-z0-9]+/).filter((w) => w.length >= 4);

/** Which category a product or campaign name belongs to. Only words unique to one category's keywords count; no hit means the fallback niche. */
export function classifier(cats: Pick<Category, "id" | "slug" | "keywords">[]) {
  const owner = new Map<string, Set<string>>();
  for (const c of cats) for (const w of c.keywords.flatMap(words)) (owner.get(w) ?? owner.set(w, new Set()).get(w)!).add(c.id);
  const fallback = cats.find((c) => c.slug === FALLBACK_SLUG)?.id ?? null;
  return (name: string, useFallback = true): string | null => {
    const score = new Map<string, number>();
    for (const w of words(name)) {
      const o = owner.get(w);
      if (o && o.size === 1) { const id = [...o][0]!; score.set(id, (score.get(id) ?? 0) + 1); }
    }
    const best = [...score.entries()].sort((a, b) => b[1] - a[1])[0];
    return best ? best[0] : useFallback ? fallback : null;
  };
}

type Series = Map<string, number>; // week (Monday) -> value

const seriesValues = (s: Series, endWeek: string, n: number): number[] => Array.from({ length: n }, (_, i) => s.get(addWeeks(endWeek, i - n + 1)) ?? 0);

/** Weekly page views of the category's Wikipedia articles. Free, no key. Returns an empty series if Wikimedia is unreachable. */
async function wikipediaWeekly(articles: string[], from: string, to: string): Promise<Series> {
  const out: Series = new Map();
  const ymd = (d: string) => d.replaceAll("-", "");
  await Promise.all(articles.map(async (title) => {
    // "pl:Taśma_LED" reads the Polish Wikipedia; a plain title reads the English one.
    const project = title.startsWith("pl:") ? "pl.wikipedia" : "en.wikipedia";
    const name = title.replace(/^(pl|en):/, "");
    {
      try {
        const res = await fetch(`https://wikimedia.org/api/rest_v1/metrics/pageviews/per-article/${project}/all-access/user/${encodeURIComponent(name)}/daily/${ymd(from)}/${ymd(to)}`, { headers: { "User-Agent": "acezilla-trends/1.0" }, next: { revalidate: 3600 } });
        if (!res.ok) return;
        const json = (await res.json()) as { items?: { timestamp: string; views: number }[] };
        for (const it of json.items ?? []) {
          const day = `${it.timestamp.slice(0, 4)}-${it.timestamp.slice(4, 6)}-${it.timestamp.slice(6, 8)}`;
          const w = weekStart(day);
          out.set(w, (out.get(w) ?? 0) + it.views);
        }
      } catch { /* a missing signal must never break the job */ }
    }
  }));
  return out;
}

/** Weekly clicks on our own campaigns whose name belongs to the category ("Your ads"; this is our response, not the market). */
function ownAdsWeekly(rows: { campaignName: string; date: string; clicks: number }[], categoryId: string, classify: (n: string, fallback?: boolean) => string | null): Series {
  const out: Series = new Map();
  for (const r of rows) {
    if (classify(r.campaignName, false) !== categoryId) continue;
    const w = weekStart(r.date);
    out.set(w, (out.get(w) ?? 0) + r.clicks);
  }
  return out;
}

export interface WeekScore { week: string; score: number; direction: Direction; confidence: Confidence; sources: SignalScore[] }

/** The score for every week of the last WEEKS, each using only data up to that week, so the sparkline is an honest history. */
export function scoreHistory(inputs: { source: SignalSource; series: Series }[], lastWeek: string): WeekScore[] {
  const out: WeekScore[] = [];
  for (let i = WEEKS - 1; i >= 0; i--) {
    const w = addWeeks(lastWeek, -i);
    const sources: SignalScore[] = [];
    for (const inp of inputs) {
      const vals = seriesValues(inp.series, w, 12);
      const have = vals.filter((v) => v > 0).length;
      const s = have >= 6 ? scoreSeries(vals) : null;
      if (s !== null) sources.push({ source: inp.source, score: s, weeks: have });
    }
    const c = composite(sources);
    if (c) out.push({ week: w, score: c.score, direction: directionOf(c.score), confidence: confidenceOf(sources), sources });
  }
  return out;
}

export async function loadCategorySales(supabase: SupabaseClient, workspaceId: string, cats: Category[]) {
  const since = `${addWeeks(weekStart(new Date()), -WEEKS)}T00:00:00Z`;
  const [{ data: lines }, { data: maps }, vat] = await Promise.all([
    supabase.from("order_line").select("platform,offer_id,name,qty,unit_price,bought_at").eq("workspace_id", workspaceId).gte("bought_at", since).limit(20000),
    supabase.from("product_category").select("source,external_id,category_id").eq("workspace_id", workspaceId),
    loadVatRate(supabase, workspaceId),
  ]);
  const map = new Map((maps ?? []).map((m) => [`${m.source}:${m.external_id}`, m.category_id as string]));
  const classify = classifier(cats);
  const byCat = new Map<string, Map<string, { revenue: number; units: number }>>();
  const toMap: { workspace_id: string; source: string; external_id: string; category_id: string }[] = [];
  const seen = new Set<string>();
  for (const l of lines ?? []) {
    const key = `${l.platform}:${l.offer_id}`;
    let cat = map.get(key);
    if (!cat) {
      cat = classify(l.name as string) ?? undefined;
      if (cat && !seen.has(key)) { seen.add(key); toMap.push({ workspace_id: workspaceId, source: l.platform as string, external_id: l.offer_id as string, category_id: cat }); }
    }
    if (!cat) continue;
    const gross = Number(l.qty) * Number(l.unit_price);
    const net = l.platform === "allegro" && vat > 0 ? gross / (1 + vat) : gross;
    const w = weekStart(l.bought_at as string);
    const m = byCat.get(cat) ?? byCat.set(cat, new Map()).get(cat)!;
    const cur = m.get(w) ?? { revenue: 0, units: 0 };
    cur.revenue += net; cur.units += Number(l.qty);
    m.set(w, cur);
  }
  if (toMap.length) await createAdminClient().from("product_category").upsert(toMap, { onConflict: "workspace_id,source,external_id", ignoreDuplicates: true });
  return { byCat, lineCount: (lines ?? []).length, autoMapped: toMap.length };
}

export interface BoardRow {
  category: Category;
  latest: { week: string; score: number; direction: Direction; confidence: Confidence; sources_used: number; rationale: { sources?: SignalScore[] } } | null;
  history: { week: string; score: number }[];
  previous: number | null;
}

export async function loadBoard(supabase: SupabaseClient, workspaceId: string): Promise<{ rows: BoardRow[]; week: string | null }> {
  const cats = await ensureCategories(supabase, workspaceId);
  const { data } = await supabase.from("trend_scores").select("category_id,week,composite_score,direction,confidence,sources_used,rationale").eq("workspace_id", workspaceId).order("week");
  const by = new Map<string, NonNullable<typeof data>>();
  for (const r of data ?? []) (by.get(r.category_id as string) ?? by.set(r.category_id as string, []).get(r.category_id as string)!).push(r);
  const rows = cats.map<BoardRow>((category) => {
    const h = by.get(category.id) ?? [];
    const last = h.at(-1);
    return {
      category,
      latest: last ? { week: last.week as string, score: Number(last.composite_score), direction: last.direction as Direction, confidence: last.confidence as Confidence, sources_used: Number(last.sources_used), rationale: (last.rationale as { sources?: SignalScore[] }) ?? {} } : null,
      history: h.map((r) => ({ week: r.week as string, score: Number(r.composite_score) })),
      previous: h.length > 1 ? Number(h[h.length - 2]!.composite_score) : null,
    };
  });
  const week = rows.map((r) => r.latest?.week).filter((w): w is string => !!w).sort().at(-1) ?? null;
  return { rows, week };
}

/**
 * Keyword Planner volumes for every niche keyword at once, through the workspace's Google Ads login (read-only).
 * Any failure (no Google connection, no Keyword Planner access) means no Google search signal this week, never a failed job.
 */
async function keywordVolumes(admin: SupabaseClient, workspaceId: string, keywords: string[]): Promise<{ volumes: KeywordVolume[]; error: string | null }> {
  try {
    const { data: conns } = await admin.from("connection").select("id,token_enc,status").eq("workspace_id", workspaceId).eq("platform", "google").neq("status", "needs_reauth");
    if (!conns?.length || !process.env.GOOGLE_CLIENT_ID || !process.env.GOOGLE_CLIENT_SECRET) return { volumes: [], error: "No Google Ads connection" };
    let lastError: string | null = null;
    for (const c of conns) {
      try {
        const accessToken = await refreshGoogleAccessToken({ clientId: process.env.GOOGLE_CLIENT_ID, clientSecret: process.env.GOOGLE_CLIENT_SECRET, refreshToken: decryptToken(c.token_enc as string) });
        const o = { accessToken, version: process.env.GOOGLE_ADS_API_VERSION || undefined };
        const { data: picked } = await admin.from("ad_account").select("external_id").eq("connection_id", c.id);
        const ids = (picked ?? []).map((r) => String(r.external_id).replace("google-acct-", ""));
        const accounts = await listGoogleAdAccounts(o);
        const account = accounts.find((a) => ids.includes(a.id)) ?? accounts[0];
        if (!account) continue;
        return { volumes: await fetchKeywordVolumes(o, account, keywords), error: null };
      } catch (e) { lastError = e instanceof Error ? e.message : String(e); }
    }
    return { volumes: [], error: lastError ?? "No readable Google Ads account" };
  } catch (e) { return { volumes: [], error: e instanceof Error ? e.message : String(e) }; }
}

/** Everything the weekly job does for one workspace: fetch signals, score 26 weeks, draft budget ideas, judge past calls. */
export async function runTrendJob(workspaceId: string): Promise<{ categories: number; scores: number; drafts: number; judged: number }> {
  const admin = createAdminClient();
  const cats = await ensureCategories(admin, workspaceId);
  const lastWeek = addWeeks(weekStart(new Date()), -1); // the last full week
  const from = addWeeks(lastWeek, -(WEEKS + 12));
  const classify = classifier(cats);
  const adRows = await loadAdRows(admin, workspaceId);
  const market = await marketFor(admin, workspaceId);

  // TikTok trending hashtags are read for all of Poland at once, not per niche; each niche picks the hashtags that match its keywords.
  const { data: tt } = await admin.from("market_snapshot").select("week,offers").eq("workspace_id", workspaceId).eq("marketplace", "tiktok").order("scanned_at").limit(500);
  const tiktokSnaps = (tt ?? []).map((s) => ({ week: s.week as string, tags: ((s.offers as { id: string; views?: number | null }[]) ?? []).map((o) => ({ tag: o.id, views: o.views ?? null })) }));
  const kp = await keywordVolumes(admin, workspaceId, cats.flatMap((c) => c.keywords));
  if (kp.error) console.warn("[trends] Keyword Planner unavailable:", kp.error.slice(0, 200));
  const kpByKeyword = new Map(kp.volumes.map((v) => [v.keyword.toLowerCase(), v]));
  let scoreCount = 0;
  const latestByCat = new Map<string, WeekScore>();
  for (const c of cats) {
    let bySource: Partial<Record<SignalSource, Series>>;
    const kw = c.keywords.filter((k) => /\s/.test(k) || k.length > 5);
    const [wiki, trends, news, yt] = await Promise.all([
      c.wiki_articles.length ? wikipediaWeekly(c.wiki_articles, from, addWeeks(lastWeek, 1)) : Promise.resolve(new Map() as Series),
      googleTrendsWeekly(kw, market),
      newsWeekly(kw, lastWeek, market),
      youtubeWeekly(kw, lastWeek, market),
    ]);
    const own = ownAdsWeekly(adRows, c.id, classify);
    const { data: snaps } = await admin.from("market_snapshot").select("keyword,week,scanned_at,offers,marketplace,offer_total").eq("workspace_id", workspaceId).eq("category_id", c.id).order("scanned_at").limit(3000);
    const demand = (market: string) => weeklySoldGain((snaps ?? []).filter((s) => s.marketplace === market).map((s) => ({ keyword: s.keyword as string, week: s.week as string, scannedAt: s.scanned_at as string, offers: ((s.offers as { id: string; sold: number | null; kind?: "recent" | "total" | null }[]) ?? []).map((o) => ({ id: o.id, sold: o.sold, kind: o.kind ?? null })) })) as ScanSnapshot[]);
    const allegro = demand("allegro"), amazon = demand("amazon"), ali = demand("aliexpress");
    const meta = weeklyLevel((snaps ?? []).filter((s) => s.marketplace === "meta_ads").map((s) => ({ keyword: s.keyword as string, week: s.week as string, total: s.offer_total === null ? null : Number(s.offer_total) })));
    const tiktok = nicheHashtagViews(tiktokSnaps, c.keywords);
    // Google searches in Poland: each keyword's monthly volume spread over weeks, keywords added up.
    const searchDemand: Series = new Map();
    for (const k of c.keywords) {
      const v = kpByKeyword.get(k.trim().toLowerCase());
      if (!v) continue;
      for (const [w, n] of monthlyToWeekly(v.months, from, lastWeek)) searchDemand.set(w, (searchDemand.get(w) ?? 0) + n);
    }
    bySource = { google_keywords: searchDemand, allegro_market: allegro, amazon_pl: amazon, aliexpress: ali, meta_ad_library: meta, tiktok_trends: tiktok, wikipedia_views: wiki, google_trends: trends, news_pl: news, youtube: yt, tiktok_own_ads: own };
    const inputs = (Object.entries(bySource) as [SignalSource, Series][]).map(([source, series]) => ({ source, series })).filter((i) => i.series.size > 0);
    const suggestions = kw[0] ? await googleSuggestions(kw[0], market) : [];
    const hist = scoreHistory(inputs, lastWeek);
    if (!hist.length) continue;
    await admin.from("trend_scores").upsert(hist.map((h) => ({ workspace_id: workspaceId, category_id: c.id, week: h.week, composite_score: h.score, direction: h.direction, confidence: h.confidence, sources_used: h.sources.length, rationale: { sources: h.sources } })), { onConflict: "category_id,week" });
    const last = hist.at(-1)!;
    latestByCat.set(c.id, last);
    scoreCount += hist.length;
    await admin.from("trend_signals").upsert(last.sources.map((s) => ({ workspace_id: workspaceId, category_id: c.id, week: last.week, source: s.source, raw_value: seriesValues(bySource[s.source] ?? new Map(), last.week, 1)[0] ?? 0, normalized_score: s.score, detail: { weeks: s.weeks, ...(s.source === "google_trends" ? { suggestions } : {}) } })), { onConflict: "category_id,week,source" });
  }

  // Draft budget ideas from the latest week. Return per platform is account-wide (campaigns are not split by category yet).
  let drafts = 0;
  if (latestByCat.size) {
    const d = adRows.length ? buildDashboard(adRows, { windowDays: 30, endDate: undefined }) : null;
    const orders = await loadOrders(admin, workspaceId, addWeeks(weekStart(new Date()), -5));
    const attr = buildAttribution({ platforms: d?.platforms ?? [], campaigns: d?.campaigns ?? [], orders, nonReporting: ["allegro"] });
    const { data: plan } = await admin.from("strategy_plan").select("margin,cushion,aov").eq("workspace_id", workspaceId).maybeSingle();
    const t = plan?.margin ? targets(Number(plan.margin), Number(plan.cushion ?? 0.2), Number(plan.aov ?? 0)) : null;
    const platforms = attr.channels.filter((c) => ["meta", "google", "tiktok"].includes(c.platform)).map((c) => ({ platform: c.platform as "meta" | "google" | "tiktok", spend: c.spend, modeledRoas: c.storeRoas, platformRoas: c.platformRoas }));
    for (const c of cats) {
      const l = latestByCat.get(c.id);
      if (!l) continue;
      const ideas = suggestShifts({ direction: l.direction, confidence: l.confidence, score: l.score, platforms, breakEvenRoas: t?.breakEvenRoas ?? null });
      if (!ideas.length) continue;
      const { error } = await admin.from("budget_recommendations").upsert(ideas.map((i) => ({ workspace_id: workspaceId, category_id: c.id, week: l.week, platform: i.platform, suggested_shift_pct: i.pct, rationale: i.rationale })), { onConflict: "category_id,week,platform", ignoreDuplicates: true });
      if (!error) drafts += ideas.length;
    }
  }

  // Was last week's call right? Compare the score's direction at week w with what sales did from w to w+1.
  const sales = await loadCategorySales(admin, workspaceId, cats);
  let judged = 0;
  for (const c of cats) {
    const m = sales.byCat.get(c.id);
    if (!m) continue;
    const { data: sc } = await admin.from("trend_scores").select("week,direction").eq("category_id", c.id).order("week");
    const rows = [];
    for (const s of sc ?? []) {
      const next = addWeeks(s.week as string, 1);
      if (next > lastWeek) continue;
      const act = actualDirection(m.get(s.week as string)?.revenue ?? 0, m.get(next)?.revenue ?? 0);
      if (act) rows.push({ workspace_id: workspaceId, category_id: c.id, week: s.week, predicted_direction: s.direction, actual_direction: act, hit: s.direction === act });
    }
    if (rows.length) { await admin.from("prediction_accuracy").upsert(rows, { onConflict: "category_id,week" }); judged += rows.length; }
    await admin.from("sales_actuals").upsert([...m.entries()].map(([week, v]) => ({ workspace_id: workspaceId, category_id: c.id, week, channel: "allegro", revenue: Math.round(v.revenue * 100) / 100, units: v.units })), { onConflict: "category_id,week,channel" });
  }
  return { categories: cats.length, scores: scoreCount, drafts, judged };
}
