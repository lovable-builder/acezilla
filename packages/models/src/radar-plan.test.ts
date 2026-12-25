import { test } from "node:test";
import assert from "node:assert/strict";
import { categoryHeat, nextPeak, parseRadarAnalysis, parseRadarBrief, radarTiming } from "./radar-plan";
import type { RiseShape } from "./radar";

const shape = (kind: RiseShape["kind"], peakMonth: number | null, vsNormal = 1): RiseShape => ({ kind, growthPct: 100, vsNormal, yoyPct: 10, peakMonth, points: [] });

test("nextPeak counts the current month and rolls to next year", () => {
  assert.equal(nextPeak(6, "2027-02-10"), "2027-06-01");
  assert.equal(nextPeak(6, "2027-06-20"), "2027-06-01");
  assert.equal(nextPeak(3, "2027-07-01"), "2028-03-01");
});

test("seasonal: stock 6 weeks, content 4 weeks, ads 3 weeks before the peak", () => {
  const t = radarTiming(shape("seasonal", 6), "2027-02-10");
  assert.equal(t.kind, "upcoming");
  assert.equal(t.peak, "2027-06-01");
  assert.equal(t.stockBy, "2027-04-20");
  assert.equal(t.contentFrom, "2027-05-04");
  assert.equal(t.adsFrom, "2027-05-11");
});

test("a peak closer than the stock lead is late, with next year's dates", () => {
  const t = radarTiming(shape("seasonal", 1), "2026-12-25");
  assert.equal(t.kind, "late");
  assert.equal(t.peak, "2027-01-01");
  assert.equal(t.stockBy, "2027-11-20");
});

test("new trends act now; cooling ones fade", () => {
  const n = radarTiming(shape("new", 3, 3), "2026-12-25");
  assert.equal(n.kind, "now");
  assert.equal(n.stockBy, "2027-01-08");
  assert.equal(radarTiming(null, "2026-12-25").kind, "now");
  assert.equal(radarTiming(shape("cooling", 12), "2026-12-25").kind, "fading");
  assert.equal(radarTiming(shape("flat", null), "2026-12-25").kind, "unknown");
});

test("categoryHeat groups by AI category, alerts first", () => {
  const h = categoryHeat([
    { product_category: "LED lighting", level: "rising", best_growth: 300, term: "a" },
    { product_category: "LED lighting", level: "seasonal", best_growth: 900, term: "b" },
    { product_category: "Toys", level: "quiet", best_growth: 5000, term: "c" },
    { product_category: null, level: "rising", best_growth: 1, term: "d" },
  ], ["breaking_out", "spike", "rising"]);
  assert.equal(h.length, 2);
  assert.deepEqual(h[0], { category: "LED lighting", finds: 2, alerts: 1, topGrowth: 900, terms: ["a", "b"] });
});

test("parsers clean and cap the AI answers", () => {
  const a = parseRadarAnalysis({ verdict: "GO", summary: "A light curtain <b>for</b> windows.", buyers: "x", timing: "y", sourcing: "z", titles: ["t1", "t2", "t3", "t4", "t5", "t6"], content: [], bundle: [], risks: [] });
  assert.equal(a?.verdict, "go");
  assert.equal(a?.titles.length, 5);
  assert.ok(!a?.summary.includes("<"));
  assert.equal(parseRadarAnalysis({ verdict: "go" }), null);
  const b = parseRadarBrief({ headline: "Christmas lights lead.", themes: [{ title: "Lights", why: "season", terms: ["a"] }, { why: "no title" }], prepare: [], content: [], watchOut: ["w"] });
  assert.equal(b?.themes.length, 1);
  assert.equal(parseRadarBrief({}), null);
});
