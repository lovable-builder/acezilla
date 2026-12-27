import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { matchesNiche, adviseBudget, applyAnalysis, buildAnalysisPrompt, ANALYSIS_MAX_TOKENS, ANALYSIS_SCHEMA, ANALYSIS_SYSTEM, parseMediaAnalysis, fitAiBudget, type MediaAnalysis, type CustomerVoice, parseChannelPick, MIN_DAILY, type BudgetAdvice, allocateMediaBudget, buildMediaPrompt, DESTINATION, INCREMENTAL, type Destination, channelAssumptions, forecastAds, nicheRead, CHANNEL_NAME, type AdChannel, type AdForecast, type ChannelAssumption, type ProductEconomics, demandStats, MEDIA_MAX_TOKENS, MEDIA_SCHEMA, MEDIA_SYSTEM, parseMediaPlan, scoreChannels, type BudgetPlan, type ChannelScore, type KeywordDemand, type MediaPlan, type PlanSignals, type ShopRead } from "@acezilla/models";
import type { JsonSchema } from "@acezilla/llm";
import { getLlm } from "@/lib/llm";
import { loadOrders } from "@/lib/data";
import { buildMarketEvidence } from "@/lib/market-brief";
import { ensureCategories } from "@/lib/trends";
import { likeExact } from "@/lib/explorer";

export type Scope = { kind: "niche"; id: string } | { kind: "keyword"; id: string };
export const scopeKey = (s: Scope) => `${s.kind}:${s.id}`;
export function parseScope(v: string | undefined): Scope | null {
  const m = /^(niche|keyword):([0-9a-f-]{36})$/.exec(v ?? "");
  return m ? { kind: m[1] as Scope["kind"], id: m[2]! } : null;
}

type Snap = { marketplace: string; keyword: string; scanned_at: string; offer_total: number | null; median_price: number | null; sponsored_share: number | null; offers: { sold?: number | null; name?: string }[] | null };

/** The newest snapshot per market and keyword, merged across keywords: the strongest market reading wins. */
function shopRead(snaps: Snap[], market: string): ShopRead | null {
  const latest = new Map<string, Snap>();
  for (const s of snaps.filter((x) => x.marketplace === market)) if (!latest.has(s.keyword.toLowerCase())) latest.set(s.keyword.toLowerCase(), s);
  if (!latest.size) return null;
  let best: ShopRead | null = null;
  for (const s of latest.values()) {
    const units = (s.offers ?? []).map((o) => o.sold).filter((x): x is number => typeof x === "number").sort((a, b) => b - a);
    const r: ShopRead = { topPieces: units.length ? units.slice(0, 5).reduce((a, b) => a + b, 0) : null, sponsoredShare: s.sponsored_share === null ? null : Number(s.sponsored_share), medianPrice: s.median_price === null ? null : Number(s.median_price), offers: s.offer_total === null ? null : Number(s.offer_total) };
    if (!best || (r.topPieces ?? 0) > (best.topPieces ?? 0)) best = r;
  }
  // The price is the middle of the keywords' prices, so one odd keyword in a niche can't set it.
  const prices = [...latest.values()].map((x) => (x.median_price === null ? null : Number(x.median_price))).filter((x): x is number => x !== null && x > 0).sort((a, b) => a - b);
  if (best && prices.length) best = { ...best, medianPrice: prices.length % 2 ? prices[(prices.length - 1) / 2]! : Math.round(((prices[prices.length / 2 - 1]! + prices[prices.length / 2]!) / 2) * 100) / 100 };
  return best;
}

export interface PlanContext { signals: PlanSignals; topSellers: unknown[]; autocomplete: string[]; competitors: unknown[]; label: string; storeMonthly: number | null;
  /** Your own products in this niche, counted from the connected shops (WooCommerce and Allegro), the same product once. */
  catalog: { count: number; website: number; allegro: number } | null }

