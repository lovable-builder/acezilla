/**
 * Media plan: which ad platforms matter for a niche or keyword, how to split a monthly budget across them, and (with AI) which
 * campaigns to run. Follows the Claude Ads planning method: allocation starts from business economics and evidence, not a fixed
 * platform mix; proven spend is separated from bounded tests; every campaign has a scale rule and a stop rule.
 * Suggest-only: nothing here or downstream writes to an ad platform.
 */
import { DATA_RULES, cleanLine, dataBlock } from "./ai";

export type AdChannel = "google_search" | "google_shopping" | "meta" | "allegro_ads" | "tiktok" | "youtube";
export const CHANNEL_NAME: Record<AdChannel, string> = {
  google_search: "Google Search", google_shopping: "Google Shopping / PMax", meta: "Meta (Facebook + Instagram)",
  allegro_ads: "Allegro Ads", tiktok: "TikTok", youtube: "YouTube",
};
/** Smallest daily budget (PLN) that lets the platform learn anything in a few weeks. TikTok's ad-group minimum is about 20 USD/day. */
export const MIN_DAILY: Record<AdChannel, number> = { google_search: 15, google_shopping: 15, meta: 20, allegro_ads: 10, tiktok: 80, youtube: 30 };
/** Where each platform's buyers pay: Google, Meta and YouTube send them to your website, Allegro Ads to Allegro, TikTok to TikTok (Shop). */
export type Destination = "allegro" | "website" | "tiktok";
export const DESTINATION: Record<AdChannel, Destination> = { google_search: "website", google_shopping: "website", meta: "website", youtube: "website", allegro_ads: "allegro", tiktok: "tiktok" };

/**
 * The platforms you ticked, from the "ch" link value. Accepts commas and (for links made before a bug was fixed) dots between
 * names. Returns null when nothing was chosen or nothing in it is a platform: then every platform takes part, and `invalid`
 * says the value was not understood.
 */
export function parseChannelPick(v: string | null | undefined): { channels: AdChannel[] | null; invalid: boolean } {
  const raw = String(v ?? "").trim();
  if (!raw) return { channels: null, invalid: false };
  const all = Object.keys(CHANNEL_NAME) as AdChannel[];
  const picked = [...new Set(raw.split(/[,.\s]+/).filter((c): c is AdChannel => (all as string[]).includes(c)))];
  return picked.length ? { channels: all.filter((c) => picked.includes(c)), invalid: false } : { channels: null, invalid: true };
}

export interface ShopRead { topPieces: number | null; sponsoredShare: number | null; medianPrice: number | null; offers: number | null }
export interface PlanSignals {
  subject: string; keywords: string[];
  demand: { recent: number | null; growthPct: number | null; peakMonth: number | null; seasonality: number | null; autocomplete: number; youtube: { recent: number; before: number } | null; trendScore: number | null };
  allegro: ShopRead | null; aliexpress: ShopRead | null; amazon: ShopRead | null;
  meta: { activeAds: number | null; longRunning: number } | null;
  googleAdvertisers: number | null;
  tiktokViews: number | null;
  /** Own ad results, last 90 days, per platform as stored (google, meta, tiktok, allegro). */
  own: { platform: string; spend: number; revenue: number; conversions: number; clicks?: number }[];
  money: { aov: number | null; breakEvenRoas: number | null; targetRoas: number | null; maxCpa: number | null; currency: string };
  hasShop: boolean; sellsOnAllegro: boolean;
}

export interface ChannelScore { channel: AdChannel; score: number; role: "core" | "test" | "later"; reasons: string[] }

const clamp = (n: number, lo = 0, hi = 100) => Math.max(lo, Math.min(hi, n));
const lg = (n: number | null, top: number) => (n && n > 0 ? clamp(Math.log10(n + 1) / Math.log10(top + 1), 0, 1) : 0);
const ownFor = (s: PlanSignals, p: string) => s.own.find((o) => o.platform === p);
const price = (s: PlanSignals) => s.allegro?.medianPrice ?? s.aliexpress?.medianPrice ?? s.amazon?.medianPrice ?? s.money.aov ?? null;

