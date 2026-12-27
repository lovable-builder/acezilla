import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import {
  ALERT_LEVELS, CLASSIFY_SCHEMA, CLASSIFY_SYSTEM, RADAR_CATEGORIES, RADAR_WINDOWS, aggregateHits, buildClassifyPrompt, classifyRise, parseClassify,
  calibrationFrom, emptyStats, forecastTerm, mergeStats, radarLevel, radarRank, scoreForecast,
  MARKETS, marketOf, type Market,
  type ForecastStats, type RadarForecast, type RadarWindow, type RiseShape, type RisingHit, type TermHits,
} from "@acezilla/models";
import { marketTempHistory } from "@/lib/weather";
import { marketFor } from "@/lib/market";
import type { JsonSchema } from "@acezilla/llm";
import { getLlm } from "@/lib/llm";
import { googleTrends5y, trendsCookie, trendsRising } from "@/lib/signals";

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const DAYS_KEPT = 14;
/** Terms whose 5-year shape is fetched per run (each costs about 3 Google calls). */
const SHAPES_PER_RUN = 30;
const SHAPE_FRESH_DAYS = 3;

/** One sweep of Google's rising searches over every radar category and window. Stops early when Google blocks us. */
export async function sweepGoogle(deadline: number, m: Market = MARKETS.PL): Promise<{ hits: RisingHit[]; asked: number; failed: number }> {
  const cookie = await trendsCookie(m);
  if (!cookie) return { hits: [], asked: 0, failed: 1 };
  const hits: RisingHit[] = [];
  let asked = 0, failed = 0, inARow = 0;
  for (const window of RADAR_WINDOWS) {
    for (const c of RADAR_CATEGORIES) {
      if (Date.now() > deadline || inARow >= 4) return { hits, asked, failed };
      asked++;
      try { hits.push(...(await trendsRising(cookie, c.id, window, m))); inARow = 0; }
      catch { failed++; inARow++; await sleep(4000); }
      await sleep(1100);
    }
  }
  return { hits, asked, failed };
}

const today = () => new Date().toISOString().slice(0, 10);
const daysAgo = (n: number) => new Date(Date.now() - n * 86400e3).toISOString().slice(0, 10);

/** Words and brands the workspace already watches: they are not news to the radar. */
export async function watchedTerms(admin: SupabaseClient, ws: string): Promise<{ watched: Set<string>; niches: string[] }> {
  const [{ data: kw }, { data: cats }, { data: brands }] = await Promise.all([
    admin.from("keyword_check").select("keyword").eq("workspace_id", ws).eq("tracked", true),
    admin.from("categories").select("name,keywords").eq("workspace_id", ws),
    admin.from("brand_watch").select("brand").eq("workspace_id", ws),
  ]);
  const watched = new Set<string>();
  for (const k of kw ?? []) watched.add(String(k.keyword).toLowerCase());
  for (const c of cats ?? []) for (const k of (c.keywords as string[] | null) ?? []) watched.add(k.toLowerCase());
  for (const b of brands ?? []) watched.add(String(b.brand).toLowerCase());
  const niches = (cats ?? []).map((c) => `${c.name as string}: ${((c.keywords as string[] | null) ?? []).slice(0, 4).join(", ")}`);
  return { watched, niches };
}

