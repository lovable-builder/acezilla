import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { ChartSource } from "@acezilla/connectors";
import type { JsonSchema } from "@acezilla/llm";
import {
  BRIEF_SCHEMA, BRIEF_SYSTEM, MATCH_SCHEMA, MATCH_SYSTEM, PRICE_SCHEMA, PRICE_SYSTEM, buildBriefPrompt, buildMatchPrompt, buildPricePrompt, parsePriceResponse, pricePair, collectNumbers, demandStats, fallbackKey, learnedWeights,
  landedCost, marketOf, oppHitRate, parseBriefResponse, parseMatchResponse, rankOpportunities,
  SUPPLIER_MATCH_SCHEMA, SUPPLIER_MATCH_SYSTEM, SUPPLIER_QUERY_SCHEMA, SUPPLIER_QUERY_SYSTEM, buildSupplierMatchPrompt, buildSupplierQueryPrompt, parseSupplierMatch, parseSupplierQuery, type SupplierOffer,
  type Feedback, type FeedbackStatus, type Market, type OppCandidate, type Opportunity, type OpportunityBrief, type Landed, type PriceGroup, type PriceOffer, type PricePair, type Sourcing,
} from "@acezilla/models";
import { loadAbroad, GEO_NAME } from "@/lib/abroad";
import { loadBestSellers, marketName } from "@/lib/best-sellers";
import { loadCharts, SOURCE_NAME } from "@/lib/charts";
import { getLlm } from "@/lib/llm";
import { takeAiQuota } from "@/lib/ai-guard";
import { ratesTo } from "@/lib/fx";

/**
 * Opportunities: every source joined per product, scored, and learned from your feedback (models/opportunities.ts does
 * the maths). Reads only what acezilla already saved: no scanner jobs, no Firecrawl credits. Matching names across shops
 * and the weekly brief are the only AI calls, and both are cached.
 */

const FLAG: Record<string, string> = { US: "🇺🇸", GB: "🇬🇧", PL: "🇵🇱", DE: "🇩🇪" };
const ADS = new Set(["meta_ads", "tiktok_ads", "google_search", "bing_ads", "google_ads"]);
const pct = (v: number) => `${v >= 0 ? "+" : "−"}${Math.abs(Math.round(v))}%`;
const clamp = (v: number) => Math.max(0, Math.min(1, v));
const norm = (p: string) => p.toLowerCase().replace(/\s+/g, " ").trim().slice(0, 110);
/** The lists that matter for a market: its own AliExpress and Amazon, plus the US lists that lead it. */
const CHARTS: Record<string, ChartSource[]> = { PL: ["aliexpress_pl", "amazon_pl", "amazon_us_best", "amazon_us_new"], DE: ["aliexpress_de", "amazon_de", "amazon_us_best", "amazon_us_new"] };

type SnapOffer = { name?: string | null; title?: string | null; price?: number | string | null; sold?: number | null; url?: string | null };
type Snap = { keyword: string; marketplace: string; offer_total: number | null; median_price: number | null; offers: SnapOffer[] | null; scanned_at: string };

export interface OppData { candidates: OppCandidate[]; market: Market; currency: string }