/** Own results move a channel only when they are big enough to mean something; ROAS against break-even, never in isolation. */
function ownEffect(s: PlanSignals, p: string, reasons: string[]): number {
  const o = ownFor(s, p);
  if (!o || o.spend < 300) return 0;
  const roas = o.spend > 0 ? o.revenue / o.spend : 0;
  const be = s.money.breakEvenRoas;
  if (o.revenue === 0) { reasons.push(`You spent ${Math.round(o.spend)} ${s.money.currency} here in 90 days with no tracked revenue: fix tracking or the offer before adding budget`); return -12; }
  if (be && roas >= be) { reasons.push(`Your own ROAS ${roas.toFixed(1)} beats break-even ${be}`); return 15; }
  if (be) { reasons.push(`Your own ROAS ${roas.toFixed(1)} is below break-even ${be}`); return -10; }
  return 0;
}

export function scoreChannels(s: PlanSignals): ChannelScore[] {
  const d = s.demand, p = price(s);
  const proven = Math.max(s.allegro?.topPieces ?? 0, s.aliexpress?.topPieces ?? 0);
  const out: ChannelScore[] = [];
  const add = (channel: AdChannel, score: number, reasons: string[]) => out.push({ channel, score: Math.round(clamp(score)), role: "later", reasons });

  { // Google Search: people already looking for it.
    const r: string[] = []; let sc = 35;
    if (d.recent !== null) { sc += clamp(d.recent / 60, 0, 1) * 25; r.push(`Google interest ${d.recent}/100 of its 5-year peak`); }
    else { sc += 12; r.push("Google demand not checked yet: a middle value is used"); }
    if (d.growthPct !== null) { sc += clamp(d.growthPct / 4, -10, 15); r.push(`${d.growthPct >= 0 ? "+" : ""}${d.growthPct}% searches vs a year ago`); }
    if (d.autocomplete) { sc += clamp(d.autocomplete / 3, 0, 10); r.push(`${d.autocomplete} autocomplete phrases: many long-tail keywords`); }
    if (s.googleAdvertisers !== null) { if (s.googleAdvertisers > 0 && s.googleAdvertisers <= 20) { sc += 5; r.push("Competitors bid on Google: buyers are there"); } else if (s.googleAdvertisers > 50) { sc -= 5; r.push("Crowded auction"); } }
    sc += ownEffect(s, "google", r);
    add("google_search", sc, r);
  }
  { // Google Shopping / PMax: product + price shown to people searching.
    const r: string[] = []; let sc = 30;
    if (!s.hasShop) { r.push("Needs your own shop and a Merchant Center feed"); add("google_shopping", 10, r); }
    else {
      sc += d.recent !== null ? clamp(d.recent / 60, 0, 1) * 20 : 10;
      if (p !== null && p >= 80) { sc += 12; r.push(`Price around ${Math.round(p)} PLN suits Shopping`); }
      if (proven > 0) { sc += clamp(lg(proven, 2000) * 15, 0, 15); r.push(`Proven product: top sellers moved ${proven} pieces`); }
      sc += ownEffect(s, "google", []) / 2;
      add("google_shopping", sc, r);
    }
  }
  { // Meta: demand creation; long-running competitor ads are the best proof it pays.
    const r: string[] = []; let sc = 30;
    if (s.meta) {
      if (s.meta.longRunning >= 3) { sc += 20; r.push(`${s.meta.longRunning} competitor ads running 30+ days: Meta pays for them`); }
      else if ((s.meta.activeAds ?? 0) > 0) { sc += 8; r.push(`${s.meta.activeAds} active Meta ads in Poland`); }
      if ((s.meta.activeAds ?? 0) > 1000) { sc -= 5; r.push("Very crowded on Meta"); }
    } else r.push("Meta Ad Library not scanned yet");
    if (p !== null && p <= 400) { sc += 10; r.push("Impulse-friendly price for social ads"); }
    if ((d.seasonality ?? 0) >= 0.3) { sc += 5; r.push("Seasonal: Meta can create demand before the peak"); }
    sc += ownEffect(s, "meta", r);
    add("meta", sc, r);
  }
  { // Allegro Ads: where Polish buyers already shop.
    const r: string[] = [];
    if (!s.sellsOnAllegro) { r.push("Only if you list it on Allegro"); add("allegro_ads", 10, r); }
    else {
      let sc = 40;
      if (s.allegro?.topPieces) { sc += lg(s.allegro.topPieces, 3000) * 30; r.push(`Top Allegro offers sold ${s.allegro.topPieces} pieces`); }
      if ((s.allegro?.sponsoredShare ?? 0) >= 0.25) { sc += 8; r.push(`${Math.round((s.allegro!.sponsoredShare ?? 0) * 100)}% of results are sponsored: sellers find it worth paying`); }
      sc += ownEffect(s, "allegro", r);
      add("allegro_ads", sc, r);
    }
  }
  { // TikTok: young audience, video-first, demand creation.
    const r: string[] = []; let sc = 20;
    if (s.tiktokViews) { sc += lg(s.tiktokViews, 1e9) * 30; r.push(`Matching TikTok hashtags have ${s.tiktokViews.toLocaleString("en-US")} views`); }
    if (p !== null && p <= 250) { sc += 10; r.push("Price low enough for TikTok impulse buys"); }
    if (d.youtube && d.youtube.before > 0 && d.youtube.recent > d.youtube.before * 1.2) { sc += 5; r.push("Video interest rising"); }
    sc += ownEffect(s, "tiktok", r);
    add("tiktok", sc, r);
  }
  { // YouTube: reviews and demos for considered purchases.
    const r: string[] = []; let sc = 15;
    if (d.youtube) { sc += lg(d.youtube.recent, 2000) * 25; r.push(`${d.youtube.recent} Polish videos in 90 days`); }
    if (p !== null && p >= 200) { sc += 10; r.push("Considered purchase: buyers watch reviews"); }
    add("youtube", sc, r);
  }
  for (const c of out) c.role = c.score >= 60 ? "core" : c.score >= 40 ? "test" : "later";
  return out.sort((a, b) => b.score - a.score);
}