/** Stores one sweep for a workspace, sorts new terms with the AI, reads the 5-year shape of the strongest, and sets alert levels. */
export async function scoreRadar(admin: SupabaseClient, ws: string, hits: RisingHit[], deadline: number) {
  const day = today();
  const market = await marketFor(admin, ws);
  // 1. Today's hits (one row per term, window and category; the highest growth wins).
  const rows = new Map<string, { workspace_id: string; term: string; day: string; time_window: RadarWindow; category_id: number; growth: number; breakout: boolean }>();
  for (const h of hits) {
    const key = `${h.term}|${h.window}|${h.categoryId}`;
    const prev = rows.get(key);
    if (!prev || h.growth > prev.growth) rows.set(key, { workspace_id: ws, term: h.term, day, time_window: h.window, category_id: h.categoryId, growth: Math.min(h.growth, 2_000_000_000), breakout: h.breakout });
  }
  if (rows.size) {
    const { error } = await admin.from("radar_hit").upsert([...rows.values()], { onConflict: "workspace_id,term,day,time_window,category_id" });
    if (error) throw new Error(error.message);
  }
  await admin.from("radar_hit").delete().eq("workspace_id", ws).lt("day", daysAgo(60));

  // 2. Roll up the last two weeks, without the terms already watched.
  const { data: recent } = await admin.from("radar_hit").select("term,day,time_window,category_id,growth,breakout").eq("workspace_id", ws).gte("day", daysAgo(DAYS_KEPT)).limit(10000);
  const { watched, niches } = await watchedTerms(admin, ws);
  const agg = aggregateHits((recent ?? []).map((r) => ({ term: r.term as string, day: r.day as string, window: r.time_window as RadarWindow, categoryId: Number(r.category_id), growth: Number(r.growth), breakout: !!r.breakout })))
    .filter((t) => !watched.has(t.term));
  if (!agg.length) return { stored: rows.size, terms: 0, classified: 0, shaped: 0, alerts: 0 };

  const { data: known } = await admin.from("radar_term").select("term,first_seen,classified,product,fits,shape,shape_at,status,alerted_at,level").eq("workspace_id", ws).in("term", agg.map((t) => t.term));
  const byTerm = new Map((known ?? []).map((k) => [k.term as string, k]));
  const aggBy = new Map(agg.map((t) => [t.term, t]));
  // The columns every upsert row needs (the row already exists after the first upsert below).
  const core = (term: string) => {
    const t = aggBy.get(term);
    const last = t?.lastSeen ?? day;
    return { workspace_id: ws, term, first_seen: (byTerm.get(term)?.first_seen as string | undefined) ?? last, last_seen: last };
  };
  await admin.from("radar_term").upsert(agg.map((t) => ({
    workspace_id: ws, term: t.term, first_seen: (byTerm.get(t.term)?.first_seen as string | undefined) ?? t.lastSeen, last_seen: t.lastSeen,
    windows: t.windows, category_ids: t.categoryIds, days_seen: t.days, best_growth: Math.min(t.bestGrowth, 2_000_000_000), breakout: t.breakout, updated_at: new Date().toISOString(),
  })), { onConflict: "workspace_id,term" });

  // 3. The AI sorts new terms: product or not, which category, does it fit the shop. Two calls at most per run.
  let classified = 0;
  const todo = agg.filter((t) => !byTerm.get(t.term)?.classified).sort((a, b) => b.bestGrowth - a.bestGrowth).map((t) => t.term);
  for (let i = 0; i < Math.min(todo.length, 360) && Date.now() < deadline - 25000; i += 60) {
    const batch = todo.slice(i, i + 60);
    try {
      const out = await getLlm(market).generateJson({ system: CLASSIFY_SYSTEM, user: buildClassifyPrompt(batch, niches), schema: CLASSIFY_SCHEMA as unknown as JsonSchema, maxOutputTokens: 6000, temperature: 0, validate: parseClassify });
      const got = new Map(out.map((c) => [c.term, c]));
      // One write per batch (not one per term): every row has the same columns, so it is a single upsert.
      const rows = batch.map((term) => {
        const c = got.get(term);
        const patch = c ? { classified: true, product: c.product, term_type: c.type, product_category: c.category || null, en: c.en || null, fits: c.fits }
          : { classified: true, product: false, term_type: "other", product_category: null, en: null, fits: null };
        byTerm.set(term, { ...(byTerm.get(term) ?? { term, first_seen: day, shape: null, shape_at: null, status: "new", alerted_at: null }), ...patch } as never);
        classified++;
        return { ...core(term), ...patch };
      });
      await admin.from("radar_term").upsert(rows, { onConflict: "workspace_id,term" });
    } catch (e) { console.warn("[radar] classify failed:", e instanceof Error ? e.message : e); break; }
  }

  // 4. 5-year shape for the strongest products: new, seasonal or cooling.
  let shaped = 0;
  const stale = (at: unknown) => !at || Date.now() - new Date(String(at)).getTime() > SHAPE_FRESH_DAYS * 86400e3;
  // Alerts first (Breaking out, then Spike, then Rising), then the biggest growth.
  const alertOrder = (t: TermHits) => { const i = (ALERT_LEVELS as readonly string[]).indexOf(String(byTerm.get(t.term)?.level ?? "")); return i < 0 ? ALERT_LEVELS.length : i; };
  // Terms without a forecast yet count as stale too, so every product gets one.
  const noForecast = (t: TermHits) => !(byTerm.get(t.term)?.shape as RiseShape | null)?.forecast;
  const needShape = agg
    .filter((t) => byTerm.get(t.term)?.product === true && (stale(byTerm.get(t.term)?.shape_at) || noForecast(t)))
    .sort((a, b) => alertOrder(a) - alertOrder(b) || Number(noForecast(b)) - Number(noForecast(a)) || b.bestGrowth - a.bestGrowth)
    .slice(0, SHAPES_PER_RUN);
  // The forecaster: weather history for the market, and what earlier forecasts got wrong (the workspace's track record).
  const [temps, { data: modelRow }] = needShape.length
    ? await Promise.all([marketTempHistory(market), admin.from("radar_model").select("stats").eq("workspace_id", ws).maybeSingle()])
    : [[], { data: null }];
  let stats: ForecastStats = (modelRow?.stats as ForecastStats | null) ?? emptyStats();
  const calib = calibrationFrom(stats);
  let scored = false;
  for (const t of needShape) {
    if (Date.now() > deadline - 15000) break;
    const series = await googleTrends5y(t.term, market);
    if (series.size) {
      const old = (byTerm.get(t.term)?.shape as RiseShape | null)?.forecast as RadarForecast | null | undefined;
      if (old?.weeks?.length) { stats = mergeStats(stats, scoreForecast(old, series)); scored = true; }
      let forecast: RadarForecast | null = null;
      try { forecast = forecastTerm(series, { temps, calib }); } catch (e) { console.warn("[radar] forecast failed:", t.term, e instanceof Error ? e.message : e); }
      const shape: RiseShape = { ...classifyRise(series), forecast };
      await admin.from("radar_term").update({ shape, shape_at: new Date().toISOString() }).eq("workspace_id", ws).eq("term", t.term);
      byTerm.set(t.term, { ...(byTerm.get(t.term) as object), shape, shape_at: new Date().toISOString() } as never);
      shaped++;
    }
    await sleep(1200);
  }
  if (scored) await admin.from("radar_model").upsert({ workspace_id: ws, stats, updated_at: new Date().toISOString() }, { onConflict: "workspace_id" });

  // 5. Alert level and rank for every term seen in the last two weeks; older ones go quiet.
  let alerts = 0;
  const levelRows = agg.map((t) => {
    const k = byTerm.get(t.term);
    const level = radarLevel(t, (k?.shape as RiseShape | null) ?? null);
    const isAlert = ALERT_LEVELS.includes(level) && k?.product === true && k?.status === "new";
    let alertedAt = (k?.alerted_at as string | null | undefined) ?? null;
    if (isAlert && !alertedAt) { alertedAt = new Date().toISOString(); alerts++; }
    return { ...core(t.term), level, rank: Math.round(radarRank(level, (k?.fits as boolean | null) ?? null, t.bestGrowth)), alerted_at: alertedAt };
  });
  // A few large writes instead of one request per term (keeps the database's request log small).
  for (let i = 0; i < levelRows.length; i += 500) await admin.from("radar_term").upsert(levelRows.slice(i, i + 500), { onConflict: "workspace_id,term" });
  await admin.from("radar_term").update({ level: "quiet", rank: 0 }).eq("workspace_id", ws).lt("last_seen", daysAgo(DAYS_KEPT));
  return { stored: rows.size, terms: agg.length, classified, shaped, alerts };
}

