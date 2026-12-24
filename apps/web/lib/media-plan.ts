import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { allocateMediaBudget, buildMediaPrompt, channelAssumptions, forecastAds, CHANNEL_NAME, type AdChannel, type AdForecast, type ChannelAssumption, type ProductEconomics, demandStats, MEDIA_MAX_TOKENS, MEDIA_SCHEMA, MEDIA_SYSTEM, parseMediaPlan, scoreChannels, type BudgetPlan, type ChannelScore, type KeywordDemand, type MediaPlan, type PlanSignals, type ShopRead } from "@acezilla/models";
import type { JsonSchema } from "@acezilla/llm";
import { getLlm } from "@/lib/llm";
import { loadAdRows, loadOrders, todayUtc } from "@/lib/data";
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
  return best;
}

export interface PlanContext { signals: PlanSignals; topSellers: unknown[]; autocomplete: string[]; competitors: unknown[]; label: string; storeMonthly: number | null }

/** Everything the planner knows about a niche or a checked keyword, plus your own ad results and money targets. */
export async function buildPlanContext(supabase: SupabaseClient, ws: { id: string; currency: string }, scope: Scope): Promise<PlanContext | null> {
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
  const [{ data: snapsRaw }, ads, { data: conns }, { data: plan }, orders30] = await Promise.all([
    supabase.from("market_snapshot").select("marketplace,keyword,scanned_at,offer_total,median_price,sponsored_share,offers").eq("workspace_id", ws.id).or(or).order("scanned_at", { ascending: false }).limit(60),
    loadAdRows(supabase, ws.id).catch(() => []),
    supabase.from("connection").select("platform,status").eq("workspace_id", ws.id),
    supabase.from("strategy_plan").select("margin,cushion,aov").eq("workspace_id", ws.id).maybeSingle(),
    loadOrders(supabase, ws.id, new Date(Date.now() - 30 * 86400e3).toISOString().slice(0, 10)).catch(() => []),
  ]);
  const snaps = (snapsRaw ?? []) as Snap[];
  const metaSnaps = snaps.filter((s) => s.marketplace === "meta_ads");
  const metaLatest = new Map<string, Snap>(); for (const s of metaSnaps) if (!metaLatest.has(s.keyword.toLowerCase())) metaLatest.set(s.keyword.toLowerCase(), s);
  const longRunning = [...metaLatest.values()].flatMap((s) => s.offers ?? []).filter((o) => (o.sold ?? 0) >= 30).length;
  const activeAds = metaLatest.size ? Math.max(...[...metaLatest.values()].map((s) => Number(s.offer_total ?? 0))) : null;

  const since = new Date(Date.now() - 90 * 86400e3).toISOString().slice(0, 10);
  const own = new Map<string, { spend: number; revenue: number; conversions: number; clicks: number }>();
  for (const r of ads.filter((a) => a.date >= since && a.date <= todayUtc())) { const o = own.get(r.platform) ?? { spend: 0, revenue: 0, conversions: 0, clicks: 0 }; o.spend += r.spend; o.revenue += r.revenue; o.conversions += r.conversions; o.clicks += r.clicks; own.set(r.platform, o); }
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
    own: [...own].map(([platform, v]) => ({ platform, spend: Math.round(v.spend), revenue: Math.round(v.revenue), conversions: Math.round(v.conversions), clicks: Math.round(v.clicks) })),
    money: { aov: money.averageOrder, breakEvenRoas: money.breakEvenRoas, targetRoas: money.targetRoas, maxCpa: money.maxCpa, currency: money.currency },
    hasShop: active.has("woocommerce") || active.has("merchant"), sellsOnAllegro: active.has("allegro"),
  };
  return {
    signals, label: subject, storeMonthly: orders30.length ? Math.round(orders30.reduce((a, o) => a + o.revenue, 0)) : null,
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

/** What the economics inputs were filled from, so the page can say "from your shop" or "assumed". */
export interface EconInput { econ: ProductEconomics; assume: Record<AdChannel, ChannelAssumption>; from: { products: "you" | "assumed"; price: string; margin: string; organic: string } }

/**
 * The product economics for the forecast: what you typed (query string), else your own data (average order, margin from
 * Money, your shop's last 30 days), else a clearly marked assumption. Margin and conversion rates are typed as percentages.
 */
export function readEconomics(q: Q, ctx: PlanContext): EconInput {
  const s = ctx.signals;
  const market = s.allegro?.medianPrice ?? s.aliexpress?.medianPrice ?? null;
  const n = numIn(q.n, 1, 100000), pr = numIn(q.pr, 1, 1e6), m = numIn(q.m, 1, 95), org = numIn(q.org, 0, 1e9), goal = numIn(q.goal, 1, 1e9);
  const marginSaved = s.money.breakEvenRoas ? 1 / s.money.breakEvenRoas : null;
  const typed: Partial<Record<AdChannel, { cpc?: number | null; cr?: number | null }>> = {};
  for (const ch of CHANNELS) { const cpc = numIn(q[`cpc_${ch}`], 0.01, 100), cr = numIn(q[`cr_${ch}`], 0.01, 50); if (cpc || cr) typed[ch] = { cpc, cr: cr === null ? null : cr / 100 }; }
  const price = pr ?? s.money.aov ?? market ?? 100;
  return {
    econ: { products: n ?? 10, price: Math.round(price), margin: m !== null ? m / 100 : marginSaved ?? 0.3, organicMonthly: org ?? ctx.storeMonthly ?? 0, goalMonthly: goal },
    assume: channelAssumptions(s.own, typed),
    from: {
      products: n ? "you" : "assumed",
      price: pr ? "you" : s.money.aov ? "your average order" : market ? "market median price" : "assumed",
      margin: m !== null ? "you" : marginSaved ? "your margin in Money" : "assumed 30%",
      organic: org !== null ? "you" : ctx.storeMonthly !== null ? "your shop, last 30 days" : "no shop data",
    },
  };
}

/** The economics inputs that are set, as query parameters (to keep them in links, the download and the AI plan). */
export function econQuery(q: Q): Record<string, string> {
  const keys = ["n", "pr", "m", "org", "goal", ...CHANNELS.flatMap((c) => [`cpc_${c}`, `cr_${c}`])];
  return Object.fromEntries(keys.filter((k) => q[k] !== undefined && q[k] !== "").map((k) => [k, String(q[k]).slice(0, 20)]));
}

/** Ranking, split and forecast are plain maths over the evidence: instant, no AI. */
export function computePlan(ctx: PlanContext, monthly: number, phase: Phase, input?: EconInput): { scores: ChannelScore[]; budget: BudgetPlan; forecast: AdForecast | null } {
  const scores = scoreChannels(ctx.signals);
  const budget = allocateMediaBudget(scores, monthly, phase, ctx.signals.money);
  return { scores, budget, forecast: input && budget.lines.length ? forecastAds(budget, input.econ, input.assume, ctx.signals.money.currency) : null };
}

export async function writeCampaigns(ctx: PlanContext, scores: ChannelScore[], budget: BudgetPlan, econ?: ProductEconomics, forecast?: AdForecast | null): Promise<MediaPlan> {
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
