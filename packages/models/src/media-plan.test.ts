import { test } from "node:test";
import assert from "node:assert/strict";
import { allocateMediaBudget, parseMediaPlan, renderMediaMarkdown, scoreChannels, MIN_DAILY, type PlanSignals } from "./media-plan";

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
  // 2,000 PLN at launch: 200 reserve, 1,800 shared by the platforms whose minimums fit (Shopping 750 + Allegro 300; Meta's 900 does not).
  const b = allocateMediaBudget([...tests, ...later], 2000, "launch", base.money);
  assert.deepEqual(b.lines.map((l) => l.channel).sort(), ["allegro_ads", "google_shopping"]);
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