/** The whole daily run: one Google sweep per market the workspaces research (the sweep time is shared), then scoring for every workspace. */
export async function runRadar(admin: SupabaseClient, workspaces: { id: string; country: string | null }[], budgetMs = 270000) {
  const deadline = Date.now() + budgetMs;
  const markets = [...new Set(workspaces.map((w) => marketOf(w.country).code))].map((c) => MARKETS[c]);
  const sweepEnd = deadline - 90000;
  const sweeps = new Map<string, Awaited<ReturnType<typeof sweepGoogle>>>();
  for (const [i, m] of markets.entries()) {
    const share = (sweepEnd - Date.now()) / (markets.length - i);
    sweeps.set(m.code, await sweepGoogle(Date.now() + share, m));
  }
  const out: Record<string, unknown> = Object.fromEntries([...sweeps].map(([c, s]) => [c, { asked: s.asked, failed: s.failed, hits: s.hits.length }]));
  for (const w of workspaces) {
    try { out[w.id] = await scoreRadar(admin, w.id, sweeps.get(marketOf(w.country).code)?.hits ?? [], deadline); } catch (e) { out[w.id] = { error: e instanceof Error ? e.message : "failed" }; }
  }
  return out;
}

/**
 * Forecasts the finds you picked (at most 40 a time): reads each one's 5-year history and builds its forecast, alerts and
 * finds that fit the shop first, as many as fit before the deadline. Scores earlier forecasts on the way, like the daily
 * run. Stops when Google starts refusing. Returns how many were done and how many are still missing.
 */
