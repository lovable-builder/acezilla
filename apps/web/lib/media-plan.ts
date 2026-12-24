import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { allocateMediaBudget, buildMediaPrompt, demandStats, MEDIA_MAX_TOKENS, MEDIA_SCHEMA, MEDIA_SYSTEM, parseMediaPlan, scoreChannels, type BudgetPlan, type ChannelScore, type KeywordDemand, type MediaPlan, type PlanSignals, type ShopRead } from "@acezilla/models";
import type { JsonSchema } from "@acezilla/llm";
import { getLlm } from "@/lib/llm";
import { loadAdRows, todayUtc } from "@/lib/data";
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

export interface PlanContext { signals: PlanSignals; topSellers: unknown[]; autocomplete: string[]; competitors: unknown[]; label: string }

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
  const [{ data: snapsRaw }, ads, { data: conns }, { data: plan }] = await Promise.all([
    supabase.from("market_snapshot").select("marketplace,keyword,scanned_at,offer_total,median_price,sponsored_share,offers").eq("workspace_id", ws.id).or(or).order("scanned_at", { ascending: false }).limit(60),
    loadAdRows(supabase, ws.id).catch(() => []),
    supabase.from("connection").select("platform,status").eq("workspace_id", ws.id),
    supabase.from("strategy_plan").select("margin,cushion,aov").eq("workspace_id", ws.id).maybeSingle(),
  ]);
  const snaps = (snapsRaw ?? []) as Snap[];
  const metaSnaps = snaps.filter((s) => s.marketplace === "meta_ads");
  const metaLatest = new Map<string, Snap>(); for (const s of metaSnaps) if (!metaLatest.has(s.keyword.toLowerCase())) metaLatest.set(s.keyword.toLowerCase(), s);
  const longRunning = [...metaLatest.values()].flatMap((s) => s.offers ?? []).filter((o) => (o.sold ?? 0) >= 30).length;
  const activeAds = metaLatest.size ? Math.max(...[...metaLatest.values()].map((s) => Number(s.offer_total ?? 0))) : null;

  const since = new Date(Date.now() - 90 * 86400e3).toISOString().slice(0, 10);
  const own = new Map<string, { spend: number; revenue: number; conversions: number }>();
  for (const r of ads.filter((a) => a.date >= since && a.date <= todayUtc())) { const o = own.get(r.platform) ?? { spend: 0, revenue: 0, conversions: 0 }; o.spend += r.spend; o.revenue += r.revenue; o.conversions += r.conversions; own.set(r.platform, o); }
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
    own: [...own].map(([platform, v]) => ({ platform, spend: Math.round(v.spend), revenue: Math.round(v.revenue), conversions: Math.round(v.conversions) })),
    money: { aov: money.averageOrder, breakEvenRoas: money.breakEvenRoas, targetRoas: money.targetRoas, maxCpa: money.maxCpa, currency: money.currency },
    hasShop: active.has("woocommerce") || active.has("merchant"), sellsOnAllegro: active.has("allegro"),
  };
  return {
    signals, label: subject,
    topSellers: (evidence?.topSellers ?? []).slice(0, 12),
    autocomplete: (demand?.suggestions ?? evidence?.autocomplete ?? []).slice(0, 25),
    competitors: [...(evidence?.metaAds ?? []).map((m) => ({ channel: "meta", ...m })), ...(evidence?.googleCompetitors ?? []).map((g) => ({ channel: "google", ...g }))].slice(0, 12),
  };
}

export type Phase = "launch" | "scale";
export const clampBudget = (n: number) => (Number.isFinite(n) ? Math.round(Math.min(500_000, Math.max(300, n))) : 3000);

/** Ranking and split are plain maths over the evidence: instant, no AI. */
export function computePlan(ctx: PlanContext, monthly: number, phase: Phase): { scores: ChannelScore[]; budget: BudgetPlan } {
  const scores = scoreChannels(ctx.signals);
  return { scores, budget: allocateMediaBudget(scores, monthly, phase, ctx.signals.money) };
}

export async function writeCampaigns(ctx: PlanContext, scores: ChannelScore[], budget: BudgetPlan): Promise<MediaPlan> {
  return getLlm().generateJson({
    system: MEDIA_SYSTEM, user: buildMediaPrompt(ctx.signals, scores, budget, { topSellers: ctx.topSellers, autocomplete: ctx.autocomplete, competitors: ctx.competitors }),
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
