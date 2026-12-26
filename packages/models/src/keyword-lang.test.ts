import { test } from "node:test";
import assert from "node:assert/strict";
import { parsePolishKeywords, surelyPolish } from "./keyword-lang";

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