/** Everything the planner knows about a niche or a checked keyword, plus your own ad results and money targets. */
export async function buildPlanContext(supabase: SupabaseClient, ws: { id: string; currency: string; country?: string }, scope: Scope): Promise<PlanContext | null> {
  const cats = await ensureCategories(supabase, ws.id);
  let subject: string, keywords: string[], demand: KeywordDemand | null = null, trendScore: number | null = null;
  let evidence: Awaited<ReturnType<typeof buildMarketEvidence>> | null = null;
  if (scope.kind === "niche") {
    const c = cats.find((x) => x.id === scope.id);
    if (!c) return null;
    subject = c.name; keywords = c.keywords;
    evidence = await buildMarketEvidence(supabase, ws, c);
    trendScore = evidence.trend.score === null ? null : Number(evidence.trend.score);
    const { data: checks } = await supabase.from("keyword_check").select("keyword,demand").eq("workspace_id", ws.id).in("keyword", keywords.map((k) => k.toLowerCase()));
    demand = (checks ?? []).map((c) => c.demand as KeywordDemand).sort((a, b) => (b.trend?.length ?? 0) - (a.trend?.length ?? 0))[0] ?? null;
  } else {
    const { data: row } = await supabase.from("keyword_check").select("keyword,demand").eq("id", scope.id).eq("workspace_id", ws.id).maybeSingle();
    if (!row) return null;
    subject = row.keyword as string; keywords = [subject]; demand = row.demand as KeywordDemand;
    const c = cats.find((x) => x.keywords.some((k) => k.toLowerCase() === subject));
    if (c) evidence = await buildMarketEvidence(supabase, ws, c);
  }
  const or = keywords.map((k) => `keyword.ilike.${likeExact(k).replace(/[,()]/g, " ")}`).join(",");
  const nicheId = scope.kind === "niche" ? scope.id : cats.find((x) => x.keywords.some((k) => k.toLowerCase() === subject.toLowerCase()))?.id ?? null;
  const [{ data: snapsRaw }, { data: conns }, { data: plan }, orders30, { data: myProducts }, { data: mapped }] = await Promise.all([
    supabase.from("market_snapshot").select("marketplace,keyword,scanned_at,offer_total,median_price,sponsored_share,offers").eq("workspace_id", ws.id).or(or).order("scanned_at", { ascending: false }).limit(60),
    supabase.from("connection").select("platform,status").eq("workspace_id", ws.id),
    supabase.from("strategy_plan").select("margin,cushion,aov").eq("workspace_id", ws.id).maybeSingle(),
    loadOrders(supabase, ws.id, new Date(Date.now() - 30 * 86400e3).toISOString().slice(0, 10)).catch(() => []),
    supabase.from("store_product").select("platform,external_id,name,status").eq("workspace_id", ws.id).in("platform", ["woocommerce", "allegro"]).limit(5000),
    nicheId ? supabase.from("product_category").select("source,external_id").eq("workspace_id", ws.id).eq("category_id", nicheId).limit(5000) : Promise.resolve({ data: [] as { source: string; external_id: string }[] }),
  ]);
  // Your products in this niche: the ones you put in it under Categories, or whose name shares a word with its keywords.
  const inNiche = new Set((mapped ?? []).map((m) => `${m.source}|${m.external_id}`));
  const mine = (myProducts ?? []).filter((p) => p.status !== "draft" && p.status !== "trash" && (inNiche.has(`${p.platform}|${p.external_id}`) || matchesNiche(String(p.name), keywords)));
  const byName = (pl: string) => new Set(mine.filter((p) => p.platform === pl).map((p) => String(p.name).toLowerCase().replace(/\s+/g, " ").trim()));
  const web = byName("woocommerce"), alg = byName("allegro");
  const catalog = mine.length ? { count: new Set([...web, ...alg]).size, website: web.size, allegro: alg.size } : null;
  const snaps = (snapsRaw ?? []) as Snap[];
  const metaSnaps = snaps.filter((s) => s.marketplace === "meta_ads");
  const metaLatest = new Map<string, Snap>(); for (const s of metaSnaps) if (!metaLatest.has(s.keyword.toLowerCase())) metaLatest.set(s.keyword.toLowerCase(), s);
  const longRunning = [...metaLatest.values()].flatMap((s) => s.offers ?? []).filter((o) => (o.sold ?? 0) >= 30).length;
  const activeAds = metaLatest.size ? Math.max(...[...metaLatest.values()].map((s) => Number(s.offer_total ?? 0))) : null;

  const active = new Set((conns ?? []).filter((c) => c.status === "active").map((c) => c.platform as string));
  const stats = demand ? demandStats(demand.trend ?? []) : null;
  const money = evidence?.money ?? { breakEvenRoas: null, targetRoas: null, maxCpa: null, averageOrder: plan?.aov ? Number(plan.aov) : null, currency: ws.currency };

  const signals: PlanSignals = {
    subject, keywords,
    demand: { recent: stats?.recent ?? null, growthPct: stats?.growthPct ?? null, peakMonth: stats?.peakMonth ?? null, seasonality: stats?.seasonality ?? null, autocomplete: demand?.suggestions?.length ?? evidence?.autocomplete.length ?? 0, youtube: demand?.youtube ?? null, trendScore },
    allegro: shopRead(snaps, "allegro"), aliexpress: shopRead(snaps, "aliexpress"), amazon: shopRead(snaps, "amazon"),
    meta: metaLatest.size ? { activeAds, longRunning } : null,
    googleAdvertisers: evidence?.googleCompetitors.length ? evidence.googleCompetitors.length : null,
    tiktokViews: evidence?.tiktokHashtags.length ? evidence.tiktokHashtags.reduce((a, t) => a + (t.views ?? 0), 0) : null,
    // The plan is built from the market (competitors' ads, what sells, search demand), never from your own ad history.
    own: [],
    money: { aov: money.averageOrder, breakEvenRoas: money.breakEvenRoas, targetRoas: money.targetRoas, maxCpa: money.maxCpa, currency: money.currency },
        // Connected at least once counts: an expired token does not mean you stopped selling there.
    hasShop: (conns ?? []).some((c) => c.platform === "woocommerce" || c.platform === "merchant"), sellsOnAllegro: (conns ?? []).some((c) => c.platform === "allegro"),
  };
  return {
    signals, label: subject, catalog, storeMonthly: orders30.length ? Math.round(orders30.reduce((a, o) => a + o.revenue, 0)) : null,
    topSellers: (evidence?.topSellers ?? []).slice(0, 12),
    autocomplete: (demand?.suggestions ?? evidence?.autocomplete ?? []).slice(0, 25),
    competitors: [...(evidence?.metaAds ?? []).map((m) => ({ channel: "meta", ...m })), ...(evidence?.googleCompetitors ?? []).map((g) => ({ channel: "google", ...g }))].slice(0, 12),
  };
}