/** Every reading that could point at a product worth stocking, as candidates. */
export async function collectCandidates(db: SupabaseClient, ws: string): Promise<OppData> {
  const { data: w } = await db.from("workspace").select("country,currency").eq("id", ws).maybeSingle();
  const market = marketOf(w?.country as string | undefined);
  const currency = (w?.currency as string | undefined) ?? market.currency;
  const sellAt = market.code === "PL" ? "allegro" : "amazon";
  const since = new Date(Date.now() - 60 * 86400000).toISOString();
  const [abroad, { data: radar }, { data: checks }, { data: snaps }, sellers, { data: cats }, charts, { data: pairs }] = await Promise.all([
    loadAbroad(db, ws),
    db.from("radar_term").select("term,en,level,best_growth,breakout,days_seen,fits").eq("workspace_id", ws).eq("product", true).neq("status", "ignored")
      .in("level", ["breaking_out", "spike", "rising"]).gte("last_seen", since.slice(0, 10)).order("rank", { ascending: false }).limit(60),
    db.from("keyword_check").select("keyword,demand,tracked,checked_at").eq("workspace_id", ws).gte("checked_at", new Date(Date.now() - 180 * 86400000).toISOString()).limit(300),
    db.from("market_snapshot").select("keyword,marketplace,offer_total,median_price,scanned_at").eq("workspace_id", ws).is("competitor", null).gte("scanned_at", since).order("scanned_at", { ascending: false }).limit(1500),
    loadBestSellers(db, ws, 30),
    db.from("categories").select("name,keywords").eq("workspace_id", ws),
    Promise.all((CHARTS[market.code] ?? CHARTS.PL!).map(async (s) => [s, await loadCharts(db, s)] as const)),
    db.from("price_pair").select("keyword,product,buy,sell,buy_n,sell_n,examples").eq("workspace_id", ws),
  ]);
  // Like-for-like prices per keyword (AI-matched offers on AliExpress and at home); see matchPrices.
  const priceOf = new Map((pairs ?? []).map((p) => [norm(String(p.keyword)), {
    keyword: String(p.keyword), product: String(p.product ?? ""), buy: p.buy === null ? null : Number(p.buy), sell: p.sell === null ? null : Number(p.sell),
    buyN: Number(p.buy_n ?? 0), sellN: Number(p.sell_n ?? 0), examples: (p.examples ?? { buy: [], sell: [] }) as PricePair["examples"],
  }]));

  // Your niches, for "fits your niches".
  const nicheWords = new Set<string>();
  for (const c of cats ?? []) for (const k of [String(c.name ?? ""), ...((c.keywords as string[] | null) ?? [])]) for (const wd of k.toLowerCase().split(/\s+/)) if (wd.length > 3) nicheWords.add(wd);
  const fits = (p: string) => p.toLowerCase().split(/\s+/).some((wd) => wd.length > 3 && nicheWords.has(wd));

  // The market around each researched keyword: newest reading per marketplace.
  const room = new Map<string, { offers: number | null; sell: number | null; ads: number }>();
  const seen = new Set<string>();
  for (const s of (snaps ?? []) as Snap[]) {
    const k = norm(s.keyword); const id = `${k}|${s.marketplace}`;
    if (seen.has(id)) continue;
    seen.add(id);
    const r = room.get(k) ?? { offers: null, sell: null, ads: 0 };
    if (s.marketplace === sellAt) { r.offers = s.offer_total; r.sell = s.median_price; }
    if (ADS.has(s.marketplace)) r.ads += Number(s.offer_total ?? 0);
    room.set(k, r);
  }
  const ctx = (phrase: string) => { const r = room.get(norm(phrase)); return { ...(r ? { offers: r.offers, ads: r.ads || null } : {}), price: priceOf.get(norm(phrase)) ?? null }; };

  const out: OppCandidate[] = [];
  // 1. Rising abroad, quiet at home.
  for (const i of abroad.items) {
    if (i.best.cls !== "rising_there_quiet_here" && i.best.cls !== "on_its_way") continue;
    const when = i.best.arrival ? (i.best.arrival.due ? " Due at home now." : ` Expected at home ~${i.best.arrival.week}.`) : "";
    out.push({ phrase: i.keyword, fit: fits(i.keyword), ...ctx(i.keyword), signal: {
      source: "abroad", strength: clamp(i.score / 150), place: `${FLAG[i.best.geo]} ${GEO_NAME[i.best.geo]}`, href: "/trends/abroad",
      detail: `${i.best.leadChange === null ? "Rising" : pct(i.best.leadChange * 100)} vs last year in ${GEO_NAME[i.best.geo]} as “${i.best.phrase}”; ${market.name} ${i.best.cls === "on_its_way" ? "just starting" : "still quiet"}.${when}`,
    } });
  }
  for (const idea of abroad.ideas.slice(0, 40)) {
    out.push({ phrase: idea.query, signal: {
      source: "abroad", strength: idea.breakout ? 0.6 : clamp(0.3 + (idea.value ?? 0) / 1000), place: `${FLAG[idea.geo]} ${GEO_NAME[idea.geo]}`, href: "/trends/abroad?v=new",
      detail: `Google lists “${idea.query}” as a rising search in ${GEO_NAME[idea.geo]} (${idea.breakout ? "breakout" : idea.value ? `+${idea.value}%` : "rising"}); not researched at home yet.`,
    } });
  }
  // 2. Rising at home (Trend radar).
  for (const r of radar ?? []) {
    const lvl = r.level === "breaking_out" ? 1 : r.level === "spike" ? 0.8 : 0.6;
    out.push({ phrase: String(r.term), fit: !!r.fits || fits(String(r.term)), ...ctx(String(r.term)), signal: {
      source: "radar", strength: clamp(lvl + (r.breakout ? 0.1 : 0)), place: `${market.flag} Google ${market.name}`, href: "/trends/radar",
      detail: `${String(r.level).replace("_", " ")} on Google in ${market.name} (${r.breakout ? "breakout" : `+${r.best_growth}%`}, seen ${r.days_seen} days).`,
    } });
  }
  // 3. Market research: your keywords with their demand and market.
  for (const c of checks ?? []) {
    const k = String(c.keyword);
    const g = demandStats(((c.demand as { trend?: [string, number][] } | null)?.trend ?? [])).growthPct;
    const r = room.get(norm(k));
    if (g === null && !r) continue;
    out.push({ phrase: k, fit: fits(k), ...ctx(k), signal: {
      source: "research", strength: clamp(g === null ? 0.2 : 0.25 + g / 200), place: sellAt === "allegro" ? "Allegro" : market.mainShop, href: `/trends/explore?q=${encodeURIComponent(k)}`,
      detail: `${g === null ? "Demand not measured yet" : `Google interest ${pct(g)} vs last year`}${r?.offers != null ? `; ${r.offers.toLocaleString("en-US")} offers` : ""}${r?.sell ? `, median ${Math.round(r.sell)} ${currency}` : ""}${r?.ads ? `; ${r.ads} ads running` : ""}.`,
    } });
  }
  // 4. Selling in your scans: pieces gained since the previous scan, per keyword and shop.
  const gains = new Map<string, { keyword: string; market: string; gain: number; top: string; price: number | null }>();
  for (const s of sellers) {
    if (!(s.gain && s.gain > 0) || ADS.has(s.market)) continue;
    const id = `${norm(s.keyword)}|${s.market}`;
    const g = gains.get(id) ?? { keyword: s.keyword, market: s.market, gain: 0, top: s.name, price: s.price };
    g.gain += s.gain;
    gains.set(id, g);
  }
  for (const g of gains.values()) {
    out.push({ phrase: g.keyword, fit: fits(g.keyword), ...ctx(g.keyword), signal: {
      source: "sellers", strength: clamp(Math.log10(g.gain + 1) / 3), place: marketName(g.market, market.code), href: "/trends/best-sellers",
      detail: `+${g.gain} pieces sold since the previous scan on ${marketName(g.market, market.code)} (top: “${g.top.slice(0, 60)}”${g.price ? `, ${g.price} ${currency}` : ""}).`,
    } });
  }
  // 5. Whole-category best-seller lists: new entries and big climbers.
  for (const [src, view] of charts) {
    const isNewList = src === "amazon_us_new";
    const hot = view.rows.map((r) => ({ r, heat: (r.move.isNew && view.previousRead ? 0.6 : 0) + Math.max(0, r.move.rankChange ?? 0) / 40 + (isNewList ? 0.35 : 0) + (r.rank <= 3 ? 0.2 : 0) + Math.min(0.3, (r.move.soldGain ?? 0) / 3000) }))
      .filter((x) => x.heat >= 0.35).sort((a, b) => b.heat - a.heat).slice(0, 12);
    for (const { r, heat } of hot) {
      out.push({ phrase: r.title, signal: {
        source: "everything", strength: clamp(heat), place: SOURCE_NAME[src], href: `/trends/best-sellers/everything?s=${src}`,
        detail: `#${r.rank} on ${SOURCE_NAME[src]}${r.move.isNew && view.previousRead ? " (new this week)" : r.move.rankChange ? ` (up ${r.move.rankChange} places)` : ""}${r.price ? `, ${r.price} ${r.currency ?? ""}`.trimEnd() : ""}.`,
      } });
    }
  }
  return { candidates: out, market, currency };
}

