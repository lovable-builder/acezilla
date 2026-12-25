/**
 * AI market analysis for the media plan: before any money is split, a senior media buyer (the model) studies the niche's
 * evidence — search trend and season, what sells on Allegro and other shops, and where competitors advertise — and says
 * how much to spend and on which platforms, with the reason for each.
 *
 * The answer steers the plan; it never overrides the economics. The split still funds a platform only when one sale costs
 * less than what you keep there, and the budget the AI suggests is kept inside the range the maths can actually use.
 * Suggest-only: nothing here or downstream writes to an ad platform.
 */
import { DATA_RULES, cleanLine, dataBlock } from "./ai";
import { CHANNEL_NAME, type AdChannel, type ChannelScore, type PlanSignals } from "./media-plan";
import { voiceForPrompt, type CustomerVoice } from "./voice";

export type Outlook = "rising" | "steady" | "falling" | "seasonal" | "unknown";
export type Intensity = "low" | "medium" | "high" | "unknown";
export type AiRole = "core" | "test" | "skip";

export interface ChannelCall { channel: AdChannel; priority: number; role: AiRole; why: string }
export interface MediaAnalysis {
  summary: string;
  demand: { outlook: Outlook; read: string; timing: string };
  sales: { read: string; proven: boolean };
  competitors: { intensity: Intensity; read: string; gaps: string[] };
  channels: ChannelCall[];
  budget: { monthly: number; why: string };
  risks: string[];
  /** What buyers say. Empty lists when there was nothing to read (and in analyses saved before this existed). */
  voice: VoiceRead;
}
export interface VoiceRead { read: string; complaints: string[]; praise: string[]; questions: string[]; angles: string[] }
export const EMPTY_VOICE: VoiceRead = { read: "", complaints: [], praise: [], questions: [], angles: [] };

export const ANALYSIS_MAX_TOKENS = 4000;
export const ANALYSIS_SYSTEM = `You are a senior performance media buyer for a small Polish e-commerce seller (own WooCommerce shops plus Allegro). Before any money is spent you study the market and decide how much to spend per month and on which ad platforms.
${DATA_RULES}
Method (follow it):
- Demand: read the search trend (recent volume, change vs a year ago, peak month, seasonality, trend score). Say if demand is rising, steady, falling or seasonal, and when to scale (4–6 weeks before a peak).
- Sales: read what actually sells (Allegro / AliExpress / Amazon top offers, pieces sold, prices, sponsored share). Proven = clear sales volume exists. A high sponsored share on Allegro means Allegro Ads are needed to be seen.
- Competitors: read where competitors advertise (Meta ads running in Poland and how long, Google advertisers, TikTok hashtag views). Long-running Meta ads (30+ days) mean Meta pays for someone. Many advertisers = high intensity, dearer clicks. Name gaps a newcomer can use. If there are no Meta or Google ad scans in the data (signals.meta and signals.googleAdvertisers empty, competitors empty), set intensity to unknown and say to scan the Meta Ad Library and Google Ads Transparency for this niche; never guess intensity from marketplace offers alone.
- Platforms: give every platform a priority 0–100 and a role: core (most of the money), test (small capped test), skip (no money now). Google Search / Shopping / Meta / YouTube send buyers to the seller's website, Allegro Ads to Allegro, TikTok to TikTok Shop. Use product_economics per platform: estCostPerSale against limitPerSaleAtAim (the seller's aim) and youKeepPerSale (break-even). Above the aim limit but under break-even = a small test at most; above break-even = it loses money, prefer skip. Always quote both numbers correctly; never call youKeepPerSale the limit. The seller has a website: fund at least one Google platform when it can pay or nearly pay.
- Voice of the customer: read customer_voice (complaint_searches = what Poles type after the keyword with words like "opinie", "nie działa", "głośny"; youtube_comments under the top Polish videos, most liked first; own_buyers_in_this_niche = the seller's own reviews, Allegro ratings and return reasons). Name the top complaints, what people praise and the questions they ask, each in a few words, and only when the data shows it. Turn them into 2–4 ad angles (e.g. a complaint competitors have that the seller can answer). If customer_voice is empty, say so and which source is missing (YouTube key, Allegro or WooCommerce connection).
- Budget: one monthly number in PLN. Base it on demand and competition, the platforms' learning minimums (daily minimums × 30) and budget_range (the most that still pays at today's estimates). Do not suggest more than the market can use. A new account starts small and scales what works.
- Never use the seller's own ad spend history; there is none in the data. If evidence is missing, say which scan would fill it.
- Short, concrete sentences (max ~30 words). English. Return only JSON.`;

