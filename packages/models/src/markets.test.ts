import { test } from "node:test";
import assert from "node:assert/strict";
import { MARKETS, forMarket, isMarketCode, localizePrompt, marketOf } from "./markets";

test("falls back to Poland for unknown or missing countries", () => {
    assert.equal(marketOf(undefined).code, "PL");
    assert.equal(marketOf("FR").code, "PL");
    assert.equal(marketOf("DE").name, "Germany");
    assert.equal(isMarketCode("DE"), true);
    assert.equal(isMarketCode("EG"), false);
});
test("leaves Polish prompts alone and renames the market for Germany", () => {
    const p = "Polish shoppers in Poland type on Allegro (Poles pay in PLN, with Polish letters). Poland's biggest.";
    assert.equal(localizePrompt(p, MARKETS.PL), p);
    assert.equal(localizePrompt(p, MARKETS.DE), "German shoppers in Germany type on Amazon.de (Germans pay in EUR, with German spelling). Germany's biggest.");
});
test("only scans the shops that exist in the market", () => {
    assert.ok(!MARKETS.DE.shops.includes("allegro"));
    assert.ok(!MARKETS.DE.shops.includes("ceneo"));
    assert.ok(MARKETS.PL.shops.includes("allegro"));
});

test("keeps ad libraries and forums in every market but drops missing shops", () => {
  assert.deepEqual(forMarket(["allegro", "amazon", "meta_ads", "ceneo", "forums"], MARKETS.DE), ["amazon", "meta_ads", "forums"]);
  assert.deepEqual(forMarket(["allegro", "meta_ads"], MARKETS.PL), ["allegro", "meta_ads"]);
});