export async function backfillForecasts(admin: SupabaseClient, ws: string, deadline: number, only: string[], max = 40): Promise<{ done: number; missing: number; blocked: boolean }> {
  if (!only.length) return { done: 0, missing: 0, blocked: false };
  const { data } = await admin.from("radar_term").select("term,level,fits,rank,shape").eq("workspace_id", ws).in("term", only.slice(0, max));
  const order = (l: string) => { const i = (ALERT_LEVELS as readonly string[]).indexOf(l); return i >= 0 ? i : l === "seasonal" ? 3 : l === "cooling" ? 4 : l === "quiet" ? 6 : 5; };
  const todo = (data ?? [])
    .sort((a, b) => order(String(a.level)) - order(String(b.level)) || Number(!!b.fits) - Number(!!a.fits) || Number(b.rank ?? 0) - Number(a.rank ?? 0));
  if (!todo.length) return { done: 0, missing: 0, blocked: false };
  const market = await marketFor(admin, ws);
  const [temps, { data: modelRow }] = await Promise.all([marketTempHistory(market), admin.from("radar_model").select("stats").eq("workspace_id", ws).maybeSingle()]);
  let stats: ForecastStats = (modelRow?.stats as ForecastStats | null) ?? emptyStats();
  const calib = calibrationFrom(stats);
  let done = 0, empty = 0, scored = false;
  for (const r of todo.slice(0, max)) {
    if (Date.now() > deadline - 10000 || empty >= 4) break;
    const series = await googleTrends5y(r.term as string, market);
    if (!series.size) { empty++; await sleep(3000); continue; }
    empty = 0;
    const old = (r.shape as RiseShape | null)?.forecast as RadarForecast | null | undefined;
    if (old?.weeks?.length) { stats = mergeStats(stats, scoreForecast(old, series)); scored = true; }
    let forecast: RadarForecast | null = null;
    try { forecast = forecastTerm(series, { temps, calib }); } catch (e) { console.warn("[radar] forecast failed:", r.term, e instanceof Error ? e.message : e); }
    const shape: RiseShape = { ...classifyRise(series), forecast };
    await admin.from("radar_term").update({ shape, shape_at: new Date().toISOString() }).eq("workspace_id", ws).eq("term", r.term as string);
    done++;
    await sleep(1200);
  }
  if (scored) await admin.from("radar_model").upsert({ workspace_id: ws, stats, updated_at: new Date().toISOString() }, { onConflict: "workspace_id" });
  return { done, missing: todo.length - done, blocked: empty >= 4 };
}