const S = (max: number) => ({ type: "string" as const, description: `At most ${max} characters` });
const CHS = Object.keys(CHANNEL_NAME) as AdChannel[];
export const ANALYSIS_SCHEMA = {
  type: "object",
  properties: {
    summary: S(600),
    demand: { type: "object", properties: { outlook: { type: "string", enum: ["rising", "steady", "falling", "seasonal", "unknown"] }, read: S(300), timing: S(160) }, required: ["outlook", "read", "timing"] },
    sales: { type: "object", properties: { read: S(300), proven: { type: "boolean" } }, required: ["read", "proven"] },
    competitors: { type: "object", properties: { intensity: { type: "string", enum: ["low", "medium", "high", "unknown"] }, read: S(300), gaps: { type: "array", maxItems: 4, items: S(160) } }, required: ["intensity", "read", "gaps"] },
    channels: { type: "array", maxItems: 6, items: { type: "object", properties: { channel: { type: "string", enum: CHS }, priority: { type: "integer", minimum: 0, maximum: 100 }, role: { type: "string", enum: ["core", "test", "skip"] }, why: S(220) }, required: ["channel", "priority", "role", "why"] } },
    budget: { type: "object", properties: { monthly: { type: "number" }, why: S(300) }, required: ["monthly", "why"] },
    risks: { type: "array", maxItems: 5, items: S(200) },
    voice: { type: "object", properties: { read: S(300), complaints: { type: "array", maxItems: 6, items: S(140) }, praise: { type: "array", maxItems: 4, items: S(140) }, questions: { type: "array", maxItems: 5, items: S(140) }, angles: { type: "array", maxItems: 4, items: S(180) } }, required: ["read", "complaints", "praise", "questions", "angles"] },
  },
  required: ["summary", "demand", "sales", "competitors", "channels", "budget", "risks", "voice"],
} as const;

const pick = <T extends string>(v: unknown, ok: readonly T[], dflt: T): T => (ok.includes(v as T) ? (v as T) : dflt);
const obj = (v: unknown) => (v && typeof v === "object" ? (v as Record<string, unknown>) : {});
const lines = (v: unknown, max: number, len: number) => (Array.isArray(v) ? v.slice(0, max).map((x) => cleanLine(x, len)).filter(Boolean) : []);

/** Strict check of the model's answer. Unknown platforms and duplicates are dropped; numbers are clamped. Null = reject. */
export function parseMediaAnalysis(raw: unknown): MediaAnalysis | null {
  const r = obj(raw);
  const summary = cleanLine(r.summary, 600);
  const b = obj(r.budget);
  const monthly = typeof b.monthly === "number" && Number.isFinite(b.monthly) ? Math.round(Math.min(500_000, Math.max(0, b.monthly))) : NaN;
  if (!summary || !Number.isFinite(monthly)) return null;
  const seen = new Set<AdChannel>();
  const channels: ChannelCall[] = (Array.isArray(r.channels) ? r.channels : []).flatMap((x) => {
    const o = obj(x);
    const channel = CHS.includes(o.channel as AdChannel) ? (o.channel as AdChannel) : null;
    if (!channel || seen.has(channel)) return [];
    seen.add(channel);
    const p = typeof o.priority === "number" && Number.isFinite(o.priority) ? Math.round(Math.min(100, Math.max(0, o.priority))) : 0;
    return [{ channel, priority: p, role: pick(o.role, ["core", "test", "skip"] as const, "skip"), why: cleanLine(o.why, 220) }];
  });
  if (!channels.length) return null;
  const d = obj(r.demand), s = obj(r.sales), c = obj(r.competitors), v = obj(r.voice);
  return {
    summary,
    demand: { outlook: pick(d.outlook, ["rising", "steady", "falling", "seasonal", "unknown"] as const, "unknown"), read: cleanLine(d.read, 300), timing: cleanLine(d.timing, 160) },
    sales: { read: cleanLine(s.read, 300), proven: s.proven === true },
    competitors: { intensity: pick(c.intensity, ["low", "medium", "high", "unknown"] as const, "unknown"), read: cleanLine(c.read, 300), gaps: lines(c.gaps, 4, 160) },
    channels: channels.sort((a, z) => z.priority - a.priority),
    budget: { monthly, why: cleanLine(b.why, 300) },
    risks: lines(r.risks, 5, 200),
    voice: { read: cleanLine(v.read, 300), complaints: lines(v.complaints, 6, 140), praise: lines(v.praise, 4, 140), questions: lines(v.questions, 5, 140), angles: lines(v.angles, 4, 180) },
  };
}

