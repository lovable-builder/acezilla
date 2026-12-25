import { test } from "node:test";
import assert from "node:assert/strict";
import { applyAnalysis, buildAnalysisPrompt, fitAiBudget, parseMediaAnalysis, type MediaAnalysis } from "./media-analysis";
import type { ChannelScore, PlanSignals } from "./media-plan";

const good = {
  summary: "Rising niche with proven Allegro sales; Meta competitors run long ads.",
  demand: { outlook: "rising", read: "Searches up 40% vs last year.", timing: "Scale in May before the June peak." },
  sales: { read: "Top 5 offers sold 1,200 pieces.", proven: true },
  competitors: { intensity: "medium", read: "12 Meta ads, 4 running 30+ days.", gaps: ["Nobody runs Google Shopping"] },
  channels: [
    { channel: "allegro_ads", priority: 80, role: "core", why: "High sponsored share" },
    { channel: "google_shopping", priority: 70, role: "test", why: "Website, no competitors there" },
    { channel: "tiktok", priority: 10, role: "skip", why: "No TikTok Shop" },
  ],
  budget: { monthly: 2500, why: "Minimums plus a test." },
  risks: ["Estimates only"],
};

test("analysis: a valid answer is accepted and platforms come best first", () => {
  const a = parseMediaAnalysis(good)!;
  assert.ok(a);
  assert.equal(a.budget.monthly, 2500);
  assert.deepEqual(a.channels.map((c) => c.channel), ["allegro_ads", "google_shopping", "tiktok"]);
  assert.equal(a.demand.outlook, "rising");
  assert.equal(a.sales.proven, true);
});

test("analysis: no summary, no budget or no platforms is rejected (fail closed)", () => {
  assert.equal(parseMediaAnalysis({ ...good, summary: "" }), null);
  assert.equal(parseMediaAnalysis({ ...good, budget: { monthly: "lots", why: "" } }), null);
  assert.equal(parseMediaAnalysis({ ...good, channels: [{ channel: "myspace", priority: 90, role: "core", why: "" }] }), null);
  assert.equal(parseMediaAnalysis(null), null);
});

test("analysis: unknown values are cleaned, priorities clamped, duplicates dropped", () => {
  const a = parseMediaAnalysis({ ...good, demand: { outlook: "booming", read: "x", timing: "" }, channels: [
    { channel: "meta", priority: 140, role: "core", why: "a" }, { channel: "meta", priority: 5, role: "skip", why: "dup" }, { channel: "youtube", priority: -3, role: "maybe", why: "b" },
  ], budget: { monthly: 9e9, why: "" } })!;
  assert.equal(a.demand.outlook, "unknown");
  assert.deepEqual(a.channels.map((c) => [c.channel, c.priority, c.role]), [["meta", 100, "core"], ["youtube", 0, "skip"]]);
  assert.equal(a.budget.monthly, 500_000);
});

const scores: ChannelScore[] = [
  { channel: "google_search", score: 60, role: "core", reasons: ["Search demand"] },
  { channel: "allegro_ads", score: 50, role: "test", reasons: ["Sales"] },
  { channel: "google_shopping", score: 40, role: "test", reasons: [] },
  { channel: "tiktok", score: 45, role: "test", reasons: [] },
];

test("analysis: ranking blends 40% evidence + 60% AI; skip becomes later; unmentioned platforms unchanged", () => {
  const a = parseMediaAnalysis(good)!;
  const out = applyAnalysis(scores, a);
  const by = Object.fromEntries(out.map((s) => [s.channel, s]));
  assert.equal(by.allegro_ads!.score, Math.round(0.4 * 50 + 0.6 * 80)); // 68
  assert.equal(by.allegro_ads!.role, "core");
  assert.equal(by.google_shopping!.score, Math.round(0.4 * 40 + 0.6 * 70)); // 58
  assert.equal(by.tiktok!.role, "later");
  assert.equal(by.google_search!.score, 60);                                 // AI did not mention it
  assert.equal(by.google_search!.role, "core");
  assert.ok(by.allegro_ads!.reasons[0]!.startsWith("AI: "));
  assert.deepEqual(out.map((s) => s.channel), ["allegro_ads", "google_search", "google_shopping", "tiktok"]);
  assert.deepEqual(applyAnalysis(scores, null), scores);
});

test("analysis: the AI budget is kept inside what the market can use", () => {
  assert.deepEqual(fitAiBudget(2500, { minimum: 900, maxUseful: 4200 }), { monthly: 2500, moved: null });
  assert.deepEqual(fitAiBudget(8000, { minimum: 900, maxUseful: 4200 }), { monthly: 4200, moved: "down" });
  assert.deepEqual(fitAiBudget(400, { minimum: 900, maxUseful: 4200 }), { monthly: 900, moved: "up" });
  assert.deepEqual(fitAiBudget(2520, null), { monthly: 2500, moved: null });
  assert.equal(fitAiBudget(50, null).monthly, 300);
});

test("analysis: the prompt carries economics and evidence in data blocks, never own ad history", () => {
  const s = { subject: "Wentylatory", keywords: ["wentylator sufitowy"], own: [], money: { currency: "PLN" } } as unknown as PlanSignals;
  const p = buildAnalysisPrompt(s, scores, { topSellers: [], autocomplete: ["a"], competitors: [], economics: { price: 279 }, budgetRange: { minimum: 900 }, minimums: { meta: 20 } });
  for (const k of ["signals", "product_economics", "budget_range_pln", "competitors", "top_sellers"]) assert.ok(p.includes(k), k);
  const a: MediaAnalysis | null = parseMediaAnalysis(good);
  assert.ok(a);
});
