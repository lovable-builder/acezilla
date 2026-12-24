/**
 * Ad economics for the media plan: what a budget buys (clicks, orders, sales), what it returns (ROAS, ACOS, TACOS, profit),
 * how many of your products it can actually test, and what it would cost to reach a sales goal. Plain maths, no AI.
 *
 * Definitions used everywhere:
 *   ROAS  = ad sales ÷ ad spend
 *   ACOS  = ad spend ÷ ad sales            (break-even ACOS = your gross margin)
 *   TACOS = ad spend ÷ all sales (ad sales + sales you make without ads)
 *   Break-even CPC = price × conversion rate × margin  (pay more per click than this and every sale loses money)
 */
import { CHANNEL_NAME, type AdChannel, type BudgetPlan, type PlanSignals } from "./media-plan";

export interface ProductEconomics {
  /** Products you would advertise in this niche or for this keyword. */
  products: number;
  /** Average selling price per order, gross of ads (PLN). */
  price: number;
  /** Gross margin as a fraction (0.35 = 35%): what is left of a sale after product cost, shipping and fees, before ads. */
  margin: number;
  /** Sales you already make per month without ads (PLN), for TACOS. */
  organicMonthly: number;
  /** Optional: ad sales you want per month (PLN). The forecast then says what that would cost. */
  goalMonthly: number | null;
  /** The ACOS you aim for (fraction). Defaults to the margin (break even). */
  targetAcos?: number | null;
  /** Units you can ship per month, if limited. */
  stockMonthly?: number | null;
}

export type AssumptionSource = "you" | "your ads" | "niche estimate" | "typical";
export interface ChannelAssumption { cpc: number; cr: number; source: AssumptionSource; why?: string }

/** What the scans say about one niche: its price level and how crowded each ad platform is. */
export interface NicheRead { price: number | null; allegroSponsored: number | null; metaAds: number | null; googleAdvertisers: number | null }

export function nicheRead(s: PlanSignals): NicheRead {
  return {
    price: s.allegro?.medianPrice ?? s.aliexpress?.medianPrice ?? s.amazon?.medianPrice ?? null,
    allegroSponsored: s.allegro?.sponsoredShare ?? null,
    metaAds: s.meta?.activeAds ?? null,
    googleAdvertisers: s.googleAdvertisers,
  };
}

const clampN = (n: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, n));
/** Price at which the typical numbers hold. */
const REF_PRICE = 150;

/**
 * Adjusts the typical numbers to one niche. Dearer products convert less often per click and their clicks cost more
 * (buyers compare longer, sellers bid more for a bigger sale); a crowded platform costs more per click:
 *   CR  × (150 ÷ price)^0.4, kept within ×0.45–×1.8
 *   CPC × (price ÷ 150)^0.25, kept within ×0.7–×1.6
 *   Allegro CPC × 0.7 + 1.2 × sponsored share (25% sponsored = ×1.0), within ×0.7–×1.5
 *   Meta CPC × 0.85–1.35 with the number of competitors' ads (log scale, 500 ads = top)
 *   Google CPC × 0.85–1.45 with the number of advertisers (15 = top)
 * These are estimates to plan with, not quotes; your own ad results or typed numbers replace them.
 */
export function nicheEstimate(ch: AdChannel, n: NicheRead): { cpc: number; cr: number; why: string } {
  const base = TYPICAL[ch];
  const why: string[] = [];
  let cpc = base.cpc, cr = base.cr;
  if (n.price && n.price > 0) {
    cr *= clampN((REF_PRICE / n.price) ** 0.4, 0.45, 1.8);
    cpc *= clampN((n.price / REF_PRICE) ** 0.25, 0.7, 1.6);
    why.push(`price ~${Math.round(n.price)} PLN`);
  }
  if (ch === "allegro_ads" && n.allegroSponsored !== null) { cpc *= clampN(0.7 + 1.2 * n.allegroSponsored, 0.7, 1.5); why.push(`${Math.round(n.allegroSponsored * 100)}% of results sponsored`); }
  if (ch === "meta" && n.metaAds !== null) { cpc *= 0.85 + 0.5 * clampN(Math.log10(n.metaAds + 1) / Math.log10(501), 0, 1); why.push(`${n.metaAds} competitor ads`); }
  if ((ch === "google_search" || ch === "google_shopping") && n.googleAdvertisers !== null) { cpc *= 0.85 + 0.6 * clampN(n.googleAdvertisers / 15, 0, 1); why.push(`${n.googleAdvertisers} Google advertisers`); }
  return { cpc, cr, why: why.join(", ") };
}

/**
 * Starting assumptions for a Polish shop selling electronics and lighting, used only until your own ad results or your own
 * numbers replace them. CPC in PLN per click, CR as a fraction of clicks that buy. Deliberately middle-of-the-road.
 */