/** The evidence and economics the analyst reads. Untrusted text goes inside data blocks only. */
export function buildAnalysisPrompt(s: PlanSignals, scores: ChannelScore[], extra: { topSellers: unknown[]; autocomplete: string[]; competitors: unknown[]; economics: unknown; budgetRange: unknown; minimums: unknown; voice?: CustomerVoice | null }): string {
  return [
    `Subject: ${cleanLine(s.subject, 120)}`,
    dataBlock("signals", { ...s, keywords: s.keywords.map((k) => cleanLine(k, 80)) }),
    dataBlock("evidence_scores_0_100", scores.map((c) => ({ channel: c.channel, score: c.score, reasons: c.reasons }))),
    dataBlock("product_economics", extra.economics),
    dataBlock("budget_range_pln", extra.budgetRange),
    dataBlock("learning_minimum_pln_per_day", extra.minimums),
    dataBlock("top_sellers", extra.topSellers),
    dataBlock("autocomplete_phrases", extra.autocomplete.map((k) => cleanLine(k, 80))),
    dataBlock("competitors", extra.competitors),
    dataBlock("customer_voice", voiceForPrompt(extra.voice ?? null)),
    "Analyse this market and decide the monthly budget and the platforms.",
  ].join("\n\n");
}

/**
 * The AI's platform calls blended into the evidence ranking: 40% the evidence score, 60% the AI's priority. Core and test
 * keep their roles; skip becomes "later" (no money unless you tick it yourself). Platforms the AI did not mention keep
 * their evidence score. The economics still decide who is funded: this only changes order and roles.
 */
export function applyAnalysis(scores: ChannelScore[], a: MediaAnalysis | null): ChannelScore[] {
  if (!a) return scores;
  const call = new Map(a.channels.map((c) => [c.channel, c]));
  return scores.map((sc) => {
    const c = call.get(sc.channel);
    if (!c) return sc;
    const score = Math.round(0.4 * sc.score + 0.6 * c.priority);
    const role: ChannelScore["role"] = c.role === "skip" ? "later" : c.role;
    return { ...sc, score, role, reasons: [`AI: ${c.why || (c.role === "skip" ? "skip for now" : c.role)}`, ...sc.reasons] };
  }).sort((x, y) => y.score - x.score);
}

/** The AI's budget kept inside what the market can use (the maths' range). Returns the budget and whether it was moved. */
export function fitAiBudget(aiMonthly: number, range: { minimum: number; maxUseful: number } | null): { monthly: number; moved: "up" | "down" | null } {
  const m = Math.max(300, Math.round(aiMonthly / 50) * 50);
  if (!range || range.maxUseful <= 0) return { monthly: m, moved: null };
  if (m < range.minimum) return { monthly: range.minimum, moved: "up" };
  if (m > range.maxUseful) return { monthly: range.maxUseful, moved: "down" };
  return { monthly: m, moved: null };
}
