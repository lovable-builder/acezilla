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
import { CHANNEL_NAME, DESTINATION, type AdChannel, type BudgetPlan, type PlanSignals } from "./media-plan";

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
  /** Margin where each platform's buyers pay (Allegro, your website, TikTok each take their own fees). Defaults to margin. */
  marginBy?: Partial<Record<AdChannel, number>>;
  /** Target ACOS per platform. Defaults to targetAcos. */
  targetAcosBy?: Partial<Record<AdChannel, number>>;
  /**
   * Share of the sales a platform reports that the ads really caused (the rest would have come anyway: brand searches,
   * returning buyers, view-through). The forecast plans with these modelled sales; platformRoas shows what the platform's
   * dashboard will report. Defaults to 1.
   */
  incremental?: Partial<Record<AdChannel, number>>;
  /**
   * Capped tests (PLN a month): platforms just past your limit at the estimated rates still get this much in month one, to
   * replace the estimates with real numbers. A test spends at most its cap and never takes moved money.
   */
  tests?: Partial<Record<AdChannel, number>>;
}

/** Typical share of reported sales the ads really cause, per platform (planning values; a lift test replaces them). */
export const INCREMENTAL: Record<AdChannel, number> = { allegro_ads: 0.85, google_shopping: 0.9, google_search: 0.9, meta: 0.8, tiktok: 0.75, youtube: 0.7 };

export type AssumptionSource = "you" | "your ads" | "niche estimate" | "typical";
export interface ChannelAssumption {
  cpc: number; cr: number; source: AssumptionSource; why?: string;
  /** Market depth: PLN a month that buys clicks at this CPC. Above it every extra click costs more (you outbid more sellers). */
  depth: number;
  /** Where the depth comes from, in words. */
  depthWhy: string;
}

/** What the scans say about one niche: its price level and how crowded each ad platform is. */
export interface NicheRead { price: number | null; allegroSponsored: number | null; metaAds: number | null; googleAdvertisers: number | null; allegroPieces?: number | null }

export function nicheRead(s: PlanSignals): NicheRead {
  return {
    price: s.allegro?.medianPrice ?? s.aliexpress?.medianPrice ?? s.amazon?.medianPrice ?? null,
    allegroSponsored: s.allegro?.sponsoredShare ?? null,
    metaAds: s.meta?.activeAds ?? null,
    googleAdvertisers: s.googleAdvertisers,
    allegroPieces: s.allegro?.topPieces ?? null,
  };
}

const clampN = (n: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, n));
/** Price at which the typical numbers hold. */
const REF_PRICE = 150;

/**
 * Adjusts the typical numbers to one niche. Dearer products convert less often per click and their clicks cost more
 * (buyers compare longer, sellers bid more for a bigger sale); a crowded platform costs more per click:
 *   CR  × (150 ÷ price)^0.65, kept within ×0.2–×1.8
 *   CPC × (price ÷ 150)^0.35, kept within ×0.7–×2.2
 *   (so ACOS stays about the same at any price: a dearer product is not a better ad by itself)
 *   Allegro CPC × 0.7 + 1.2 × sponsored share, within ×1.0–×1.5 (few sponsored results never mean cheap clicks)
 *   Meta CPC × 0.85–1.35 with the number of competitors' ads (log scale, 500 ads = top)
 *   Google CPC × 0.85–1.45 with the number of advertisers (15 = top)
 * These are estimates to plan with, not quotes; your own ad results or typed numbers replace them.
 */
