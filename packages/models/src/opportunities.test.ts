import { test } from "node:test";
import assert from "node:assert/strict";
import { estimateMargin, fallbackKey, landedCost, learnedWeights, oppHitRate, parseBriefResponse, parseMatchResponse, parsePriceResponse, parseSupplierMatch, parseSupplierQuery, pricePair, rankOpportunities, type OppCandidate, type PriceGroup } from "./opportunities";

const sig = (source: OppCandidate["signal"]["source"], strength: number, place = "x") => ({ source, strength, place, detail: "d" });
const px = (buy: number, sell: number, keyword = "k") => ({ price: { keyword, product: "p", buy, sell, buyN: 3, sellN: 3, examples: { buy: [], sell: [] } } });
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
    { phrase: "wentylator sufitowy z lampą", signal: sig("research", 0.5, "Allegro"), offers: 300, ...px(60, 250) },
    { phrase: "Deckenventilator LED", signal: sig("everything", 0.6, "Amazon.de") },
    { phrase: "rgb strip", signal: sig("radar", 0.9) },
  ], keyOf(map), { costs: new Map([["ceiling fan with light", { cost: 60, sell: null }]]) });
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
  const all = rankOpportunities((["abroad", "radar", "sellers", "research", "everything"] as const).map((s) => ({ phrase: "a", signal: sig(s, 1), offers: 10, ads: 5, fit: true, ...px(1, 100) })), keyOf({}))[0]!;
  assert.equal(one.score, 45);
  assert.ok(all.score > one.score && all.score <= 100);
});

test("crowded markets and thin margins lower the score", () => {
  const base = { phrase: "a", signal: sig("radar", 1) };
  const free = rankOpportunities([base], keyOf({}))[0]!.score;
  const crowded = rankOpportunities([{ ...base, offers: 50000, ...px(95, 123) }], keyOf({}), { costs: new Map([["a", { cost: 95, sell: null }]]) })[0]!.score;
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

test("margin needs your own cost; the market price alone gives none, and your selling price wins", () => {
  const c = [{ phrase: "a", signal: sig("radar", 1), ...px(50, 300, "a") }, { phrase: "b", signal: sig("radar", 1), price: { keyword: "b", product: "p", buy: null, sell: 200, buyN: 0, sellN: 7, examples: { buy: [], sell: [] } } }];
  const k = () => ({ key: "x", name: "x" });
  const none = rankOpportunities(c, k)[0]!;
  assert.equal(none.margin, null);
  assert.equal(none.market!.keyword, "b");
  const mine = rankOpportunities(c, k, { costs: new Map([["x", { cost: 100, sell: null }]]) })[0]!;
  assert.equal(mine.margin!.sell, 200);
  assert.equal(mine.margin!.sellFrom, "market");
  assert.equal(rankOpportunities(c, k, { costs: new Map([["x", { cost: 100, sell: 250 }]]) })[0]!.margin!.sell, 250);
});

test("landed cost adds agent, freight, duty on goods + freight, order costs and delivery", () => {
  // 50 CNY × 0.55 = 27.5; agent 5% = 1.375; freight 600/100 = 6; duty 4% of 33.5 = 1.34; other 200/100 = 2; delivery 9
  const l = landedCost({ price: 50, currency: "CNY", qty: 100, agentPct: 5, shipping: 600, dutyPct: 4, other: 200, delivery: 9 }, 0.55)!;
  assert.equal(l.landed, 38.22);
  assert.equal(l.cost, 47.22);
  assert.equal(landedCost({ price: 0, currency: "CNY", qty: 1, agentPct: 0, shipping: 0, dutyPct: 0, other: 0, delivery: 0 }, 1), null);
  assert.equal(landedCost({ price: 10, currency: "PLN", qty: 10, agentPct: -5, shipping: Number.NaN, dutyPct: 0, other: 0, delivery: 0 }, 1)!.cost, 10);
});

test("price picks keep only valid offers and need two on each side", () => {
  const g: PriceGroup = { keyword: "podświetlenie ambilight tv",
    buy: [{ name: "RGB neon strip", price: 66, sold: 2481 }, { name: "HDMI ambilight kit 55\"", price: 180, sold: 40 }, { name: "HDMI sync box ambient light", price: 210, sold: 12 }],
    sell: [{ name: "Ambilight TV 55 HDMI", price: 270 }, { name: "Podświetlenie HDMI do TV", price: 299 }, { name: "Taśma LED USB", price: 39 }] };
  const picks = parsePriceResponse({ keywords: [{ k: 0, product: "hdmi ambilight kit", buy: [1, 2, 2, 9], sell: [0, 1] }, { k: 5, product: "x", buy: [], sell: [] }] }, [g])!;
  assert.deepEqual(picks[0]!.buy, [1, 2]);
  const p = pricePair(g, picks[0]!);
  assert.equal(p.buy, 195);
  assert.equal(p.sell, 284.5);
  assert.equal(pricePair(g, { product: "x", buy: [0], sell: [0, 1] }).buy, null);
  assert.equal(parsePriceResponse({ nope: 1 }, [g]), null);
});

test("1688 search needs Chinese, and supplier picks keep only valid offers", () => {
  assert.deepEqual(parseSupplierQuery({ zh: " 吊扇灯 ", en: "ceiling fan light" }), { zh: "吊扇灯", en: "ceiling fan light" });
  assert.equal(parseSupplierQuery({ zh: "wentylator sufitowy", en: "x" }), null);
  assert.equal(parseSupplierQuery({ en: "x" }), null);
  assert.deepEqual(parseSupplierMatch({ picks: [2, 2, 0, 9, -1, 1.5, 1, 3, 4] }, 5), [2, 0, 1, 3, 4]);
  assert.deepEqual(parseSupplierMatch({ picks: [] }, 5), []);
  assert.equal(parseSupplierMatch({ nope: 1 }, 5), null);
});
