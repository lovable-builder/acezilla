import { test } from "node:test";
import assert from "node:assert/strict";
import { BING_COUNTRY, BingAdlibError, bingAdDetails, bingAdIsForDomain, bingAdUrl, bingSearchText, bingSimplerTerms, searchBingAds, searchBingAdvertisers } from "./bing-adlib";

const res = (status: number, b: unknown) => ({ ok: status < 400, status, json: async () => b }) as Response;
function router(handler: (url: string, i: number) => Response) {
  const calls: string[] = [];
  const f = (async (url: string) => { calls.push(url); return handler(url, calls.length - 1); }) as unknown as typeof fetch;
  return { f, calls };
}
const ad = (id: number, extra: Record<string, unknown> = {}) => ({
  AdId: id, AdvertiserName: "QLF Brands", AdvertiserId: 4295292933, Title: "Czarny wentylator sufitowy LED", Description: "539.00 PLN",
  DisplayUrl: "lampyiswiatlo.pl", DestinationUrl: "https://www.lampyiswiatlo.pl/wentylator", AssetJson: "[{\"AssetType\":\"Image\",\"AssetUrl\":\"https://cdn.example.com/a.jpg\"}]", ...extra,
});

test("ads: Poland filter, words, count; image read from AssetJson; duplicates and bad ids dropped", async () => {
  const { f, calls } = router(() => res(200, { "@odata.count": 52, value: [ad(82876106534463), ad(82876106534463), ad(5, { AdId: "x" }), ad(74217346346211, { AssetJson: "", DestinationUrl: "javascript:alert(1)" })] }));
  const r = await searchBingAds({ text: "wentylator sufitowy", country: BING_COUNTRY.PL, limit: 24 }, { fetch: f });
  assert.equal(calls[0], "https://adlibrary.api.bingads.microsoft.com/api/v1/Ads?searchText=wentylator%20sufitowy&countryCodes=151&top=24");
  assert.equal(r.total, 52);
  assert.equal(r.ads.length, 2);
  assert.deepEqual(r.ads[0], { id: "82876106534463", advertiser: "QLF Brands", advertiserId: "4295292933", title: "Czarny wentylator sufitowy LED", description: "539.00 PLN", displayUrl: "lampyiswiatlo.pl", destinationUrl: "https://www.lampyiswiatlo.pl/wentylator", image: "https://cdn.example.com/a.jpg" });
  assert.equal(r.ads[1]!.image, null);
  assert.equal(r.ads[1]!.destinationUrl, null);
});

test("ads by advertiser: advertiserId is sent, no words", async () => {
  const { f, calls } = router(() => res(200, { value: [] }));
  const r = await searchBingAds({ advertiserId: "4295292933", country: 151 }, { fetch: f });
  assert.match(calls[0]!, /\/Ads\?advertiserId=4295292933&countryCodes=151&top=24$/);
  assert.deepEqual(r, { ads: [], total: 0 });
});

test("details: dates, impressions and Poland's share", async () => {
  const { f, calls } = router(() => res(200, { AdId: 1, AdDetails: { StartDate: "2026-01-20T00:00:00", EndDate: "2026-12-26", TotalImpressionsRange: "1M - 2.5M", ImpressionsByCountry: [{ Country: "Germany", ImpressionShare: "20.0%" }, { Country: "Poland", ImpressionShare: "80.0%" }] } }));
  const d = await bingAdDetails("82876106534463", "Poland", { fetch: f });
  assert.match(calls[0]!, /Ads\(82876106534463\)\?\$expand=AdDetails\(%24expand%3DImpressionsByCountry\)$/);
  assert.deepEqual(d, { started: "2026-01-20", ended: "2026-12-26", impressions: "1M - 2.5M", countryShare: 80 });
  assert.equal(await bingAdDetails("abc", "Poland", { fetch: f }), null);
  const gone = router(() => res(404, {}));
  assert.equal(await bingAdDetails("123456", "Poland", { fetch: gone.f }), null);
});

test("advertisers: name search", async () => {
  const { f, calls } = router(() => res(200, { value: [{ AdvertiserId: 4295292933, AdvertiserName: "QLF Brands", AdvertiserCountry: "Netherlands", IsVerified: true }, { AdvertiserName: "no id" }] }));
  const a = await searchBingAdvertisers("QLF", { fetch: f });
  assert.match(calls[0]!, /Advertisers\?searchText=QLF&top=10$/);
  assert.deepEqual(a, [{ id: "4295292933", name: "QLF Brands", country: "Netherlands", verified: true }]);
});

test("retries 429 and 5xx, then a plain error", async () => {
  const ok = router((_u, i) => res(i === 0 ? 503 : i === 1 ? 429 : 200, { value: [ad(123456)] }));
  assert.equal((await searchBingAds({ text: "x" }, { fetch: ok.f, maxRetries: 2, wait429Ms: 1 })).ads.length, 1);
  assert.equal(ok.calls.length, 3);
  const busy = router(() => res(429, {}));
  await assert.rejects(searchBingAds({ text: "x" }, { fetch: busy.f, maxRetries: 0 }), (e: Error) => e instanceof BingAdlibError && e.status === 429 && /busy/.test(e.message));
});

test("domain match and ad link", () => {
  assert.equal(bingAdIsForDomain({ displayUrl: "www.lampyiswiatlo.pl/oswietlenie", destinationUrl: null }, "lampyiswiatlo.pl"), true);
  assert.equal(bingAdIsForDomain({ displayUrl: "ebay.pl", destinationUrl: "https://sklep.lampyiswiatlo.pl/x" }, "lampyiswiatlo.pl"), true);
  assert.equal(bingAdIsForDomain({ displayUrl: "notlampyiswiatlo.pl", destinationUrl: null }, "lampyiswiatlo.pl"), false);
  assert.equal(bingAdUrl("42"), "https://adlibrary.ads.microsoft.com/ad/42");
});

test("search text: Polish letters folded, odd characters dropped (Microsoft refuses them)", async () => {
  assert.equal(bingSearchText("Wentylator sufitowy z oświetleniem"), "Wentylator sufitowy z oswietleniem");
  assert.equal(bingSearchText("Łódź  żółć, ŚWIATŁO!"), "Lodz zolc SWIATLO");
  assert.equal(bingSearchText("electroprime.pl"), "electroprime.pl");
  const { f, calls } = router(() => res(200, { value: [] }));
  await searchBingAds({ text: "lampa ścienna" }, { fetch: f });
  await searchBingAdvertisers("Lampy i Światło", { fetch: f });
  assert.match(calls[0]!, /searchText=lampa%20scienna&/);
  assert.match(calls[1]!, /searchText=Lampy%20i%20Swiatlo&/);
});

test("simpler terms for a keyword that found nothing", () => {
  assert.deepEqual(bingSimplerTerms("wentylator sufitowy z oświetleniem"), ["wentylator sufitowy", "wentylator"]);
  assert.deepEqual(bingSimplerTerms("lampa led"), ["lampa"]);
  assert.deepEqual(bingSimplerTerms("led tv"), []);
  assert.deepEqual(bingSimplerTerms("wentylator"), []);
});