export type Phase = "launch" | "scale";
export const clampBudget = (n: number) => (Number.isFinite(n) ? Math.round(Math.min(500_000, Math.max(300, n))) : 3000);

export const CHANNELS = Object.keys(CHANNEL_NAME) as AdChannel[];
type Q = Record<string, string | undefined>;
const numIn = (v: string | undefined, lo: number, hi: number) => { const n = Number(String(v ?? "").replace(",", ".")); return v !== undefined && v !== "" && Number.isFinite(n) && n >= lo && n <= hi ? n : null; };

export type Aim = "profit" | "breakeven" | "growth";
export const AIM_LABEL: Record<Aim, string> = { profit: "Profit on every order", breakeven: "Break even while I learn", growth: "Win customers, accept a loss on the first order" };
/** How much of the margin may go to ads for each goal. Growth spends a quarter past break-even, paid back by repeat orders. */
const AIM_SHARE: Record<Aim, number> = { profit: 0.7, breakeven: 1, growth: 1.25 };

/** The answers to the media buyer's questions, and where each one came from (you, your data, or an assumption). */
/** Typical fees per place you sell (% of the price): Allegro's commission, your website's payment fees, TikTok Shop's commission. */
export const DEFAULT_FEES: Record<Destination, number> = { allegro: 11, website: 2, tiktok: 9 };
export const DESTINATION_NAME: Record<Destination, string> = { allegro: "Allegro", website: "your website", tiktok: "TikTok" };
export interface EconInput {
  econ: ProductEconomics; assume: Record<AdChannel, ChannelAssumption>; aim: Aim;
  keepPerOrder: number; costsTyped: boolean;
  /** Fees, margin and what you keep per order where the buyer pays. */
  places: Record<Destination, { fee: number; feeTyped: boolean; margin: number; keep: number }>;
  /** The platforms you want to advertise on (null = all). */
  channels: AdChannel[] | null;
  /** The platform choice in the link could not be read, so all platforms are used. */
  pickInvalid: boolean;
  /** Where a single typed margin applies: Allegro when you sell there, else your website. */
  marginBase: "allegro" | "website";
  from: { products: string; price: string; margin: string; organic: string };
}

