import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { JsonSchema } from "@acezilla/llm";
import {
  ABROAD_CLASSIFY_SYSTEM, CLASSIFY_SCHEMA, MARKETS, RADAR_CATEGORIES, RISING_TO_HOME_SCHEMA, buildClassifyPrompt, parseClassify, TWIN_SCHEMA, TWIN_SYSTEM, abroadScore, arrival, buildRisingToHomePrompt, buildTwinPrompt, marketLag, parseRisingToHome,
  parseTrendsWeekly, parseTwins, readLead, risingToHomeSystem, trendsFallbacks,
  type LeadGeo, type LeadReading, type Market, type MarketCode, type PrepEvent, type PrepStep, type Weekly,
} from "@acezilla/models";
import { takeAiQuota } from "@/lib/ai-guard";
import { likeExact, normKeyword } from "@/lib/explorer";
import { getLlm } from "@/lib/llm";
import { marketFor } from "@/lib/market";
import { ensureCategories, seedNiches } from "@/lib/trends";
import { trendsCookie, trendsRising } from "@/lib/signals";
import { MONTHLY_CREDITS, TRENDS_CREDITS, creditsUsed, logCredits, trendsOverTime } from "@/lib/firecrawl";

/**
 * Coming from abroad: the home market's keywords (Poland or Germany; tracked ones and the niche keywords), the phrase shoppers in the US and the UK
 * use for the same product, five years of Google Trends there (read through Firecrawl when you press Read now), and the comparison with home.
 * Read-only towards every platform: it only reads Google Trends and acezilla's own scans.
 */

export const LEAD_GEOS: LeadGeo[] = ["US", "GB"];
export const GEO_NAME: Record<LeadGeo, string> = { US: "the US", GB: "the UK" };
const MAX_KEYWORDS = 25;
/** Rising searches abroad watched like keywords: the newest ones, on top of the 25. */
const MAX_RISING = 30;
const PROMOTE_PER_RUN = 15;
const FRESH_DAYS = 7;

const GEO_LANG: Record<LeadGeo, string> = { US: "en-US", GB: "en-GB" };
const SWEEP_EVERY_H = 12;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * The broad read, like Trend radar's "Here now" but in the US and the UK: Google's rising searches (last month) in every
 * radar product category, no keywords. Stored in abroad_rising (shared), at most once every 20 hours. Stops when Google blocks.
 */
export async function sweepAbroad(admin: SupabaseClient, deadline: number): Promise<{ read: number; failed: number; products?: number; skipped?: string }> {
  const r = await sweepGoogleAbroad(admin, deadline);
  await collectNearRising(admin);
  const products = await classifyAbroad(admin, deadline + 60_000);
  return { ...r, products };
}

/**
 * The AI keeps only sellable products and names each one's own product category (Google's category lists are loose: news,
 * games, recipes and "best X" searches land anywhere). A term already judged before is copied, not asked again.
 */
async function classifyAbroad(admin: SupabaseClient, deadline: number): Promise<number> {
  const { data: todo } = await admin.from("abroad_rising").select("term").eq("classified", false).limit(3000);
  const terms = [...new Set((todo ?? []).map((t) => String(t.term)))];
  if (!terms.length) return 0;
  const { data: known } = await admin.from("abroad_rising").select("term,product,product_category").eq("classified", true).in("term", terms.slice(0, 500));
  const done = new Map((known ?? []).map((k) => [String(k.term), { product: !!k.product, category: (k.product_category as string | null) ?? null }]));
  const ask = terms.filter((t) => !done.has(t));
  for (let i = 0; i < ask.length && Date.now() < deadline; i += 60) {
    const batch = ask.slice(i, i + 60);
    try {
      const out = await getLlm(MARKETS.PL).generateJson({ system: ABROAD_CLASSIFY_SYSTEM, user: buildClassifyPrompt(batch, []), schema: CLASSIFY_SCHEMA as unknown as JsonSchema, maxOutputTokens: 6000, temperature: 0, validate: parseClassify });
      const got = new Map(out.map((c) => [c.term, c]));
      for (const t of batch) { const c = got.get(t); done.set(t, { product: !!c?.product, category: c?.product ? c.category || null : null }); }
    } catch (e) { console.warn(`[abroad] classify batch skipped: ${e instanceof Error ? e.message : String(e)}`); }
  }
  let products = 0;
  const byVerdict = new Map<string, string[]>();
  for (const t of terms) {
    const d = done.get(t);
    if (!d) continue;
    if (d.product) products++;
    const key = JSON.stringify([d.product, d.category]);
    byVerdict.set(key, [...(byVerdict.get(key) ?? []), t]);
  }
  for (const [key, list] of byVerdict) {
    const [product, category] = JSON.parse(key) as [boolean, string | null];
    for (let i = 0; i < list.length; i += 200) await admin.from("abroad_rising").update({ classified: true, product, product_category: category }).eq("classified", false).in("term", list.slice(i, i + 200));
  }
  return products;
}

