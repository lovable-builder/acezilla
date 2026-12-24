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
