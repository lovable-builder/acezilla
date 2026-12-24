import { test } from "node:test";
import assert from "node:assert/strict";
import { averageSeries, bucketNews, parseTrendsWeekly, stripTrendsPrefix } from "./signals";

test("the Google prefix is stripped", () => {
  assert.equal(stripTrendsPrefix(")]}'\n{\"a\":1}"), '{"a":1}');
  assert.equal(stripTrendsPrefix("nothing"), "");
});

test("trends weeks are moved from Sunday to the Monday week and the partial week is dropped", () => {
  // 1796515200 = Sunday 2026-12-06 00:00 UTC, so it belongs to the week of Monday 2026-12-07.
  const w = parseTrendsWeekly({ default: { timelineData: [
    { time: "1796515200", value: [11] },
    { time: "1797120000", value: [9] },
    { time: "1797724800", value: [8], isPartial: true },
  ] } });
  assert.equal(w.get("2026-12-07"), 11);
  assert.equal(w.get("2026-12-14"), 9);
  assert.equal(w.size, 2);
  assert.equal(parseTrendsWeekly({}).size, 0);
});

test("keywords are averaged per week", () => {
  const a = new Map([["2026-12-07", 10], ["2026-12-14", 20]]);
  const b = new Map([["2026-12-07", 30]]);
  const m = averageSeries([a, b]);
  assert.equal(m.get("2026-12-07"), 20);
  assert.equal(m.get("2026-12-14"), 10);
});

const item = (title: string, date: string) => `<item><title><![CDATA[${title}]]></title><pubDate>${new Date(date).toUTCString()}</pubDate></item>`;

test("news is counted per week, the same title once, and thin feeds are dropped", () => {
  const items: string[] = [];
  for (let i = 0; i < 14; i++) items.push(item(`Story ${i}`, `2026-10-${String(5 + i).padStart(2, "0")}T10:00:00Z`));
  items.push(item("Story 0", "2026-10-06T10:00:00Z")); // duplicate title
  items.push(item("Later", "2026-12-08T10:00:00Z"));
  const s = bucketNews(`<rss>${items.join("")}</rss>`, "2026-12-14");
  assert.equal(s.get("2026-10-05"), 7);
  assert.equal(s.get("2026-10-12"), 7);
  assert.equal(s.get("2026-11-02"), 0);
  assert.equal(s.get("2026-12-07"), 1);
  assert.equal(bucketNews(`<rss>${items.slice(0, 5).join("")}</rss>`, "2026-12-14").size, 0);
  // Not enough weeks of reach.
  const short = Array.from({ length: 20 }, (_, i) => item(`S${i}`, `2026-12-0${1 + (i % 7)}T10:00:00Z`));
  assert.equal(bucketNews(`<rss>${short.join("")}</rss>`, "2026-12-14").size, 0);
});

import { weeklySoldGain } from "./signals";

test("weekly demand: running totals use growth, recent-purchase figures use their level", () => {
  const snap = (week: string, offers: [string, number | null, ("recent" | "total")?][], keyword = "fan") => ({ keyword, week, scannedAt: `${week}T10:00:00Z`, offers: offers.map(([id, sold, kind]) => ({ id, sold, kind: kind ?? "total" })) });
  const g = weeklySoldGain([
    snap("2026-11-02", [["a", 100], ["b", 50], ["c", null]]),
    snap("2026-11-09", [["a", 130], ["b", 40], ["d", 999], ["c", 5]]), // a +30, b went down (ignored), d new, c unknown before
    snap("2026-11-23", [["a", 170]]), // two weeks later: +40 over 2 weeks = 20 a week
  ]);
  assert.equal(g.get("2026-11-09"), 30);
  assert.equal(g.get("2026-11-23"), 20);
  assert.equal(g.has("2026-11-02"), false);
  // Recent-purchase figures count from the first scan and are summed, not differenced.
  const r = weeklySoldGain([snap("2026-11-02", [["a", 5, "recent"], ["b", 7, "recent"], ["c", null, "recent"]]), snap("2026-11-09", [["a", 9, "recent"]])]);
  assert.equal(r.get("2026-11-02"), 12);
  assert.equal(r.get("2026-11-09"), 9);
  // Two keywords add up in the same week.
  const two = weeklySoldGain([snap("2026-11-02", [["a", 1]], "x"), snap("2026-11-09", [["a", 4]], "x"), snap("2026-11-02", [["z", 10]], "y"), snap("2026-11-09", [["z", 20]], "y")]);
  assert.equal(two.get("2026-11-09"), 13);
});

import { weeklyLevel, nicheHashtagViews } from "./signals";

test("weekly level: highest reading per keyword per week, keywords add up, empty readings skipped", () => {
  const s = weeklyLevel([
    { keyword: "fan", week: "2026-11-02", total: 5 },
    { keyword: "Fan", week: "2026-11-02", total: 8 },
    { keyword: "lamp", week: "2026-11-02", total: 2 },
    { keyword: "fan", week: "2026-11-09", total: null },
    { keyword: "fan", week: "2026-11-16", total: 3 },
  ]);
  assert.deepEqual([...s.entries()], [["2026-11-02", 10], ["2026-11-16", 3]]);
});

test("niche hashtag views: matches folded keywords inside hashtags, ignores short keywords, keeps weeks without matches at zero", () => {
  const s = nicheHashtagViews([
    { week: "2026-11-02", tags: [{ tag: "#LEDLights", views: 1000 }, { tag: "#wentylatorsufitowy", views: 50 }, { tag: "#vlogmas", views: 9e9 }] },
    { week: "2026-11-09", tags: [{ tag: "#vlogmas", views: 1 }] },
  ], ["led lights", "Wentylator sufitowy", "led"]);
  assert.deepEqual([...s.entries()], [["2026-11-02", 1050], ["2026-11-09", 0]]);
});

import { monthlyToWeekly } from "./signals";

test("monthly searches become weekly: days carry their month's daily share, weeks with a missing month are skipped", () => {
  // June 2026 has 30 days (3000 searches = 100 a day), July has 31 (3100 = 100 a day). 2026-06-29 is a Monday spanning both months.
  const s = monthlyToWeekly([{ year: 2026, month: 6, searches: 3000 }, { year: 2026, month: 7, searches: 3100 }], "2026-06-22", "2026-07-27");
  assert.equal(s.get("2026-06-22"), 700);
  assert.equal(s.get("2026-06-29"), 700);
  assert.equal(s.get("2026-07-20"), 700);
  assert.equal(s.has("2026-07-27"), false); // runs into August, which has no figure
});