export function nicheEstimate(ch: AdChannel, n: NicheRead): { cpc: number; cr: number; why: string } {
  const base = TYPICAL[ch];
  const why: string[] = [];
  let cpc = base.cpc, cr = base.cr;
  if (n.price && n.price > 0) {
    cr *= clampN((REF_PRICE / n.price) ** 0.65, 0.2, 1.8);
    cpc *= clampN((n.price / REF_PRICE) ** 0.35, 0.7, 2.2);
    why.push(`price ~${Math.round(n.price)} PLN`);
  }
  if (ch === "allegro_ads" && n.allegroSponsored !== null) { cpc *= clampN(0.7 + 1.2 * n.allegroSponsored, 1.0, 1.5); why.push(`${Math.round(n.allegroSponsored * 100)}% of results sponsored`); }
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

/**
 * Market depth when the scans give no sales volume: PLN a month a new advertiser can usually spend in one niche before the
 * clicks get dearer. Deliberately cautious, so the plan never pours money into one platform on a straight line.
 */
export const DEFAULT_DEPTH: Record<AdChannel, number> = { google_search: 2500, google_shopping: 2000, meta: 3000, allegro_ads: 1500, tiktok: 3000, youtube: 2000 };
/**
 * How clicks grow with spend on one platform. Every extra złoty buys a little less: the price of the next click rises 15% by the
 * market depth d (you outbid more sellers), and above d it keeps rising in step with spend:
 *   below d: clicks = d ÷ (0.15·CPC) × ln(1 + 0.15·S ÷ d)       next click costs CPC × (1 + 0.15·S ÷ d)
 *   above d: clicks = clicks(d) + d ÷ (1.15·CPC) × ln(S ÷ d)    next click costs 1.15 × CPC × S ÷ d
 * So ROAS falls from the first złoty, never stays flat.
 */
export const DEPTH_SLOPE = 0.15;
export function clicksAt(spend: number, cpc: number, depth: number): number {
  const c = Math.max(cpc, 0.01), d = Math.max(1, depth), k = DEPTH_SLOPE, S = Math.max(0, spend);
  if (S <= d) return (d / (k * c)) * Math.log(1 + (k * S) / d);
  return (d / (k * c)) * Math.log(1 + k) + (d / ((1 + k) * c)) * Math.log(S / d);
}
/** Most worth spending on a platform: where the next sale costs exactly your limit (its ACOS at that click price = target). */
export function maxSpendAt(depth: number, target: number, acos: number): number {
  const d = Math.max(1, depth), k = DEPTH_SLOPE, r = acos > 0 ? target / acos : Infinity;
  if (!Number.isFinite(r)) return Infinity;
  if (r < 1) return 0;
  return r <= 1 + k ? (d * (r - 1)) / k : (d * r) / (1 + k);
}

/** Share of a niche's monthly marketplace sales that ads can win at the going click price. */
export const ADS_WIN_SHARE = 0.15;
/** Highest ROAS an estimate may promise on a new account. */
export const MAX_COLD_ROAS = 8;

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
    // A cold account rarely beats 8x ROAS: an estimate (not your numbers) never promises more.
    if ((source === "niche estimate" || source === "typical") && niche?.price && niche.price > 0) cr = Math.min(cr, (MAX_COLD_ROAS * cpc) / niche.price);
    const c2 = round(cpc, 2), r4 = round(cr, 4);
    // Depth: from the niche's Allegro sales when scanned (ads win about 15% of what the top offers sell), else a cautious default.
    const pieces = ch === "allegro_ads" ? niche?.allegroPieces ?? null : null;
    const fromSales = pieces && pieces > 0 && r4 > 0 ? Math.max(5, ADS_WIN_SHARE * pieces) / r4 * c2 : null;
    const depth = Math.round(fromSales ?? DEFAULT_DEPTH[ch]);
    const depthWhy = fromSales ? `ads can win about ${Math.round(ADS_WIN_SHARE * 100)}% of the ${pieces} pieces the top Allegro offers sell a month` : "a cautious default for a new advertiser in one niche";
    out[ch] = { cpc: c2, cr: r4, source, ...(source === "niche estimate" && why ? { why } : {}), depth, depthWhy };
  }
  return out;
}

/**
 * profitable: ACOS well under break-even · thin: profitable but close to it · loss: every sale costs more in ads than it earns ·
 * cut: not funded, because its expected ACOS is above the target for your aim (the money is held back, not spent).
 */