/**
 * The product economics for the forecast: what you typed (query string), else your own data (niche market price, margin
 * from Money, your shop's last 30 days), else a clearly marked assumption. Margin comes from your costs per order when you
 * give them: (price − product cost − shipping − fees% × price) ÷ price.
 */
export function readEconomics(q: Q, ctx: PlanContext): EconInput {
  const s = ctx.signals;
  const niche = nicheRead(s);
  const n = numIn(q.n, 1, 100000), pr = numIn(q.pr, 1, 1e6), m = numIn(q.m, 1, 95), org = numIn(q.org, 0, 1e9), goal = numIn(q.goal, 1, 1e9);
  const cost = numIn(q.cost, 0, 1e6), ship = numIn(q.ship, 0, 1e5), stock = numIn(q.stock, 1, 1e7);
  // One fee per place you sell. "fee" is the older single field: it was the Allegro fee.
  const feeTyped: Record<Destination, number | null> = { allegro: numIn(q.fee_a ?? q.fee, 0, 60), website: numIn(q.fee_w, 0, 60), tiktok: numIn(q.fee_t, 0, 60) };
  const fees = Object.fromEntries((Object.keys(DEFAULT_FEES) as Destination[]).map((d) => [d, feeTyped[d] ?? DEFAULT_FEES[d]])) as Record<Destination, number>;
  const aim: Aim = q.aim === "profit" || q.aim === "growth" ? q.aim : "breakeven";
  const typed: Partial<Record<AdChannel, { cpc?: number | null; cr?: number | null }>> = {};
  for (const ch of CHANNELS) { const cpc = numIn(q[`cpc_${ch}`], 0.01, 100), cr = numIn(q[`cr_${ch}`], 0.01, 50); if (cpc || cr) typed[ch] = { cpc, cr: cr === null ? null : cr / 100 }; }
  const price = Math.round(pr ?? niche.price ?? s.money.aov ?? 100);
  const marginSaved = s.money.breakEvenRoas ? 1 / s.money.breakEvenRoas : null;
  const costsTyped = cost !== null;
  const clampM = (x: number) => Math.min(0.95, Math.max(0.01, x));
  // From your costs: (price − product cost − shipping − that place's fee) ÷ price. A single margin is the one where you sell
  // most (Allegro when you sell there, its fee already taken); the other places keep more or less by the difference in fees.
  const base: "allegro" | "website" = s.sellsOnAllegro ? "allegro" : "website";
  const single = m !== null ? m / 100 : marginSaved ?? 0.3;
  const marginAt = (d: Destination) => clampM(costsTyped ? (price - cost! - (ship ?? 0) - price * (fees[d] / 100)) / price : single + (fees[base] - fees[d]) / 100);
  const places = Object.fromEntries((Object.keys(DEFAULT_FEES) as Destination[]).map((d) => [d, { fee: fees[d], feeTyped: feeTyped[d] !== null, margin: marginAt(d), keep: Math.round(price * marginAt(d)) }])) as EconInput["places"];
  const fromCosts = costsTyped ? marginAt(s.hasShop || !s.sellsOnAllegro ? "website" : "allegro") : null;
  // The headline margin is where most of your money is made: your website when you have one, else Allegro.
  const margin = places[s.hasShop || !s.sellsOnAllegro ? "website" : "allegro"].margin;
  const marginBy = Object.fromEntries(CHANNELS.map((ch) => [ch, places[DESTINATION[ch]].margin])) as Record<AdChannel, number>;
  const pick = parseChannelPick(q.ch);
  return {
    places, marginBase: base, channels: pick.channels, pickInvalid: pick.invalid,
    econ: { products: n ?? ctx.catalog?.count ?? 10, price, margin, organicMonthly: org ?? ctx.storeMonthly ?? 0, goalMonthly: goal, targetAcos: margin * AIM_SHARE[aim], stockMonthly: stock, marginBy, incremental: INCREMENTAL },
    // The estimates follow the price you sell at: a dearer order converts less often per click and its clicks cost more.
    assume: channelAssumptions(s.own, typed, { ...niche, price }), aim, costsTyped,
    keepPerOrder: Math.round(price * margin),
    from: {
      products: n ? "your number" : ctx.catalog ? `your products in this niche: ${[ctx.catalog.website ? `${ctx.catalog.website} on your website` : "", ctx.catalog.allegro ? `${ctx.catalog.allegro} on Allegro` : ""].filter(Boolean).join(", ")}${ctx.catalog.website && ctx.catalog.allegro ? " (the same product counted once)" : ""}` : "no products of yours match this niche yet: 10 assumed",
      price: pr ? "your number" : niche.price ? "typical price in this niche (your scans)" : s.money.aov ? "your shop's average order" : "assumed",
      margin: fromCosts !== null ? (fromCosts <= 0.01 ? "your costs leave nothing for ads" : "from your costs and fees") : m !== null ? "your number" : marginSaved ? "your margin in Money" : "assumed 30%",
      organic: org !== null ? "your number" : ctx.storeMonthly !== null ? "your shop, last 30 days" : "no shop data yet",
    },
  };
}

