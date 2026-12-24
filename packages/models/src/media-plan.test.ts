import { test } from "node:test";
import assert from "node:assert/strict";
import { allocateMediaBudget, parseChannelPick, parseMediaPlan, renderMediaMarkdown, scoreChannels, MIN_DAILY, type PlanSignals } from "./media-plan";

const base: PlanSignals = {
  subject: "Ceiling fans", keywords: ["wentylator sufitowy"],
  demand: { recent: 45, growthPct: 30, peakMonth: 6, seasonality: 0.5, autocomplete: 25, youtube: { recent: 300, before: 200 }, trendScore: 62 },
  allegro: { topPieces: 900, sponsoredShare: 0.35, medianPrice: 450, offers: 1200 }, aliexpress: null, amazon: null,
  meta: { activeAds: 120, longRunning: 4 }, googleAdvertisers: 8, tiktokViews: 2_000_000,
  own: [], money: { aov: 450, breakEvenRoas: 4, targetRoas: 5, maxCpa: 110, currency: "PLN" }, hasShop: true, sellsOnAllegro: true,
};

test("ranking: strong search demand and proven Allegro sales put Google and Allegro on top, TikTok low for a 450 PLN product", () => {
  const s = scoreChannels(base);
  assert.ok(["google_search", "allegro_ads", "google_shopping"].includes(s[0]!.channel), s[0]!.channel);
  const tt = s.find((c) => c.channel === "tiktok")!;
  assert.ok(tt.score < 60);
  assert.ok(s.every((c) => c.reasons.length >= 0 && c.score >= 0 && c.score <= 100));
});

test("ranking: no shop and not on Allegro rules out Shopping and Allegro Ads", () => {
  const s = scoreChannels({ ...base, hasShop: false, sellsOnAllegro: false });
  assert.equal(s.find((c) => c.channel === "google_shopping")!.role, "later");
  assert.equal(s.find((c) => c.channel === "allegro_ads")!.role, "later");
});

test("ranking: own spend with no revenue pushes a channel down", () => {
  const a = scoreChannels(base).find((c) => c.channel === "meta")!.score;
  const b = scoreChannels({ ...base, own: [{ platform: "meta", spend: 2000, revenue: 0, conversions: 0 }] }).find((c) => c.channel === "meta")!.score;
  assert.ok(b < a);
});

test("budget: adds up, respects minimums, holds a launch reserve and computes break-even CPA", () => {
  const scores = scoreChannels(base);
  const b = allocateMediaBudget(scores, 6000, "launch", base.money);
  assert.equal(b.reserve, 600);
  const total = b.lines.reduce((s, l) => s + l.monthly, 0) + b.reserve;
  assert.ok(Math.abs(total - 6000) <= b.lines.length, String(total));
  for (const l of b.lines) assert.ok(l.daily >= MIN_DAILY[l.channel] - 1, `${l.channel} ${l.daily}`);
  assert.equal(b.breakEvenCpa, 113);
});

test("budget: a small budget drops the weakest channels instead of spreading too thin", () => {
  const b = allocateMediaBudget(scoreChannels(base), 1200, "scale", base.money);
  assert.ok(b.lines.length <= 2, String(b.lines.length));
  assert.ok(b.notes.some((n) => n.includes("left out")));
});

test("plan parser forces budgets to the computed split and drops unfunded channels", () => {
  const budget = allocateMediaBudget(scoreChannels(base), 6000, "scale", base.money);
  const funded = budget.lines[0]!;
  const raw = { summary: "s", campaigns: [
    { channel: funded.channel, name: "A", dailyBudget: 300 }, { channel: funded.channel, name: "B", dailyBudget: 100 },
    { channel: "youtube", name: "C", dailyBudget: 50 }, { channel: "nope", name: "D" },
  ], phases: [], measurement: [], risks: [] };
  const p = parseMediaPlan(raw, { ...budget, lines: [funded] })!;
  assert.deepEqual(p.campaigns.map((c) => c.name), ["A", "B"]);
  assert.ok(Math.abs(p.campaigns[0]!.dailyBudget + p.campaigns[1]!.dailyBudget - funded.daily) <= 1);
  assert.equal(parseMediaPlan({ campaigns: [] }), null);
});