export interface MediaAllocation { channel: AdChannel; role: ChannelScore["role"]; share: number; monthly: number; daily: number }
/** Why a platform got no money: it does not pay at your margin, or the budget cannot cover its learning minimum. */
export type DropReason = "uneconomic" | "min_total" | "min_share";
export interface BudgetPlan {
  monthly: number; lines: MediaAllocation[]; reserve: number; notes: string[]; breakEvenCpa: number | null;
  dropped?: { channel: AdChannel; reason: DropReason }[];
  /** The platform that carries your website's learning line, if any. */
  website?: AdChannel | null;
}
export interface SplitOptions {
  /** Whether a platform's expected cost per sale is within your limit there. Platforms that don't pay are left out first. */
  pays?: (ch: AdChannel) => boolean;
  /** Whether a platform pays within the website test's learning allowance (break-even in month one). Defaults to pays. */
  learns?: (ch: AdChannel) => boolean;
  /** You have your own shop: the best paying Google platform gets a learning line (at least 25% of the pool) from 900 PLN up. */
  website?: boolean;
}
/** Share of the pool the website's learning line gets at least. */
export const WEBSITE_SHARE = 0.25;

/**
 * Splits a monthly budget. Platforms that don't pay at your margin are left out first. With your own shop the best paying Google
 * platform carries a website learning line (at least 25% of the pool), so the plan never sends everything to a marketplace.
 * The rest: weight score², tests capped at 20% each while a core platform exists, every funded platform at least its learning
 * minimum; when the budget can't cover the minimums, the platform with the least score per złoty of minimum goes first.
 * At launch 10% is held back to move to the winner after two weeks.
 */
