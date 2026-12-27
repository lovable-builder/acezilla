import { test } from "node:test";
import assert from "node:assert/strict";
import { parseNicheKeywords, parsePolishKeywords, surelyPolish } from "./keyword-lang";

test("Polish letters mark a keyword as Polish without asking the AI", () => {
  assert.equal(surelyPolish("wentylator sufitowy z oświetleniem"), true);
  assert.equal(surelyPolish("ceiling fan with light"), false);
});

test("parse: lower case, no duplicates, at most 4 alternatives, empty polish is rejected", () => {
  const p = parsePolishKeywords({ language: "other", polish: "Wentylator Sufitowy", alternatives: ["wentylator sufitowy", "Wiatrak sufitowy", "wentylator sufitowy z lampą", "a", "b", "c"] })!;
  assert.equal(p.language, "other");
  assert.equal(p.polish, "wentylator sufitowy");
  assert.deepEqual(p.alternatives, ["wiatrak sufitowy", "wentylator sufitowy z lampą", "a", "b"]);
  assert.equal(parsePolishKeywords({ language: "pl", polish: "", alternatives: [] }), null);
  assert.equal(parsePolishKeywords({ language: "PL", polish: "pilot do tv", alternatives: [] })!.language, "pl");
});

test("niche keywords for a new market keep only known slugs, clean words and at most 6", () => {
  const raw = { niches: [
    { slug: "ceiling-fans", keywords: ["Deckenventilator", "deckenventilator mit licht", "deckenventilator", "x", "a1", "a2", "a3", "a4", "a5"] },
    { slug: "made-up", keywords: ["foo"] },
    { slug: "tv-ambient", keywords: [] },
  ] };
  assert.deepEqual(parseNicheKeywords(raw, ["ceiling-fans", "tv-ambient"]), [{ slug: "ceiling-fans", keywords: ["deckenventilator", "deckenventilator mit licht", "a1", "a2", "a3", "a4"] }]);
  assert.equal(parseNicheKeywords({ niches: "no" }, ["ceiling-fans"]), null);
});
