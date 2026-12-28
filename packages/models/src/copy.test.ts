import { test } from "node:test";
import assert from "node:assert/strict";
import { cleanListing, compareListings, hasPhrase, listingRef, parseListingAdvice, parseListingAnalysis, photoKey, readListingFacts, uniquePhotos, type ListingFacts } from "./copy-listing";
import { adBreakdown, adRef, cleanAd, cleanLanding, parseLibraryDate } from "./copy-ad";

const L = (p: Partial<ListingFacts>): ListingFacts => ({ title: "", price: null, currency: null, images: [], description: "", headings: [], bullets: [], params: [], url: null, delivery: null, rating: null, reviews: null, sold: null, ...p });

test("listing addresses: only the four shops, normalised, anything else refused", () => {
  assert.deepEqual(listingRef("https://allegro.pl/oferta/wentylator-sufitowy-led-19175382702?bi_s=x"), { source: "allegro", id: "19175382702", url: "https://allegro.pl/oferta/19175382702" });
  assert.deepEqual(listingRef("https://www.amazon.de/Some-Name/dp/b0dr49hmgk/ref=sr_1"), { source: "amazon", id: "B0DR49HMGK", url: "https://www.amazon.de/dp/B0DR49HMGK" });
  assert.equal(listingRef("https://pl.aliexpress.com/item/1005012983561556.html?spm=1")?.id, "1005012983561556");
  assert.equal(listingRef("https://www.ceneo.pl/200541908")?.source, "ceneo");
  assert.equal(listingRef("http://allegro.pl/oferta/19175382702"), null);
  assert.equal(listingRef("https://allegro.pl.evil.com/oferta/19175382702"), null);
  assert.equal(listingRef("https://allegro.pl/events/clicks?redirect=x"), null);
});

test("phrases match word starts and Polish endings, not parts of other words", () => {
  assert.ok(hasPhrase("Wentylatory sufitowe z oświetleniem LED", "wentylator sufitowy"));
  assert.ok(hasPhrase("Lampa z OŚWIETLENIEM", "oświetlenie"));
  assert.ok(!hasPhrase("Lampa stołowa", "wentylator"));
  assert.ok(!hasPhrase("ultraled lamp", "led"));
});

test("cleaning a scanned listing: photos only from the shops' image hosts, numbers clamped, empty title refused", () => {
  const c = cleanListing({ title: "  Wentylator   LED ", price: 349.5, currency: "PLN", images: ["https://a.allegroimg.com/1.jpg", "https://evil.com/x.jpg", "javascript:1"], params: [{ name: "Moc", value: "42 W" }, { name: "", value: "x" }], rating: 9, reviews: 120 });
  assert.equal(c?.title, "Wentylator LED");
  assert.deepEqual(c?.images, ["https://a.allegroimg.com/1.jpg"]);
  assert.deepEqual(c?.params, [{ name: "Moc", value: "42 W" }]);
  assert.equal(c?.rating, null);
  assert.equal(cleanListing({ title: "" }), null);
});

test("comparison: missing search words and parameters, price gap, who leads", () => {
  const theirs = L({ title: "Wentylator sufitowy z oświetleniem LED pilot 3 prędkości cichy", images: ["a", "b", "c", "d", "e", "f"], params: [{ name: "Moc", value: "42 W" }, { name: "Średnica", value: "107 cm" }], price: 300, delivery: "Darmowa dostawa", reviews: 400, rating: 4.8, bullets: ["a", "b", "c"] });
  const yours = L({ title: "Wentylator LED", images: ["a", "b"], params: [{ name: "moc", value: "40 W" }], price: 360, reviews: 3 });
  const c = compareListings(theirs, yours, ["wentylator sufitowy", "oświetleniem", "pilot", "wentylator"]);
  assert.deepEqual(c.missingWords, ["wentylator sufitowy", "oświetleniem", "pilot"]);
  assert.deepEqual(c.missingParams, ["Średnica"]);
  const row = (id: string) => c.rows.find((r) => r.id === id)!;
  assert.equal(row("photos").lead, "theirs");
  assert.equal(row("price").lead, "theirs");
  assert.match(row("price").tip ?? "", /20% dearer/);
  assert.equal(row("delivery").lead, "theirs");
  assert.ok(c.score >= 0 && c.score < 30);
});

test("AI listing advice: titles cut to Allegro's 75 characters at a whole word; empty answers refused", () => {
  const a = parseListingAdvice({ whyTheySell: ["More photos"], titles: ["Wentylator sufitowy z oświetleniem LED i pilotem, cichy, 3 prędkości, timer, czarny matowy"], descriptionOutline: [], paramsToFill: [], photos: [], priceDelivery: "" });
  assert.ok(a && a.titles[0]!.length <= 75 && !a.titles[0]!.endsWith(" "));
  assert.equal(parseListingAdvice({ whyTheySell: [], titles: [] }), null);
});