test("markdown has the ranking, the budget table and the campaigns", () => {
  const scores = scoreChannels(base); const budget = allocateMediaBudget(scores, 6000, "launch", base.money);
  const plan = parseMediaPlan({ summary: "Go", campaigns: [{ channel: budget.lines[0]!.channel, name: "Brand | x", dailyBudget: 10, targeting: ["[wentylator sufitowy]"] }], phases: [{ name: "Learn", when: "weeks 1-2", actions: ["a"] }], measurement: ["m"], risks: [] }, budget)!;
  const md = renderMediaMarkdown(base, scores, budget, plan, "2026-12-24T00:00:00Z");
  assert.ok(md.includes("## Platform ranking")); assert.ok(md.includes("6000 PLN / month")); assert.ok(md.includes("Brand | x")); assert.ok(md.includes("Reserve for the winner"));
});

test("budget: when every platform is only a test (no core), the whole budget is still planned", () => {
  const tests = (["google_shopping", "allegro_ads", "meta"] as const).map((channel, i) => ({ channel, score: [53, 50, 40][i]!, role: "test" as const, reasons: [] }));
  const later = (["google_search", "youtube", "tiktok"] as const).map((channel) => ({ channel, score: 20, role: "later" as const, reasons: [] }));
  for (const monthly of [400, 2000, 3000, 9000]) {
    for (const phase of ["launch", "scale"] as const) {
      const b = allocateMediaBudget([...tests, ...later], monthly, phase, base.money);
      const total = b.lines.reduce((s, l) => s + l.monthly, 0) + b.reserve;
      assert.ok(Math.abs(total - monthly) <= b.lines.length, `${monthly} ${phase}: planned ${total}`);
      assert.ok(b.lines.every((l) => l.role !== "later"));
    }
  }
  // 2,000 PLN at launch: 200 reserve, 1,800 covers all three minimums (Shopping 450 + Allegro 300 + Meta 600 = 1,350).
  const b = allocateMediaBudget([...tests, ...later], 2000, "launch", base.money);
  assert.deepEqual(b.lines.map((l) => l.channel).sort(), ["allegro_ads", "google_shopping", "meta"]);
});

test("budget: whatever the scores, lines plus reserve always add up to the budget", () => {
  const chans = ["google_search", "google_shopping", "meta", "allegro_ads", "tiktok", "youtube"] as const;
  let seed = 7; const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  for (let i = 0; i < 300; i++) {
    const scores = chans.map((channel) => { const score = Math.round(rnd() * 100); return { channel, score, role: (score >= 60 ? "core" : score >= 40 ? "test" : "later") as "core" | "test" | "later", reasons: [] }; }).sort((a, b) => b.score - a.score);
    const monthly = 300 + Math.round(rnd() * 20000);
    const b = allocateMediaBudget(scores, monthly, rnd() < 0.5 ? "launch" : "scale", base.money);
    const total = b.lines.reduce((s, l) => s + l.monthly, 0) + b.reserve;
    assert.ok(Math.abs(total - monthly) <= b.lines.length, `case ${i}: ${monthly} planned ${total} ${JSON.stringify(scores.map((s) => s.score))}`);
  }
});

/* ---- Website funding (media-buyer audit) ---- */
const fans = () => [
  { channel: "allegro_ads" as const, score: 82, role: "core" as const, reasons: [] },
  { channel: "meta" as const, score: 55, role: "test" as const, reasons: [] },
  { channel: "google_search" as const, score: 52, role: "test" as const, reasons: [] },
  { channel: "google_shopping" as const, score: 45, role: "test" as const, reasons: [] },
  { channel: "tiktok" as const, score: 30, role: "later" as const, reasons: [] },
  { channel: "youtube" as const, score: 25, role: "later" as const, reasons: [] },
];

test("website: with your own shop a Google platform is funded from 1,000 PLN, at least 25% of the pool", () => {
  for (const monthly of [1000, 2000, 3000, 6000, 15000]) {
    for (const phase of ["launch", "scale"] as const) {
      const b = allocateMediaBudget(fans(), monthly, phase, base.money, { website: true });
      const pool = monthly - b.reserve;
      const web = b.lines.find((l) => l.channel === "google_search" || l.channel === "google_shopping");
      assert.ok(web, `${monthly} ${phase}: no website line`);
      assert.equal(b.website, web!.channel);
      assert.ok(web!.monthly >= Math.round(pool * 0.25) - 1, `${monthly} ${phase}: website ${web!.monthly} of ${pool}`);
      const total = b.lines.reduce((s, l) => s + l.monthly, 0) + b.reserve;
      assert.equal(total, monthly, `${monthly} ${phase}: planned ${total}`);
    }
  }
});