/** Phrase → product, as the AI grouped it (phrases not grouped yet fall back to their own words). */
export async function loadKeys(db: SupabaseClient, ws: string): Promise<Map<string, { key: string; name: string }>> {
  const { data } = await db.from("product_key").select("phrase,key,name").eq("workspace_id", ws).limit(5000);
  return new Map((data ?? []).filter((r) => r.key).map((r) => [String(r.phrase), { key: String(r.key), name: String(r.name) }]));
}

export interface OppView {
  list: (Opportunity & { status: FeedbackStatus | null })[];
  hit: ReturnType<typeof oppHitRate>;
  learned: ReturnType<typeof learnedWeights>;
  feedback: (Feedback & { name: string; updated_at: string })[];
  unmatched: number;
  currency: string;
  /** Your sourcing per product key, with its landed cost (null when the exchange rate is missing). */
  sourcing: Record<string, SourcingRow>;
  fx: Record<string, number>;
  marketName: string;
  /** 1688 suppliers per product key: the search, its state and the offers the AI matched. */
  suppliers: Record<string, SupplierRow>;
}

export type SupplierRow = { key: string; query: string; en: string | null; status: "searching" | "matched" | "failed"; error: string | null; offers: SupplierOffer[] | null; requested_at: string };

export type SourcingRow = Sourcing & { key: string; name: string; url: string | null; updated_at: string; landed: Landed | null };