export function allocateMediaBudget(scores: ChannelScore[], monthly: number, phase: "launch" | "scale", money: PlanSignals["money"], opts: SplitOptions = {}): BudgetPlan {
  const notes: string[] = [];
  const dropped: NonNullable<BudgetPlan["dropped"]> = [];
  const days = 30;
  const min = (c: ChannelScore) => MIN_DAILY[c.channel] * days;
  const pays = (ch: AdChannel) => (opts.pays ? opts.pays(ch) : true);
  const reserve = phase === "launch" ? Math.round(monthly * 0.1) : 0;
  if (reserve) notes.push(`${reserve} held back for 2 weeks, then moved to the channel with the best cost per sale.`);
  const pool = monthly - reserve;

  // The website's learning line: the best paying Google platform, from 900 PLN of pool.
  const web = opts.website && pool >= 900
    ? scores.filter((c) => (c.channel === "google_shopping" || c.channel === "google_search") && (opts.learns ?? pays)(c.channel)).sort((a, b) => b.score - a.score)[0] ?? null
    : null;
  const webFloor = web ? Math.max(min(web), Math.round(pool * WEBSITE_SHARE)) : 0;

  let funded = scores.filter((s) => s.role !== "later" || s === web);
  if (!funded.length) funded = scores.slice(0, 1);
  if (opts.pays) {
    const paying = funded.filter((c) => c === web || pays(c.channel));
    if (paying.length) {
      for (const c of funded.filter((c) => !paying.includes(c))) {
        dropped.push({ channel: c.channel, reason: "uneconomic" });
        notes.push(`${CHANNEL_NAME[c.channel]} left out: at the expected click price and conversion rate a sale there costs more than your limit.`);
      }
      funded = paying;
    }
  }
  const keepAtLeast = web ? 0 : 1;
  const others = () => funded.filter((c) => c !== web);
  const value = (c: ChannelScore) => c.score / min(c);
  const drop = (c: ChannelScore, reason: DropReason) => {
    dropped.push({ channel: c.channel, reason });
    notes.push(reason === "min_total"
      ? `${CHANNEL_NAME[c.channel]} left out: the budget cannot cover its minimum of ${MIN_DAILY[c.channel]} PLN/day next to the others yet.`
      : `${CHANNEL_NAME[c.channel]} left out: its share would be below its minimum of ${MIN_DAILY[c.channel]} PLN/day.`);
    funded = funded.filter((x) => x !== c);
  };
  for (;;) {
    const need = funded.reduce((s, c) => s + (c === web ? webFloor : min(c)), 0);
    const cand = others();
    if (need <= pool || cand.length <= keepAtLeast) break;
    drop(cand.reduce((a, b) => (value(b) < value(a) ? b : a)), "min_total");
  }

  const split = (list: ChannelScore[]) => {
    const rest = list.filter((c) => c !== web);
    const restPool = web ? Math.max(0, pool - webFloor) : pool;
    const total = rest.reduce((a, c) => a + c.score ** 2, 0) || 1;
    let ls = rest.map((c) => ({ c, amt: (c.score ** 2 / total) * restPool }));
    if (ls.some((l) => l.c.role === "core")) {
      // Tests capped at 20% of the pool each; the excess goes back to core channels.
      const cap = pool * 0.2;
      const excess = ls.filter((l) => l.c.role === "test" && l.amt > cap).reduce((a, l) => a + (l.amt - cap), 0);
      ls = ls.map((l) => (l.c.role === "test" && l.amt > cap ? { ...l, amt: cap } : l));
      const coreSum = ls.filter((l) => l.c.role === "core").reduce((a, l) => a + l.amt, 0);
      if (excess && coreSum) ls = ls.map((l) => (l.c.role === "core" ? { ...l, amt: l.amt + excess * (l.amt / coreSum) } : l));
    }
    if (web) ls.push({ c: web, amt: ls.length ? webFloor : pool });
    return ls;
  };
  let lines = split(funded);
  for (;;) {
    // First top short platforms up from the ones with room above their own minimum (the website line keeps its floor).
    for (const l of [...lines].sort((a, b) => b.c.score - a.c.score)) {
      const gap = min(l.c) - l.amt;
      if (gap <= 0) continue;
      const donors = lines.filter((x) => x !== l).map((x) => ({ x, room: x.amt - (x.c === web ? webFloor : min(x.c)) })).filter((d) => d.room > 0);
      const room = donors.reduce((a, d) => a + d.room, 0);
      if (room < gap) continue;
      for (const d of donors) d.x.amt -= gap * (d.room / room);
      l.amt += gap;
    }
    const short = lines.filter((l) => l.c !== web && l.amt < min(l.c) - 0.5);
    if (!short.length || others().length <= keepAtLeast) break;
    drop(short.map((l) => l.c).reduce((a, b) => (value(b) < value(a) ? b : a)), "min_share");
    lines = split(funded);
  }
  if (web) notes.push(`${CHANNEL_NAME[web.channel]} carries your website's learning line (${Math.round(lines.find((l) => l.c === web)!.amt)} PLN): your own shop keeps more per sale than a marketplace and builds customers you own.`);
  if (funded.length === 1 && funded[0] && pool < min(funded[0])) notes.push(`The budget is below ${CHANNEL_NAME[funded[0].channel]}'s learning minimum; results will be slow and noisy.`);
  const order = new Map(scores.map((c, i) => [c.channel, i]));
  const out = lines.sort((a, b) => (order.get(a.c.channel) ?? 0) - (order.get(b.c.channel) ?? 0)).map((l) => {
    const m = Math.round(l.amt);
    return { channel: l.c.channel, role: l.c === web && l.c.role === "later" ? "test" as const : l.c.role, share: monthly ? Math.round((m / monthly) * 100) : 0, monthly: m, daily: Math.round(m / days) };
  });
  // Lines are rounded one by one; the difference goes to the biggest line so lines + reserve are exactly the budget.
  const diff = monthly - reserve - out.reduce((t, l) => t + l.monthly, 0);
  const biggest = out.reduce<typeof out[number] | null>((a, l) => (!a || l.monthly > a.monthly ? l : a), null);
  if (biggest && diff) { biggest.monthly += diff; biggest.daily = Math.round(biggest.monthly / days); biggest.share = monthly ? Math.round((biggest.monthly / monthly) * 100) : 0; }
  const breakEvenCpa = money.aov && money.breakEvenRoas ? Math.round(money.aov / money.breakEvenRoas) : null;
  if (breakEvenCpa) notes.push(`Break-even cost per sale ≈ ${breakEvenCpa} ${money.currency} (average order ${Math.round(money.aov!)} ÷ break-even ROAS ${money.breakEvenRoas}).`);
  else notes.push("Set your margin and average order in Money to get break-even cost per sale; without it the plan is provisional.");
  return { monthly, lines: out, reserve, notes, breakEvenCpa, dropped, website: web?.channel ?? null };
}

