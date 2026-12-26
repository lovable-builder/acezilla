import { test } from "node:test";
import assert from "node:assert/strict";
import { channelAssumptions, forecastAds, type ProductEconomics } from "./ad-economics";
import type { BudgetPlan } from "./media-plan";
import { poisson, qtile, rng, simulateAds } from "./monte-carlo";

const budget: BudgetPlan = { monthly: 3000, reserve: 0, notes: [], breakEvenCpa: null, lines: [
  { channel: "google_search", role: "core", share: 50, monthly: 1500, daily: 50 },
  { channel: "allegro_ads", role: "core", share: 50, monthly: 1500, daily: 50 },
] };
const econ: ProductEconomics = { products: 20, price: 200, margin: 0.4, organicMonthly: 10000, goalMonthly: null };
const typical = channelAssumptions([]);
const flat = Object.fromEntries(Object.entries(typical).map(([k, a]) => [k, { ...a, depth: 1e12 }])) as typeof typical;

test("seeded: the same inputs give the same answer", () => {
  const f = forecastAds(budget, econ, flat);
  assert.deepEqual(simulateAds(f, econ, flat, { runs: 500 }), simulateAds(f, econ, flat, { runs: 500 }));
});

test("the middle outcome sits near the plan's single-point forecast, with a spread around it", () => {
  const f = forecastAds(budget, econ, flat);
  const mc = simulateAds(f, econ, flat, { runs: 4000 });
  assert.equal(mc.spend, f.total.spend);
  assert.ok(Math.abs(mc.sales.p50 / f.total.sales - 1) < 0.12, `median ${mc.sales.p50} vs plan ${f.total.sales}`);
  assert.ok(mc.sales.p10 < mc.sales.p50 && mc.sales.p50 < mc.sales.p90);
  assert.ok(mc.profit.p10 < mc.profit.p90);
  assert.ok(mc.pProfit > 0 && mc.pProfit <= 1);
  assert.equal(mc.histogram.reduce((t, b) => t + b.count, 0), 4000);
  // Platform ROAS is never below the modelled one (platforms also count sales that would have come anyway).
  assert.ok(mc.platformRoas.p50 >= mc.roas.p50);
});

test("numbers from your own ads give a narrower spread than typical starting numbers", () => {
  const f = forecastAds(budget, econ, flat);
  const sure = Object.fromEntries(Object.entries(flat).map(([k, a]) => [k, { ...a, source: "your ads" as const }])) as typeof flat;
  const fs = { ...f, lines: f.lines.map((l) => ({ ...l, source: "your ads" as const })) };
  const wide = simulateAds(f, econ, flat, { runs: 3000 }), narrow = simulateAds(fs, econ, sure, { runs: 3000 });
  assert.ok(narrow.profit.p90 - narrow.profit.p10 < wide.profit.p90 - wide.profit.p10);
});

test("stock caps the orders in every run", () => {
  const f = forecastAds(budget, econ, flat);
  const mc = simulateAds(f, { ...econ, stockMonthly: 20 }, flat, { runs: 1000 });
  assert.ok(mc.orders.p90 <= 20 + 1e-9);
});

test("drivers name the uncertain numbers that move profit most, shares add to at most 1", () => {
  const f = forecastAds(budget, econ, flat);
  const mc = simulateAds(f, econ, flat, { runs: 2000 });
  assert.ok(mc.drivers.length > 0);
  assert.ok(mc.drivers.reduce((t, d) => t + d.share, 0) <= 1.0001);
  assert.ok(mc.drivers.some((d) => d.what === "cr"), "conversion rate is the widest guess, so it should matter");
});

test("poisson mean is about lambda, small and large", () => {
  const r = rng(7);
  for (const lam of [0.5, 3, 25, 200]) {
    let s = 0; for (let i = 0; i < 4000; i++) s += poisson(r, lam);
    assert.ok(Math.abs(s / 4000 - lam) < Math.max(0.1, lam * 0.05), `lambda ${lam}: ${s / 4000}`);
  }
  assert.equal(qtile([1, 2, 3, 4, 5], 0.5), 3);
});

test("no spend: everything is zero", () => {
  const f = forecastAds({ ...budget, lines: [] }, econ, flat);
  const mc = simulateAds(f, econ, flat, { runs: 200 });
  assert.equal(mc.sales.p50, 0); assert.equal(mc.pProfit, 0); assert.equal(mc.lines.length, 0);
});
