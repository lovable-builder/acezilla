import { test } from "node:test";
import assert from "node:assert/strict";
import { SHOPPING_DAYS, holidaySteps, holidayEvents, radarEvents, pickPrepAlerts, parsePrepIdeas, daysUntil, type PrepEvent } from "./prep-calendar";

const day = (m: "PL" | "DE", key: string) => SHOPPING_DAYS[m].find((d) => d.key === key)!;

test("moving holidays land on their real dates", () => {
  assert.equal(day("DE", "muttertag").date(2027), "2027-05-09"); // second Sunday of May
  assert.equal(day("DE", "ostern").date(2027), "2027-03-28");
  assert.equal(day("DE", "vatertag").date(2027), "2027-05-06"); // Ascension: Easter + 39
  assert.equal(day("DE", "karneval").date(2027), "2027-02-08"); // Rosenmontag: Easter - 48
  assert.equal(day("DE", "advent").date(2026), "2026-11-29");
  assert.equal(day("DE", "advent").date(2027), "2027-11-28");
  assert.equal(day("PL", "matki").date(2027), "2027-05-26"); // Poland's Mother's Day is fixed
  assert.equal(day("PL", "bf").date(2026), "2026-11-27");
});

test("steps count back from when buying starts", () => {
  const s = holidaySteps("PL", day("PL", "christmas"), 2027);
  const at = Object.fromEntries(s.map((e) => [e.step, e.date]));
  // buying starts 30 Nov; stock by 23 Nov; order 6 weeks before; content 3 weeks before buying; ads a week before
  assert.deepEqual(at, { order: "2027-10-12", content: "2027-11-09", ads: "2027-11-23", peak: "2027-12-24" });
  assert.ok(s.every((e) => e.key.startsWith("PL:h:christmas:2027:")));
});

test("Poland and Germany have their own calendars", () => {
  const pl = holidayEvents("PL", "2027-03-01", "2027-06-30").map((e) => e.subject);
  const de = holidayEvents("DE", "2027-03-01", "2027-06-30").map((e) => e.subject);
  assert.ok(pl.some((s) => s.includes("Communions")) && !de.some((s) => s.includes("Communions")));
  assert.ok(de.some((s) => s.includes("Muttertag")) && !pl.some((s) => s.includes("Muttertag")));
});

test("events spanning the new year include next year's days", () => {
  const ev = holidayEvents("PL", "2026-12-20", "2027-02-20");
  assert.ok(ev.some((e) => e.key.includes("walentynki:2027")));
  assert.ok(ev.every((e) => e.date >= "2026-12-20" && e.date <= "2027-02-20"));
});

test("radar finds give dated steps and a breakout", () => {
  const ev = radarEvents("DE", [{ term: "deckenventilator", en: "ceiling fan", level: "breaking_out", status: "watched", breakoutSince: "2027-04-02",
    timing: { kind: "upcoming", peak: "2027-07-10", stockBy: "2027-06-01", contentFrom: "2027-05-10", adsFrom: "2027-05-31", orderBy: "2027-04-20", note: "" } }], "2027-04-05", "2027-06-30");
  assert.deepEqual(ev.map((e) => e.step), ["breakout", "order", "content", "ads"]);
  assert.equal(ev[0]!.subject, "deckenventilator (ceiling fan)");
});

const ev = (step: PrepEvent["step"], date: string, key = `${step}:${date}`): PrepEvent => ({ key, market: "PL", source: "holiday", subject: "x", emoji: "", step, date, target: date });

test("Monday sends one digest for the next 8 weeks, once", () => {
  const all = [ev("content", "2027-01-05"), ev("ads", "2027-02-20"), ev("peak", "2027-03-30")];
  const p = pickPrepAlerts(all, "2027-01-04", new Set(), "both");
  assert.equal(p?.kind, "digest");
  assert.equal(p?.events.length, 2);
  assert.equal(pickPrepAlerts(all, "2027-01-04", new Set([p!.key]), "both"), null);
});

test("other days send only new urgent steps; weekly mode and off stay quiet", () => {
  const all = [ev("ads", "2027-01-08"), ev("content", "2027-01-07"), ev("order", "2027-01-20")];
  const p = pickPrepAlerts(all, "2027-01-05", new Set(), "both");
  assert.deepEqual(p?.events.map((e) => e.step), ["ads"]);
  assert.equal(pickPrepAlerts(all, "2027-01-05", new Set(["ads:2027-01-08"]), "both"), null);
  assert.equal(pickPrepAlerts(all, "2027-01-05", new Set(), "weekly"), null);
  assert.equal(pickPrepAlerts(all, "2027-01-04", new Set(), "off"), null);
});

test("AI ideas keep only known moments and trim", () => {
  const out = parsePrepIdeas({ moments: [{ key: "a", ideas: ["one", " ", "two", "three", "four"], adLine: "Hej" }, { key: "zzz", ideas: ["x"], adLine: "" }] }, ["a"]);
  assert.deepEqual(out, [{ key: "a", ideas: ["one", "two", "three"], adLine: "Hej" }]);
  assert.equal(daysUntil("2027-01-10", "2027-01-04"), 6);
});