test("website: the learning line goes to the best Google platform that pays, never to one that doesn't", () => {
  const b = allocateMediaBudget(fans(), 3000, "launch", base.money, { website: true, pays: (ch) => ch !== "google_search" });
  assert.equal(b.website, "google_shopping");
  assert.ok(!b.lines.some((l) => l.channel === "google_search"));
  assert.ok(b.dropped!.some((d) => d.channel === "google_search" && d.reason === "uneconomic"));
});

test("split: a platform that does not pay is left out first and never pushes out one that does", () => {
  // Meta does not pay: Allegro (paying) must stay, Meta is dropped as uneconomic, not for the budget.
  const b = allocateMediaBudget(fans(), 2000, "launch", base.money, { website: true, pays: (ch) => ch !== "meta" });
  assert.ok(b.lines.some((l) => l.channel === "allegro_ads"));
  assert.ok(!b.lines.some((l) => l.channel === "meta"));
  assert.deepEqual(b.dropped!.find((d) => d.channel === "meta"), { channel: "meta", reason: "uneconomic" });
});

test("split: a paying Allegro is never dropped while a platform with a bigger minimum stays", () => {
  for (const monthly of [600, 900, 1000, 1500, 2000]) {
    const b = allocateMediaBudget(fans(), monthly, "launch", base.money, { website: true });
    const big = b.lines.filter((l) => l.channel !== "allegro_ads" && l.channel !== b.website && MIN_DAILY[l.channel] > MIN_DAILY.allegro_ads);
    if (big.length) assert.ok(b.lines.some((l) => l.channel === "allegro_ads"), `${monthly}: Allegro dropped while ${big.map((l) => l.channel)} stay`);
  }
});

test("scores: Google demand not checked yet scores the middle, not as if nobody searched", () => {
  const s = { ...base, hasShop: true, demand: { ...base.demand, recent: null } };
  const sc = scoreChannels(s);
  const search = sc.find((c) => c.channel === "google_search")!;
  assert.ok(search.reasons.some((r) => r.includes("not checked yet")));
  assert.ok(search.score >= 40, `search ${search.score}`);
});

test("split rounding: lines plus reserve are exactly the budget", () => {
  const chans = ["google_search", "google_shopping", "meta", "allegro_ads", "tiktok", "youtube"] as const;
  let seed = 11; const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  for (let i = 0; i < 300; i++) {
    const scores = chans.map((channel) => { const score = Math.round(rnd() * 100); return { channel, score, role: (score >= 60 ? "core" : score >= 40 ? "test" : "later") as "core" | "test" | "later", reasons: [] }; }).sort((a, b) => b.score - a.score);
    const monthly = 300 + Math.round(rnd() * 20000);
    const b = allocateMediaBudget(scores, monthly, rnd() < 0.5 ? "launch" : "scale", base.money, { website: rnd() < 0.5 });
    assert.equal(b.lines.reduce((s, l) => s + l.monthly, 0) + b.reserve, monthly, `case ${i}`);
  }
});

test("platform pick: exactly the ticked platforms, in any combination, and old dotted links are repaired", () => {
  const all = ["google_search", "google_shopping", "meta", "allegro_ads", "tiktok", "youtube"] as const;
  // Every subset of the six platforms survives the round trip through the link.
  for (let mask = 1; mask < 64; mask++) {
    const ticked = all.filter((_, i) => mask & (1 << i));
    const back = parseChannelPick(new URLSearchParams({ ch: ticked.join(",") }).get("ch"));
    assert.deepEqual([...back.channels!].sort(), [...ticked].sort(), `mask ${mask}`);
  }
  // A link made while the first comma was turned into a dot still means the same platforms.
  assert.deepEqual(parseChannelPick("allegro_ads.google_shopping,meta").channels, ["google_shopping", "meta", "allegro_ads"]);
  // Nothing chosen: every platform; nothing readable: every platform, but flagged so the page can say so.
  assert.deepEqual(parseChannelPick(""), { channels: null, invalid: false });
  assert.deepEqual(parseChannelPick("bogus"), { channels: null, invalid: true });
});