export const TYPICAL: Record<AdChannel, { cpc: number; cr: number }> = {
  google_search: { cpc: 1.0, cr: 0.02 },
  google_shopping: { cpc: 0.6, cr: 0.015 },
  meta: { cpc: 0.7, cr: 0.01 },
  allegro_ads: { cpc: 0.5, cr: 0.02 },
  tiktok: { cpc: 0.5, cr: 0.006 },
  youtube: { cpc: 0.5, cr: 0.005 },
};

/** Which stored ad platform feeds which channel's real CPC and conversion rate. */
const OWN_PLATFORM: Record<AdChannel, string> = { google_search: "google", google_shopping: "google", meta: "meta", allegro_ads: "allegro", tiktok: "tiktok", youtube: "google" };

/**
 * Per channel: your typed numbers first, then your own last-90-day results when there are enough clicks to trust them
 * (≥150 clicks for CPC, ≥400 clicks and ≥4 orders for conversion rate), else an estimate for this niche from its price
 * and competition, else the typical starting assumption.
 */
export function channelAssumptions(own: PlanSignals["own"], typed: Partial<Record<AdChannel, { cpc?: number | null; cr?: number | null }>> = {}, niche?: NicheRead): Record<AdChannel, ChannelAssumption> {
  const out = {} as Record<AdChannel, ChannelAssumption>;
  for (const ch of Object.keys(TYPICAL) as AdChannel[]) {
    const o = own.find((x) => x.platform === OWN_PLATFORM[ch]);
    const clicks = o?.clicks ?? 0;
    let cpc = TYPICAL[ch].cpc, cr = TYPICAL[ch].cr, source: AssumptionSource = "typical", why: string | undefined;
    if (niche) { const e = nicheEstimate(ch, niche); if (e.why) { cpc = e.cpc; cr = e.cr; source = "niche estimate"; why = e.why; } }
    if (o && clicks >= 150 && o.spend > 0) { cpc = o.spend / clicks; source = "your ads"; }
    if (o && clicks >= 400 && o.conversions >= 4) { cr = o.conversions / clicks; source = "your ads"; }
    const t = typed[ch];
    if (t?.cpc && t.cpc > 0) { cpc = t.cpc; source = "you"; }
    if (t?.cr && t.cr > 0 && t.cr < 1) { cr = t.cr; source = "you"; }
    out[ch] = { cpc: round(cpc, 2), cr: round(cr, 4), source, ...(source === "niche estimate" && why ? { why } : {}) };
  }
  return out;
}

export type ChannelVerdict = "profitable" | "thin" | "loss";
export interface ChannelForecast {
  channel: AdChannel; spend: number; cpc: number; cr: number; source: AssumptionSource;
  clicks: number; orders: number; sales: number; roas: number | null; acos: number | null; profit: number;
  breakEvenCpc: number; verdict: ChannelVerdict;
}
export interface AdForecast {
  lines: ChannelForecast[];
  total: { spend: number; clicks: number; orders: number; sales: number; roas: number | null; acos: number | null; tacos: number | null; profit: number };
  breakEven: { acos: number; roas: number; cpa: number };
  target: { acos: number; roas: number; cpa: number };
  catalog: { products: number; clicksToJudge: number; costToJudge: number; productsCovered: number; budgetForAll: number; clicksPerProduct: number };
  goal: { sales: number; orders: number; clicks: number; spend: number; affordable: boolean } | null;
  notes: string[];
}

const round = (n: number, d = 0) => { const f = 10 ** d; return Math.round(n * f) / f; };

/** Clicks needed before a product's result means anything: enough for two expected sales. */
const judgeClicks = (cr: number) => Math.ceil(2 / Math.max(cr, 0.001));

/**
 * Forecasts one month. The launch reserve is assumed to go to the best line (it is moved to the winner after two weeks).
 * Profit is contribution after ads: ad sales × margin − ad spend.
 */
