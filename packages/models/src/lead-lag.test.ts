import { test } from "node:test";
import assert from "node:assert/strict";
import { arrival, estimateLag, marketLag, onset, parsePolish, parseRisingToHome, parseTwins, readLead, tooFewSearches, yoy, type Weekly } from "./lead-lag";

const START = Date.parse("2022-01-02T00:00:00Z");
const week = (i: number) => new Date(START + i * 7 * 86400000).toISOString().slice(0, 10);
/** 260 weeks; a December spike every year; optional lasting rise from week `from`, shifted by `lag` weeks; small wobble. */
function series(opts: { base?: number; riseFrom?: number; rise?: number; lag?: number; seed?: number; len?: number } = {}): Weekly {
  const { base = 20, riseFrom, rise = 30, lag = 0, seed = 1, len = 260 } = opts;
  let x = seed;
  const rnd = () => { x = (x * 9301 + 49297) % 233280; return x / 233280 - 0.5; };
  return Array.from({ length: len }, (_, i) => {
    const month = new Date(START + i * 7 * 86400000).getUTCMonth();
    let v = base + (month === 11 ? 25 : 0) + rnd() * 3;
    // Slow ups and downs that both markets share (shifted by the lag): what the delay is measured from.
    v += 6 * Math.sin((i - lag) / 9);
    if (riseFrom !== undefined && i >= riseFrom + lag) v += Math.min(rise, ((i - riseFrom - lag) / 8) * rise);
    return [week(i), Math.max(0, Math.min(100, Math.round(v)))] as [string, number];
  });
}

test("the yearly December spike is not a trend", () => {
  const s = series();
  const decEnd = s.findIndex(([w]) => w >= "2025-12-28");
  const upToChristmas = s.slice(0, decEnd);
  const r = yoy(upToChristmas, 4);
  assert.ok(r && r.change !== null && Math.abs(r.change) < 0.2, `year-on-year change ${r?.change}`);
  assert.equal(onset(upToChristmas), null);
});

test("a lasting rise is found and dated", () => {
  const s = series({ riseFrom: 220 });
  const r = yoy(s);
  assert.ok(r && r.change !== null && r.change > 0.5);
  const o = onset(s);
  assert.ok(o && o >= week(220) && o <= week(232), `onset ${o}`);
});

test("Poland 10 weeks behind: the delay is recovered", () => {
  const lead = series({ riseFrom: 200, seed: 3 });
  const pl = series({ riseFrom: 200, lag: 10, seed: 7 });
  const lag = estimateLag(lead, pl);
  assert.ok(lag, "a delay should be found");
  assert.ok(Math.abs(lag.weeks - 10) <= 2, `lag ${lag.weeks}`);
  assert.ok(lag.r >= 0.5);
});

test("too short a history gives no delay rather than a guess", () => {
  assert.equal(estimateLag(series({ len: 120 }), series({ len: 120, lag: 5 })), null);
  assert.equal(marketLag([8]), null);
  assert.deepEqual(marketLag([6, 10, 14]), { weeks: 10, from: 3 });
});

test("rising there, quiet here, then on its way, then already here", () => {
  const lead = series({ riseFrom: 230, seed: 3 });
  assert.equal(readLead("US", lead, series({ seed: 5 })).cls, "rising_there_quiet_here");
  assert.equal(readLead("US", lead, Array.from({ length: 260 }, (_, i) => [week(i), 0] as [string, number])).cls, "rising_there_quiet_here");
  assert.equal(readLead("GB", lead, series({ riseFrom: 236, seed: 5 })).cls, "on_its_way");
  assert.equal(readLead("GB", lead, series({ riseFrom: 222, seed: 5 })).cls, "already_here");
  assert.equal(readLead("GB", series({ seed: 9 }), series({ seed: 5 })).cls, "no_signal");
  assert.ok(tooFewSearches([[week(0), 1]]));
});

test("arrival = start abroad + delay; past dates are due now", () => {
  const lead = series({ riseFrom: 230, seed: 3 });
  const r = readLead("US", lead, series({ seed: 5 }));
  const a = arrival({ ...r, lag: null }, { weeks: 12 }, new Date("2026-01-01"));
  assert.ok(a && a.basis === "usual" && a.due === false);
  const late = arrival({ ...r, lag: null }, { weeks: 0 }, new Date("2030-01-01"));
  assert.ok(late && late.due);
  assert.equal(arrival({ ...r, cls: "already_here" }, { weeks: 4 }), null);
});

test("twin phrases are matched back to the asked keywords, cleaned, unknown ones dropped", () => {
  const out = parseTwins({ twins: [{ keyword: "Podświetlenie TV", uk: "Telly Backlight", us: "\"tv backlight\"" }, { keyword: "nieznane", uk: "x y", us: "z" }] }, ["podświetlenie tv"]);
  assert.deepEqual(out, [{ keyword: "podświetlenie tv", uk: "telly backlight", us: "tv backlight" }]);
  assert.equal(parsePolish({ polish: "-" }), null);
  assert.equal(parsePolish({ polish: "Lampa Księżyc 3D" }), "lampa księżyc 3d");
});

test("rising searches abroad: products get a local phrase, the rest are marked as not a product", () => {
  const out = parseRisingToHome({ items: [{ query: "Sunset Lamp", local: "\"Lampa Zachód Słońca\"" }, { query: "taylor swift", local: "-" }, { query: "unknown", local: "x" }, { query: "sunset lamp", local: "dup" }] }, ["sunset lamp", "taylor swift"]);
  assert.deepEqual(out, [{ query: "sunset lamp", local: "lampa zachód słońca" }, { query: "taylor swift", local: null }]);
  assert.equal(parseRisingToHome({ nope: 1 }, ["a"]), null);
});