/** Google's rising searches next to the watched keywords (abroad_trend.rising) join abroad_rising as category 0, so they pass the same product check. */
async function collectNearRising(admin: SupabaseClient): Promise<void> {
  const since = new Date(Date.now() - 8 * 86400000).toISOString();
  const [{ data: reads }, { data: have }] = await Promise.all([
    admin.from("abroad_trend").select("geo,rising").in("geo", LEAD_GEOS).gte("read_at", since),
    admin.from("abroad_rising").select("geo,term").gte("read_at", since).limit(5000),
  ]);
  const seen = new Set((have ?? []).map((h) => `${h.geo}|${h.term}`));
  const rows: Record<string, unknown>[] = [];
  for (const r of reads ?? []) for (const q of ((r.rising as { query: string; value: number | null; breakout: boolean }[] | null) ?? [])) {
    const term = normKeyword(String(q.query ?? "")).slice(0, 80);
    const key = `${r.geo}|${term}`;
    if (term.length < 2 || seen.has(key)) continue;
    seen.add(key); rows.push({ geo: r.geo, category_id: 0, term, growth: q.value ?? null, breakout: !!q.breakout });
  }
  for (let i = 0; i < rows.length; i += 500) await admin.from("abroad_rising").insert(rows.slice(i, i + 500));
}

async function sweepGoogleAbroad(admin: SupabaseClient, deadline: number): Promise<{ read: number; failed: number; skipped?: string }> {
  const { data: last } = await admin.from("abroad_rising").select("read_at").neq("category_id", 0).order("read_at", { ascending: false }).limit(1);
  if (last?.[0] && Date.now() - Date.parse(String(last[0].read_at)) < SWEEP_EVERY_H * 3600000) return { read: 0, failed: 0, skipped: "read in the last 20 hours" };
  let read = 0, failed = 0;
  for (const geo of LEAD_GEOS) {
    const m = { code: geo, lang: GEO_LANG[geo] };
    const cookie = await trendsCookie(m);
    if (!cookie) { failed += RADAR_CATEGORIES.length; continue; }
    if (geo !== LEAD_GEOS[0]) await sleep(15000); // a pause between countries, so Google does not block the second one
    let inARow = 0;
    for (const c of RADAR_CATEGORIES) {
      if (Date.now() > deadline || inARow >= 4) break;
      try {
        const hits = await trendsRising(cookie, c.id, "today 1-m", m);
        if (hits.length) await admin.from("abroad_rising").insert(hits.map((h) => ({ geo, category_id: c.id, term: h.term, growth: Number.isFinite(h.growth) ? Math.round(Math.min(h.growth, 2e9)) : null, breakout: h.breakout })));
        read++; inARow = 0;
      } catch { failed++; inARow++; await sleep(4000); }
      await sleep(1100);
    }
  }
  await admin.from("abroad_rising").delete().lt("read_at", new Date(Date.now() - 30 * 86400000).toISOString());
  return { read, failed };
}

/** The newest category-wide rising searches abroad (last 8 days), one per country and search, the strongest kept. */
async function categoryRising(db: SupabaseClient): Promise<{ query: string; geo: LeadGeo; breakout: boolean; value: number; category: string }[]> {
  const { data } = await db.from("abroad_rising").select("geo,term,growth,breakout,product_category").eq("product", true).gte("read_at", new Date(Date.now() - 8 * 86400000).toISOString()).limit(3000);
  const best = new Map<string, { query: string; geo: LeadGeo; breakout: boolean; value: number; category: string }>();
  for (const r of data ?? []) {
    const query = normKeyword(String(r.term)).slice(0, 80);
    if (query.length < 2) continue;
    const key = `${r.geo}|${query}`;
    const row = { query, geo: r.geo as LeadGeo, breakout: !!r.breakout, value: Number(r.growth ?? 0), category: String(r.product_category ?? "") || "Other products" };
    const prev = best.get(key);
    if (!prev || Number(row.breakout) - Number(prev.breakout) > 0 || (row.breakout === prev.breakout && row.value > prev.value)) best.set(key, row);
  }
  return [...best.values()];
}

