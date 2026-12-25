import { test } from "node:test";
import assert from "node:assert/strict";
import { heatWaves, isHeatNiche, weatherAdvice, type WeatherDay } from "./weather";

const series = (start: string, maxes: number[]): WeatherDay[] => maxes.map((max, i) => { const d = new Date(`${start}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + i); return { date: d.toISOString().slice(0, 10), max }; });

test("heat waves are 3+ days in a row at 27 °C or more", () => {
  const w = heatWaves(series("2027-07-01", [25, 28, 29, 31, 24, 28, 28, 22]));
  assert.deepEqual(w, [{ start: "2027-07-02", end: "2027-07-04", days: 3, peak: 31 }]);
});

test("advice: raise 4 days before, keep during, lower after, nothing otherwise", () => {
  const days = series("2027-07-01", [22, 23, 23, 24, 25, 24, 29, 30, 31, 25, 22, 21, 22, 23]);
  const a = weatherAdvice(days, "2027-07-01");
  assert.equal(a.action, "raise");
  assert.equal(a.raiseFrom, "2027-07-03");
  assert.equal(weatherAdvice(days, "2027-07-05").raiseFrom, "2027-07-05"); // already within the lead time: from today
  assert.equal(weatherAdvice(days, "2027-07-08").action, "keep_high");
  assert.equal(weatherAdvice(days, "2027-07-10").action, "lower");
  assert.equal(weatherAdvice(series("2027-12-25", [4, 5, 3]), "2027-12-25").action, "none");
});

test("heat niches are recognised by their words", () => {
  assert.equal(isHeatNiche(["wentylator sufitowy z oświetleniem"]), true);
  assert.equal(isHeatNiche(["ceiling fan with light"]), true);
  assert.equal(isHeatNiche(["taśma led gaming"]), false);
});