test("ad addresses: Meta, TikTok and Bing library ads only", () => {
  assert.deepEqual(adRef("https://www.facebook.com/ads/library/?id=2284199879111807"), { source: "meta_ad", id: "2284199879111807", url: "https://www.facebook.com/ads/library/?id=2284199879111807" });
  assert.equal(adRef("https://library.tiktok.com/ads/detail/?ad_id=1885693955291297")?.source, "tiktok_ad");
  assert.equal(adRef("https://adlibrary.ads.microsoft.com/ad/71743341851687")?.id, "71743341851687");
  assert.equal(adRef("https://www.facebook.com/somepage"), null);
});

test("library dates in Polish, English and German", () => {
  assert.equal(parseLibraryDate("19 lis 2026"), "2026-11-19");
  assert.equal(parseLibraryDate("Nov 19, 2026"), "2026-11-19");
  assert.equal(parseLibraryDate("3. Dez. 2025"), "2025-12-03");
  assert.equal(parseLibraryDate("yesterday"), null);
});

test("ad breakdown: hook, angle, offers from ad and landing page, run time as a hint, audience, landing promise check", () => {
  const ad = cleanAd({ platform: "meta", texts: ["Brama daleko od gniazdka? Zamontuj kamerę na akumulatorze. Za 477,76 zł. Bezpłatna dostawa DPD. 24 miesiące gwarancji."], cta: "Kup teraz", landing: "https://electroprime.pl/kamera", started: "19 lis 2026", reach: 52000, ages: [{ band: "25-34", value: "18%" }, { band: "45-54", value: "31%" }], gender: { women: "40%", men: "60%" }, countries: ["Polska"] })!;
  const landing = cleanLanding({ url: "https://electroprime.pl/kamera", title: "Kamera", prices: ["477,76 zł"], delivery: ["Darmowa dostawa"], guarantee: ["24 miesiące gwarancji"], discounts: [], bundles: [], urgency: [], reviews: ["4,8 / 5"], payments: ["BLIK"] });
  const b = adBreakdown(ad, landing, "2026-12-28");
  assert.equal(b.hook, "Brama daleko od gniazdka?");
  assert.equal(b.angle, "free_shipping");
  assert.ok(b.offers.includes("free or fast delivery") && b.offers.includes("guarantee or easy returns"));
  assert.equal(b.runDays, 39);
  assert.match(b.signal, /past the usual test period/);
  assert.match(b.audience ?? "", /45-54.*mostly men.*Polska.*reach 52,000/);
  assert.match(b.landingMatch[0]!, /shows the ad's price 477,76zł/);
});

test("ads and landing pages: private and non-https addresses dropped", () => {
  assert.equal(cleanAd({ texts: ["x".repeat(50)], landing: "https://192.168.1.1/x" })?.landing, null);
  assert.equal(cleanLanding({ url: "http://shop.pl" }), null);
  assert.equal(cleanAd({ texts: [] }), null);
});

test("the same photo in several sizes counts once, at full size", () => {
  const a = "https://m.media-amazon.com/images/I/71Ab+cD-XyL";
  assert.deepEqual(uniquePhotos([`${a}._AC_SX466_.jpg`, `${a}._AC_SL1500_.jpg`, `${a}._AC_US40_.jpg`, "https://m.media-amazon.com/images/I/61Zz9.jpg"]),
    [`${a}.jpg`, "https://m.media-amazon.com/images/I/61Zz9.jpg"]);
  assert.equal(photoKey("https://a.allegroimg.com/s512/1162a5/abc123"), photoKey("https://a.allegroimg.com/original/1162a5/abc123"));
  assert.equal(photoKey("https://ae01.alicdn.com/kf/Sabc.jpg_640x640.jpg_.webp"), photoKey("https://ae01.alicdn.com/kf/Sabc.jpg"));
});

test("their product page on its own: counted facts and the search words in and missing from the title", () => {
  const r = readListingFacts(L({ title: "Wentylator sufitowy LED z pilotem", images: ["a", "b"], description: "x".repeat(200), price: 349, reviews: 150, rating: 4.8 }), ["wentylator sufitowy", "z oświetleniem", "pilot"]);
  assert.deepEqual(r.wordsIn, ["wentylator sufitowy", "pilot"]);
  assert.deepEqual(r.wordsOut, ["z oświetleniem"]);
  assert.equal(r.rows.find((x) => x.id === "words")?.value, "2 of 3");
  assert.match(r.rows.find((x) => x.id === "photos")?.note ?? "", /Few photos/);
  assert.equal(r.rows.find((x) => x.id === "reviews")?.value, "150 · 4.8/5");
  assert.equal(r.rows.some((x) => x.id === "sold"), false);
  assert.equal(parseListingAnalysis({ whyItSells: [], weakSpots: ["x"] }), null);
  assert.deepEqual(parseListingAnalysis({ whyItSells: [" 12 photos "], weakSpots: ["thin text"], buyerAngle: "Home owners", keyWords: ["led"] }), { whyItSells: ["12 photos"], weakSpots: ["thin text"], buyerAngle: "Home owners", keyWords: ["led"] });
});