/**
 * The keywords to watch: tracked research keywords first, then the niche keywords (English seed words left out, at most 25),
 * then up to 15 searches that were rising abroad, in their home-language phrase, so they get the same check.
 */
export async function abroadKeywords(db: SupabaseClient, ws: string): Promise<string[]> {
  const { data: tracked } = await db.from("keyword_check").select("keyword").eq("workspace_id", ws).eq("tracked", true).order("tracked_at", { ascending: false }).limit(MAX_KEYWORDS);
  const cats = await ensureCategories(db, ws);
  const english = new Set(seedNiches("DE").flatMap((n) => n.keywords).filter((k) => /^[a-z0-9 ]+$/.test(k)));
  const all = [...(tracked ?? []).map((t) => String(t.keyword)), ...cats.flatMap((c) => c.keywords)].map(normKeyword).filter((k) => k.length >= 2 && !english.has(k));
  const base = [...new Set(all)].slice(0, MAX_KEYWORDS);
  const { data: rising } = await db.from("keyword_twin").select("keyword").eq("workspace_id", ws).eq("source", "rising").order("created_at", { ascending: false }).limit(MAX_RISING * 2);
  const extra = [...new Set((rising ?? []).map((r) => normKeyword(String(r.keyword))))].filter((k) => k.length >= 2 && !base.includes(k)).slice(0, MAX_RISING);
  return [...base, ...extra];
}

/**
 * The searches rising in the US / UK (Google's "rising" list next to each product) are not just shown as ideas: the
 * strongest new ones are put into the home language by the AI and saved as watched keywords (keyword_twin source
 * 'rising', the phrase abroad = the rising search), so the next read checks the home market for them too. Ones that are
 * not a product are remembered as 'skip' and not asked about again. Returns how many were added.
 */
async function promoteRising(admin: SupabaseClient, ws: string, home: Market, keywords: string[]): Promise<number> {
  const [{ data: reads }, { data: tw }] = await Promise.all([
    admin.from("abroad_trend").select("geo,rising").eq("workspace_id", ws).in("geo", LEAD_GEOS),
    admin.from("keyword_twin").select("keyword,phrase").eq("workspace_id", ws),
  ]);
  const known = new Set([...keywords, ...(tw ?? []).flatMap((t) => [String(t.keyword), String(t.phrase)])].map((x) => x.toLowerCase()));
  const cands = new Map<string, { query: string; geo: LeadGeo; breakout: boolean; value: number }>();
  for (const c of await categoryRising(admin)) if (!known.has(c.query) && !cands.has(c.query)) cands.set(c.query, { query: c.query, geo: c.geo, breakout: c.breakout, value: c.value });
  const top = [...cands.values()].sort((a, b) => Number(b.breakout) - Number(a.breakout) || b.value - a.value).slice(0, PROMOTE_PER_RUN);
  if (!top.length || !(await takeAiQuota(ws, "abroad"))) return 0;
  const queries = top.map((c) => c.query);
  try {
    const out = await getLlm(home).generateJson({ system: risingToHomeSystem(home.adjective, home.name), user: buildRisingToHomePrompt(queries), schema: RISING_TO_HOME_SCHEMA as unknown as JsonSchema, maxOutputTokens: 1500, temperature: 0, validate: (x: unknown) => parseRisingToHome(x, queries) });
    const rows: { workspace_id: string; keyword: string; geo: LeadGeo; phrase: string; source: "rising" | "skip" }[] = [];
    for (const o of out) {
      const c = cands.get(o.query);
      if (!c) continue;
      const local = o.local ? normKeyword(o.local).slice(0, 80) : null;
      // Already watched under that name (or not a product): remember the search so it is not asked about again.
      if (local && local.length >= 2 && !known.has(local)) { known.add(local); rows.push({ workspace_id: ws, keyword: local, geo: c.geo, phrase: c.query, source: "rising" }); }
      else rows.push({ workspace_id: ws, keyword: c.query, geo: c.geo, phrase: c.query, source: "skip" });
    }
    if (rows.length) await admin.from("keyword_twin").upsert(rows, { onConflict: "workspace_id,keyword,geo", ignoreDuplicates: true });
    return rows.filter((r) => r.source === "rising").length;
  } catch (e) {
    console.warn(`[abroad] rising searches not promoted for ${ws}: ${e instanceof Error ? e.message : String(e)}`);
    return 0;
  }
}