export async function loadOpportunities(db: SupabaseClient, ws: string): Promise<OppView> {
  const [{ candidates, market, currency }, keys, { data: fb }, { data: src }, { data: sup }] = await Promise.all([
    collectCandidates(db, ws), loadKeys(db, ws),
    db.from("opportunity_feedback").select("key,name,status,signals,updated_at").eq("workspace_id", ws).order("updated_at", { ascending: false }),
    db.from("product_sourcing").select("*").eq("workspace_id", ws),
    db.from("supplier_match").select("key,query,en,status,error,offers,requested_at").eq("workspace_id", ws),
  ]);
  const suppliers: Record<string, SupplierRow> = Object.fromEntries((sup ?? []).map((r) => [String(r.key), {
    key: String(r.key), query: String(r.query), en: r.en ? String(r.en) : null, status: r.status as SupplierRow["status"], error: r.error ? String(r.error) : null,
    offers: (r.offers as SupplierOffer[] | null) ?? null, requested_at: String(r.requested_at),
  }] as [string, SupplierRow]));
  const fx = await ratesTo(currency);
  const sourcing: Record<string, SourcingRow> = Object.fromEntries((src ?? []).map((r) => {
    const s: Sourcing = { price: Number(r.price), currency: String(r.currency), qty: Number(r.qty), agentPct: Number(r.agent_pct), shipping: Number(r.shipping),
      dutyPct: Number(r.duty_pct), other: Number(r.other), delivery: Number(r.delivery), sell: r.sell === null ? null : Number(r.sell) };
    return [String(r.key), { ...s, key: String(r.key), name: String(r.name), url: r.url ? String(r.url) : null, updated_at: String(r.updated_at), landed: fx[s.currency] ? landedCost(s, fx[s.currency]!) : null }] as [string, SourcingRow];
  }));
  const costs = new Map(Object.values(sourcing).filter((s) => s.landed).map((s) => [s.key, { cost: s.landed!.cost, sell: s.sell && s.sell > 0 ? s.sell : null }]));
  const feedback = (fb ?? []).map((f) => ({ key: String(f.key), name: String(f.name), status: f.status as FeedbackStatus, signals: (f.signals as string[]) ?? [], updated_at: String(f.updated_at) }));
  const learned = learnedWeights(feedback);
  const keyOf = (p: string) => keys.get(norm(p)) ?? { key: fallbackKey(p), name: p.length > 60 ? `${p.slice(0, 57)}…` : p };
  const ranked = rankOpportunities(candidates, keyOf, { learned, costs, skipped: new Set(feedback.filter((f) => f.status === "skip").map((f) => f.key)), vat: market.code === "DE" ? 0.19 : 0.23 });
  const status = new Map(feedback.map((f) => [f.key, f.status]));
  const unmatched = new Set(candidates.map((c) => norm(c.phrase)).filter((p) => !keys.has(p))).size;
  return { list: ranked.map((o) => ({ ...o, status: status.get(o.key) ?? null })), hit: oppHitRate(feedback), learned, feedback, unmatched, currency, marketName: market.name, sourcing, fx, suppliers };
}