/** The economics answers that are set, as query parameters (to keep them in links, the download and the AI plan). */
export function econQuery(q: Q): Record<string, string> {
  const keys = ["n", "pr", "cost", "ship", "fee", "fee_a", "fee_w", "fee_t", "m", "ch", "aim", "org", "goal", "stock", ...CHANNELS.flatMap((c) => [`cpc_${c}`, `cr_${c}`])];
  return Object.fromEntries(keys.filter((k) => q[k] !== undefined && q[k] !== "").map((k) => [k, k === "ch" ? (parseChannelPick(q[k]).channels ?? []).join(",") : String(q[k]).slice(0, 20)]).filter(([, v]) => v !== ""));
}

/** Ranking, split and forecast are plain maths over the evidence: instant, no AI. */
export function computePlan(ctx: PlanContext, monthly: number, phase: Phase, input?: EconInput, analysis?: MediaAnalysis | null): { scores: ChannelScore[]; budget: BudgetPlan; forecast: AdForecast | null; signals: PlanSignals; advice: BudgetAdvice | null; testOnly: boolean; aiSkip: Map<AdChannel, string> } {
  // The price and margin on the form are the ones the whole plan uses, so break-even numbers never disagree on one page.
  let signals = ctx.signals;
  if (input) {
    const m = ctx.signals.money, e = input.econ;
    const be = Math.round((1 / e.margin) * 100) / 100;
    const cushion = m.targetRoas && m.breakEvenRoas ? m.targetRoas / m.breakEvenRoas : 1.2;
    signals = { ...ctx.signals, money: { ...m, aov: e.price, breakEvenRoas: be, targetRoas: Math.round(be * cushion * 100) / 100, maxCpa: Math.round(e.price * e.margin) } };
  }
  // The AI market analysis (when run) steers the ranking and roles; the economics below still decide who is funded.
  const scores = applyAnalysis(scoreChannels(signals), analysis ?? null);
  // Platforms the AI says to skip get no money, unless you ticked them yourself.
  const aiSkip = new Map<AdChannel, string>((analysis?.channels ?? []).filter((c) => c.role === "skip" && !input?.channels?.includes(c.channel)).map((c) => [c.channel, c.why]));
  // Only the platforms you ticked (and the AI did not skip) take part; the others show as switched off.
  const on = (ch: AdChannel) => (!input?.channels || input.channels.includes(ch)) && !aiSkip.has(ch);
  let pays: ((ch: AdChannel) => boolean) | undefined, learns: ((ch: AdChannel) => boolean) | undefined;
  const learning = phase === "launch" && signals.hasShop;
  let testOnly = false;
  if (input) {
    const e = input.econ, share = AIM_SHARE[input.aim];
    // Each platform's limit is your aim applied to the margin where its buyers pay.
    const aimOf = (ch: AdChannel) => (e.marginBy?.[ch] ?? e.margin) * share;
    const bE = (ch: AdChannel) => e.marginBy?.[ch] ?? e.margin;
    e.targetAcosBy = Object.fromEntries(CHANNELS.map((ch) => [ch, aimOf(ch)])) as Record<AdChannel, number>;
    const acosOf = (ch: AdChannel) => { const a = input.assume[ch], cr = a.cr * (INCREMENTAL[ch] ?? 1); return cr > 0 ? a.cpc / (cr * e.price) : Infinity; };
    pays = (ch) => acosOf(ch) <= aimOf(ch) + 1e-9;
    // Only the website's test line may go up to break-even in month one: it buys what your shop needs to learn.
    learns = (ch) => acosOf(ch) <= (learning ? Math.max(aimOf(ch), bE(ch)) : aimOf(ch)) + 1e-9;
    // Nothing pays at your aim yet: in the first month a media buyer still tests, capped at break-even, on the platforms
    // that at least break even, to replace the estimates with real numbers. After 2 weeks only what beats your aim stays.
    const pickable = scores.filter((c) => on(c.channel) && c.role !== "later").map((c) => c.channel);
    if (phase === "launch" && pickable.length && !pickable.some((ch) => pays!(ch)) && pickable.some((ch) => acosOf(ch) <= Math.max(aimOf(ch), bE(ch)) + 1e-9)) {
      testOnly = true;
      e.targetAcosBy = Object.fromEntries(CHANNELS.map((ch) => [ch, Math.max(aimOf(ch), bE(ch))])) as Record<AdChannel, number>;
      pays = (ch) => acosOf(ch) <= Math.max(aimOf(ch), bE(ch)) + 1e-9;
      learns = pays;
    }
  }
  // Month one: a platform whose estimated cost per sale is at most 25% over what you keep there gets a capped test at its
  // learning minimum, so real numbers replace the estimates instead of the platform being skipped on a guess.
  let testable: ((ch: AdChannel) => boolean) | undefined;
  if (input && phase === "launch" && pays) {
    const e = input.econ, p0 = pays, l0 = learns!;
    const acosOf = (ch: AdChannel) => { const a = input.assume[ch], cr = a.cr * (INCREMENTAL[ch] ?? 1); return cr > 0 ? a.cpc / (cr * e.price) : Infinity; };
    testable = (ch) => !p0(ch) && acosOf(ch) <= 1.25 * (e.marginBy?.[ch] ?? e.margin);
    pays = (ch) => p0(ch) || testable!(ch);
    learns = (ch) => l0(ch) || testable!(ch);
  }
  const budget = allocateMediaBudget(scores.filter((c) => on(c.channel)), monthly, phase, signals.money, { pays, learns, website: signals.hasShop });
  if (input && testable) {
    const tests: Partial<Record<AdChannel, number>> = {};
    for (const l of budget.lines) if (testable(l.channel)) tests[l.channel] = MIN_DAILY[l.channel] * 30;
    input.econ.tests = tests;
  }
  if (input && learning && budget.website) {
    const e = input.econ, ch = budget.website;
    e.targetAcosBy = { ...e.targetAcosBy, [ch]: Math.max(e.targetAcosBy?.[ch] ?? 0, e.marginBy?.[ch] ?? e.margin) };
  }
  // The platforms the plan would consider: those with signs of buyers, plus Google for your own shop.
  const candidates = scores.filter((c) => on(c.channel)).filter((c) => c.role !== "later" || (signals.hasShop && (c.channel === "google_shopping" || c.channel === "google_search"))).map((c) => c.channel);
  const advice = input ? adviseBudget(input.econ, input.assume, candidates, phase, MIN_DAILY) : null;
  return { scores, budget, signals, advice, testOnly, aiSkip, forecast: input && budget.lines.length ? forecastAds(budget, input.econ, input.assume, signals.money.currency) : null };
}