/** Twin phrases for these keywords: saved ones (your edits win), the AI for the rest (one call). Germany is a full market of its own, not a lead market here. */
export async function ensureTwins(admin: SupabaseClient, ws: string, keywords: string[]): Promise<Map<string, string>> {
  const { data } = await admin.from("keyword_twin").select("keyword,geo,phrase").eq("workspace_id", ws).in("keyword", keywords);
  const twins = new Map((data ?? []).map((t) => [`${t.keyword}|${t.geo}`, String(t.phrase)]));
  const rows: { workspace_id: string; keyword: string; geo: LeadGeo; phrase: string; source: "niche" | "ai" }[] = [];
  const missing = keywords.filter((k) => LEAD_GEOS.some((g) => !twins.has(`${k}|${g}`)));
  if (missing.length && (await takeAiQuota(ws, "abroad"))) {
    try {
      const out = await getLlm(await marketFor(admin, ws)).generateJson({ system: TWIN_SYSTEM, user: buildTwinPrompt(missing), schema: TWIN_SCHEMA as unknown as JsonSchema, maxOutputTokens: 2000, temperature: 0, validate: (x: unknown) => parseTwins(x, missing) });
      for (const t of out) for (const g of LEAD_GEOS) {
        const key = `${t.keyword}|${g}`;
        if (twins.has(key)) continue;
        const phrase = g === "GB" ? t.uk : t.us;
        twins.set(key, phrase); rows.push({ workspace_id: ws, keyword: t.keyword, geo: g, phrase, source: "ai" });
      }
    } catch (e) { console.warn(`[abroad] twin phrases skipped for ${ws}: ${e instanceof Error ? e.message : String(e)}`); }
  }
  if (rows.length) await admin.from("keyword_twin").upsert(rows, { onConflict: "workspace_id,keyword,geo", ignoreDuplicates: true });
  return twins;
}

/** Most Trends reads one Read now may spend (5 credits each): 80 reads = 400 credits. */
const MAX_READS_PER_RUN = 80;

/**
 * Reads Google Trends through Firecrawl on the server (no Chrome scanner): each keyword's five years in the US and the UK
 * (its twin phrase), and at home when acezilla has no home series yet. Only when you press Read now. Skips reads younger
 * than a week, and never goes past the month's Firecrawl budget (5 credits a read, firecrawl_usage logs them).
 */