export type ChannelVerdict = "profitable" | "thin" | "loss" | "cut" | "test";
export interface ChannelForecast {
  channel: AdChannel; spend: number; cpc: number; cr: number; source: AssumptionSource;
  clicks: number; orders: number; sales: number; roas: number | null; acos: number | null; profit: number;
  breakEvenCpc: number; verdict: ChannelVerdict;
  /** ROAS the platform's own dashboard will report (it counts sales that would have come anyway); roas is the modelled one. */
  platformRoas: number | null;
  /** Margin and target ACOS used for this platform (where its buyers pay). */
  margin: number; targetAcos: number;
  /** What the budget split gave this platform; spend is lower when it is cut or stock runs out. */
  planned: number;
  /** Money moved here from platforms that were cut, while an extra sale still costs less than your limit. */
  moved: number;
  /** Why it spends less than planned: your stock, or the market depth (past it one more sale costs more than your limit). */
  limitedBy: "stock" | "depth" | null;
  /** The most it can take before one more sale costs more than your limit. */
  maxSpend: number;
}
export interface AdForecast {
  lines: ChannelForecast[];
  total: {
    spend: number; clicks: number; orders: number; sales: number; roas: number | null; acos: number | null; tacos: number | null;
    /** Contribution of the ad sales: ad sales × margin − ad spend. */
    profit: number;
    /** Budget not spent: platforms cut for missing the target, or stock that would run out. */
    held: number;
    /** The whole month: (ad sales + sales without ads) × margin − ad spend. */
    businessProfit: number;
  };
  breakEven: { acos: number; roas: number; cpa: number };
  target: { acos: number; roas: number; cpa: number };
  catalog: { products: number; clicksToJudge: number; costToJudge: number; productsCovered: number; budgetForAll: number; clicksPerProduct: number };
  goal: { sales: number; orders: number; clicks: number; spend: number; affordable: boolean } | null;
  /**
   * Ads to people who already visited your website, paid from the money the plan leaves unspent. Rule of thumb: visitors who
   * come back convert about 3× as often, and their clicks cost about 20% less. null when the plan sends nobody to the website.
   */
  remarketing: { visitors: number; spend: number; clicks: number; orders: number; sales: number; profit: number; ready: boolean; fromHeld: boolean } | null;
  notes: string[];
}

/** The fewest website visitors a month for a remarketing audience worth paying for (Google and Meta can show ads from about 100, but results are noise below this). */
export const REMARKETING_MIN_VISITORS = 1000;
/** Remarketing starts at 10 PLN a day: less does not reach the audience often enough. */
export const REMARKETING_MIN_DAILY = 10;

const round = (n: number, d = 0) => { const f = 10 ** d; return Math.round(n * f) / f; };

/** Clicks needed before a product's result means anything: enough for two expected sales. */
const judgeClicks = (cr: number) => Math.ceil(2 / Math.max(cr, 0.001));

/**
 * Forecasts one month the way a media buyer runs it:
 *  1. Each platform's ACOS follows from its rates alone: ACOS = CPC ÷ (conversion rate × price).
 *  2. A platform is funded only if that ACOS is within the target for your aim (profit 70% of margin, break even = margin,
 *     growth 125% of margin). Otherwise its money is held back, not spent at a loss.
 *  3. The launch reserve goes to the funded platform with the best ROAS.
 *  4. Orders are capped at the units you can ship; spend stops when stock runs out.
 * Profit is the contribution of ad sales: ad sales × margin − ad spend. businessProfit adds the sales you make without ads.
 */
