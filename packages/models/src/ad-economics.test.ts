import { test } from "node:test";
import assert from "node:assert/strict";
import { adviseBudget, clicksAt, maxSpendAt, channelAssumptions, forecastAds, TYPICAL, type ChannelForecast, type ProductEconomics } from "./ad-economics";
import type { BudgetPlan } from "./media-plan";

const budget: BudgetPlan = { monthly: 3000, reserve: 0, notes: [], breakEvenCpa: null, lines: [
  { channel: "google_search", role: "core", share: 50, monthly: 1500, daily: 50 },
  { channel: "allegro_ads", role: "core", share: 50, monthly: 1500, daily: 50 },
] };
const econ: ProductEconomics = { products: 20, price: 200, margin: 0.4, organicMonthly: 10000, goalMonthly: null };
const typical = channelAssumptions([]);
/** The same rates with an unlimited market: every złoty buys clicks at the CPC, so the arithmetic can be checked by hand. */
const flat = Object.fromEntries(Object.entries(typical).map(([k, a]) => [k, { ...a, depth: 1e12 }])) as typeof typical;

test("one line: clicks = spend ÷ CPC, orders = clicks × CR, ROAS, ACOS and profit follow", () => {
  const f = forecastAds(budget, econ, flat);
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
  const f = forecastAds(budget, econ, flat);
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

test("a click price above break-even is not funded at break-even, and is a loss only when you choose growth", () => {
  // Break-even CPC on Google = 40 × 2% × 20% = 0.16; its ACOS = 1.00 ÷ (2% × 40) = 125%.
  const be = forecastAds(budget, { ...econ, price: 40, margin: 0.2 }, typical);
  const g = be.lines.find((l) => l.channel === "google_search")!;
  assert.equal(g.verdict, "cut");
  assert.equal(g.spend, 0);
  assert.equal(g.profit, 0);
  assert.equal(g.acos, 1.25);
  assert.ok(be.notes.some((n) => n.includes("Google Search is not funded")));
  // Growth accepts ACOS up to 125% of margin: a channel at 22% ACOS with a 20% margin is funded and loses money.
  const growth = forecastAds({ ...budget, lines: [budget.lines[1]!] }, { ...econ, price: 114, margin: 0.2, targetAcos: 0.25 }, typical);
  const a = growth.lines[0]!; // 0.50 ÷ (2% × 114) = 21.9%
  assert.equal(a.verdict, "loss");
  assert.ok(a.profit < 0);
  assert.ok(growth.notes.some((n) => n.includes("growth")));
});

test("sales goal: spend needed at the blended CPC and conversion rate", () => {
  const f = forecastAds({ ...budget, lines: [budget.lines[0]!] }, { ...econ, goalMonthly: 20000 }, flat);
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

test("target ACOS and stock: a strict target cuts platforms, and stock caps the orders", () => {
  const f = forecastAds(budget, { ...econ, targetAcos: 0.15, stockMonthly: 20 }, flat);
  assert.deepEqual(f.target, { acos: 0.15, roas: 6.67, cpa: 30 });
  // Google 25% and Allegro 12.5% ACOS: only Allegro meets 15%.
  assert.equal(f.lines.find((l) => l.channel === "google_search")!.verdict, "cut");
  assert.equal(f.total.orders, 20);                  // stock, not the 30 Allegro would sell
  assert.equal(f.total.spend, 500);                  // 20 orders ÷ 2% = 1000 clicks × 0.50
  assert.equal(f.total.held, 2500);
  assert.ok(f.notes.some((n) => n.includes("ship 20 units")));
});

// ---------- Scenarios: change one answer at a time and check the result moves the right way ----------

const split3: BudgetPlan = { monthly: 3000, reserve: 300, notes: [], breakEvenCpa: null, lines: [
  { channel: "google_search", role: "core", share: 40, monthly: 1080, daily: 36 },
  { channel: "allegro_ads", role: "core", share: 40, monthly: 1080, daily: 36 },
  { channel: "meta", role: "test", share: 20, monthly: 540, daily: 18 },
] };
const fans: ProductEconomics = { products: 50, price: 279, margin: 0.35, organicMonthly: 10000, goalMonthly: null, targetAcos: 0.35 };
const run = (e: Partial<ProductEconomics> = {}, b: BudgetPlan = split3) => forecastAds(b, { ...fans, ...e }, flat);
/** With each platform's real market depth: the next click gets dearer as spend grows. */
const runDeep = (e: Partial<ProductEconomics> = {}, b: BudgetPlan = split3) => forecastAds(b, { ...fans, ...e }, typical);
const scaled = (k: number): BudgetPlan => ({ ...split3, monthly: split3.monthly * k, reserve: split3.reserve * k, lines: split3.lines.map((l) => ({ ...l, monthly: l.monthly * k })) });

test("scenario, worked by hand (unlimited market): ceiling fans at 279 PLN, 35% margin, 3000 PLN split three ways", () => {
  const f = run();
  // ACOS from rates: Google 1.00 ÷ (2% × 279) = 17.9%; Allegro 0.50 ÷ (2% × 279) = 9.0%; Meta 0.70 ÷ (1% × 279) = 25.1%. All ≤ 35%.
  const [g, a, m] = f.lines as [ChannelForecast, ChannelForecast, ChannelForecast];
  assert.deepEqual([g.acos, a.acos, m.acos], [0.179, 0.09, 0.251]);
  // The 300 reserve goes to Allegro (best ACOS): 1380 spend → 2760 clicks → 55.2 orders → 15,401 PLN.
  assert.equal(a.spend, 1380); assert.equal(a.clicks, 2760); assert.equal(a.orders, 55.2); assert.equal(a.sales, 15401);
  assert.equal(g.spend, 1080); assert.equal(g.orders, 21.6); assert.equal(g.sales, 6026);
  assert.equal(m.spend, 540); assert.equal(m.orders, 7.7); assert.equal(m.sales, 2152); // 771.4 clicks × 1% × 279, unrounded
  assert.equal(f.total.spend, 3000);
  assert.equal(f.total.held, 0);
  assert.equal(f.total.sales, 6026 + 15401 + 2152);
  assert.equal(f.total.profit, Math.round(23579 * 0.35 - 3000));            // 5253
  assert.equal(f.total.businessProfit, Math.round((23579 + 10000) * 0.35 - 3000));
  assert.equal(f.total.tacos, Math.round((3000 / 33579) * 1000) / 1000);
});

test("scenario: more money earns more, but each extra złoty less: ROAS falls from the first złoty", () => {
  const a = runDeep(), b = runDeep({}, scaled(2)), c = runDeep({}, scaled(1.05));
  assert.equal(b.total.spend, a.total.spend * 2);
  assert.ok(b.total.profit > a.total.profit, "still more profit");
  assert.ok(b.total.sales < 2 * a.total.sales, "but less than double the sales");
  assert.ok(b.total.roas! < a.total.roas!, "so ROAS falls");
  // Even 5% more money, still under every depth, buys a little less per złoty.
  assert.ok(c.total.sales < 1.05 * a.total.sales && c.total.sales > a.total.sales);
  // Allegro by hand: depth 1,500, 0.50 per click, 2,760 PLN:
  // 1,500 ÷ (0.15 × 0.5) × ln(1.15) = 2,795 clicks up to the depth, + 1,500 ÷ (1.15 × 0.5) × ln(2,760 ÷ 1,500) = 1,591 above: 4,386.
  assert.ok(Math.abs(b.lines.find((l) => l.channel === "allegro_ads")!.clicks - 4386) <= 3);
});

test("click curve: ROAS strictly falls at a quarter, half, the depth and twice the depth", () => {
  const d = 2000, c = 1;
  const roas = [0.25, 0.5, 1, 2].map((k) => clicksAt(k * d, c, d) / (k * d));
  for (let i = 1; i < roas.length; i++) assert.ok(roas[i]! < roas[i - 1]!, `${roas}`);
  // The next sale at the most-worth-spending point costs exactly the limit: ACOS 20%, target 23% → r = 1.15 → spend = depth.
  assert.ok(Math.abs(maxSpendAt(d, 0.23, 0.2) - d) < 1e-6);
  assert.equal(maxSpendAt(d, 0.19, 0.2), 0);
});

test("scenario: a higher price raises profit; a higher margin raises profit; costs that leave less margin lower it", () => {
  assert.ok(run({ price: 400 }).total.profit > run().total.profit);
  assert.ok(run({ margin: 0.5, targetAcos: 0.5 }).total.profit > run().total.profit);
  assert.ok(run({ margin: 0.25, targetAcos: 0.25 }).total.profit < run().total.profit);
});

test("scenario: the aim decides what gets funded: profit spends least, growth most", () => {
  const profit = run({ targetAcos: 0.35 * 0.7 }), even = run({ targetAcos: 0.35 }), growth = run({ targetAcos: 0.35 * 1.25 });
  assert.ok(profit.total.spend <= even.total.spend && even.total.spend <= growth.total.spend);
  // Profit aim (24.5%): Meta at 25.1% is cut. Its 540 PLN moves to the platforms that pay, in proportion to how much each can
  // take: room = min(doubling, depth × target ÷ ACOS − spend). Allegro (ACOS 9%, 1,380 with the reserve, depth 1,500):
  // min(1,380, 4,083 − 1,380) = 1,380. Google (17.9%, 1,080, depth 2,500): min(1,080, 3,422 − 1,080) = 1,080.
  // 540 of the 2,460 room → Allegro ≈ 303, Google ≈ 237; nothing held back.
  assert.equal(profit.lines.find((l) => l.channel === "meta")!.verdict, "cut");
  const mv = (ch: string) => profit.lines.find((l) => l.channel === ch)!.moved;
  assert.ok(Math.abs(mv("allegro_ads") - 303) <= 4, String(mv("allegro_ads")));
  assert.ok(Math.abs(mv("google_search") - 237) <= 4, String(mv("google_search")));
  assert.ok(profit.total.held <= 2, String(profit.total.held));
  assert.ok(profit.total.spend >= 2998);
  assert.notEqual(profit.total.profit, even.total.profit);
});

test("scenario: stock caps orders and spend; a generous stock changes nothing", () => {
  const capped = run({ stockMonthly: 30 });
  assert.equal(capped.total.orders, 30);
  assert.ok(capped.total.spend < 3000);
  assert.ok(capped.total.profit < run().total.profit);
  assert.deepEqual(run({ stockMonthly: 10000 }).total, run().total);
});

test("scenario: sales without ads change TACOS and the whole-month profit, never the ad profit", () => {
  const a = run({ organicMonthly: 0 }), b = run({ organicMonthly: 50000 });
  assert.equal(a.total.profit, b.total.profit);
  assert.ok(b.total.tacos! < a.total.tacos!);
  assert.equal(b.total.businessProfit - a.total.businessProfit, Math.round(50000 * 0.35));
  assert.equal(a.total.tacos, a.total.acos); // with no other sales TACOS equals ACOS
});

test("scenario: products change how many can be tested, not the profit", () => {
  const few = run({ products: 10 }), many = run({ products: 2000 });
  assert.equal(few.total.profit, many.total.profit);
  assert.equal(few.catalog.productsCovered, 10);
  assert.ok(many.catalog.productsCovered < 2000);
});

test("scenario: typed CPC and conversion rate replace the estimates and move the result", () => {
  const dear = forecastAds(split3, fans, channelAssumptions([], { allegro_ads: { cpc: 2 } }));
  const better = forecastAds(split3, fans, channelAssumptions([], { allegro_ads: { cr: 0.05 } }));
  assert.ok(dear.total.profit < run().total.profit);
  assert.ok(better.total.profit > run().total.profit);
  // Allegro at 2.00 per click: ACOS 2 ÷ (2% × 279) = 35.8% > 35% → cut; the reserve moves to Google instead (1,380), and
  // Allegro's 1,080 is shared by Google (room min(1,380, 2,500 × 0.35 ÷ 0.179 − 1,380) = 1,380) and Meta
  // (min(540, 3,000 × 0.35 ÷ 0.251 − 540) = 540): 1,080 of the 1,920 room → Google ≈ 776, Meta ≈ 304.
  assert.equal(dear.lines.find((l) => l.channel === "allegro_ads")!.verdict, "cut");
  const g = dear.lines.find((l) => l.channel === "google_search")!;
  assert.equal(g.planned, 1380);
  assert.ok(Math.abs(g.moved - 776) <= 4, String(g.moved));
  assert.equal(g.spend, g.planned + g.moved);
});

test("scenario: when nothing meets the target, nothing is spent and the whole budget is held back", () => {
  const f = run({ price: 30, margin: 0.2, targetAcos: 0.2 });
  assert.equal(f.total.spend, 0);
  assert.equal(f.total.held, 3000);
  assert.equal(f.total.profit, 0);
  assert.ok(f.notes[0]!.startsWith("No platform reaches"));
});

test("price you type drives the niche estimate: dearer orders convert less per click", () => {
  const cheap = channelAssumptions([], {}, { price: 100, allegroSponsored: 0.25, metaAds: null, googleAdvertisers: null });
  const dear = channelAssumptions([], {}, { price: 400, allegroSponsored: 0.25, metaAds: null, googleAdvertisers: null });
  assert.ok(dear.allegro_ads.cr < cheap.allegro_ads.cr);
  assert.ok(dear.allegro_ads.cpc > cheap.allegro_ads.cpc);
});

// ---------- Rules that must hold for any answers ----------

test("invariants over 500 random scenarios", () => {
  let seed = 7;
  const rnd = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648);
  const chans = ["google_search", "google_shopping", "meta", "allegro_ads", "tiktok", "youtube"] as const;
  for (let i = 0; i < 500; i++) {
    const n = 1 + Math.floor(rnd() * 4);
    const lines = chans.slice(0, n).map((c) => ({ channel: c, role: "core" as const, share: 0, monthly: Math.round(100 + rnd() * 3000), daily: 0 }));
    const reserve = rnd() < 0.5 ? Math.round(rnd() * 500) : 0;
    const b: BudgetPlan = { monthly: 0, reserve, notes: [], breakEvenCpa: null, lines };
    const margin = 0.05 + rnd() * 0.6;
    const e: ProductEconomics = { products: 1 + Math.floor(rnd() * 3000), price: 10 + rnd() * 2000, margin, organicMonthly: Math.round(rnd() * 80000), goalMonthly: rnd() < 0.3 ? 1000 + rnd() * 50000 : null, targetAcos: margin * [0.7, 1, 1.25][Math.floor(rnd() * 3)]!, stockMonthly: rnd() < 0.3 ? 1 + Math.floor(rnd() * 100) : null };
    const typed = Object.fromEntries(chans.map((c) => [c, rnd() < 0.3 ? { cpc: 0.1 + rnd() * 4, cr: 0.002 + rnd() * 0.08 } : {}]));
    const f = forecastAds(b, e, channelAssumptions([], typed));
    const budgetTotal = lines.reduce((s, l) => s + l.monthly, 0) + reserve;
    const ctx = JSON.stringify({ i, e, lines, reserve });
    assert.ok(Math.abs(f.total.spend + f.total.held - budgetTotal) <= lines.length + 1, `spend + held = budget ${ctx}`);
    assert.ok(Math.abs(f.total.profit - (f.total.sales * e.margin - f.total.spend)) <= 1, `profit = sales × margin − spend ${ctx}`);
    assert.ok(Math.abs(f.total.businessProfit - f.total.profit - e.organicMonthly * e.margin) <= 1, `whole month = ad profit + organic × margin ${ctx}`);
    if (e.stockMonthly) assert.ok(f.total.orders <= e.stockMonthly + 0.15, `orders ≤ stock ${ctx}`);
    for (const l of f.lines) {
      if (l.spend > 0) assert.ok(l.acos! <= e.targetAcos! + 0.001, `funded only within target ${ctx}`);
      if (l.verdict === "cut") assert.equal(l.spend, 0);
      if (l.roas && l.acos && l.acos >= 0.05 && l.roas >= 0.5) assert.ok(Math.abs(l.roas * l.acos - 1) < 0.02, `ROAS × ACOS = 1 ${ctx}`);
      assert.ok(l.spend <= l.planned + l.moved + 1, `spend ≤ planned + moved ${ctx}`);
      assert.ok(l.moved <= l.planned + 1, `moved money never more than doubles a platform ${ctx}`);
      if (l.moved > 0) {
        const a = channelAssumptions([], typed)[l.channel];
        assert.ok((a.cpc / (a.cr * e.price)) * Math.max(1, l.spend / a.depth) <= e.targetAcos! + 0.01, `the last moved złoty still buys sales within the limit ${ctx}`);
      }
      if (l.spend > 0) { const a = channelAssumptions([], typed)[l.channel]; assert.ok((a.cpc / (a.cr * e.price)) * Math.max(1, l.spend / a.depth) <= e.targetAcos! + 0.01, `no platform spends past the point where a sale costs more than the limit ${ctx}`); }
    }
    // Moved money only comes from platforms that could not use theirs (cut, or past the point where a sale costs the limit).
    const unused = f.lines.reduce((t, l) => t + Math.max(0, l.planned - (l.spend - l.moved)), 0);
    assert.ok(f.lines.reduce((t, l) => t + l.moved, 0) <= unused + f.lines.length, `moves only money other platforms can't use ${ctx}`);
    if (f.total.acos !== null && f.total.tacos !== null) assert.ok(f.total.tacos <= f.total.acos + 1e-9, `TACOS ≤ ACOS ${ctx}`);
    if (f.total.spend > 0 && f.total.acos! <= e.margin) assert.ok(f.total.profit >= -1, `ACOS under margin never loses ${ctx}`);
    assert.ok(f.catalog.productsCovered <= e.products);
  }
});

/* ---- Margin where the buyer pays, and modelled vs platform ROAS ---- */
test("margin per platform: Allegro judged on the Allegro margin, Google on the website margin", () => {
  // Price 200: website keeps 40%, Allegro (its fee taken) 30%. Google 1.00/2% → ACOS 25%; Allegro 0.50/2% → ACOS 12.5%.
  const e: ProductEconomics = { ...econ, margin: 0.4, marginBy: { google_search: 0.4, allegro_ads: 0.3 } };
  const f = forecastAds(budget, e, flat);
  const g = f.lines.find((l) => l.channel === "google_search")!, a = f.lines.find((l) => l.channel === "allegro_ads")!;
  assert.equal(g.margin, 0.4); assert.equal(a.margin, 0.3);
  assert.equal(g.profit, 6000 * 0.4 - 1500);
  assert.equal(a.profit, 12000 * 0.3 - 1500);
  assert.equal(a.breakEvenCpc, 1.2);      // 200 × 2% × 30%
  assert.equal(f.total.profit, g.profit + a.profit);
  // Break-even is what you keep averaged over where the sales are made: (6000×40% + 12000×30%) / 18000 = 33.3%.
  assert.equal(f.breakEven.acos, 0.333);
  assert.equal(f.breakEven.roas, 3);
  // …so the plan is exactly at break-even when profit is zero: sales × break-even ACOS − spend = profit.
  assert.ok(Math.abs(f.total.sales * (6000 * 0.4 + 12000 * 0.3) / 18000 - f.total.spend - f.total.profit) < 1);
});

test("margin per platform: a 24% target on the website is 18% on Allegro with the same aim (24% × 30/40)", () => {
  const e: ProductEconomics = { ...econ, margin: 0.4, targetAcos: 0.24, marginBy: { google_search: 0.4, allegro_ads: 0.3 } };
  const f = forecastAds(budget, e, typical);
  assert.equal(f.lines.find((l) => l.channel === "allegro_ads")!.targetAcos, 0.18);
  // Google's 25% ACOS is above 24%: cut. Allegro's 12.5% is inside 18%: funded.
  assert.equal(f.lines.find((l) => l.channel === "google_search")!.verdict, "cut");
  assert.notEqual(f.lines.find((l) => l.channel === "allegro_ads")!.verdict, "cut");
});

test("a typed target per platform wins (the website's break-even learning line)", () => {
  const e: ProductEconomics = { ...econ, margin: 0.4, targetAcos: 0.2, targetAcosBy: { google_search: 0.4 } };
  const f = forecastAds(budget, e, typical);
  assert.notEqual(f.lines.find((l) => l.channel === "google_search")!.verdict, "cut");
});

test("incremental: modelled sales are the platform's × the share ads really cause; platform ROAS shown next to it", () => {
  const e: ProductEconomics = { ...econ, incremental: { google_search: 0.9 } };
  const g = forecastAds(budget, e, flat).lines.find((l) => l.channel === "google_search")!;
  assert.equal(g.orders, 27);              // 1500 clicks × 2% × 0.9
  assert.equal(g.roas, 3.6);               // 5400 ÷ 1500
  assert.equal(g.platformRoas, 4);         // what Google Ads will report
  const plain = forecastAds(budget, econ, flat).lines.find((l) => l.channel === "google_search")!;
  assert.equal(plain.platformRoas, plain.roas); // no factor: the same
});

test("budget advice: minimum covers the paying platforms' learning minimums, max where extra money stops paying", () => {
  // Typical: Google 1.00/2% (ACOS 25%), Allegro 0.50/2% (12.5%). Target 30%: both pay. Meta, assumed dearer, is checked too.
  const e: ProductEconomics = { ...econ, products: 20, price: 200, margin: 0.4, targetAcos: 0.3 };
  const a = { ...typical, google_search: { ...typical.google_search, depth: 2000 }, allegro_ads: { ...typical.allegro_ads, depth: 1000 } };
  const mins = { google_search: 15, google_shopping: 15, meta: 20, allegro_ads: 10, tiktok: 80, youtube: 30 };
  const adv = adviseBudget(e, a, ["google_search", "allegro_ads"], "launch", mins);
  assert.deepEqual(adv.paying, ["google_search", "allegro_ads"]);
  assert.equal(adv.minimum, 900);           // (450 + 300) ÷ 0.9 = 833, rounded up to 900
  assert.ok(adv.minimum <= adv.recommended && adv.recommended <= adv.maxUseful);
  // maxUseful: Google r = 0.30 ÷ 0.25 = 1.2 > 1.15 → 2000 × 1.2 ÷ 1.15 = 2,087; Allegro r = 2.4 → 1000 × 2.4 ÷ 1.15 = 2,087.
  // 4,174 → 4,200 (the reserve is spent too, so no gross-up). The suggestion is the top: the most that still pays.
  assert.equal(adv.maxUseful, 4200);
  assert.equal(adv.recommended, 4200);
});

test("budget advice: nothing pays, nothing suggested", () => {
  const adv = adviseBudget({ ...econ, margin: 0.05, targetAcos: 0.05 }, typical, ["google_search", "allegro_ads"], "scale", { google_search: 15, google_shopping: 15, meta: 20, allegro_ads: 10, tiktok: 80, youtube: 30 });
  assert.deepEqual(adv, { paying: [], minimum: 0, maxUseful: 0, recommended: 0, catalogBudget: 0 });
});

test("capped test: a platform just past its limit spends its cap, never more, and takes no moved money", () => {
  // Target 20%: Google (ACOS 25%) is cut, Allegro (12.5%) funded. A 450 PLN test on Google.
  const e: ProductEconomics = { ...econ, targetAcos: 0.2, tests: { google_search: 450 } };
  const f = forecastAds(budget, e, flat);
  const g = f.lines.find((l) => l.channel === "google_search")!;
  assert.equal(g.verdict, "test");
  assert.equal(g.spend, 450);
  assert.equal(g.moved, 0);
  assert.equal(g.clicks, 450);            // 450 ÷ 1.00
  // The other 1,050 of Google's 1,500 may move to Allegro, never the 450 the test spends.
  const a = f.lines.find((l) => l.channel === "allegro_ads")!;
  assert.ok(a.moved <= 1050);
  assert.ok(f.total.spend <= 3000);
  assert.ok(f.notes.some((n) => n.includes("capped test")));
});

test("remarketing: website visitors shown ads again, paid only from unspent money", () => {
  // Nothing held back: the audience is ready, but there is no money for it.
  const full = forecastAds(budget, econ, flat);
  assert.equal(full.remarketing!.visitors, 1500);
  assert.equal(full.remarketing!.ready, true);
  assert.equal(full.remarketing!.spend, 0);
  // Allegro is cut (50 per click) and Google search is limited by its market depth, so money is left unspent:
  // remarketing takes max(300, 15% of the website spend), within what is unspent.
  const dear = { ...flat, allegro_ads: { ...flat.allegro_ads, cpc: 50 }, google_search: { ...flat.google_search, depth: 1000 } };
  const f = forecastAds(budget, econ, dear), r = f.remarketing!;
  const gs = f.lines.find((l) => l.channel === "google_search")!;
  assert.ok(f.total.held >= 300);
  assert.equal(r.spend, Math.round(Math.min(Math.max(300, gs.spend * 0.15), f.total.held) / 10) * 10);
  const rCpc = (gs.spend / gs.clicks) * 0.8;
  assert.equal(r.clicks, Math.round(r.spend / rCpc));
  assert.equal(r.orders, Math.round(Math.min(r.clicks * Math.min(0.1, (gs.orders / gs.clicks) * 3), r.visitors * 0.04) * 10) / 10); // 2% × 3
  assert.equal(r.sales, Math.round(r.orders * 200));
  // Too few visitors: it waits.
  const small: BudgetPlan = { ...budget, lines: [{ channel: "google_search", role: "core", share: 100, monthly: 500, daily: 17 }] };
  assert.equal(forecastAds(small, econ, flat).remarketing!.ready, false);
});