export async function readAbroad(admin: SupabaseClient, ws: string, deadline: number): Promise<{ read: number; failed: number; todo: number; keywords: number; promoted: number; credits: number; left: number; stopped?: string }> {
  const key = process.env.FIRECRAWL_API_KEY;
  const market = await marketFor(admin, ws);
  let keywords = await abroadKeywords(admin, ws);
  const promoted = await promoteRising(admin, ws, market, keywords);
  if (promoted) keywords = await abroadKeywords(admin, ws);
  const left0 = MONTHLY_CREDITS - (await creditsUsed(admin));
  const base = { read: 0, failed: 0, todo: 0, keywords: keywords.length, promoted, credits: 0, left: left0 };
  if (!keywords.length) return base;
  if (!key) return { ...base, stopped: "FIRECRAWL_API_KEY is not set" };
  const twins = await ensureTwins(admin, ws, keywords);
  const home = market.code;
  const [{ data: read }, { data: checks }] = await Promise.all([
    admin.from("abroad_trend").select("keyword,geo,read_at").eq("workspace_id", ws).in("keyword", keywords),
    admin.from("keyword_check").select("keyword,demand").eq("workspace_id", ws).in("keyword", keywords),
  ]);
  const fresh = new Set((read ?? []).filter((r) => Date.now() - Date.parse(String(r.read_at)) < FRESH_DAYS * 86400000).map((r) => `${r.keyword}|${r.geo}`));
  const plSeries = new Map((checks ?? []).map((c) => [String(c.keyword), ((c.demand as { trend?: unknown } | null)?.trend as Weekly | undefined) ?? []]));
  const todo: { keyword: string; geo: string; phrase: string }[] = [];
  for (const k of keywords) {
    for (const g of LEAD_GEOS) {
      const phrase = twins.get(`${k}|${g}`);
      if (phrase && !fresh.has(`${k}|${g}`)) todo.push({ keyword: k, geo: g, phrase });
    }
    // Home needs its own five years too, unless your Market research entry already has them.
    if ((plSeries.get(k)?.length ?? 0) < 20 && !fresh.has(`${k}|${home}`)) todo.push({ keyword: k, geo: home, phrase: k });
  }
  const budget = Math.max(0, Math.floor(left0 / TRENDS_CREDITS));
  const run = todo.slice(0, Math.min(MAX_READS_PER_RUN, budget));
  let reads = 0, ok = 0, failed = 0, next = 0, slot = Date.now();
  let stop: string | undefined;
  const one = async (phrase: string, geo: string) => {
    reads++;
    return [...parseTrendsWeekly({ default: { timelineData: await trendsOverTime(key, phrase, geo) } })].filter(([, v]) => v >= 0 && v <= 100).sort(([x], [y]) => x.localeCompare(y)) as Weekly;
  };
  const worker = async () => {
    while (next < run.length && !stop && Date.now() < deadline) {
      const t = run[next++]!;
      const wait = slot - Date.now();
      slot = Math.max(slot, Date.now()) + 2500;
      if (wait > 0) await new Promise((res) => setTimeout(res, wait));
      try {
        let phrase = t.phrase;
        let series = await one(phrase, t.geo);
        // Too few searches for the exact phrase: one more try with the next shorter phrase (5 more credits), not the whole chain.
        const shorter = trendsFallbacks(phrase)[0];
        if (series.length < 20 && shorter && reads < budget) { phrase = shorter; series = await one(phrase, t.geo); }
        if (series.length < 20) { failed++; continue; }
        await admin.from("abroad_trend").upsert({ workspace_id: ws, keyword: t.keyword, geo: t.geo, phrase, trend: series, read_at: new Date().toISOString() }, { onConflict: "workspace_id,keyword,geo" });
        ok++;
      } catch (e) {
        failed++;
        const status = (e as { status?: number }).status;
        if (status === 401 || status === 402 || status === 403 || status === 429) stop = e instanceof Error ? e.message : "Firecrawl refused";
      }
    }
  };
  await Promise.all([worker(), worker(), worker()]);
  const credits = reads * TRENDS_CREDITS;
  await logCredits(admin, "abroad", credits);
  if (!stop && next < run.length) stop = "time (press Read now again for the rest)";
  else if (!stop && run.length < todo.length) stop = budget < todo.length ? "the month's Firecrawl budget" : `${MAX_READS_PER_RUN} reads a press (press Read now again for the rest)`;
  return { read: ok, failed, todo: todo.length, keywords: keywords.length, promoted, credits, left: left0 - credits, stopped: stop };
}

export interface AbroadItem {
  keyword: string;
  best: LeadReading & { phrase: string; arrival: ReturnType<typeof arrival> };
  readings: (LeadReading & { phrase: string; arrival: ReturnType<typeof arrival> })[];
  series: { pl: Weekly; byGeo: Partial<Record<LeadGeo, Weekly>> };
  allegro: { offers: number | null; sponsored: number | null; at: string | null };
  score: number;
  /** Set when this keyword came from a search that was rising abroad (not one you track). */
  found: { geo: LeadGeo; query: string } | null;
}
export interface AbroadIdea { query: string; geo: LeadGeo; from: string; breakout: boolean; value: number | null; /** Found by the category-wide read (from = the category), not next to a watched product. */ cat?: boolean }
export interface AbroadView {
  items: AbroadItem[];
  usual: Partial<Record<LeadGeo, { weeks: number; from: number } | null>>;
  twins: Map<string, { phrase: string; source: string }>;
  keywords: string[];
  waiting: number;
  /** Reads still waiting per country, and reads that failed and have not succeeded since (last 7 days). */
  pending: Partial<Record<LeadGeo | MarketCode, number>>;
  failed: { count: number; capped: number };
  lastRead: string | null;
  ideas: AbroadIdea[];
  /** The market the products should arrive in, and the shop whose offer count shows the room there. */
  home: Market;
  shop: { id: string; name: string };
}