/**
 * Groups phrases no one has grouped yet into products with the AI (40 per call, up to `maxCalls` calls), and saves them.
 * Known product keys are passed in so new names join existing products.
 */
export async function matchProducts(admin: SupabaseClient, ws: string, maxCalls = 4): Promise<{ matched: number; calls: number; left: number }> {
  const [{ candidates, market }, keys] = await Promise.all([collectCandidates(admin, ws), loadKeys(admin, ws)]);
  const todo = [...new Set(candidates.map((c) => norm(c.phrase)))].filter((p) => p.length > 1 && !keys.has(p));
  let matched = 0, calls = 0;
  const known = [...new Set([...keys.values()].map((k) => k.key))];
  for (let i = 0; i < todo.length && calls < maxCalls; i += 40) {
    const batch = todo.slice(i, i + 40);
    if (!(await takeAiQuota(ws, "match"))) break;
    calls++;
    try {
      const res = await getLlm(market).generateJson({
        system: MATCH_SYSTEM, user: buildMatchPrompt(batch, known), schema: MATCH_SCHEMA as unknown as JsonSchema, maxOutputTokens: 6000, temperature: 0,
        validate: (raw) => parseMatchResponse(raw, batch),
      });
      // Items the AI could not place reliably keep their own words, so they are not sent again.
      const rows = batch.map((phrase, n) => (res[n]?.key ? { workspace_id: ws, phrase, key: res[n]!.key, name: res[n]!.name } : { workspace_id: ws, phrase, key: fallbackKey(phrase) || phrase, name: phrase.slice(0, 60) }));
      if (rows.length) await admin.from("product_key").upsert(rows, { onConflict: "workspace_id,phrase" });
      for (const r of rows) if (!known.includes(r.key)) known.push(r.key);
      matched += rows.length;
    } catch (e) { console.warn("[opportunities] match failed:", e instanceof Error ? e.message : e); break; }
  }
  return { matched, calls, left: Math.max(0, todo.length - matched) };
}

const offerOf = (o: SnapOffer): PriceOffer | null => {
  const price = Number(o.price), name = String(o.name ?? o.title ?? "").trim();
  return price > 0 && name ? { name, price, sold: typeof o.sold === "number" ? o.sold : null, url: o.url ?? null } : null;
};

/**
 * Like-for-like prices for the margin. For each researched keyword with both an AliExpress and a home reading (Allegro in
 * Poland, Amazon in Germany), the AI picks the offers on each side that are the product a shopper searching it wants; buy
 * and sell are the medians of those. 3 keywords per call, cached per keyword until either list is read again.
 */