/* ---------------- AI campaign plan ---------------- */

export interface PlannedCampaign {
  channel: AdChannel; name: string; objective: string; structure: string; targeting: string[]; creative: string[];
  bidding: string; dailyBudget: number; kpi: string; scaleRule: string; stopRule: string;
}
export interface MediaPlan {
  summary: string;
  campaigns: PlannedCampaign[];
  phases: { name: string; when: string; actions: string[] }[];
  measurement: string[];
  risks: string[];
}

export const MEDIA_MAX_TOKENS = 5000;
export const MEDIA_SYSTEM = `You are a senior performance-marketing planner for a small Polish e-commerce seller (own WooCommerce shops plus Allegro). You turn evidence into a media-buying plan for Poland.
${DATA_RULES}
Method (follow it):
- When product_economics and ad_forecast are given, use them: set each campaign's stop rule from the channel's break-even CPC and the break-even ACOS (= margin), and its KPI as a target ACOS/ROAS. If the budget cannot test the whole catalog (ad_forecast.catalog.productsCovered < products), say which products to advertise first (best sellers, highest margin, clearest search intent) and keep the rest out until the first ones prove themselves.
- The channel ranking and the budget split are already computed from the evidence. Use them as given: plan campaigns only for funded channels, and split each channel's daily budget across its campaigns so they add up to the channel's daily amount.
- Separate proven spend from tests. Every campaign needs an objective, structure (campaigns > ad groups / ad sets), targeting (keywords in Polish with match type for Search; audiences/interests/lookalikes for Meta/TikTok; product groups for Shopping; Allegro categories/phrases), creative angles, bidding, KPI, a scale rule and a stop rule tied to the break-even cost per sale when it is known.
- New or cold accounts: start with Maximise conversions / clicks with caps or manual CPC, move to tROAS/tCPA only after about 30 conversions a month. Do not promise learning-phase exits or ROAS figures that the data does not support; say what to measure instead.
- Phases: setup & tracking check, weeks 1–2 learn, weeks 3–4 optimise and move the reserve, month 2 scale what beats break-even.
- Measurement: what must work before spending (pixel/CAPI, Google conversion tag, GA4, Allegro Ads reporting), consent in the EU.
- Seasonality: if a peak month is given, time the scale-up 4–6 weeks before it.
- Short, concrete items (max ~25 words). Polish for keywords and ad text, English for explanations. Return only JSON.`;