/** What the AI writes campaigns for: the forecast's spend per platform (moved money in, cut platforms out), not the raw split. */
export function budgetFromForecast(budget: BudgetPlan, forecast: AdForecast | null | undefined): BudgetPlan {
  if (!forecast) return budget;
  const role = new Map(budget.lines.map((l) => [l.channel, l.role]));
  const lines = forecast.lines.filter((l) => l.spend > 0).map((l) => ({ channel: l.channel, role: role.get(l.channel) ?? "test" as const, share: budget.monthly ? Math.round((l.spend / budget.monthly) * 100) : 0, monthly: l.spend, daily: Math.round(l.spend / 30) }));
  return { ...budget, lines, reserve: 0 };
}

export async function writeCampaigns(ctx: PlanContext, scores: ChannelScore[], split: BudgetPlan, econ?: ProductEconomics, forecast?: AdForecast | null): Promise<MediaPlan> {
  const budget = budgetFromForecast(split, forecast);
  return getLlm().generateJson({
    system: MEDIA_SYSTEM, user: buildMediaPrompt(ctx.signals, scores, budget, { topSellers: ctx.topSellers, autocomplete: ctx.autocomplete, competitors: ctx.competitors, economics: econ, forecast: forecast ?? undefined }),
    schema: MEDIA_SCHEMA as unknown as JsonSchema, maxOutputTokens: MEDIA_MAX_TOKENS, temperature: 0.3, validate: (raw: unknown) => parseMediaPlan(raw, budget),
  });
}

