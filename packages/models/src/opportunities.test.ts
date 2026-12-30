import { test } from "node:test";
import assert from "node:assert/strict";
import { estimateMargin, fallbackKey, learnedWeights, oppHitRate, parseBriefResponse, parseMatchResponse, rankOpportunities, type OppCandidate } from "./opportunities";

const sig = (source: OppCandidate["signal"]["source"], strength: number, place = "x") => ({ source, strength, place, detail: "d" });
const keyOf = (map: Record<string, string>) => (p: string) => ({ key: map[p] ?? fallbackKey(p), name: map[p] ?? p });

test("fallbackKey ignores case, accents, punctuation and word order", () => {
  assert.equal(fallbackKey("Wentylator Sufitowy, z LAMPĄ!"), fallbackKey("lampa z wentylator sufitowy".replace("lampa", "lampą")));
  assert.equal(fallbackKey("ŁÓŻKO"), "lozko");
});

test("estimateMargin takes VAT and the fee off the selling price", () => {
  const m = estimateMargin(30, 123, 0.23, 0.11)!;
  // net 100, fee 13.53, profit 56.47
  assert.equal(m.profit, 56.47);
  assert.equal(m.pct, 0.56);
  assert.equal(estimateMargin(null, 100), null);
  assert.equal(estimateMargin(10, 0), null);
});

test("the same product from several shops becomes one card with all its places", () => {
  const map = { "ceiling fan with light": "ceiling fan with light", "wentylator sufitowy z lampą": "ceiling fan with light", "Deckenventilator LED": "ceiling fan with light" };
  const out = rankOpportunities([
    { phrase: "ceiling fan with light", signal: sig("abroad", 0.8, "🇺🇸 US") },
    { phrase: "wentylator sufitowy z lampą", signal: sig("research", 0.5, "Allegro"), offers: 300, buy: 60, sell: 250 },
    { phrase: "Deckenventilator LED", signal: sig("everything", 0.6, "Amazon.de") },
    { phrase: "rgb strip", signal: sig("radar", 0.9) },
  ], keyOf(map));
  assert.equal(out.length, 2);
  const fan = out.find((o) => o.key === "ceiling fan with light")!;
  assert.deepEqual(fan.places.sort(), ["Allegro", "Amazon.de", "🇺🇸 US"].sort());
  assert.equal(fan.signals.length, 3);
  assert.ok(fan.margin && fan.margin.pct > 0.4);
  assert.ok(fan.parts.some((p) => p.label === "Few offers at home"));
  // Three sources, room and margin beat one strong radar reading.
  assert.equal(out[0]!.key, "ceiling fan with light");
});

test("more sources add less each, and the score stays within 0-100", () => {
  const one = rankOpportunities([{ phrase: "a", signal: sig("abroad", 1) }], keyOf({}))[0]!;
  const all = rankOpportunities((["abroad", "radar", "sellers", "research", "everything"] as const).map((s) => ({ phrase: "a", signal: sig(s, 1), offers: 10, ads: 5, fit: true, buy: 1, sell: 100 })), keyOf({}))[0]!;
  assert.equal(one.score, 45);
  assert.ok(all.score > one.score && all.score <= 100);
});

test("crowded markets and thin margins lower the score", () => {
  const base = { phrase: "a", signal: sig("radar", 1) };
  const free = rankOpportunities([base], keyOf({}))[0]!.score;
  const crowded = rankOpportunities([{ ...base, offers: 50000, buy: 95, sell: 123 }], keyOf({}))[0]!.score;
  assert.equal(crowded, free - 14);
});

test("skipped products are left out", () => {
  const out = rankOpportunities([{ phrase: "a", signal: sig("radar", 1) }, { phrase: "b", signal: sig("radar", 1) }], keyOf({}), { skipped: new Set(["a"]) });
  assert.deepEqual(out.map((o) => o.key), ["b"]);
});

test("feedback teaches which sources lead to sales", () => {
  const w = learnedWeights([
    { key: "1", status: "sold", signals: ["abroad"] }, { key: "2", status: "sold", signals: ["abroad", "radar"] },
    { key: "3", status: "flop", signals: ["radar"] }, { key: "4", status: "flop", signals: ["radar"] }, { key: "5", status: "skip", signals: ["everything"] },
  ]);
  assert.ok(w.abroad > 1 && w.radar < 1);
  assert.equal(w.everything, 1);
  assert.equal(w.research, 1);
  const boosted = rankOpportunities([{ phrase: "a", signal: sig("abroad", 1) }], keyOf({}), { learned: w })[0]!.score;
  assert.ok(boosted > 45);
});

test("hit rate counts only judged products", () => {
  assert.deepEqual(oppHitRate([{ key: "a", status: "sold", signals: [] }, { key: "b", status: "flop", signals: [] }, { key: "c", status: "tried", signals: [] }, { key: "d", status: "skip", signals: [] }]), { sold: 1, flop: 1, tried: 1, rate: 0.5 });
  assert.equal(oppHitRate([]).rate, null);
});

test("match answers for the wrong item or with a vague bucket are dropped", () => {
  const items = ["stojak na słuchawki", "termostat do grzejnika", "lampki choinkowe"];
  const out = parseMatchResponse({ items: [
    { i: 0, text: "stojak na słuchawki", key: "toy", name: "Stojak" },
    { i: 1, text: "lampki choinkowe", key: "christmas lights", name: "Lampki" },
    { i: 2, text: "lampki choinkowe", key: "christmas lights", name: "Lampki choinkowe" },
    { i: 0, text: "stojak", key: "headphone stand", name: "Stojak na słuchawki" },
  ] }, items)!;
  assert.deepEqual(out.map((o) => o.key), ["headphone stand", "", "christmas lights"]);
});

test("match answers are cleaned and fail closed when mostly wrong", () => {
  const ok = parseMatchResponse({ items: [{ i: 0, key: "Ceiling Fan <b>with</b> Light!", name: "Wentylator" }, { i: 1, key: "led strip", name: "Taśma LED" }] }, 2)!;
  assert.equal(ok[0]!.key, "ceiling fan with light");
  assert.equal(parseMatchResponse({ items: [{ i: 0, key: "x", name: "" }] }, 3), null);
  assert.equal(parseMatchResponse({ nope: 1 }, 1), null);
});

test("the brief only keeps products it was given and flags invented numbers", () => {
  const keys = new Set(["fan"]);
  const b = parseBriefResponse({ headline: "Fans are coming", moves: [
    { key: "fan", title: "Order fans", why: "Up 240% in the US, only 300 offers.", step: "stock", figures: [{ label: "US", value: "+240%" }] },
    { key: "made-up", title: "x", why: "y", step: "watch", figures: [] },
  ] }, keys, [2.4, 300])!;
  assert.equal(b.moves.length, 1);
  assert.deepEqual(b.unverified, []);
  const bad = parseBriefResponse({ headline: "h", moves: [{ key: "fan", title: "t", why: "Sold 9999 pieces", step: "stock", figures: [] }] }, keys, [300])!;
  assert.deepEqual(bad.unverified, ["9999"]);
  assert.equal(parseBriefResponse({ headline: "h", moves: [{ key: "zzz", title: "t", why: "w", step: "stock", figures: [] }] }, keys, []), null);
});
