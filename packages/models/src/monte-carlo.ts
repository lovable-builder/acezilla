/**
 * Monte Carlo for the media plan: runs the same month thousands of times with the click price, conversion rate and order
 * value drawn from how sure we are of each number, and reports the spread of outcomes instead of one point.
 *
 * The budget split is decided once, from the expected numbers (that is what you would set up in the ad accounts); only the
 * outcome varies. Each run:
 *  - a market shock shared by every platform (season, competition) moves all conversion rates together;
 *  - each platform gets its own click price and conversion rate, drawn around the plan's numbers with a spread that depends
 *    on where the number came from (your own ads: narrow; a typical starting number: wide);
 *  - orders are counted (a Poisson draw: chance alone at low volumes), capped at the stock you can ship;
 *  - the order value moves for the whole month.
 * Pure and seeded: the same inputs give the same answer.
 */
import type { AdChannel } from "./media-plan";
import { DEFAULT_DEPTH, clicksAt, type AdForecast, type AssumptionSource, type ChannelAssumption, type ProductEconomics } from "./ad-economics";

/** Log-scale spread (σ) of click price and conversion rate by where the number came from. 0.4 ≈ a typical miss of ±40%. */
export const SPREAD: Record<AssumptionSource, { cpc: number; cr: number }> = {
  you: { cpc: 0.15, cr: 0.2 },
  "your ads": { cpc: 0.15, cr: 0.2 },
  "niche estimate": { cpc: 0.3, cr: 0.4 },
  typical: { cpc: 0.4, cr: 0.55 },
};
/** Month-wide shock to every conversion rate (season, competitors' promotions). */
export const MARKET_SPREAD = 0.15;
/** Month-wide spread of the average order value. */
export const PRICE_SPREAD = 0.08;
export const MC_RUNS = 2000;

export interface Spread { p10: number; p50: number; p90: number; mean: number }
export interface McChannel { channel: AdChannel; spend: number; pProfit: number; roas: Spread; platformRoas: Spread }
export interface McDriver { channel: AdChannel; what: "cpc" | "cr"; share: number }
export interface MonteCarlo {
  runs: number;
  spend: number;
  sales: Spread; orders: Spread; profit: Spread;
  /** Modelled ROAS (sales the ads really caused) and what the platforms' dashboards would report. */
  roas: Spread; platformRoas: Spread;
  /** Share of runs where the ads made money, and where ROAS reached your target. */
  pProfit: number; pTarget: number;
  /** The worst 1-in-20 month. */
  p5Profit: number;
  histogram: { from: number; to: number; count: number }[];
  lines: McChannel[];
  /** Which uncertain numbers move the profit most (share of the explained variance). */
  drivers: McDriver[];
}

/** mulberry32: small, fast, seeded. */
export function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
/** Standard normal (Box–Muller). */
export function gauss(r: () => number): number {
  const u = Math.max(r(), 1e-12), v = r();
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
}
/** Poisson draw: exact (Knuth) for small means, normal approximation above 40. */
export function poisson(r: () => number, lambda: number): number {
  if (lambda <= 0) return 0;
  if (lambda > 40) return Math.max(0, Math.round(lambda + Math.sqrt(lambda) * gauss(r)));
  const l = Math.exp(-lambda);
  let k = 0, p = 1;
  do { k++; p *= r(); } while (p > l);
  return k - 1;
}

export function qtile(sorted: number[], q: number): number {
  if (!sorted.length) return 0;
  const i = (sorted.length - 1) * q, lo = Math.floor(i), hi = Math.ceil(i);
  return sorted[lo]! + (sorted[hi]! - sorted[lo]!) * (i - lo);
}
const spreadOf = (xs: number[], d = 0): Spread => {
  const s = [...xs].sort((a, b) => a - b);
  const f = 10 ** d, r = (n: number) => Math.round(n * f) / f;
  return { p10: r(qtile(s, 0.1)), p50: r(qtile(s, 0.5)), p90: r(qtile(s, 0.9)), mean: r(xs.reduce((a, b) => a + b, 0) / Math.max(1, xs.length)) };
};
const corr = (x: number[], y: number[]) => {
  const n = x.length, mx = x.reduce((a, b) => a + b, 0) / n, my = y.reduce((a, b) => a + b, 0) / n;
  let sxy = 0, sxx = 0, syy = 0;
  for (let i = 0; i < n; i++) { const dx = x[i]! - mx, dy = y[i]! - my; sxy += dx * dy; sxx += dx * dx; syy += dy * dy; }
  return sxx > 0 && syy > 0 ? sxy / Math.sqrt(sxx * syy) : 0;
};