export function forecastAds(budget: BudgetPlan, econ: ProductEconomics, assumeIn: Record<AdChannel, ChannelAssumption>, currency = "PLN"): AdForecast {
  let assume = assumeIn;
  const price = Math.max(1, econ.price), margin = Math.min(0.95, Math.max(0.01, econ.margin));
  const products = Math.max(1, Math.round(econ.products));
  const organic = Math.max(0, econ.organicMonthly || 0);
  const tAcos = econ.targetAcos && econ.targetAcos > 0 ? Math.min(2, econ.targetAcos) : margin;
  const money = (n: number) => `${Math.round(n).toLocaleString("en-US")} ${currency}`;
  const notes: string[] = [];
  // Each platform is judged on the margin where its buyers pay, and on the sales its ads really cause.
  const mOf = (ch: AdChannel) => Math.min(0.95, Math.max(0.01, econ.marginBy?.[ch] ?? margin));
  // Same aim everywhere: a platform's target is your target ACOS scaled by its margin (break even stays break even).
  const tOf = (ch: AdChannel) => { const t = econ.targetAcosBy?.[ch]; return t && t > 0 ? Math.min(2, t) : tAcos * (mOf(ch) / margin); };
  const incOf = (ch: AdChannel) => Math.min(1, Math.max(0.05, econ.incremental?.[ch] ?? 1));
  assume = Object.fromEntries(Object.entries(assume).map(([k, a]) => [k, { ...a, cr: a.cr * incOf(k as AdChannel) }])) as Record<AdChannel, ChannelAssumption>;

  // 1–2. Fund only the platforms that meet the target.
  const planned = new Map(budget.lines.map((l) => [l.channel, l.monthly]));
  const rateAcos = (ch: AdChannel) => { const a = assume[ch]; return a.cr > 0 ? a.cpc / (a.cr * price) : Infinity; };
  const kept = budget.lines.filter((l) => rateAcos(l.channel) <= tOf(l.channel) + 1e-9).map((l) => l.channel);
  // 3. The reserve goes to the funded platform that earns most per złoty: what you keep there ÷ its ACOS.
  const best = [...kept].sort((a, b) => mOf(b) / rateAcos(b) - mOf(a) / rateAcos(a))[0];
  const spendOf = (ch: AdChannel) => (kept.includes(ch) ? (planned.get(ch) ?? 0) + (ch === best ? budget.reserve : 0) : 0);
  // 3b. Market depth. Up to a platform's depth every złoty buys clicks at the estimated CPC; above it the marginal CPC rises in
  // step with the spend (1.5× the depth, 1.5× the CPC for the last click), so clicks grow with the log of the spend and ROAS
  // falls as you spend more. A platform takes money only up to where one more sale costs exactly your limit:
  // spend ≤ depth × target ACOS ÷ ACOS. Money above that, and money of cut platforms, moves to platforms with room left
  // (never more than doubling one in a month); whatever no platform can take stays unspent.
  const depthOf = (ch: AdChannel) => Math.max(1, assume[ch].depth ?? DEFAULT_DEPTH[ch]);
  const sMax = (ch: AdChannel) => maxSpendAt(depthOf(ch), tOf(ch), Math.max(rateAcos(ch), 1e-9));
  const baseOf = (ch: AdChannel) => Math.min(spendOf(ch), sMax(ch));
  const overflow = sum(kept.map((ch) => spendOf(ch) - baseOf(ch)));
  // Capped tests: not funded at your limit, but given a small fixed amount to learn real rates.
  const testOf = (ch: AdChannel) => (!kept.includes(ch) && (econ.tests?.[ch] ?? 0) > 0 ? Math.min(planned.get(ch) ?? 0, econ.tests![ch]!) : 0);
  const pool = sum(budget.lines.filter((l) => !kept.includes(l.channel)).map((l) => l.monthly - testOf(l.channel))) + overflow;
  const room = new Map(kept.map((ch) => { const b0 = baseOf(ch); return [ch, b0 > 0 ? Math.max(0, Math.min(b0, sMax(ch) - b0)) : 0]; }));
  const roomSum = sum([...room.values()]);
  let extraOf = (ch: AdChannel) => (roomSum > 0 && pool > 0 ? (room.get(ch) ?? 0) * Math.min(1, pool / roomSum) : 0);
  const clicksFor = (ch: AdChannel, total: number) => clicksAt(total, assume[ch].cpc, depthOf(ch));

  // 4. Stock: scale every funded platform down by the same share when the orders would exceed what you can ship. More orders
  // than stock make moved money pointless, so it is dropped first.
  const ordersWith = (ex: (ch: AdChannel) => number, k = 1) => sum(budget.lines.map((l) => clicksFor(l.channel, (baseOf(l.channel) + ex(l.channel)) * k) * assume[l.channel].cr));
  if (econ.stockMonthly && econ.stockMonthly > 0 && ordersWith(extraOf) > econ.stockMonthly) extraOf = () => 0;
  let stockShare = 1;
  if (econ.stockMonthly && econ.stockMonthly > 0 && ordersWith(extraOf) > econ.stockMonthly) {
    // Orders are not proportional to spend above the depth, so find the share by bisection.
    let lo = 0, hi = 1;
    for (let i = 0; i < 40; i++) { const mid = (lo + hi) / 2; if (ordersWith(extraOf, mid) > econ.stockMonthly) hi = mid; else lo = mid; }
    stockShare = lo;
  }

  const lines: ChannelForecast[] = budget.lines.map((l) => {
    const a = assume[l.channel];
    const p = (planned.get(l.channel) ?? 0) + (l.channel === best ? budget.reserve : 0);
    const funded = kept.includes(l.channel), test = testOf(l.channel);
    const base = funded ? baseOf(l.channel) * stockShare : test, extra = funded ? extraOf(l.channel) * stockShare : 0;
    const ln = line(l.channel, base, extra, clicksFor(l.channel, base + extra), test ? planned.get(l.channel) ?? 0 : p, a, price, mOf(l.channel), funded || test > 0, tOf(l.channel), incOf(l.channel));
    if (test) return { ...ln, verdict: "test" as const, limitedBy: null, maxSpend: Math.round(test) };
    return { ...ln, limitedBy: !funded ? null : stockShare < 1 ? "stock" : spendOf(l.channel) > baseOf(l.channel) + 0.5 ? "depth" : null, maxSpend: funded ? Math.round(sMax(l.channel)) : 0 };
  });

  const spend = sum(lines.map((l) => l.spend));
  const clicks = sum(lines.map((l) => l.clicks));
  const orders = round(sum(lines.map((l) => l.orders)), 1);
  const sales = round(sum(lines.map((l) => l.sales)));
  const budgetTotal = sum(budget.lines.map((l) => l.monthly)) + budget.reserve;
  const total = {
    spend, clicks, orders, sales,
    roas: spend > 0 ? round(sales / spend, 2) : null,
    acos: sales > 0 ? round(spend / sales, 3) : null,
    tacos: sales + organic > 0 ? round(spend / (sales + organic), 3) : null,
    profit: round(sum(lines.map((l) => l.sales * mOf(l.channel))) - spend),
    held: Math.max(0, Math.round(budgetTotal - spend)),
    businessProfit: round(sum(lines.map((l) => l.sales * mOf(l.channel))) + organic * margin - spend),
  };
  // Break-even for the whole plan: what you keep, averaged over where the ad sales are made (Allegro keeps less after its
  // fee than your website), so it matches the profit line. With no ad sales it is the headline margin.
  const rawSales = sum(lines.map((l) => l.sales));
  const beMargin = rawSales > 0 ? sum(lines.map((l) => l.sales * mOf(l.channel))) / rawSales : margin;
  const breakEven = { acos: round(beMargin, 3), roas: round(1 / Math.max(beMargin, 0.001), 2), cpa: round(price * beMargin) };
  const target = { acos: round(tAcos, 3), roas: round(1 / tAcos, 2), cpa: round(price * tAcos) };

  // Catalog coverage: a product needs about two expected sales' worth of clicks before you can judge it. Rates come from the
  // funded platforms, or from the whole split when none is funded.
  const basis = lines.filter((l) => l.spend > 0).length ? lines.filter((l) => l.spend > 0) : lines;
  const bSpend = sum(basis.map((l) => (l.spend > 0 ? l.spend : l.planned)));
  const bClicks = sum(basis.map((l) => (l.spend > 0 ? l.clicks : l.planned / Math.max(l.cpc, 0.01))));
  const bOrders = sum(basis.map((l) => (l.spend > 0 ? l.orders : (l.planned / Math.max(l.cpc, 0.01)) * l.cr)));
  const cpc = bClicks > 0 ? bSpend / bClicks : 1;
  const cr = bClicks > 0 ? bOrders / bClicks : 0.01;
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

  // Remarketing: people your website ads bring in, shown ads again. Paid only from money the plan does not spend elsewhere.
  let remarketing: AdForecast["remarketing"] = null;
  const later: string[] = [];
  const web = lines.filter((l) => l.spend > 0 && DESTINATION[l.channel] === "website");
  if (web.length) {
    const visitors = Math.round(sum(web.map((l) => l.clicks)));
    const wSpend = sum(web.map((l) => l.spend)), wClicks = sum(web.map((l) => l.clicks)), wOrders = sum(web.map((l) => l.orders));
    const rCpc = (wClicks > 0 ? wSpend / wClicks : 1) * 0.8, rCr = Math.min(0.1, (wClicks > 0 ? wOrders / wClicks : 0.01) * 3);
    const ready = visitors >= REMARKETING_MIN_VISITORS && stockShare === 1;
    const want = Math.max(REMARKETING_MIN_DAILY * 30, wSpend * 0.15);
    const rSpend = ready ? round(Math.min(want, total.held), -1) : 0;
    // Each visitor can be won back once: at most 4% of the month's visitors buy through remarketing.
    const rClicks = Math.round(rSpend / Math.max(rCpc, 0.01));
    const rOrders = round(Math.min(rClicks * rCr, visitors * 0.04), 1);
    const wMargin = mOf(web[0]!.channel);
    remarketing = { visitors, spend: rSpend, clicks: rClicks, orders: rOrders, sales: round(rOrders * price), profit: round(rOrders * price * wMargin - rSpend), ready, fromHeld: rSpend > 0 };
    if (stockShare < 1) later.push(`Remarketing waits: your stock already limits the sales.`);
    else if (!ready) later.push(`Remarketing (ads to people who already visited your website) waits: these ads bring about ${int(visitors)} visitors a month, and an audience is worth paying for from about ${int(REMARKETING_MIN_VISITORS)}. Switch it on once the website gets that many.`);
    else if (rSpend >= REMARKETING_MIN_DAILY * 30) later.push(`Remarketing: ${money(rSpend)} of the unspent money shows ads again to the ${int(visitors)} visitors your website ads bring (about ${REMARKETING_MIN_DAILY}+ ${currency} a day on Google display and Meta). Returning visitors buy about 3× as often: about ${Math.round(rOrders)} extra orders. This is on top of the totals above.`);
    else later.push(`Remarketing would pay here, but the plan spends almost all of the budget: it needs at least ${money(REMARKETING_MIN_DAILY * 30)} a month (${REMARKETING_MIN_DAILY} ${currency} a day) on top.`);
  }

  const cut = lines.filter((l) => l.verdict === "cut");
  for (const l of lines.filter((x) => x.verdict === "test")) notes.push(`${CHANNEL_NAME[l.channel]} gets a capped test of ${money(l.spend)}: at the estimated rates a sale costs a little more than your limit there, and two weeks of real clicks will show whether it pays. Stop it if a sale still costs more than you keep.`);
  // Shopping campaigns (Performance Max) learn from conversions: at the minimum daily budget they need weeks, not days.
  const shop = lines.find((l) => l.channel === "google_shopping" && l.spend > 0);
  if (shop) {
    const daily = Math.round(shop.spend / 30), perWeek = round((shop.orders / 30) * 7, 1);
    if (daily < 30) notes.push(`Google Shopping runs at about ${daily} ${currency} a day. That is enough to show your products, but Performance Max learns from sales, and at this budget it gets about ${perWeek} a week. Judge it after 3–4 weeks, not 2, and don't change the budget or the products during that time. From about 30 ${currency} a day it learns in 1–2 weeks.`);
  }
  if (!kept.length) notes.push(`No platform reaches your target ACOS of ${(tAcos * 100).toFixed(0)}% at these numbers, so nothing is spent. Raise the price or margin, choose a less strict aim, or type better CPC and conversion rates if you know them.`);
  for (const l of cut) { const t = tOf(l.channel), crm = l.cr; notes.push(`${CHANNEL_NAME[l.channel]} is not funded: expected ACOS ${pctTxt(l.acos)} is above its ${(t * 100).toFixed(0)}% target (${l.cpc.toFixed(2)} ${currency} per click; it needs ${(price * crm * t).toFixed(2)} or less, or a conversion rate of ${((l.cpc / (price * t * incOf(l.channel))) * 100).toFixed(1)}% or more). Its ${money(l.planned)} is not spent there.`); }
  const movedLines = lines.filter((l) => l.moved > 0);
  const capped = lines.filter((l) => l.limitedBy === "depth");
  for (const l of capped) notes.push(`${CHANNEL_NAME[l.channel]} takes ${money(l.spend - l.moved)} of its ${money(l.planned)}: past about ${money(depthOf(l.channel))} a month its clicks get dearer (${assume[l.channel].depthWhy}), and beyond ${money(sMax(l.channel))} one more sale would cost more than your limit.`);
  const cutPoolNotes = sum(budget.lines.filter((l) => !kept.includes(l.channel)).map((l) => l.monthly)) + overflow;
  if (movedLines.length) {
    const movedSum = sum(movedLines.map((l) => l.moved));
    const cutPool = cutPoolNotes;
    notes.push(`${money(movedSum)} of the money those platforms can't use moves to ${movedLines.length === 1 ? CHANNEL_NAME[movedLines[0]!.channel] : movedLines.map((l) => `${CHANNEL_NAME[l.channel]} (${money(l.moved)})`).join(" and ")}, where sales still cost less than your limit${movedSum < cutPool - 1 ? `. The other ${money(cutPool - movedSum)} stays unspent: extra spend buys dearer clicks, and beyond that point one more sale would cost more than your limit` : ""}.`);
  }
  if (stockShare < 1) notes.push(`You can ship ${econ.stockMonthly} units a month, so the forecast stops there: about ${money(spend)} of spend sells them all; the other ${money(budgetTotal - spend - sum(cut.map((l) => l.planned)))} is held back until stock grows.`);
  if (spend > 0) {
    if (productsCovered < products) notes.push(`This budget can properly test about ${productsCovered} of your ${products} products (${clicksToJudge} clicks ≈ ${money(costToJudge)} each before a product can be judged). Advertise your best sellers or highest-margin products first; testing all ${products} needs about ${money(catalog.budgetForAll)} a month.`);
    else notes.push(`The budget covers all ${products} products with at least ${clicksToJudge} clicks each, enough to see which ones sell.`);
  }
  if (total.spend > 0 && total.profit < 0) notes.push(`Expected ACOS ${pctTxt(total.acos)} is above what you keep per sale: the ads lose ${money(-total.profit)} a month on the first order. That is the cost of your “growth” aim; it pays only if customers come back.`);
  if (goal && !goal.affordable) notes.push(`Reaching ${money(goal.sales)} of ad sales would need about ${money(goal.spend)} of spend, more than the ${money(goal.sales * margin)} gross profit it brings.`);
  if (lines.some((l) => l.source === "typical" || l.source === "niche estimate")) notes.push("CPC and conversion rates marked “niche estimate” or “typical” are planning estimates from the price and the niche’s competition, not quotes. Run a 2-week test or type the real numbers to replace them.");
  notes.push(...later);
  return { lines, total, breakEven, target, catalog, goal, remarketing, notes };
}