export async function matchPrices(admin: SupabaseClient, ws: string, maxCalls = 4, onlyKeyword?: string): Promise<{ priced: number; calls: number; left: number }> {
  const { data: w } = await admin.from("workspace").select("country").eq("id", ws).maybeSingle();
  const market = marketOf(w?.country as string | undefined);
  const sellAt = market.code === "PL" ? "allegro" : "amazon";
  const since = new Date(Date.now() - 60 * 86400000).toISOString();
  const [{ data: snaps }, { data: done }] = await Promise.all([
    admin.from("market_snapshot").select("keyword,marketplace,offers,scanned_at").eq("workspace_id", ws).is("competitor", null)
      .in("marketplace", ["aliexpress", sellAt]).gte("scanned_at", since).order("scanned_at", { ascending: false }).limit(600),
    admin.from("price_pair").select("keyword,snap").eq("workspace_id", ws),
  ]);
  const latest = new Map<string, { keyword: string; ali?: Snap; home?: Snap }>();
  for (const s of (snaps ?? []) as Snap[]) {
    const k = norm(s.keyword); const e = latest.get(k) ?? { keyword: s.keyword };
    if (s.marketplace === "aliexpress" && !e.ali) e.ali = s;
    if (s.marketplace === sellAt && !e.home) e.home = s;
    latest.set(k, e);
  }
  const have = new Map((done ?? []).map((d) => [norm(String(d.keyword)), String(d.snap)]));
  const todo: (PriceGroup & { snap: string })[] = [];
  for (const e of latest.values()) {
    // Only the home list is needed: the selling price. AliExpress is no longer a buying price (your own sourcing is),
    // so research without an AliExpress read must still get its price.
    if (!e.home) continue;
    if (onlyKeyword && norm(e.keyword) !== norm(onlyKeyword)) continue;
    const snap = `${e.ali?.scanned_at ?? "-"}|${e.home.scanned_at}`;
    if (have.get(norm(e.keyword)) === snap) continue;
    const buy = (e.ali?.offers ?? []).map(offerOf).filter((o): o is PriceOffer => !!o).sort((a, b) => (b.sold ?? 0) - (a.sold ?? 0)).slice(0, 20);
    const sell = (e.home.offers ?? []).map(offerOf).filter((o): o is PriceOffer => !!o).slice(0, 20);
    if (sell.length) todo.push({ keyword: e.keyword, buy, sell, snap });
  }
  let priced = 0, calls = 0;
  for (let i = 0; i < todo.length && calls < maxCalls; i += 3) {
    const batch = todo.slice(i, i + 3);
    if (!(await takeAiQuota(ws, "match"))) break;
    calls++;
    try {
      const picks = await getLlm(market).generateJson({
        system: PRICE_SYSTEM, user: buildPricePrompt(batch), schema: PRICE_SCHEMA as unknown as JsonSchema, maxOutputTokens: 1500, temperature: 0,
        validate: (raw) => parsePriceResponse(raw, batch),
      });
      // A keyword the AI could not answer is stored empty (no margin shown) until its lists are read again.
      const rows = batch.map((g, n) => {
        const p = picks[n] ? pricePair(g, picks[n]!) : null;
        return { workspace_id: ws, keyword: g.keyword, snap: g.snap, product: p?.product ?? null, buy: p?.buy ?? null, sell: p?.sell ?? null,
          buy_n: p?.buyN ?? 0, sell_n: p?.sellN ?? 0, examples: p?.examples ?? { buy: [], sell: [] }, created_at: new Date().toISOString() };
      });
      await admin.from("price_pair").upsert(rows, { onConflict: "workspace_id,keyword" });
      priced += rows.length;
    } catch (e) { console.warn("[opportunities] price match failed:", e instanceof Error ? e.message : e); break; }
  }
  return { priced, calls, left: Math.max(0, todo.length - priced) };
}

/** Monday of this week (UTC), the brief's week. */
export const briefWeek = (d = new Date()) => { const x = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate())); x.setUTCDate(x.getUTCDate() - ((x.getUTCDay() + 6) % 7)); return x.toISOString().slice(0, 10); };