const S = (max: number) => ({ type: "string" as const, description: `At most ${max} characters` });
const CH = { type: "string" as const, enum: ["google_search", "google_shopping", "meta", "allegro_ads", "tiktok", "youtube"] };
export const MEDIA_SCHEMA = {
  type: "object",
  properties: {
    summary: S(700),
    // Vertex AI refuses this schema as too complex with 12 campaigns of nested lists; 8 is accepted and enough for one plan.
    campaigns: { type: "array", maxItems: 8, items: { type: "object", properties: {
      channel: CH, name: S(80), objective: S(120), structure: S(300), targeting: { type: "array", maxItems: 15, items: S(120) }, creative: { type: "array", maxItems: 5, items: S(200) },
      bidding: S(200), dailyBudget: { type: "number" }, kpi: S(160), scaleRule: S(200), stopRule: S(200),
    }, required: ["channel", "name", "objective", "structure", "targeting", "creative", "bidding", "dailyBudget", "kpi", "scaleRule", "stopRule"] } },
    phases: { type: "array", maxItems: 5, items: { type: "object", properties: { name: S(60), when: S(60), actions: { type: "array", maxItems: 6, items: S(200) } }, required: ["name", "when", "actions"] } },
    measurement: { type: "array", maxItems: 8, items: S(200) },
    risks: { type: "array", maxItems: 6, items: S(200) },
  },
  required: ["summary", "campaigns", "phases", "measurement", "risks"],
} as const;

const strs = (v: unknown, max: number, len: number) => (Array.isArray(v) ? v.slice(0, max).map((x) => cleanLine(x, len)).filter(Boolean) : []);
const CHANNELS = Object.keys(CHANNEL_NAME) as AdChannel[];

/**
 * Strict check of the model's answer, then the budgets are forced to the computed split: campaigns on unfunded channels are
 * dropped and each funded channel's daily amount is shared across its campaigns in the proportions the model proposed.
 */
