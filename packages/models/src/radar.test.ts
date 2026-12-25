import { test } from "node:test";
import assert from "node:assert/strict";
import { aggregateHits, classifyRise, normTerm, parseClassify, parseRising, radarLevel, type TermHits } from "./radar";

/** Weekly series starting on a Monday, oldest first. */
const weekly = (vals: number[], start = "2022-01-03") => {
  const m = new Map<string, number>();
  vals.forEach((v, i) => { const d = new Date(`${start}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + i * 7); m.set(d.toISOString().slice(0, 10), v); });
  return m;
};
/** A yearly bump: low most of the year, high for 8 weeks around week `at`. */
const seasonalYear = (at: number, low = 10, high = 60) => Array.from({ length: 52 }, (_, i) => (Math.abs(i - at) <= 4 ? high : low));

test("normTerm cleans and rejects junk", () => {
  assert.equal(normTerm("  Sanki  z Oparciem! "), "sanki z oparciem");
  assert.equal(normTerm("ab"), "");
  assert.equal(normTerm("x".repeat(61)), "");
});

test("parseRising reads the rising list and treats Breakout as 5000%", () => {
  const json = { default: { rankedList: [{ rankedKeyword: [{ query: "top", value: 100 }] }, { rankedKeyword: [
    { query: "Lampki choinkowe", value: 1950, formattedValue: "+1 950%" },
    { query: "krillion", value: 250000, formattedValue: "Wybicie" },
    { query: "x", value: 300, formattedValue: "+300%" },
  ] }] } };
  const hits = parseRising(json, "today 3-m", 11);
  assert.equal(hits.length, 2);
  assert.deepEqual(hits[0]!, { term: "lampki choinkowe", growth: 1950, breakout: false, window: "today 3-m", categoryId: 11 });
  assert.equal(hits[1]!.breakout, true);
  assert.equal(parseRising({}, "today 1-m", 5).length, 0);
});

test("aggregateHits rolls days, windows and categories into one line", () => {
  const a = aggregateHits([
    { term: "sanki", day: "2026-12-20", window: "today 1-m", categoryId: 263, growth: 300, breakout: false },
    { term: "sanki", day: "2026-12-21", window: "today 3-m", categoryId: 432, growth: 600, breakout: false },
    { term: "sanki", day: "2026-12-21", window: "today 1-m", categoryId: 263, growth: 200, breakout: false },
  ]);
  assert.equal(a.length, 1);
  const a0 = a[0]!;
  assert.deepEqual({ ...a0, windows: a0.windows.sort(), categoryIds: a0.categoryIds.sort() }, { term: "sanki", windows: ["today 1-m", "today 3-m"], categoryIds: [263, 432], days: 2, bestGrowth: 600, breakout: false, lastSeen: "2026-12-21" });
});

test("a normal yearly rise is seasonal, with its usual peak month", () => {
  // 4 identical years peaking around week 48 (late Nov/Dec); now at week 48 of year 5.
  const years = [...seasonalYear(48), ...seasonalYear(48), ...seasonalYear(48), ...seasonalYear(48)];
  const now = seasonalYear(48).slice(0, 51);
  const s = classifyRise(weekly([...years, ...now]));
  assert.equal(s.kind, "seasonal");
  assert.ok((s.growthPct ?? 0) > 100);
  assert.ok(s.vsNormal !== null && s.vsNormal < 1.5);
  assert.ok(s.peakMonth === 11 || s.peakMonth === 12);
  assert.equal(s.points.length, 52);
});

test("something far above its usual level is new", () => {
  const flat = Array.from({ length: 52 * 2 }, () => 5);
  const now = [...Array.from({ length: 40 }, () => 5), 10, 15, 20, 30, 40, 50, 60, 70];
  const s = classifyRise(weekly([...flat, ...now]));
  assert.equal(s.kind, "new");
  assert.ok((s.vsNormal ?? 0) >= 1.5);
  assert.ok((s.yoyPct ?? 0) > 100);
});

test("a seasonal item that grew in past years but is flat on last year stays seasonal", () => {
  // Three small years, then a big year; this year is only a little above last year.
  const years = [...seasonalYear(48, 5, 20), ...seasonalYear(48, 5, 20), ...seasonalYear(48, 5, 20), ...seasonalYear(48, 10, 80)];
  const now = seasonalYear(48, 10, 84).slice(0, 51);
  const s = classifyRise(weekly([...years, ...now]));
  assert.ok((s.vsNormal ?? 0) >= 1.5);
  assert.ok((s.yoyPct ?? 0) < 30);
  assert.equal(s.kind, "seasonal");
});

test("a spike that fell back is cooling, a quiet line is flat, short history is unknown", () => {
  assert.equal(classifyRise(weekly([...Array.from({ length: 30 }, () => 5), 10, 80, 100, 30, 10])).kind, "cooling");
  assert.equal(classifyRise(weekly(Array.from({ length: 120 }, () => 20))).kind, "flat");
  assert.equal(classifyRise(weekly([1, 2, 3])).kind, "unknown");
});

const hits = (h: Partial<TermHits>): TermHits => ({ term: "t", windows: ["today 3-m"], categoryIds: [1], days: 1, bestGrowth: 200, breakout: false, lastSeen: "2026-12-21", ...h });
const shape = (kind: "new" | "seasonal" | "cooling" | "flat" | "unknown") => ({ kind, growthPct: 100, vsNormal: 2, yoyPct: 100, peakMonth: null, points: [] });

test("radarLevel: confirmed and above normal is breaking out; the 5-year shape overrides", () => {
  assert.equal(radarLevel(hits({ windows: ["today 1-m", "today 3-m"] }), shape("new")), "breaking_out");
  assert.equal(radarLevel(hits({ days: 3 }), null), "rising"); // no 5-year history yet: never breaking out
  assert.equal(radarLevel(hits({ days: 3 }), shape("new")), "breaking_out");
  assert.equal(radarLevel(hits({ windows: ["today 1-m"], bestGrowth: 400 }), null), "spike");
  assert.equal(radarLevel(hits({}), null), "rising");
  assert.equal(radarLevel(hits({ windows: ["today 1-m", "today 3-m"] }), shape("seasonal")), "seasonal");
  assert.equal(radarLevel(hits({ breakout: true }), shape("cooling")), "cooling");
  assert.equal(radarLevel(hits({}), shape("flat")), "quiet");
});

test("parseClassify keeps only real products as products", () => {
  const out = parseClassify({ items: [
    { term: "Sanki z oparciem", product: true, kind: "product", category: "Winter toys", en: "sled with backrest", fits: false },
    { term: "michał wiśniewski", product: true, type: "person", category: "x", en: "a singer", fits: true },
  ] });
  assert.ok(out);
  assert.equal(out![0]!.term, "sanki z oparciem");
  assert.equal(out![0]!.product, true);
  assert.equal(out![1]!.product, false);
  assert.equal(out![1]!.fits, false);
  assert.equal(parseClassify("nope"), null);
});