const int = (n: number) => Math.round(n).toLocaleString("en-US");

const pctTxt = (v: number | null) => (v === null ? "—" : `${(v * 100).toFixed(0)}%`);

/**
 * One platform. ROAS and ACOS come from what is actually bought (moved money buys dearer clicks), or from the rates alone when
 * nothing is spent there, so a cut platform still shows why it was cut.
 */
function line(channel: AdChannel, base: number, extra: number, rawClicks: number, planned: number, a: ChannelAssumption, price: number, margin: number, funded: boolean, tAcos: number, inc: number): Omit<ChannelForecast, "limitedBy" | "maxSpend"> {
  const spend = base + extra;
  const clicks = Math.round(rawClicks);
  const orders = round(rawClicks * a.cr, 1);
  const salesRaw = rawClicks * a.cr * price;
  const sales = round(salesRaw);
  const breakEvenCpc = round(price * a.cr * margin, 2);
  const roas = spend > 0 && salesRaw > 0 ? round(salesRaw / spend, 2) : a.cpc > 0 ? round((a.cr * price) / a.cpc, 2) : null;
  const acos = spend > 0 && salesRaw > 0 ? round(spend / salesRaw, 3) : a.cr > 0 ? round(a.cpc / (a.cr * price), 3) : null;
  const verdict: ChannelVerdict = !funded ? "cut" : acos === null || acos > margin ? "loss" : acos > margin * 0.8 ? "thin" : "profitable";
  const platformRoas = roas === null ? null : round(roas / Math.max(inc, 0.05), 2);
  return { channel, spend: Math.round(spend), planned: Math.round(planned), moved: Math.round(extra), cpc: a.cpc, cr: a.cr, source: a.source, clicks, orders, sales, roas, platformRoas, acos, profit: round(sales * margin - spend), breakEvenCpc, verdict, margin: round(margin, 3), targetAcos: round(tAcos, 3) };
}