/** Everything the page shows, worked out from acezilla's saved reads. */
export async function loadAbroad(db: SupabaseClient, ws: string): Promise<AbroadView> {
  const keywords = await abroadKeywords(db, ws);
  const home = await marketFor(db, ws);
  const shopId = home.defaultShops[0] ?? "allegro";
  const shop = { id: shopId, name: ({ allegro: "Allegro", aliexpress: "AliExpress", amazon: home.mainShop, ceneo: "Ceneo" } as Record<string, string>)[shopId] ?? shopId };
  const [{ data: twinRows }, { data: reads }, { data: checks }, { data: snaps }, { data: jobs }] = await Promise.all([
    db.from("keyword_twin").select("keyword,geo,phrase,source").eq("workspace_id", ws),
    db.from("abroad_trend").select("keyword,geo,phrase,trend,rising,read_at").eq("workspace_id", ws),
    db.from("keyword_check").select("keyword,demand").eq("workspace_id", ws).in("keyword", keywords.length ? keywords : ["-"]),
    db.from("market_snapshot").select("keyword,offer_total,sponsored_share,scanned_at").eq("workspace_id", ws).eq("marketplace", shop.id).is("competitor", null).order("scanned_at", { ascending: false }).limit(500),
    db.from("scan_request").select("keyword,geo,status,error,completed_at").eq("workspace_id", ws).eq("marketplace", "google_trends").not("geo", "is", null).gte("created_at", new Date(Date.now() - 7 * 86400000).toISOString()).limit(2000),
  ]);
  const pending: AbroadView["pending"] = {};
  let waiting = 0;
  const readAt = new Map((reads ?? []).map((r) => [`${r.keyword}|${r.geo}`, String(r.read_at)]));
  const queued = new Set<string>();
  for (const j of jobs ?? []) if (j.status === "pending" || j.status === "claimed") {
    const g = j.geo as LeadGeo | MarketCode;
    pending[g] = (pending[g] ?? 0) + 1; waiting++; queued.add(`${j.keyword}|${g}`);
  }
  // A failed read counts until a later read of the same keyword and country succeeded, or it is queued again.
  const failedKeys = new Map<string, boolean>();
  for (const j of jobs ?? []) {
    const key = `${j.keyword}|${j.geo}`;
    if (j.status !== "failed" || queued.has(key) || (readAt.get(key) ?? "") > String(j.completed_at ?? "")) continue;
    failedKeys.set(key, (failedKeys.get(key) ?? false) || /used up/i.test(String(j.error ?? "")));
  }
  const failed = { count: failedKeys.size, capped: [...failedKeys.values()].filter(Boolean).length };
  const twins = new Map((twinRows ?? []).map((t) => [`${t.keyword}|${t.geo}`, { phrase: String(t.phrase), source: String(t.source) }]));
  const found = new Map((twinRows ?? []).filter((t) => t.source === "rising").map((t) => [String(t.keyword), { geo: t.geo as LeadGeo, query: String(t.phrase) }]));
  const pl = new Map((checks ?? []).map((c) => [String(c.keyword), (((c.demand as { trend?: unknown } | null)?.trend as Weekly | undefined) ?? [])]));
  // Home series: your Market research entry first, else the home read kept for this page only.
  const isLead = (g: unknown) => (LEAD_GEOS as unknown[]).includes(g);
  for (const r of reads ?? []) if (r.geo === home.code && !(pl.get(String(r.keyword))?.length)) pl.set(String(r.keyword), (r.trend as Weekly) ?? []);
  const abroad = new Map((reads ?? []).filter((r) => isLead(r.geo)).map((r) => [`${r.keyword}|${r.geo}`, { phrase: String(r.phrase), trend: (r.trend as Weekly) ?? [], rising: (r.rising as { query: string; value: number | null; breakout: boolean }[]) ?? [] }]));
  const allegro = new Map<string, { offers: number | null; sponsored: number | null; at: string | null }>();
  for (const s of snaps ?? []) { const k = String(s.keyword).toLowerCase(); if (!allegro.has(k)) allegro.set(k, { offers: s.offer_total as number | null, sponsored: s.sponsored_share as number | null, at: s.scanned_at as string }); }

  // First pass: readings, to learn each market's usual delay from the products whose own delay could be measured.
  const raw = keywords.map((k) => ({ k, readings: LEAD_GEOS.flatMap((g) => { const a = abroad.get(`${k}|${g}`); return a ? [{ ...readLead(g, a.trend, pl.get(k) ?? []), phrase: a.phrase }] : []; }) }));
  const usual: AbroadView["usual"] = {};
  for (const g of LEAD_GEOS) usual[g] = marketLag(raw.flatMap((r) => r.readings.filter((x) => x.geo === g && x.lag).map((x) => x.lag!.weeks)));

  const rank = (c: LeadReading["cls"]) => ({ rising_there_quiet_here: 3, on_its_way: 2, already_here: 1, no_signal: 0 })[c];
  const items: AbroadItem[] = raw.filter((r) => r.readings.length).map(({ k, readings }) => {
    const withArrival = readings.map((r) => ({ ...r, arrival: arrival(r, usual[r.geo] ?? null) }));
    const best = [...withArrival].sort((a, b) => rank(b.cls) - rank(a.cls) || (b.leadChange ?? -9) - (a.leadChange ?? -9))[0]!;
    const room = allegro.get(k) ?? { offers: null, sponsored: null, at: null };
    const byGeo: Partial<Record<LeadGeo, Weekly>> = {};
    for (const g of LEAD_GEOS) { const a = abroad.get(`${k}|${g}`); if (a) byGeo[g] = a.trend; }
    return { keyword: k, best, readings: withArrival, series: { pl: pl.get(k) ?? [], byGeo }, allegro: room, score: abroadScore(best, room.offers), found: found.get(k) ?? null };
  }).sort((a, b) => b.score - a.score);

  // New ideas: what people abroad started searching for around these products, minus what is already watched here.
  const known = new Set([...keywords, ...[...twins.values()].map((t) => t.phrase)].map((x) => x.toLowerCase()));
  const seen = new Set<string>();
  const ideas: AbroadIdea[] = [];
  for (const c of await categoryRising(db)) {
    if (known.has(c.query) || seen.has(c.query)) continue;
    seen.add(c.query); ideas.push({ query: c.query, geo: c.geo, from: c.category, breakout: c.breakout, value: c.value || null, cat: true });
  }
  ideas.sort((x, y) => Number(y.breakout) - Number(x.breakout) || (y.value ?? 0) - (x.value ?? 0));
  const lastRead = (reads ?? []).filter((r) => isLead(r.geo)).map((r) => String(r.read_at)).sort().pop() ?? null;
  return { items, usual, twins, keywords, waiting, pending, failed, lastRead, ideas: ideas.slice(0, 500), home, shop };
}

