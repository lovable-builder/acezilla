import { test } from "node:test";
import assert from "node:assert/strict";
import { FirecrawlError, alexandriaRead, chartCall, chartMoves, decodeEntities, parseBought, parseChart, readChart, type ChartItem } from "./firecrawl";

const res = (status: number, b: unknown) => ({ ok: status < 400, status, json: async () => b }) as Response;
function router(handler: (body: any, i: number) => Response) {
  const calls: { url: string; init: RequestInit; body: any }[] = [];
  const f = (async (url: string, init: RequestInit) => { const body = JSON.parse(String(init.body)); calls.push({ url, init, body }); return handler(body, calls.length - 1); }) as unknown as typeof fetch;
  return { f, calls };
}
const wrap = (data: unknown) => ({ success: true, data: { alexandria: [{ provider: "x", capability: "y", data }] } });

test("calls: each source asks the right reader", () => {
  assert.deepEqual(chartCall({ source: "amazon_us_new", category: "home", arg: "home-garden" }), { provider: "amazon-com", capability: "products/bestsellers", options: { department: "home-garden", list_type: "new-releases" } });
  assert.deepEqual(chartCall({ source: "amazon_de", category: "lighting", arg: "213083031" }).options, { node: "213083031", sort: "exact-aware-popularity-rank" });
  assert.deepEqual(chartCall({ source: "aliexpress_pl", category: "led", arg: "led" }).options, { query: "led", country: "PL", sort: "orders" });
});

test("read: POSTs to /v2/scrape with the key, unwraps data.alexandria[0].data", async () => {
  const { f, calls } = router(() => res(200, wrap({ results: [{ asin: "B0DHCTWWRG", rank: 1, title: "Hat Organizer", price: { amount: 12.99, currency: "USD" }, rating: 4.1, rating_count: 5582, image_url: "https://img/a.jpg", url: "https://www.amazon.com/dp/B0DHCTWWRG" }] })));
  const items = await readChart("fc-test", { source: "amazon_us_best", category: "home", arg: "home-garden" }, { fetch: f });
  assert.equal(calls[0]!.url, "https://api.firecrawl.dev/v2/scrape");
  assert.equal((calls[0]!.init.headers as Record<string, string>).Authorization, "Bearer fc-test");
  assert.deepEqual(calls[0]!.body, { alexandria: { provider: "amazon-com", capability: "products/bestsellers", options: { department: "home-garden", list_type: "bestsellers" } } });
  assert.deepEqual(items, [{ id: "B0DHCTWWRG", title: "Hat Organizer", rank: 1, url: "https://www.amazon.com/dp/B0DHCTWWRG", image: "https://img/a.jpg", price: 12.99, currency: "USD", rating: 4.1, reviews: 5582, sold: null }]);
});

test("read: retries 429 then succeeds; reader errors and HTTP errors are thrown; no key fails early", async () => {
  const r1 = router((_, i) => (i === 0 ? res(429, {}) : res(200, wrap({ items: [] }))));
  assert.deepEqual(await alexandriaRead("k", chartCall({ source: "aliexpress_de", category: "led", arg: "led" }), { fetch: r1.f, waitMs: 1 }), { items: [] });
  assert.equal(r1.calls.length, 2);
  const r2 = router(() => res(200, { success: true, data: { alexandria: [{ error: { code: "THIRD_PARTY_DATA_TERMS_REQUIRED", message: "Accept the terms" } }] } }));
  await assert.rejects(alexandriaRead("k", chartCall({ source: "amazon_de", category: "x", arg: "1" }), { fetch: r2.f }), (e: FirecrawlError) => e.code === "THIRD_PARTY_DATA_TERMS_REQUIRED" && /terms/.test(e.message));
  const r3 = router(() => res(402, { error: "Insufficient credits" }));
  await assert.rejects(alexandriaRead("k", chartCall({ source: "amazon_de", category: "x", arg: "1" }), { fetch: r3.f, maxRetries: 0 }), (e: FirecrawlError) => e.status === 402 && e.message === "Insufficient credits");
  await assert.rejects(alexandriaRead("", chartCall({ source: "amazon_de", category: "x", arg: "1" })), /FIRECRAWL_API_KEY/);
});

test("parse Amazon US: untitled ranks (31-50) and bad ids dropped, listed rank kept", () => {
  const items = parseChart("amazon_us_new", { results: [{ asin: "B0AAAAAAAA", rank: 1, title: "A", price: { amount: null } }, { asin: "B0BBBBBBBB", rank: 31, title: null }, { asin: "<x>", rank: 2, title: "Bad" }, { asin: "B0CCCCCCCC", rank: 3, title: "C" }] });
  assert.deepEqual(items.map((i) => [i.id, i.rank]), [["B0AAAAAAAA", 1], ["B0CCCCCCCC", 3]]);
});

