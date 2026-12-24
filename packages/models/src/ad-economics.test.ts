import { test } from "node:test";
import assert from "node:assert/strict";
import { channelAssumptions, forecastAds, TYPICAL, type ProductEconomics } from "./ad-economics";
import type { BudgetPlan } from "./media-plan";

const budget: BudgetPlan = { monthly: 3000, reserve: 0, notes: [], breakEvenCpa: null, lines: [
  { channel: "google_search", role: "core", share: 50, monthly: 1500, daily: 50 },
  { channel: "allegro_ads", role: "core", share: 50, monthly: 1500, daily: 50 },
] };
const econ: ProductEconomics = { products: 20, price: 200, margin: 0.4, organicMonthly: 10000, goalMonthly: null };
const typical = channelAssumptions([]);

test("one line: clicks = spend ÷ CPC, orders = clicks × CR, ROAS, ACOS and profit follow", () => {
  const f = forecastAds(budget, econ, typical);
  const g = f.lines.find((l) => l.channel === "google_search")!;
  assert.equal(g.clicks, 1500);            // 1500 / 1.00
  assert.equal(g.orders, 30);              // 1500 × 2%
  assert.equal(g.sales, 6000);             // 30 × 200
  assert.equal(g.roas, 4);
  assert.equal(g.acos, 0.25);
  assert.equal(g.profit, 6000 * 0.4 - 1500);
  assert.equal(g.breakEvenCpc, 1.6);       // 200 × 2% × 40%
  assert.equal(g.verdict, "profitable");   // 25% < 0.8 × 40%
});

test("totals: ACOS on ad sales, TACOS on all sales, break-even ACOS = margin", () => {
  const f = forecastAds(budget, econ, typical);
  const a = f.lines.find((l) => l.channel === "allegro_ads")!; // 3000 clicks, 60 orders, 12000 sales
  assert.equal(a.clicks, 3000);
  assert.equal(f.total.spend, 3000);
  assert.equal(f.total.sales, 6000 + 12000);
  assert.equal(f.total.acos, Math.round((3000 / 18000) * 1000) / 1000);
  assert.equal(f.total.tacos, Math.round((3000 / 28000) * 1000) / 1000);
  assert.deepEqual(f.breakEven, { acos: 0.4, roas: 2.5, cpa: 80 });
});

test("100 vs 1000 products: the same budget tests all of a small catalog but only part of a big one", () => {
  const small = forecastAds(budget, { ...econ, products: 30 }, typical);
  const big = forecastAds(budget, { ...econ, products: 1000 }, typical);
  assert.equal(small.catalog.productsCovered, 30);
  assert.ok(big.catalog.productsCovered < 1000);
  assert.equal(big.catalog.productsCovered, Math.floor(3000 / big.catalog.costToJudge));
  assert.ok(big.catalog.budgetForAll > 3000);
  assert.match(big.notes[0]!, /of your 1000 products/);
  assert.equal(big.catalog.budgetForAll, Math.round((1000 * big.catalog.costToJudge) / 10) * 10);
});

test("a click price above break-even is flagged as a loss", () => {
  const f = forecastAds(budget, { ...econ, price: 40, margin: 0.2 }, typical); // break-even CPC on Google = 40 × 2% × 20% = 0.16
  const g = f.lines.find((l) => l.channel === "google_search")!;
  assert.equal(g.verdict, "loss");
  assert.ok(g.profit < 0);
  assert.ok(f.notes.some((n) => n.includes("Google Search") && n.includes("break-even")));
});

test("sales goal: spend needed at the blended CPC and conversion rate", () => {
  const f = forecastAds({ ...budget, lines: [budget.lines[0]!] }, { ...econ, goalMonthly: 20000 }, typical);
  assert.equal(f.goal!.orders, 100);
  assert.equal(f.goal!.clicks, 5000);
  assert.equal(f.goal!.spend, 5000);
  assert.equal(f.goal!.affordable, true); // 5000 ≤ 20000 × 40%
});

test("assumptions: your own ad results replace the typical numbers, and typed numbers win over both", () => {
  const own = [{ platform: "google", spend: 1200, revenue: 9000, conversions: 12, clicks: 800 }];
  const a = channelAssumptions(own);
  assert.equal(a.google_search.cpc, 1.5);
  assert.equal(a.google_search.cr, 0.015);
  assert.equal(a.google_search.source, "your ads");
  assert.equal(a.meta.cpc, TYPICAL.meta.cpc);
  const b = channelAssumptions(own, { google_search: { cpc: 0.9 } });
  assert.equal(b.google_search.cpc, 0.9);
  assert.equal(b.google_search.source, "you");
  // Too few clicks to trust: stays typical.
  assert.equal(channelAssumptions([{ platform: "meta", spend: 50, revenue: 0, conversions: 0, clicks: 40 }]).meta.source, "typical");
});

test("launch reserve goes to the best-returning line", () => {
  const f = forecastAds({ ...budget, monthly: 3300, reserve: 300 }, econ, typical);
  assert.equal(f.lines.find((l) => l.channel === "allegro_ads")!.spend, 1800);
  assert.equal(f.total.spend, 3300);
});

test("niche estimate: a dear, crowded niche gets dearer clicks and fewer sales per click than a cheap one", async () => {
  const { nicheEstimate } = await import("./ad-economics");
  const fans = nicheEstimate("allegro_ads", { price: 450, allegroSponsored: 0.5, metaAds: 120, googleAdvertisers: 8 });
  const toys = nicheEstimate("allegro_ads", { price: 25, allegroSponsored: 0.1, metaAds: 3, googleAdvertisers: 0 });
  assert.ok(fans.cpc > toys.cpc, `${fans.cpc} > ${toys.cpc}`);
  assert.ok(fans.cr < toys.cr);
  assert.match(fans.why, /450 PLN.*50% of results sponsored/);
  const a = channelAssumptions([], {}, { price: 450, allegroSponsored: 0.5, metaAds: 120, googleAdvertisers: 8 });
  assert.equal(a.allegro_ads.source, "niche estimate");
  assert.notEqual(a.allegro_ads.cpc, TYPICAL.allegro_ads.cpc);
  // At the reference price with average competition it stays at the typical numbers.
  const mid = nicheEstimate("allegro_ads", { price: 150, allegroSponsored: 0.25, metaAds: null, googleAdvertisers: null });
  assert.equal(Math.round(mid.cpc * 100) / 100, TYPICAL.allegro_ads.cpc);
  assert.equal(Math.round(mid.cr * 10000) / 10000, TYPICAL.allegro_ads.cr);
});

test("target ACOS and stock: a profit target tighter than break-even, and a stock limit, are both reported", () => {
  const f = forecastAds(budget, { ...econ, targetAcos: 0.15, stockMonthly: 20 }, typical);
  assert.deepEqual(f.target, { acos: 0.15, roas: 6.67, cpa: 30 });
  assert.ok(f.notes.some((n) => n.includes("you can ship 20")));
  assert.ok(f.notes.some((n) => n.includes("above your 15% target")));
});