/** Whether a keyword already has a research entry. */
export async function hasResearch(db: SupabaseClient, ws: string, keyword: string): Promise<boolean> {
  const { data } = await db.from("keyword_check").select("id").eq("workspace_id", ws).ilike("keyword", likeExact(keyword)).limit(1);
  return !!data?.length;
}

const plusDays = (d: string, n: number) => new Date(Date.parse(`${d}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10);

/**
 * The strongest arrivals from abroad as dated prep steps (order 6 weeks before, content 3 weeks, ads 1 week, then the
 * expected arrival), for the weekly email and Overview's Coming up. "Due now" ones get an order step today.
 */
export async function abroadEvents(db: SupabaseClient, wsId: string, from: string, to: string, today: string, top = 3): Promise<PrepEvent[]> {
  let view: AbroadView;
  try { view = await loadAbroad(db, wsId); } catch { return []; }
  const out: PrepEvent[] = [];
  for (const it of view.items.filter((i) => (i.best.cls === "rising_there_quiet_here" || i.best.cls === "on_its_way") && i.best.arrival).slice(0, top)) {
    const a = it.best.arrival!;
    const base = { market: view.home.code, source: "radar" as const, subject: `${it.keyword} (coming from ${GEO_NAME[it.best.geo]})`, emoji: "🌍", target: a.week, note: `Rising in ${GEO_NAME[it.best.geo]} as “${it.best.phrase}”, ${view.home.name} still quiet.` };
    const steps: [PrepStep, string][] = a.due ? [["order", today]] : [["order", plusDays(a.week, -42)], ["content", plusDays(a.week, -21)], ["ads", plusDays(a.week, -7)], ["peak", a.week]];
    for (const [step, date] of steps) {
      const at = date < today && !a.due ? null : date;
      if (at && at >= from && at <= to) out.push({ ...base, key: `${view.home.code}:a:${it.keyword}:${a.week.slice(0, 7)}:${step}`, step, date: at });
    }
  }
  return out;
}