/** The products as the AI sees them: small, numbers rounded, names cleaned. */
export function briefInput(v: OppView, n = 20) {
  return v.list.filter((o) => o.status !== "flop").slice(0, n).map((o) => ({
    key: o.key, name: o.name, score: o.score, seenIn: o.places.slice(0, 6), status: o.status ?? "new",
    // Plain digits for the model: "61,501" was misread as 61.
    signals: o.signals.map((s) => s.detail.replace(/(\d),(?=\d{3}\b)/g, "$1").slice(0, 220)),
    // Margin only where you entered your own sourcing; otherwise just the like-for-like selling price at home.
    marginPct: o.margin ? Math.round(o.margin.pct * 100) : null, yourCostPerPiece: o.margin?.buy ?? null, sellPrice: o.margin?.sell ?? o.market?.sell ?? null,
    offersAtHome: o.offers, adsFound: o.ads, fitsNiches: o.fit,
  }));
}

export async function generateBrief(admin: SupabaseClient, ws: string): Promise<OpportunityBrief> {
  const v = await loadOpportunities(admin, ws);
  const products = briefInput(v);
  if (!products.length) throw new Error("No opportunities yet: research a few keywords or read Coming from abroad first.");
  const context = { market: v.marketName, currency: v.currency, today: new Date().toISOString().slice(0, 10), hitRate: v.hit };
  const numbers = collectNumbers({ products, context });
  const { data: w } = await admin.from("workspace").select("country").eq("id", ws).maybeSingle();
  const brief = await getLlm(marketOf(w?.country as string | undefined)).generateJson({
    system: BRIEF_SYSTEM, user: buildBriefPrompt(products, context), schema: BRIEF_SCHEMA as unknown as JsonSchema, maxOutputTokens: 2500, temperature: 0.3,
    validate: (raw) => parseBriefResponse(raw, new Set(products.map((p) => p.key)), numbers),
  });
  await admin.from("opportunity_brief").upsert({ workspace_id: ws, week: briefWeek(), brief, created_at: new Date().toISOString() }, { onConflict: "workspace_id,week" });
  return brief;
}

export async function latestBrief(db: SupabaseClient, ws: string): Promise<{ week: string; created_at: string; brief: OpportunityBrief } | null> {
  const { data } = await db.from("opportunity_brief").select("week,created_at,brief").eq("workspace_id", ws).order("week", { ascending: false }).limit(1).maybeSingle();
  return data ? { week: String(data.week), created_at: String(data.created_at), brief: data.brief as OpportunityBrief } : null;
}

// ---------------- 1688 suppliers ----------------

/**
 * Starts a 1688 search for one product: the AI writes the Chinese search phrase, and the Chrome scanner is asked to read
 * 1688 with it (in your own logged-in browser). The result is matched by matchSuppliers when it arrives.
 */
export async function requestSupplierSearch(admin: SupabaseClient, ws: string, key: string, name: string, examples: string[]): Promise<{ ok: true; query: string } | { ok: false; message: string }> {
  const { data: w } = await admin.from("workspace").select("country").eq("id", ws).maybeSingle();
  if (!(await takeAiQuota(ws, "match"))) return { ok: false, message: "Today's AI limit for matching is used up. Try again tomorrow." };
  let q: { zh: string; en: string };
  try {
    q = await getLlm(marketOf(w?.country as string | undefined)).generateJson({ system: SUPPLIER_QUERY_SYSTEM, user: buildSupplierQueryPrompt(name, examples), schema: SUPPLIER_QUERY_SCHEMA as unknown as JsonSchema, maxOutputTokens: 200, temperature: 0, validate: parseSupplierQuery });
  } catch { return { ok: false, message: "The AI could not write a 1688 search for this product. Try again." }; }
  await admin.from("supplier_match").upsert({ workspace_id: ws, key, name: name.slice(0, 120), query: q.zh, en: q.en || null, examples: examples.slice(0, 5), status: "searching", error: null, snap: null, offers: null, requested_at: new Date().toISOString(), matched_at: null }, { onConflict: "workspace_id,key" });
  const { data: busy } = await admin.from("scan_request").select("id").eq("workspace_id", ws).eq("marketplace", "china_1688").eq("keyword", q.zh).in("status", ["pending", "claimed"]).limit(1);
  if (!busy?.length) await admin.from("scan_request").insert({ workspace_id: ws, category_id: null, keyword: q.zh, marketplace: "china_1688" });
  return { ok: true, query: q.zh };
}

