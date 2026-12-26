import { test } from "node:test";
import assert from "node:assert/strict";
import { addDays, blackFriday, calibrationFrom, easter, forecastTerm, holidayShare, HOLIDAYS, mergeStats, scoreForecast, tempAnomalies, trackRecord, type DayTemp } from "./radar-forecast";
import { forecastTiming } from "./radar-plan";
import { rng, gauss } from "./monte-carlo";

/** Weekly Monday keys from a start Monday. */
const mondays = (from: string, n: number) => Array.from({ length: n }, (_, i) => addDays(from, 7 * i));
const START = "2021-12-27"; // a Monday
const N = 260; // 5 years
const noise = (seed: number) => { const r = rng(seed); return () => gauss(r); };

test("Easter and Black Friday dates", () => {
  assert.equal(easter(2025), "2025-04-20");
  assert.equal(easter(2027), "2027-03-28");
  assert.equal(blackFriday(2026), "2026-11-27");
  assert.equal(blackFriday(2027), "2027-11-26");
});

test("holiday share: the week before Christmas is inside the buying window, July is not", () => {
  const xmas = HOLIDAYS.find((h) => h.key === "christmas")!;
  assert.equal(holidayShare(xmas, "2026-12-14"), 1);
  assert.equal(holidayShare(xmas, "2026-07-06"), 0);
});

test("a Christmas product: forecast peaks in December, the climb starts weeks earlier, drivers say why", () => {
  const z = noise(1);
  const weeks = mondays(START, N);
  const xmas = HOLIDAYS.find((h) => h.key === "christmas")!;
  const s = new Map(weeks.map((w) => [w, Math.max(0, 8 + 60 * holidayShare(xmas, w) + 15 * Math.max(0, Math.cos((2 * Math.PI * (Date.parse(w) / 864e5 - 355)) / 365.25)) + z())]));
  // Cut the history in summer so the peak is ahead.
  const cut = new Map([...s].filter(([w]) => w <= "2026-06-29"));
  const f = forecastTerm(cut)!;
  assert.ok(f.peakWeek && f.peakWeek >= "2026-11-23" && f.peakWeek <= "2026-12-24", `peak ${f.peakWeek}`);
  assert.ok(f.riseWeek! < f.peakWeek!);
  assert.ok((f.liftPct ?? 0) > 100);
  assert.ok(f.drivers.some((d) => /Christmas|Season/.test(d)), f.drivers.join(" | "));
  assert.ok(f.p10.every((v, i) => v <= f.p50[i]! && f.p50[i]! <= f.p90[i]!));
});

test("Easter follows the moving date, not a fixed month", () => {
  const z = noise(2);
  const weeks = mondays(START, N);
  const e = HOLIDAYS.find((h) => h.key === "easter")!;
  const s = new Map(weeks.map((w) => [w, Math.max(0, 5 + 50 * holidayShare(e, w) + z())]));
  const f = forecastTerm(new Map([...s].filter(([w]) => w <= "2026-10-26")))!;
  // Easter 2027 is 28 March: the forecast peak lands within 3 weeks before it.
  const gap = (Date.parse("2027-03-28") - Date.parse(f.peakWeek!)) / 864e5;
  assert.ok(gap >= 0 && gap <= 21, `peak ${f.peakWeek}`);
});

test("weather: a product bought in hot weeks learns a positive temperature effect", () => {
  const z = noise(3), t = noise(4);
  const weeks = mondays(START, N);
  const temps: DayTemp[] = [];
  const anomByWeek = new Map<string, number>();
  for (const w of weeks) {
    const a = 4 * t();
    anomByWeek.set(w, a);
    const normal = 14 + 11 * Math.sin((2 * Math.PI * (Date.parse(w) / 864e5 - 100)) / 365.25);
    for (let i = 0; i < 7; i++) temps.push({ date: addDays(w, i), max: normal + a });
  }
  const s = new Map(weeks.map((w) => { const normal = 14 + 11 * Math.sin((2 * Math.PI * (Date.parse(w) / 864e5 - 100)) / 365.25); return [w, Math.max(0, 5 + Math.max(0, normal - 15) * 3 * Math.exp((anomByWeek.get(w) ?? 0) / 8) + z())]; }));
  const f = forecastTerm(s, { temps })!;
  assert.ok((f.weatherPer5C ?? 0) > 10, `weather effect ${f.weatherPer5C}`);
});

