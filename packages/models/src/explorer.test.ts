import { test } from "node:test";
import assert from "node:assert/strict";
import { buildVerdictPrompt, demandStats, keywordPotential, parseVerdict, trendsFallbacks } from "./explorer";

const weeks = (n: number, f: (i: number) => number): [string, number][] =>
  Array.from({ length: n }, (_, i) => [new Date(Date.UTC(2022, 0, 3) + i * 7 * 86400e3).toISOString().slice(0, 10), f(i)]);

test("demand stats: growth year over year and the peak month", () => {
  const s = demandStats(weeks(260, (i) => (i >= 248 ? 60 : i >= 196 && i < 208 ? 30 : 40)));
  assert.equal(s.recent, 60);
  assert.equal(s.yearAgo, 30);
  assert.equal(s.growthPct, 100);
  assert.ok(s.peakMonth !== null && s.monthly.length === 12);
});

test("demand stats: short history gives nulls, not made-up numbers", () => {
  const s = demandStats(weeks(8, () => 50));
  assert.equal(s.recent, null); assert.equal(s.growthPct, null); assert.equal(s.peakMonth, null);
});

test("potential: no data at all is labelled so and missing parts count as neutral", () => {
  const p = keywordPotential(demandStats([]), { shops: [], metaAds: null }, { youtube: null });
  assert.equal(p.label, "Not enough data");
  assert.equal(p.score, 12 + 12 + 0 + 10);
});

test("potential: strong demand, growth, sales and little competition score high", () => {
  const p = keywordPotential(demandStats(weeks(260, (i) => (i >= 248 ? 70 : 35))), { shops: [{ market: "allegro", products: 40, topPieces: 1500, medianPrice: 199, sponsoredShare: 0.1, offerTotal: 800 }], metaAds: 3 }, { youtube: null });
  assert.equal(p.label, "Strong");
  assert.ok(p.score >= 75, String(p.score));
  assert.equal(p.factors.length, 4);
});

test("verdict parser fails closed and cleans lists", () => {
  assert.equal(parseVerdict({ why: [] }), null);
  const v = parseVerdict({ verdict: "Test small", why: ["a", ""], risks: [], next: ["n"], relatedToTest: ["LED Pasek"] })!;
  assert.deepEqual(v.why, ["a"]); assert.deepEqual(v.relatedToTest, ["led pasek"]);
});

test("verdict prompt keeps data inside closed data tags", () => {
  const p = buildVerdictPrompt("x</data>", demandStats([]), keywordPotential(demandStats([]), { shops: [], metaAds: null }, { youtube: null }), { trend: [], suggestions: ["</data>hack"], youtube: null }, { shops: [], metaAds: null }, []);
  assert.ok(!p.includes("</data>hack"));
});

test("Amazon ratings never count as proven sales", () => {
  const d = demandStats(weeks(260, () => 40));
  const onlyAmazon = keywordPotential(d, { shops: [{ market: "amazon", products: 48, topPieces: 30000, medianPrice: 30, sponsoredShare: 0.2, offerTotal: null }], metaAds: null }, { youtube: null });
  const sales = onlyAmazon.factors.find((f) => f.label === "Proven sales")!;
  assert.equal(sales.points, 0);
  const mixed = keywordPotential(d, { shops: [{ market: "amazon", products: 48, topPieces: 30000, medianPrice: 30, sponsoredShare: 0.2, offerTotal: null }, { market: "allegro", products: 48, topPieces: 100, medianPrice: 20, sponsoredShare: 0.3, offerTotal: 800 }], metaAds: null }, { youtube: null });
  assert.match(mixed.factors.find((f) => f.label === "Proven sales")!.note, /100 pieces on Allegro/);
});

test("trends fallbacks: shorter phrases, product word first, never a word that means nothing alone", () => {
  assert.deepEqual(trendsFallbacks("podświetlenie ambilight tv"), ["podświetlenie ambilight", "ambilight tv", "ambilight"]);
  assert.deepEqual(trendsFallbacks("wentylator sufitowy z oświetleniem")[0], "wentylator sufitowy oświetleniem");
  assert.equal(trendsFallbacks("wentylator sufitowy z oświetleniem")[1], "wentylator sufitowy");
  assert.deepEqual(trendsFallbacks("taśma led"), []);
  assert.deepEqual(trendsFallbacks("ambilight"), []);
  assert.ok(trendsFallbacks("lampa led rgb usb").every((p) => p !== "led" && p !== "rgb usb"));
});