export function simulateAds(f: AdForecast, econ: ProductEconomics, assume: Record<AdChannel, ChannelAssumption>, opts: { runs?: number; seed?: number } = {}): MonteCarlo {
  const runs = Math.max(100, Math.min(20000, Math.round(opts.runs ?? MC_RUNS)));
  const r = rng(opts.seed ?? 20270401);
  const price = Math.max(1, econ.price);
  const active = f.lines.filter((l) => l.spend > 0);
  const spend = active.reduce((t, l) => t + l.spend, 0);
  const stock = econ.stockMonthly && econ.stockMonthly > 0 ? econ.stockMonthly : Infinity;

  const sales: number[] = [], orders: number[] = [], profit: number[] = [], roas: number[] = [], proas: number[] = [];
  const perLine = active.map(() => ({ profit: [] as number[], roas: [] as number[], proas: [] as number[] }));
  // Log multipliers drawn per run, for the sensitivity ranking.
  const draws = active.map(() => ({ cpc: [] as number[], cr: [] as number[] }));

  for (let i = 0; i < runs; i++) {
    const market = MARKET_SPREAD * gauss(r);
    const pm = Math.exp(PRICE_SPREAD * gauss(r) - PRICE_SPREAD ** 2 / 2);
    const res = active.map((l, j) => {
      const sp = SPREAD[l.source] ?? SPREAD.typical;
      const zc = sp.cpc * gauss(r), zr = sp.cr * gauss(r);
      draws[j]!.cpc.push(zc); draws[j]!.cr.push(zr);
      // Median-preserving: the plan's number stays the middle outcome.
      const cpc = l.cpc * Math.exp(zc);
      const cr = Math.min(0.9, l.cr * Math.exp(zr + market));
      const depth = Math.max(1, assume[l.channel]?.depth ?? DEFAULT_DEPTH[l.channel]);
      const clicks = clicksAt(l.spend, cpc, depth);
      return { l, o: poisson(r, clicks * cr) };
    });
    const total = res.reduce((t, x) => t + x.o, 0);
    const cap = total > stock ? stock / total : 1;
    let s = 0, p = 0, ps = 0;
    res.forEach(({ l, o }, j) => {
      const sl = o * cap * price * pm;
      const inc = l.roas && l.platformRoas ? l.roas / l.platformRoas : 1;
      const pl = sl * l.margin - l.spend;
      s += sl; p += pl; ps += sl / Math.max(inc, 0.05);
      perLine[j]!.profit.push(pl); perLine[j]!.roas.push(sl / l.spend); perLine[j]!.proas.push(sl / Math.max(inc, 0.05) / l.spend);
    });
    sales.push(s); orders.push(total * cap); profit.push(p); roas.push(spend > 0 ? s / spend : 0); proas.push(spend > 0 ? ps / spend : 0);
  }

  const target = f.target.roas;
  const sortedProfit = [...profit].sort((a, b) => a - b);
  const lo = qtile(sortedProfit, 0.02), hi = qtile(sortedProfit, 0.98);
  const bins = 24, width = (hi - lo) / bins || 1;
  const histogram = Array.from({ length: bins }, (_, k) => ({ from: Math.round(lo + k * width), to: Math.round(lo + (k + 1) * width), count: 0 }));
  for (const p of profit) { const k = Math.min(bins - 1, Math.max(0, Math.floor((p - lo) / width))); histogram[k]!.count++; }

  // Sensitivity: squared correlation of each drawn number with the profit, normalised to shares.
  const raw: McDriver[] = [];
  active.forEach((l, j) => {
    raw.push({ channel: l.channel, what: "cpc", share: corr(draws[j]!.cpc, profit) ** 2 });
    raw.push({ channel: l.channel, what: "cr", share: corr(draws[j]!.cr, profit) ** 2 });
  });
  const tot = raw.reduce((t, d) => t + d.share, 0) || 1;
  const drivers = raw.map((d) => ({ ...d, share: Math.round((d.share / tot) * 100) / 100 })).sort((a, b) => b.share - a.share).filter((d) => d.share >= 0.05).slice(0, 4);

  return {
    runs, spend: Math.round(spend),
    sales: spreadOf(sales), orders: spreadOf(orders, 1), profit: spreadOf(profit), roas: spreadOf(roas, 2), platformRoas: spreadOf(proas, 2),
    pProfit: Math.round((profit.filter((p) => p > 0).length / runs) * 1000) / 1000,
    pTarget: Math.round((roas.filter((x) => x >= target - 1e-9).length / runs) * 1000) / 1000,
    p5Profit: Math.round(qtile(sortedProfit, 0.05)),
    histogram,
    lines: active.map((l, j) => ({
      channel: l.channel, spend: l.spend,
      pProfit: Math.round((perLine[j]!.profit.filter((p) => p > 0).length / runs) * 1000) / 1000,
      roas: spreadOf(perLine[j]!.roas, 2), platformRoas: spreadOf(perLine[j]!.proas, 2),
    })),
    drivers,
  };
}
