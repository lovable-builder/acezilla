import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { buildMarketPrompt, MARKET_MAX_TOKENS, MARKET_SCHEMA, MARKET_SYSTEM, parseMarketBrief, targets, type MarketBrief, type MarketEvidence } from "@acezilla/models";
import type { JsonSchema } from "@acezilla/llm";
import { getLlm } from "@/lib/llm";
import { loadOrders } from "@/lib/data";
import { loadBestSellers, marketName, unitsLabel, type SellerRow } from "@/lib/best-sellers";
import { SOURCE_LABEL } from "@/lib/trend-labels";
import type { Category } from "@/lib/trends";

const fold = (s: string) => s.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/ł/g, "l").replace(/[^a-z0-9]/g, "");

/** Everything the scanner and the radar know about one niche, trimmed to what a media buyer needs. */
export async function buildMarketEvidence(supabase: SupabaseClient, workspace: { id: string; currency: string; country?: string }, c: Category): Promise<MarketEvidence> {
  const [rows, { data: score }, { data: sig }, { data: plan }, orders] = await Promise.all([
    loadBestSellers(supabase, workspace.id, 45),
    supabase.from("trend_scores").select("composite_score,direction,rationale").eq("category_id", c.id).order("week", { ascending: false }).limit(1).maybeSingle(),
    supabase.from("trend_signals").select("detail").eq("category_id", c.id).eq("source", "google_trends").order("week", { ascending: false }).limit(1),
    supabase.from("strategy_plan").select("margin,cushion,aov").eq("workspace_id", workspace.id).maybeSingle(),
    loadOrders(supabase, workspace.id, new Date(Date.now() - 90 * 86400000).toISOString().slice(0, 10)).catch(() => []),
  ]);
  const mine = rows.filter((r) => r.categoryId === c.id);
  const shop = (m: SellerRow["market"]) => mine.filter((r) => r.market === m).sort((a, b) => (b.units ?? -1) - (a.units ?? -1));
  const topSellers = (["allegro", "aliexpress", "amazon"] as const).flatMap((m) => shop(m).slice(0, m === "amazon" ? 8 : 15)).map((r) => ({
    market: marketName(r.market, workspace.country), title: r.name, pieces: r.units, piecesMeaning: unitsLabel(r), gainSinceLastScan: r.gain, price: r.price, rating: r.rating, reviews: r.reviews, sponsored: r.sponsored, searchedFor: r.keyword,
  }));
  const metaByKw = new Map<string, { name: string; daysRunning: number | null }[]>();
  for (const r of mine.filter((x) => x.market === "meta_ads")) metaByKw.set(r.keyword, [...(metaByKw.get(r.keyword) ?? []), { name: r.name, daysRunning: r.units }]);
  const { data: metaTotals } = await supabase.from("market_snapshot").select("keyword,offer_total,scanned_at").eq("workspace_id", workspace.id).eq("category_id", c.id).eq("marketplace", "meta_ads").order("scanned_at", { ascending: false }).limit(20);
  const metaAds = [...new Set((metaTotals ?? []).map((m) => m.keyword as string))].map((k) => ({
    keyword: k, activeAdsInPoland: Number((metaTotals ?? []).find((m) => m.keyword === k)?.offer_total ?? 0) || null,
    advertisers: (metaByKw.get(k) ?? []).sort((a, b) => (b.daysRunning ?? 0) - (a.daysRunning ?? 0)).slice(0, 8),
  }));
  const { data: gTotals } = await supabase.from("market_snapshot").select("keyword,offer_total,offers").eq("workspace_id", workspace.id).eq("category_id", c.id).eq("marketplace", "google_ads").order("scanned_at", { ascending: false }).limit(10);
  const googleCompetitors = (gTotals ?? []).map((g) => ({ domain: g.keyword as string, adsInPoland: g.offer_total === null ? null : Number(g.offer_total), advertisers: [...new Set(((g.offers as { name: string }[]) ?? []).map((o) => o.name).filter(Boolean))].slice(0, 4) }));
  const keys = c.keywords.map(fold).filter((k) => k.length >= 4);
  const tiktokHashtags = rows.filter((r) => r.market === "tiktok" && keys.some((k) => fold(r.id).includes(k))).slice(0, 15).map((r) => ({ tag: r.id, views: r.views, posts: r.units }));
  const aov = plan?.aov ? Number(plan.aov) : orders.length ? orders.reduce((s, o) => s + o.revenue, 0) / orders.length : 0;
  const t = plan?.margin ? targets(Number(plan.margin), Number(plan.cushion ?? 0.2), aov) : { breakEvenRoas: null, targetRoas: null, maxCpa: null };
  const r2 = (v: number | null) => (v === null ? null : Math.round(v * 100) / 100);
  return {
    niche: c.name, keywords: c.keywords,
    trend: { score: score?.composite_score ?? null, direction: (score?.direction as string | null) ?? null, sources: (((score?.rationale as { sources?: { source: string; score: number }[] } | null)?.sources) ?? []).map((s) => `${SOURCE_LABEL[s.source]?.name ?? s.source}: ${s.score}`) },
    money: { breakEvenRoas: r2(t.breakEvenRoas), targetRoas: r2(t.targetRoas), maxCpa: r2(t.maxCpa), averageOrder: aov ? Math.round(aov) : null, currency: workspace.currency },
    topSellers, autocomplete: (((sig?.[0]?.detail as { suggestions?: string[] } | undefined)?.suggestions) ?? []).slice(0, 10), metaAds, googleCompetitors, tiktokHashtags,
  };
}

export async function writeMarketBrief(evidence: MarketEvidence): Promise<MarketBrief> {
  return getLlm().generateJson({
    system: MARKET_SYSTEM, user: buildMarketPrompt(evidence), schema: MARKET_SCHEMA as unknown as JsonSchema,
    maxOutputTokens: MARKET_MAX_TOKENS, temperature: 0.3, validate: parseMarketBrief,
  });
}