export interface SavedMediaPlan { plan: MediaPlan; monthly: number; phase: Phase; day: string }
/** The newest AI campaign plan for a scope. */
export async function loadMediaPlan(supabase: SupabaseClient, workspaceId: string, scope: Scope): Promise<SavedMediaPlan | null> {
  const { data } = await supabase.from("ai_summary").select("content,day").eq("workspace_id", workspaceId).eq("kind", `media:${scopeKey(scope)}`).order("day", { ascending: false }).limit(1).maybeSingle();
  const c = (data?.content ?? null) as { plan?: unknown; monthly?: number; phase?: Phase } | null;
  const plan = c ? parseMediaPlan(c.plan) : null;
  return plan && data ? { plan, monthly: Number(c?.monthly ?? 0), phase: c?.phase === "scale" ? "scale" : "launch", day: data.day as string } : null;
}

/* ---------------- AI market analysis (before the budget) ---------------- */

/**
 * The AI studies the niche (trend, what sells, competitors' ads) with your economics and says how much to spend and where.
 * It reads the plan's maths-only view (no earlier analysis), so its answer does not feed on itself.
 */
export async function analyzeMarket(ctx: PlanContext, input: EconInput, phase: Phase, voice: CustomerVoice | null = null): Promise<MediaAnalysis> {
  const { scores, advice, signals } = computePlan(ctx, 3000, phase, input);
  const e = input.econ;
  const platforms = scores.map((c) => {
    const a = input.assume[c.channel], cr = a.cr * (INCREMENTAL[c.channel] ?? 1);
    const dest = DESTINATION[c.channel];
    return {
      channel: c.channel, buyersPayOn: DESTINATION_NAME[dest], ticked: !input.channels || input.channels.includes(c.channel),
      clickPrice: a.cpc, conversionRate: a.cr, estimateFrom: a.source, estCostPerSale: cr > 0 ? Math.round(a.cpc / cr) : null,
      youKeepPerSale: Math.round(e.price * (e.marginBy?.[c.channel] ?? e.margin)), limitPerSaleAtAim: Math.round(e.price * (e.targetAcosBy?.[c.channel] ?? e.margin)),
    };
  });
  const economics = { products: e.products, price: e.price, aim: AIM_LABEL[input.aim], phase, salesWithoutAdsMonthly: e.organicMonthly, keepPerPlace: Object.fromEntries(Object.entries(input.places).map(([k, v]) => [DESTINATION_NAME[k as Destination], Math.round(v.keep)])), platforms };
  const budgetRange = advice && advice.paying.length ? { minimum: advice.minimum, mostThatStillPays: advice.maxUseful, payingPlatforms: advice.paying } : { note: "At today's estimates no platform pays at the aim; suggest a small test budget." };
  return getLlm().generateJson({
    system: ANALYSIS_SYSTEM,
    user: buildAnalysisPrompt(signals, scores, { topSellers: ctx.topSellers, autocomplete: ctx.autocomplete, competitors: ctx.competitors, economics, budgetRange, minimums: MIN_DAILY, voice }),
    schema: ANALYSIS_SCHEMA as unknown as JsonSchema, maxOutputTokens: ANALYSIS_MAX_TOKENS, temperature: 0.2, validate: parseMediaAnalysis,
  });
}

