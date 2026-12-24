import { test } from "node:test";
import assert from "node:assert/strict";
import { type SignalScore, type PlatformReturn, actualDirection, addWeeks, composite, confidenceOf, directionOf, hitRate, scoreSeries, suggestShifts, weekStart, MAX_WEEKLY_SHIFT_PCT } from "./trend";

test("weeks start on Monday in UTC", () => {
  assert.equal(weekStart("2026-12-24"), "2026-12-21");
  assert.equal(weekStart("2026-12-21"), "2026-12-21");
  assert.equal(weekStart("2026-12-27"), "2026-12-21"); // Sunday
  assert.equal(addWeeks("2026-12-21", -1), "2026-12-14");
});

test("a series scores 50 when flat, up with growth, down with decline, and needs six points", () => {
  assert.equal(scoreSeries([10, 10, 10, 10, 10, 10, 10, 10, 10, 10, 10, 10]), 50);
  assert.equal(scoreSeries([10, 10, 10, 10, 10, 10, 10, 10, 15, 15, 15, 15]), 100);
  assert.equal(scoreSeries([10, 10, 10, 10, 10, 10, 10, 10, 5, 5, 5, 5]), 0);
  assert.equal(scoreSeries([10, 11, 12]), null);
  assert.equal(scoreSeries([0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]), 50);
});

test("the composite renormalises weights over the signals that exist", () => {
  const c = composite([{ source: "google_keywords", score: 80, weeks: 12 }, { source: "meta_ad_library", score: 40, weeks: 12 }]);
  assert.deepEqual(c, { score: 67, sourcesUsed: 2 }); // (80*.4 + 40*.2) / .6
  assert.equal(composite([]), null);
});

test("direction thresholds and confidence by number of sources and history", () => {
  assert.equal(directionOf(58), "rising"); assert.equal(directionOf(42), "falling"); assert.equal(directionOf(50), "flat");
  const srcs = ["google_keywords", "meta_ad_library", "tiktok_own_ads"] as const;
  const s = (n: number, weeks: number): SignalScore[] => srcs.slice(0, n).map((source) => ({ source, score: 60, weeks }));
  assert.equal(confidenceOf(s(1, 12)), "low"); assert.equal(confidenceOf(s(2, 12)), "medium"); assert.equal(confidenceOf(s(3, 12)), "high");
  assert.equal(confidenceOf(s(3, 5)), "medium"); assert.equal(confidenceOf(s(1, 5)), "low");
});

const plats: PlatformReturn[] = [
  { platform: "meta" as const, spend: 400, modeledRoas: 1.4, platformRoas: 2.1 },
  { platform: "tiktok" as const, spend: 200, modeledRoas: 2.2, platformRoas: 3 },
];

test("rising adds to the best confirmed return, never above the cap, never to a platform below break-even", () => {
  const a = suggestShifts({ direction: "rising", confidence: "high", score: 90, platforms: plats, breakEvenRoas: 1.2 })[0]!;
  assert.equal(a.platform, "tiktok"); assert.ok(a.pct > 0 && a.pct <= MAX_WEEKLY_SHIFT_PCT);
  assert.deepEqual(suggestShifts({ direction: "rising", confidence: "high", score: 90, platforms: plats, breakEvenRoas: 5 }), []);
});

test("falling takes from the weakest, flat and low confidence say nothing", () => {
  const a = suggestShifts({ direction: "falling", confidence: "medium", score: 20, platforms: plats, breakEvenRoas: 1.2 })[0]!;
  assert.equal(a.platform, "meta"); assert.ok(a.pct < 0);
  assert.deepEqual(suggestShifts({ direction: "flat", confidence: "high", score: 50, platforms: plats, breakEvenRoas: null }), []);
  assert.deepEqual(suggestShifts({ direction: "rising", confidence: "low", score: 80, platforms: plats, breakEvenRoas: null }), []);
  assert.deepEqual(suggestShifts({ direction: "rising", confidence: "high", score: 80, platforms: [{ ...plats[0]!, spend: 0 }], breakEvenRoas: null }), []);
});

test("actual direction needs a minimum revenue and a 15% move", () => {
  assert.equal(actualDirection(100, 120), "rising"); assert.equal(actualDirection(100, 80), "falling"); assert.equal(actualDirection(100, 105), "flat");
  assert.equal(actualDirection(20, 30), null); assert.equal(actualDirection(0, 500), "rising"); assert.equal(actualDirection(0, 0), null);
});

test("hit rate ignores calls that could not be judged and stays null with too few", () => {
  const calls = [
    { predicted: "rising", actual: "rising" }, { predicted: "falling", actual: "flat" }, { predicted: "flat", actual: "flat" }, { predicted: "rising", actual: null }, { predicted: "rising", actual: "rising" },
  ] as const;
  assert.deepEqual(hitRate([...calls]), { rate: 0.75, judged: 4 });
  assert.equal(hitRate([...calls].slice(0, 3)), null);
});