test("temperature anomalies are measured against the normal for that week of the year", () => {
  const days: DayTemp[] = [];
  for (const y of [2023, 2024, 2025]) for (let i = 0; i < 7; i++) days.push({ date: addDays(`${y}-07-0${[3, 1, 7][y - 2023]}`, i), max: y === 2025 ? 30 : 24 });
  const a = tempAnomalies(days, ["2025-07-07"]);
  assert.ok((a.get("2025-07-07") ?? 0) > 3);
});

test("learning: scoring an old forecast and calibrating shifts new forecasts towards what happened", () => {
  const z = noise(5);
  const weeks = mondays(START, N);
  const s = new Map(weeks.map((w) => [w, Math.max(0, 20 + z())]));
  const old = forecastTerm(new Map([...s].filter(([w]) => w <= "2026-06-29")))!;
  // Reality ran at double the forecast level afterwards.
  const after = new Map([...s].map(([w, v]) => [w, w > "2026-06-29" ? v * 2 : v]));
  let stats = scoreForecast(old, after);
  for (let i = 0; i < 5; i++) stats = mergeStats(stats, scoreForecast(old, after));
  const cal = calibrationFrom(stats)!;
  assert.ok(cal.bias[0]! > 0.2, `bias ${cal.bias[0]}`);
  assert.ok(cal.widen[0]! > 1, "the 80% band missed, so it widens");
  const tr = trackRecord(stats)!;
  assert.ok(tr.weeks > 0 && tr.inside < 0.8);
  const fresh = forecastTerm(new Map([...s].filter(([w]) => w <= "2026-06-29")), { calib: cal })!;
  assert.ok(fresh.p50[0]! > old.p50[0]! * 1.2 && fresh.calibrated);
});

test("timing differs per term: dates come from each term's own rise, not one month for all", () => {
  const z = noise(6);
  const weeks = mondays(START, N);
  const mk = (key: string) => { const h = HOLIDAYS.find((x) => x.key === key)!; return new Map(weeks.map((w) => [w, Math.max(0, 6 + 50 * holidayShare(h, w) + z())])); };
  const today = "2026-07-01";
  const t1 = forecastTiming(forecastTerm(new Map([...mk("christmas")].filter(([w]) => w <= "2026-06-29")))!, "seasonal", today);
  const t2 = forecastTiming(forecastTerm(new Map([...mk("szkola")].filter(([w]) => w <= "2026-06-29")))!, "seasonal", today);
  assert.equal(t1.kind, "upcoming"); assert.ok(t1.orderBy && t1.stockBy && t1.stockBy.slice(5, 7) >= "11", `xmas stock ${t1.stockBy}`);
  assert.ok(t2.stockBy && t2.stockBy.slice(5, 7) === "08", `school stock ${t2.stockBy}`);
  assert.notEqual(t1.stockBy, t2.stockBy);
});

test("too little history: no forecast", () => {
  assert.equal(forecastTerm(new Map(mondays(START, 20).map((w) => [w, 5]))), null);
});

test("a summer peak that only showed up last year is repeated next summer, not averaged away", () => {
  const s = new Map<string, number>();
  let w = "2021-12-27";
  for (let i = 0; i < 260; i++) {
    const m = Number(w.slice(5, 7)), d = Number(w.slice(8, 10)), y = Number(w.slice(0, 4));
    const a = y === 2026 ? 100 : 0;
    s.set(w, Math.round(1 + (m === 6 ? a * (0.3 + d / 45) : m === 7 ? a * (1 - d / 40) : 0)));
    w = addDays(w, 7);
  }
  const f = forecastTerm(s)!;
  assert.ok(f.peakWeek && /^2027-0[67]/.test(f.peakWeek), `peak in June or July, got ${f.peakWeek}`);
  const june = Math.max(...f.weeks.map((x, i) => (x.startsWith("2027-06") ? f.p50[i]! : 0)));
  assert.ok(june >= 30, `June forecast ${june} should show the peak`);
  assert.ok(f.drivers.some((d) => d.startsWith("Repeats last year")));
});