type SnapOffer1688 = { id: string; name?: string; url?: string | null; image?: string | null; price?: number | null; sold?: number | null; text?: string; site?: string | null };
const toSupplier = (o: SnapOffer1688): SupplierOffer => {
  const moq = /MOQ\s*(\d+)/.exec(o.text ?? "");
  return { id: o.id, name: o.name ?? o.id, url: o.url ?? `https://detail.1688.com/offer/${o.id}.html`, image: o.image ?? null, price: o.price ?? null, moq: moq ? Number(moq[1]) : null, sold: o.sold ?? null, shop: o.site ?? null };
};

/**
 * Matches finished 1688 searches to their products: the AI keeps only the offers that are the same product (up to 5).
 * A failed scan, or one the scanner never picked up within 2 days, is marked failed with the reason.
 */
export async function matchSuppliers(admin: SupabaseClient, ws: string, maxCalls = 3): Promise<number> {
  const { data: rows } = await admin.from("supplier_match").select("key,name,query,en,examples,requested_at").eq("workspace_id", ws).eq("status", "searching").limit(20);
  if (!rows?.length) return 0;
  const { data: w } = await admin.from("workspace").select("country").eq("id", ws).maybeSingle();
  const llm = getLlm(marketOf(w?.country as string | undefined));
  let calls = 0, done = 0;
  for (const r of rows) {
    const since = new Date(new Date(String(r.requested_at)).getTime() - 60e3).toISOString();
    const { data: snap } = await admin.from("market_snapshot").select("scanned_at,offers").eq("workspace_id", ws).eq("marketplace", "china_1688").eq("keyword", r.query).gte("scanned_at", since).order("scanned_at", { ascending: false }).limit(1).maybeSingle();
    if (!snap) {
      const { data: req } = await admin.from("scan_request").select("status,error,created_at").eq("workspace_id", ws).eq("marketplace", "china_1688").eq("keyword", r.query).gte("created_at", since).order("created_at", { ascending: false }).limit(1).maybeSingle();
      const stale = Date.now() - new Date(String(r.requested_at)).getTime() > 2 * 86400e3 && req?.status !== "claimed";
      if (req?.status === "failed" || stale) {
        await admin.from("supplier_match").update({ status: "failed", error: (req?.status === "failed" ? req.error : null) ?? "Your Chrome scanner did not read 1688. Keep Chrome open and logged in to 1688, then search again." }).eq("workspace_id", ws).eq("key", r.key);
        done++;
      }
      continue;
    }
    const offers = ((snap.offers as SnapOffer1688[] | null) ?? []).slice(0, 30).map(toSupplier);
    let picks: number[] = [];
    if (offers.length) {
      if (calls >= maxCalls || !(await takeAiQuota(ws, "match"))) break;
      calls++;
      try {
        picks = await llm.generateJson({ system: SUPPLIER_MATCH_SYSTEM, user: buildSupplierMatchPrompt(r.en ? `${r.name} (${r.en})` : String(r.name), (r.examples as string[] | null) ?? [], offers), schema: SUPPLIER_MATCH_SCHEMA as unknown as JsonSchema, maxOutputTokens: 300, temperature: 0, validate: (raw) => parseSupplierMatch(raw, offers.length) });
      } catch { continue; }
    }
    await admin.from("supplier_match").update({ status: "matched", error: null, snap: String(snap.scanned_at), offers: picks.map((i) => offers[i]!), matched_at: new Date().toISOString() }).eq("workspace_id", ws).eq("key", r.key);
    done++;
  }
  return done;
}