const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0);

/** A fair monthly budget for a niche: enough for the paying platforms to learn, no more than the market can take at your limit. */
export interface BudgetAdvice {
  /** Platforms whose expected cost per sale is within your limit there. */
  paying: AdChannel[];
  /** Least that gives every paying platform its learning minimum (plus the 10% reserve when testing). 0 when none pays. */
  minimum: number;
  /** Most worth spending: past it one more sale costs more than your limit on every platform. */
  maxUseful: number;
  /** Suggested budget: the most that still pays on every platform (the top of the range). */
  recommended: number;
  /** What it would take to give every product enough clicks to judge it. */
  catalogBudget: number;
}

/**
 * Budget advice from the same maths as the forecast:
 *   minimum    = Σ learning minimums of the paying platforms ÷ (1 − reserve)
 *   maxUseful  = Σ (depth × target ACOS ÷ ACOS) of the paying platforms ÷ (1 − reserve)
 *   recommended = products × cost to judge one product, kept between minimum and maxUseful
 * Each rounded to 100 (minimum up, the others to the nearest).
 */
export function adviseBudget(econ: ProductEconomics, assume: Record<AdChannel, ChannelAssumption>, channels: AdChannel[], phase: "launch" | "scale", minDaily: Record<AdChannel, number>): BudgetAdvice {
  const price = Math.max(1, econ.price);
  const margin = Math.min(0.95, Math.max(0.01, econ.margin));
  const tBase = econ.targetAcos && econ.targetAcos > 0 ? econ.targetAcos : margin;
  const mOf = (ch: AdChannel) => Math.min(0.95, Math.max(0.01, econ.marginBy?.[ch] ?? margin));
  const tOf = (ch: AdChannel) => econ.targetAcosBy?.[ch] ?? tBase * (mOf(ch) / margin);
  const crOf = (ch: AdChannel) => assume[ch].cr * Math.min(1, Math.max(0.05, econ.incremental?.[ch] ?? 1));
  const acos = (ch: AdChannel) => (crOf(ch) > 0 ? assume[ch].cpc / (crOf(ch) * price) : Infinity);
  const paying = channels.filter((ch) => acos(ch) <= tOf(ch) + 1e-9);
  const keep = phase === "launch" ? 0.9 : 1;
  const r100 = (n: number) => Math.round(n / 100) * 100;
  // Capped tests count with their cap: they are worth exactly that much in month one.
  const tests = channels.filter((ch) => !paying.includes(ch) && (econ.tests?.[ch] ?? 0) > 0);
  if (!paying.length && !tests.length) return { paying, minimum: 0, maxUseful: 0, recommended: 0, catalogBudget: 0 };
  const minimum = Math.ceil(sum([...paying, ...tests].map((ch) => minDaily[ch] * 30)) / keep / 100) * 100;
  // The reserve is spent too (it moves to the best platform), so the top of the range is not grossed up for it.
  const maxUseful = Math.max(minimum, r100(sum(paying.map((ch) => maxSpendAt(assume[ch].depth ?? DEFAULT_DEPTH[ch], tOf(ch), acos(ch)))) + sum(tests.map((ch) => econ.tests![ch]!))));
  paying.push(...tests);
  // Cost to judge one product on the paying platforms: about two expected sales' worth of clicks at their average CPC.
  const cpc = sum(paying.map((ch) => assume[ch].cpc)) / paying.length, cr = sum(paying.map(crOf)) / paying.length;
  const catalogBudget = r100(Math.max(1, Math.round(econ.products)) * judgeClicks(cr) * cpc / keep);
  // Suggest the most that still pays: below it every platform could take more money at a sale cost inside your limit.
  const recommended = maxUseful;
  return { paying, minimum, maxUseful, recommended, catalogBudget };
}