export function forecastAds(budget: BudgetPlan, econ: ProductEconomics, assume: Record<AdChannel, ChannelAssumption>, currency = "PLN"): AdForecast {
  const price = Math.max(1, econ.price), margin = Math.min(0.95, Math.max(0.01, econ.margin));
  const products = Math.max(1, Math.round(econ.products));
  const lines: ChannelForecast[] = budget.lines.map((l) => {
    const a = assume[l.channel];
    return line(l.channel, l.monthly, a, price, margin);
  });
  // The reserve goes to whichever line earns most per złoty.
  if (budget.reserve > 0 && lines.length) {
    const best = [...lines].sort((a, b) => (b.roas ?? 0) - (a.roas ?? 0))[0]!;
    const i = lines.indexOf(best);
    lines[i] = line(best.channel, best.spend + budget.reserve, assume[best.channel], price, margin);
  }
  const spend = sum(lines.map((l) => l.spend));
  const clicks = sum(lines.map((l) => l.clicks));
  const orders = round(sum(lines.map((l) => l.orders)), 1);
  const sales = round(sum(lines.map((l) => l.sales)));
  const total = {
    spend, clicks, orders, sales,
    roas: spend > 0 ? round(sales / spend, 2) : null,
    acos: sales > 0 ? round(spend / sales, 3) : null,
    tacos: sales + econ.organicMonthly > 0 ? round(spend / (sales + Math.max(0, econ.organicMonthly)), 3) : null,
    profit: round(sales * margin - spend),
  };
  const breakEven = { acos: round(margin, 3), roas: round(1 / margin, 2), cpa: round(price * margin) };
  const tAcos = econ.targetAcos && econ.targetAcos > 0 ? Math.min(2, econ.targetAcos) : margin;
  const target = { acos: round(tAcos, 3), roas: round(1 / tAcos, 2), cpa: round(price * tAcos) };

  // Catalog coverage: a product needs about two expected sales' worth of clicks before you can judge it.
  const cpc = clicks > 0 ? spend / clicks : 1;
  const cr = clicks > 0 ? orders / clicks : 0.01;
  const clicksToJudge = judgeClicks(cr);
  const costToJudge = round(clicksToJudge * cpc);
  const productsCovered = Math.min(products, Math.floor(spend / Math.max(costToJudge, 1)));
  const catalog = { products, clicksToJudge, costToJudge, productsCovered, budgetForAll: round(products * costToJudge, -1), clicksPerProduct: round(clicks / products, 1) };

  let goal: AdForecast["goal"] = null;
  if (econ.goalMonthly && econ.goalMonthly > 0) {
    const gOrders = econ.goalMonthly / price;
    const gClicks = gOrders / Math.max(cr, 0.0001);
    const gSpend = gClicks * cpc;
    goal = { sales: round(econ.goalMonthly), orders: round(gOrders, 1), clicks: Math.round(gClicks), spend: round(gSpend, -1), affordable: gSpend <= econ.goalMonthly * margin };
  }

  const notes: string[] = [];
  const money = (n: number) => `${Math.round(n).toLocaleString("en-US")} ${currency}`;
  if (productsCovered < products) notes.push(`This budget can properly test about ${productsCovered} of your ${products} products (${clicksToJudge} clicks ≈ ${money(costToJudge)} each before a product can be judged). Advertise your best sellers or highest-margin products first; testing all ${products} needs about ${money(catalog.budgetForAll)} a month.`);
  else notes.push(`The budget covers all ${products} products with at least ${clicksToJudge} clicks each, enough to see which ones sell.`);
  for (const l of lines.filter((x) => x.verdict === "loss")) notes.push(`${CHANNEL_NAME[l.channel]}: an expected ${l.cpc.toFixed(2)} ${currency} per click is above the break-even ${l.breakEvenCpc.toFixed(2)}. At this price and margin every sale there loses money unless the conversion rate is better than ${(l.cr * 100).toFixed(1)}%.`);
  if (econ.stockMonthly && econ.stockMonthly > 0 && total.orders > econ.stockMonthly) notes.push(`The forecast is ${total.orders} orders but you can ship ${econ.stockMonthly} a month: spend about ${money(spend * (econ.stockMonthly / total.orders))} is enough until stock grows.`);
  if (total.acos !== null && total.acos <= margin && total.acos > tAcos) notes.push(`Expected ACOS ${(total.acos * 100).toFixed(0)}% is profitable but above your ${(tAcos * 100).toFixed(0)}% target: keep only the channels whose ACOS is under the target, or raise the price.`);
  if (total.acos !== null && total.acos > margin) notes.push(`Expected ACOS ${(total.acos * 100).toFixed(0)}% is above your ${(margin * 100).toFixed(0)}% margin: the ads would lose ${money(-total.profit)} a month. Raise the price or margin, cut the weakest channel, or start with a smaller test.`);
  if (goal && !goal.affordable) notes.push(`Reaching ${money(goal.sales)} of ad sales would need about ${money(goal.spend)} of spend, more than the ${money(goal.sales * margin)} gross profit it brings.`);
  if (lines.some((l) => l.source === "typical" || l.source === "niche estimate")) notes.push("CPC and conversion rates marked “niche estimate” or “typical” are planning estimates from this niche’s price and competition, not quotes. Run a 2-week test or type the real numbers to replace them.");
  return { lines, total, breakEven, target, catalog, goal, notes };
}

function line(channel: AdChannel, spend: number, a: ChannelAssumption, price: number, margin: number): ChannelForecast {
  const clicks = Math.round(spend / Math.max(a.cpc, 0.01));
  const orders = round(clicks * a.cr, 1);
  const sales = round(orders * price);
  const breakEvenCpc = round(price * a.cr * margin, 2);
  const acos = sales > 0 ? round(spend / sales, 3) : null;
  const verdict: ChannelVerdict = acos === null || acos > margin ? "loss" : acos > margin * 0.8 ? "thin" : "profitable";
  return { channel, spend: Math.round(spend), cpc: a.cpc, cr: a.cr, source: a.source, clicks, orders, sales, roas: spend > 0 ? round(sales / spend, 2) : null, acos, profit: round(sales * margin - spend), breakEvenCpc, verdict };
}

const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0);