export function parseMediaPlan(raw: unknown, budget?: BudgetPlan): MediaPlan | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  const summary = cleanLine(r.summary, 700);
  if (!summary) return null;
  let campaigns: PlannedCampaign[] = (Array.isArray(r.campaigns) ? r.campaigns.slice(0, 12) : []).flatMap((x) => {
    const o = (x ?? {}) as Record<string, unknown>;
    const channel = CHANNELS.includes(o.channel as AdChannel) ? (o.channel as AdChannel) : null;
    const name = cleanLine(o.name, 80);
    if (!channel || !name) return [];
    const daily = typeof o.dailyBudget === "number" && Number.isFinite(o.dailyBudget) && o.dailyBudget > 0 ? o.dailyBudget : 1;
    return [{ channel, name, objective: cleanLine(o.objective, 120), structure: cleanLine(o.structure, 300), targeting: strs(o.targeting, 15, 120), creative: strs(o.creative, 5, 200), bidding: cleanLine(o.bidding, 200), dailyBudget: daily, kpi: cleanLine(o.kpi, 160), scaleRule: cleanLine(o.scaleRule, 200), stopRule: cleanLine(o.stopRule, 200) }];
  });
  if (budget) {
    const daily = new Map(budget.lines.map((l) => [l.channel, l.daily]));
    campaigns = campaigns.filter((c) => (daily.get(c.channel) ?? 0) > 0);
    for (const ch of new Set(campaigns.map((c) => c.channel))) {
      const mine = campaigns.filter((c) => c.channel === ch);
      const sum = mine.reduce((s, c) => s + c.dailyBudget, 0) || 1;
      for (const c of mine) c.dailyBudget = Math.round((c.dailyBudget / sum) * daily.get(ch)!);
    }
  }
  return {
    summary, campaigns,
    phases: (Array.isArray(r.phases) ? r.phases.slice(0, 5) : []).flatMap((x) => { const o = (x ?? {}) as Record<string, unknown>; const name = cleanLine(o.name, 60); return name ? [{ name, when: cleanLine(o.when, 60), actions: strs(o.actions, 6, 200) }] : []; }),
    measurement: strs(r.measurement, 8, 200),
    risks: strs(r.risks, 6, 200),
  };
}

export function buildMediaPrompt(s: PlanSignals, scores: ChannelScore[], budget: BudgetPlan, extra: { topSellers: unknown[]; autocomplete: string[]; competitors: unknown[]; economics?: unknown; forecast?: unknown }): string {
  return [
    `Subject: ${cleanLine(s.subject, 120)}`,
    dataBlock("signals", { ...s, keywords: s.keywords.map((k) => cleanLine(k, 80)) }),
    dataBlock("channel_ranking", scores),
    dataBlock("budget_split_pln", budget),
    ...(extra.economics ? [dataBlock("product_economics", extra.economics)] : []),
    ...(extra.forecast ? [dataBlock("ad_forecast", extra.forecast)] : []),
    dataBlock("top_sellers", extra.topSellers),
    dataBlock("autocomplete_phrases", extra.autocomplete.map((k) => cleanLine(k, 80))),
    dataBlock("competitors", extra.competitors),
    "Write the media plan.",
  ].join("\n\n");
}

export interface ForecastForMarkdown { econ: { products: number; price: number; margin: number; organicMonthly: number }; f: { lines: { channel: AdChannel; spend: number; cpc: number; cr: number; clicks: number; orders: number; sales: number; roas: number | null; acos: number | null; breakEvenCpc: number; profit: number; source: string }[]; total: { spend: number; clicks: number; orders: number; sales: number; roas: number | null; acos: number | null; tacos: number | null; profit: number }; breakEven: { acos: number; roas: number; cpa: number }; catalog: { products: number; clicksToJudge: number; costToJudge: number; productsCovered: number; budgetForAll: number }; goal: { sales: number; orders: number; clicks: number; spend: number } | null; notes: string[] } }