export interface SavedAnalysis { analysis: MediaAnalysis; day: string; at: string }
/** The newest AI market analysis for a niche or keyword. */
export async function loadAnalysis(supabase: SupabaseClient, workspaceId: string, scope: Scope): Promise<SavedAnalysis | null> {
  const { data } = await supabase.from("ai_summary").select("content,day,created_at").eq("workspace_id", workspaceId).eq("kind", `media-ai:${scopeKey(scope)}`).order("day", { ascending: false }).limit(1).maybeSingle();
  const analysis = data ? parseMediaAnalysis((data.content as { analysis?: unknown } | null)?.analysis) : null;
  return analysis && data ? { analysis, day: data.day as string, at: String(data.created_at ?? data.day) } : null;
}

/**
 * The plan for a page, link or download: your typed budget wins; with no typed budget and an AI analysis, the AI's budget is
 * used, kept inside what the market can use. "ai=0" in the link turns the analysis off for comparison.
 */
export function planFor(ctx: PlanContext, q: Q, input: EconInput, analysis: MediaAnalysis | null) {
  const phase: Phase = q.p === "scale" ? "scale" : "launch";
  const useAi = analysis && q.ai !== "0" ? analysis : null;
  const typed = q.b !== undefined && q.b !== "";
  let monthly = clampBudget(Number(q.b ?? 3000));
  let r = computePlan(ctx, monthly, phase, input, useAi);
  let aiBudget: { asked: number; monthly: number; moved: "up" | "down" | null } | null = null;
  if (useAi && !typed) {
    const fit = fitAiBudget(useAi.budget.monthly, r.advice && r.advice.paying.length ? r.advice : null);
    monthly = clampBudget(fit.monthly);
    aiBudget = { asked: useAi.budget.monthly, monthly, moved: fit.moved };
    r = computePlan(ctx, monthly, phase, input, useAi);
  }
  return { ...r, monthly, phase, aiBudget, useAi: useAi !== null };
}