test("parse Amazon.de: sponsored and Amazon services (no price, no rating) dropped; rank counts real places", () => {
  const items = parseChart("amazon_de", { results: [
    { asin: "B0FKNF7SQ6", title: "Alexa+", price: { amount: null }, rating: null },
    { asin: "B0DJGCX6Q2", title: "Fire TV Stick", price: { amount: 64.99, currency: "EUR" }, rating: 4.4, rating_count: 10808, sponsored: false },
    { asin: "B0BHPN3CDQ", title: "Gesponserte Anzeige – Drucker", price: { amount: 109.99, currency: "EUR" }, rating: 4.4, sponsored: true },
    { asin: "B00LH3DMUO", title: "Batterien", price: { amount: 9.01, currency: "EUR" }, rating: 4.6, rating_count: 868064 },
    { asin: "B00LH3DMUO", title: "Batterien again", price: { amount: 9.01, currency: "EUR" }, rating: 4.6 },
  ] });
  assert.deepEqual(items.map((i) => [i.id, i.rank, i.reviews]), [["B0DJGCX6Q2", 1, 10808], ["B00LH3DMUO", 2, 868064]]);
});

test("parse AliExpress: sold count, image field, entities decoded, sponsored dropped", () => {
  const items = parseChart("aliexpress_pl", { items: [
    { product_id: "1005007914556601", title: "Taśma LED &amp; pilot", price: { amount: 11.59, currency: "PLN" }, rating: 4.5, sold_count: 100000, image: "https://ae/a.jpg", url: "https://pl.aliexpress.com/item/1005007914556601.html" },
    { product_id: "1005000000000001", title: "Ad", sponsored: true, sold_count: 5 },
  ] });
  assert.equal(items.length, 1);
  assert.deepEqual(items[0], { id: "1005007914556601", title: "Taśma LED & pilot", rank: 1, url: "https://pl.aliexpress.com/item/1005007914556601.html", image: "https://ae/a.jpg", price: 11.59, currency: "PLN", rating: 4.5, reviews: null, sold: 100000 });
  assert.deepEqual(parseChart("aliexpress_de", null), []);
  assert.equal(decodeEntities("m&oacute;wią &#8222;x&#x201D; &bogus;"), "mówią „x” &bogus;");
});

test("moves: climbed, lost, new, sold gain and weeks on the list; first read marks nothing new", () => {
  const it = (id: string, rank: number, sold: number | null = null): ChartItem => ({ id, title: id, rank, sold, url: null, image: null, price: null, currency: null, rating: null, reviews: null });
  const prev = [it("A", 5, 1000), it("B", 1), it("C", 2)];
  const cur = [it("A", 2, 3000), it("B", 4), it("D", 1)];
  const m = chartMoves(cur, prev, [prev, [it("A", 9)]]);
  assert.deepEqual(m.get("A"), { rankChange: 3, isNew: false, soldGain: 2000, weeks: 3 });
  assert.deepEqual(m.get("B"), { rankChange: -3, isNew: false, soldGain: null, weeks: 2 });
  assert.deepEqual(m.get("D"), { rankChange: null, isNew: true, soldGain: null, weeks: 1 });
  assert.equal(chartMoves(cur, null).get("D")!.isNew, false);
});

test("Amazon.pl: search sorted by best sellers, monthly 'bought' figure read, sponsored dropped", () => {
  assert.deepEqual(chartCall({ source: "amazon_pl", category: "lighting", arg: "oświetlenie led" }), { provider: "amazon-marketplaces", capability: "products/search", options: { query: "oświetlenie led", marketplace: "amazon.pl", sort: "best_sellers" } });
  const items = parseChart("amazon_pl", { organic_results: [
    { position: 1, asin: "B000000AD1", title: "Ad lamp", sponsored: true, extracted_price: 10 },
    { position: 2, asin: "B0GCJFZHVQ", title: "GOODEA Magnetyczne Lampki Nocne", sponsored: null, extracted_price: 35.99, price: "35,99 zł", rating: 4.6, reviews: 378, bought_last_month: "300+ kupionych w ciągu ostatniego miesiąca", link_clean: "https://www.amazon.pl/x/dp/B0GCJFZHVQ/", thumbnail: "https://m.media-amazon.com/images/I/51Qw.jpg" },
  ] });
  assert.deepEqual(items, [{ id: "B0GCJFZHVQ", title: "GOODEA Magnetyczne Lampki Nocne", rank: 1, url: "https://www.amazon.pl/x/dp/B0GCJFZHVQ/", image: "https://m.media-amazon.com/images/I/51Qw.jpg", price: 35.99, currency: "PLN", rating: 4.6, reviews: 378, sold: null, monthly: 300 }]);
  assert.equal(parseBought("1 tys.+ kupionych w ciągu ostatniego miesiąca"), 1000);
  assert.equal(parseBought("2K+ bought in past month"), 2000);
  assert.equal(parseBought("1,5 tys.+ kupionych"), 1500);
  assert.equal(parseBought(null), null);
  assert.equal(parseBought("bestseller"), null);
});

test("read: a 429 waits as long as Firecrawl asks", async () => {
  const { f, calls } = router((_, i) => (i === 0 ? res(429, { error: "Rate limit exceeded. please retry after 0s, resets at …" }) : res(200, wrap({ items: [] }))));
  const t = Date.now();
  await alexandriaRead("k", chartCall({ source: "aliexpress_pl", category: "led", arg: "led" }), { fetch: f, waitMs: 1 });
  assert.equal(calls.length, 2);
  assert.ok(Date.now() - t < 900, "0s asked: waits only the extra second");
});