/** The plan as Markdown, for a media buyer or another AI agent. */
export function renderMediaMarkdown(s: PlanSignals, scores: ChannelScore[], budget: BudgetPlan, plan: MediaPlan | null, at: string, forecast?: ForecastForMarkdown): string {
  const o: string[] = [`# Media plan: ${s.subject}`, "", `Generated by acezilla on ${at.slice(0, 10)}. Market: Poland. Currency: ${s.money.currency}. Suggest-only: nothing has been changed in any ad account.`, ""];
  o.push("## Platform ranking", "", "| # | Platform | Score | Role | Why |", "|---|---|---:|---|---|", ...scores.map((c, i) => `| ${i + 1} | ${CHANNEL_NAME[c.channel]} | ${c.score} | ${c.role} | ${c.reasons.join("; ").replace(/\|/g, "/")} |`), "");
  o.push(`## Budget: ${budget.monthly} ${s.money.currency} / month`, "", "| Platform | Role | Share | Monthly | Daily |", "|---|---|---:|---:|---:|", ...budget.lines.map((l) => `| ${CHANNEL_NAME[l.channel]} | ${l.role} | ${l.share}% | ${l.monthly} | ${l.daily} |`));
  if (budget.reserve) o.push(`| Reserve for the winner | | ${Math.round((budget.reserve / budget.monthly) * 100)}% | ${budget.reserve} | |`);
  o.push("", ...budget.notes.map((n) => `- ${n}`), "");
  if (forecast) {
    const { econ, f } = forecast; const c = s.money.currency;
    const pc = (v: number | null) => (v === null ? "—" : `${Math.round(v * 1000) / 10}%`);
    o.push("## Product economics and forecast (one month)", "", `${econ.products} products · average price ${econ.price} ${c} · margin ${pc(econ.margin)} · sales without ads ${econ.organicMonthly} ${c}/month`, "");
    o.push("| Platform | Spend | CPC | Conv. rate | Clicks | Orders | Ad sales | ROAS | ACOS | Break-even CPC | Profit after ads | Basis |", "|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---|");
    for (const l of f.lines) o.push(`| ${CHANNEL_NAME[l.channel]} | ${l.spend} | ${l.cpc.toFixed(2)} | ${pc(l.cr)} | ${l.clicks} | ${l.orders} | ${l.sales} | ${l.roas ?? "—"} | ${pc(l.acos)} | ${l.breakEvenCpc.toFixed(2)} | ${l.profit} | ${l.source} |`);
    o.push(`| **Total** | ${f.total.spend} | | | ${f.total.clicks} | ${f.total.orders} | ${f.total.sales} | ${f.total.roas ?? "—"} | ${pc(f.total.acos)} | | ${f.total.profit} | |`, "");
    o.push(`- TACOS (ad spend ÷ all sales): ${pc(f.total.tacos)}`, `- Break-even: ACOS ${pc(f.breakEven.acos)}, ROAS ${f.breakEven.roas}, cost per sale ${f.breakEven.cpa} ${c}`, `- Catalog: about ${f.catalog.productsCovered} of ${f.catalog.products} products can be tested (${f.catalog.clicksToJudge} clicks ≈ ${f.catalog.costToJudge} ${c} each); all of them would need about ${f.catalog.budgetForAll} ${c}/month`);
    if (f.goal) o.push(`- Goal ${f.goal.sales} ${c} of ad sales: about ${f.goal.orders} orders, ${f.goal.clicks} clicks, ${f.goal.spend} ${c} of spend`);
    o.push(...f.notes.map((n) => `- ${n}`), "");
  }
  if (plan) {
    o.push("## Summary", "", plan.summary, "", "## Campaigns", "");
    for (const c of plan.campaigns) {
      o.push(`### ${CHANNEL_NAME[c.channel]} · ${c.name}`, "", `- Objective: ${c.objective}`, `- Daily budget: ${c.dailyBudget} ${s.money.currency}`, `- Structure: ${c.structure}`, `- Bidding: ${c.bidding}`, `- KPI: ${c.kpi}`, `- Scale when: ${c.scaleRule}`, `- Stop when: ${c.stopRule}`);
      if (c.targeting.length) o.push("- Targeting:", ...c.targeting.map((t) => `  - ${t}`));
      if (c.creative.length) o.push("- Creative:", ...c.creative.map((t) => `  - ${t}`));
      o.push("");
    }
    if (plan.phases.length) { o.push("## Timeline", ""); for (const p of plan.phases) o.push(`### ${p.name} (${p.when})`, ...p.actions.map((a) => `- ${a}`), ""); }
    if (plan.measurement.length) o.push("## Before spending: measurement", ...plan.measurement.map((m) => `- ${m}`), "");
    if (plan.risks.length) o.push("## Risks", ...plan.risks.map((m) => `- ${m}`), "");
  }
  return o.join("\n");
}
