import { NextResponse, after } from "next/server";
import { adMentions, adRef, adSearchTerm, cleanAd, cleanLanding, cleanListing, listingRef, marketOf, parseTrendsWeekly, tiktokAdvertiserMatches, trendsFallbacks, weekStart } from "@acezilla/models";
import { likeExact } from "@/lib/explorer";
import { matchPrices, matchSuppliers } from "@/lib/opportunities";
import { createAdminClient } from "@/lib/supabase/admin";
import { scannerFamily, workspaceForToken } from "@/lib/scanner";
import { asDomain, brandOf } from "@/lib/domain";

export const dynamic = "force-dynamic";

const int = (v: unknown, max = 1e9) => (typeof v === "number" && Number.isFinite(v) && v >= 0 && v <= max ? Math.round(v) : null);
/** Only https links to the sites the scanner reads, so a stored link can never point somewhere unexpected. */
const LINK_HOSTS = /(^|\.)(allegro\.pl|allegroimg\.com|amazon\.pl|media-amazon\.com|ssl-images-amazon\.com|aliexpress\.com|aliexpress-media\.com|alicdn\.com|1688\.com|facebook\.com|fbcdn\.net|google\.com|googlesyndication\.com|ytimg\.com|tiktok\.com|tiktokcdn\.com|ceneo\.pl|ceneostatic\.pl|elektroda\.pl|wykop\.pl|reddit\.com)$/;
const link = (v: unknown) => { if (typeof v !== "string" || v.length > 600) return null; try { const u = new URL(v); return u.protocol === "https:" && LINK_HOSTS.test(u.hostname) ? u.toString() : null; } catch { return null; } };
const num = (v: unknown, max = 1e7) => (typeof v === "number" && Number.isFinite(v) && v >= 0 && v <= max ? Math.round(v * 100) / 100 : null);

/** Daily ECB rate from one currency to another, cached for 12 hours per server instance. null when it cannot be fetched: then prices are left out rather than stored in the wrong currency. */
const rates = new Map<string, { rate: number; at: number }>();
async function fxRate(from: string, to: string): Promise<number | null> {
  if (from === to) return 1;
  if (!/^[A-Z]{3}$/.test(from) || !/^[A-Z]{3}$/.test(to)) return null;
  const key = `${from}>${to}`, hit = rates.get(key);
  if (hit && Date.now() - hit.at < 12 * 3600e3) return hit.rate;
  try {
    const res = await fetch(`https://api.frankfurter.app/latest?from=${from}&to=${to}`, { signal: AbortSignal.timeout(5000) });
    const j = (await res.json()) as { rates?: Record<string, number> };
    const rate = j.rates?.[to];
    if (typeof rate !== "number" || !(rate > 0)) return null;
    rates.set(key, { rate, at: Date.now() });
    return rate;
  } catch { return null; }
}

/** The browser scanner hands back what it saw for one keyword. Everything is checked and clamped: this endpoint is open to anyone holding a token. */
export async function POST(req: Request) {
  const tokenWs = await workspaceForToken(req);
  if (!tokenWs) return NextResponse.json({ error: "Invalid token" }, { status: 401 });
  let body: Record<string, unknown>;
  try { body = (await req.json()) as Record<string, unknown>; } catch { return NextResponse.json({ error: "Bad JSON" }, { status: 400 }); }
  const admin = createAdminClient();
  const requestId = typeof body.requestId === "string" ? body.requestId : "";
  // The job may belong to one of the token's market workspaces (Germany research); results are saved there.
  const family = await scannerFamily(tokenWs);
  const { data: request } = await admin.from("scan_request").select("id,workspace_id,keyword,category_id,status,marketplace,competitor,search_term,geo").eq("id", requestId).in("workspace_id", [...family.keys()]).maybeSingle();
  const ws = (request?.workspace_id as string | undefined) ?? tokenWs;
  if (!request) return NextResponse.json({ error: "Unknown request" }, { status: 404 });
  if (request.status === "done") return NextResponse.json({ ok: true });
  // The scanner opened the page: the app shows it as "scanning now".
  if (body.stage === "started") {
    await admin.from("scan_request").update({ started_at: new Date().toISOString() }).eq("id", request.id).eq("status", "claimed");
    return NextResponse.json({ ok: true });
  }

  if (body.ok !== true) {
    await admin.from("scan_request").update({ status: "failed", error: String(body.error ?? "Scan failed").slice(0, 200), completed_at: new Date().toISOString() }).eq("id", request.id);
    return NextResponse.json({ ok: true });
  }
  // Copy tab: one listing, one ad's detail page, or the page that ad links to. The address is in search_term; the keyword is
  // the item's key ("allegro:123", "meta_ad:456") so the landing page can be filed under its ad.
  if (request.marketplace === "listing" || request.marketplace === "ad_detail" || request.marketplace === "landing") {
    const now = new Date().toISOString();
    const url = typeof request.search_term === "string" ? request.search_term : "";
    const fail = async (error: string) => { await admin.from("scan_request").update({ status: "failed", error, completed_at: now }).eq("id", request.id); return NextResponse.json({ ok: true }); };
    let row: { source: string; external_id: string; url: string | null; data: unknown } | null = null;
    if (request.marketplace === "listing") {
      const ref = listingRef(url); const facts = cleanListing(body.detail);
      if (!ref || !facts) return fail("The listing page could not be read");
      row = { source: ref.source, external_id: ref.id, url: ref.url, data: facts };
    } else if (request.marketplace === "ad_detail") {
      const ref = adRef(url); const facts = cleanAd(body.detail);
      if (!ref || !facts) return fail("The ad page could not be read (it may have ended)");
      row = { source: ref.source, external_id: ref.id, url: ref.url, data: facts };
      // Then the page the ad sends people to, once per ad.
      if (facts.landing) {
        const key = `${ref.source}:${ref.id}`;
        const { data: busy } = await admin.from("scan_request").select("id").eq("workspace_id", ws).eq("marketplace", "landing").eq("keyword", key).in("status", ["pending", "claimed"]).limit(1);
        if (!busy?.length) await admin.from("scan_request").insert({ workspace_id: ws, category_id: null, keyword: key, marketplace: "landing", search_term: facts.landing });
      }
    } else {
      const facts = cleanLanding(body.detail);
      if (!facts || !/^(meta_ad|tiktok_ad|bing_ad):\d+$/.test(String(request.keyword))) return fail("The landing page could not be read");
      row = { source: "landing", external_id: String(request.keyword), url: facts.url, data: facts };
    }
    const { error: saveError } = await admin.from("listing_read").upsert({ workspace_id: ws, ...row, read_at: now }, { onConflict: "workspace_id,source,external_id" });
    if (saveError) return fail(`Could not save the result: ${saveError.message}`.slice(0, 200));
    await admin.from("scan_request").update({ status: "done", completed_at: now }).eq("id", request.id);
    return NextResponse.json({ ok: true });
  }
  // Google Trends read in your browser (the server is often blocked): the weekly series goes into the keyword's demand.
  if (request.marketplace === "google_trends") {
    const rows = Array.isArray(body.trend) ? body.trend.slice(0, 400) : [];
    const series = [...parseTrendsWeekly({ default: { timelineData: rows } })].filter(([, v]) => v >= 0 && v <= 100).sort(([x], [y]) => x.localeCompare(y));
    const now = new Date().toISOString();
    const asked = typeof request.search_term === "string" && request.search_term ? request.search_term : null;
    if (request.geo === "GB" || request.geo === "US" || request.geo === "PL" || request.geo === "DE") {
      // Coming from abroad: the lead market's series for the twin phrase of a Polish keyword (keyword = the Polish keyword),
      // or (geo PL) Poland's series for a niche keyword that has no Market research entry; neither touches keyword_check.
      const geo = request.geo as "GB" | "US" | "PL" | "DE";
      const atHome = geo === "PL" || geo === "DE";
      const { data: twin } = atHome ? { data: null } : await admin.from("keyword_twin").select("phrase").eq("workspace_id", ws).eq("keyword", request.keyword).eq("geo", geo).maybeSingle();
      const first = String(twin?.phrase ?? asked ?? request.keyword);
      const rising = (Array.isArray(body.rising) ? body.rising : []).slice(0, 25)
        .map((r: { query?: unknown; value?: unknown; breakout?: unknown }) => ({ query: String(r?.query ?? "").slice(0, 80), value: typeof r?.value === "number" ? r.value : null, breakout: r?.breakout === true }))
        .filter((r: { query: string }) => r.query.length >= 2);
      if (series.length < 20) {
        const chain = trendsFallbacks(first);
        const at = asked ? chain.indexOf(asked.toLowerCase()) : -1;
        const next = asked && asked.toLowerCase() !== first.toLowerCase() ? chain[at + 1] : chain[0];
        if (next) {
          await admin.from("scan_request").update({ status: "done", completed_at: now }).eq("id", request.id);
          await admin.from("scan_request").insert({ workspace_id: ws, category_id: null, keyword: request.keyword, marketplace: "google_trends", search_term: next, geo });
          return NextResponse.json({ ok: true });
        }
        await admin.from("scan_request").update({ status: "failed", error: `Too few Google searches in ${geo === "US" ? "the US" : geo === "PL" ? "Poland" : geo === "DE" ? "Germany" : "the UK"} for ${[first, ...chain].map((t) => `"${t}"`).join(", ")}`.slice(0, 200), completed_at: now }).eq("id", request.id);
        return NextResponse.json({ ok: true });
      }
      await admin.from("abroad_trend").upsert({ workspace_id: ws, keyword: request.keyword, geo, phrase: asked ?? first, trend: series, rising, read_at: now }, { onConflict: "workspace_id,keyword,geo" });
      await admin.from("scan_request").update({ status: "done", completed_at: now }).eq("id", request.id);
      return NextResponse.json({ ok: true });
    }
    if (series.length < 20) {
      // Too few searches for this exact phrase in the country: Trends sends an empty chart. Ask once more for the next
      // shorter phrase ("podświetlenie ambilight tv" -> "podświetlenie ambilight" -> "ambilight tv" -> "ambilight").
      const chain = trendsFallbacks(String(request.keyword));
      const next = chain[asked ? chain.indexOf(asked.toLowerCase()) + 1 : 0];
      if (next) {
        await admin.from("scan_request").update({ status: "done", completed_at: now }).eq("id", request.id);
        await admin.from("scan_request").insert({ workspace_id: ws, category_id: request.category_id, keyword: request.keyword, marketplace: "google_trends", search_term: next });
        return NextResponse.json({ ok: true });
      }
      const { data: wsRow } = await admin.from("workspace").select("country").eq("id", ws).maybeSingle();
      const tried = [String(request.keyword), ...chain].map((t) => `"${t}"`).join(", ");
      await admin.from("scan_request").update({ status: "failed", error: `Too few Google searches in ${marketOf(wsRow?.country as string | undefined).name} for ${tried}`.slice(0, 200), completed_at: now }).eq("id", request.id);
      return NextResponse.json({ ok: true });
    }
    const { data: kc } = await admin.from("keyword_check").select("id,demand").eq("workspace_id", ws).ilike("keyword", likeExact(String(request.keyword))).limit(5);
    for (const k of kc ?? []) {
      const { trendTerm: _old, ...rest } = ((k.demand as Record<string, unknown> | null) ?? {});
      await admin.from("keyword_check").update({ demand: { ...rest, trend: series, ...(asked ? { trendTerm: asked } : {}) } }).eq("id", k.id);
    }
    await admin.from("scan_request").update({ status: "done", completed_at: now }).eq("id", request.id);
    return NextResponse.json({ ok: true });
  }
  const raw = Array.isArray(body.offers) ? body.offers.slice(0, 60) : [];
  const all = raw.flatMap((o) => {
    const r = o as Record<string, unknown>;
    const id = typeof r.id === "string" && /^[\p{L}\p{N}_#.-]{2,60}$/u.test(r.id) ? r.id : null;
    if (!id) return [];
    return [{ id, name: String(r.name ?? "").slice(0, 120), price: num(r.price), sold: int(r.sold, 1e8), kind: r.soldKind === "total" ? "total" : r.soldKind === "recent" ? "recent" : null, reviews: int(r.reviews, 1e7), sponsored: r.sponsored === true, views: int(r.views, 1e13), url: link(r.url), image: link(r.image), rating: typeof r.rating === "number" && r.rating >= 1 && r.rating <= 5 ? Math.round(r.rating * 100) / 100 : null, started: typeof r.started === "string" && /^\d{4}-\d{2}-\d{2}$/.test(r.started) ? r.started : null, ended: typeof r.ended === "string" && /^\d{4}-\d{2}-\d{2}$/.test(r.ended) ? r.ended : null,
      // Forums: Google's snippet, the site and the date it shows. Ceneo: how many shops sell it, and the brand.
      ...(typeof r.text === "string" && r.text ? { text: r.text.slice(0, 300) } : {}), ...(typeof r.site === "string" ? { site: r.site.slice(0, 40) } : {}), ...(typeof r.when === "string" ? { when: r.when.slice(0, 20) } : {}),
      ...(int(r.shops, 1e5) !== null ? { shops: int(r.shops, 1e5) } : {}), ...(typeof r.brand === "string" && r.brand ? { brand: r.brand.slice(0, 60) } : {}) }];
  });
  // Every scan is either a Market research keyword (competitor is null) or a competitor lookup (the company name or website
  // typed under Competitors). TikTok's ad library searches "advertiser name or keyword": for a keyword every ad TikTok returns
  // counts, whoever the advertiser is; for a competitor only ads whose advertiser really matches are kept.
  const competitor = typeof request.competitor === "string" && request.competitor ? request.competitor : null;
  const isTikTok = request.marketplace === "tiktok_ads" && competitor !== null;
  // Meta's library search matches loose words, also ones it reads in images (store leaflets, unrelated services). For a
  // product keyword keep only ads whose text or advertiser really mentions it. Scanners older than 0.9.4 send no ad text:
  // those results are kept as they are.
  const isMetaProduct = request.marketplace === "meta_ads" && competitor === null && all.some((o) => "text" in o);
  // A competitor looked up on Meta: Meta's search also returns ads that only mention the words somewhere (leaflets, a car
  // service). Keep the ads that company really runs: the advertiser's name matches the company name (for a website, the
  // brand in the domain), or the ad text names the website.
  const isMetaCompetitor = request.marketplace === "meta_ads" && competitor !== null;
  // What the scanner actually typed: a simpler phrase on a retry (see below), otherwise the keyword.
  const searched = typeof request.search_term === "string" && request.search_term ? request.search_term : String(request.keyword);
  const site = competitor && asDomain(competitor) && competitor.includes(".") ? asDomain(competitor) : null;
  const ownAd = (o: (typeof all)[number]) => tiktokAdvertiserMatches(site ? brandOf(site) : competitor ?? "", o.name)
    || (site !== null && `${"text" in o ? o.text : ""}`.toLowerCase().includes(site));
  const offers = isTikTok ? all.filter((o) => tiktokAdvertiserMatches(String(request.keyword), o.name))
    : isMetaProduct ? all.filter((o) => adMentions(searched, `${o.name} ${"text" in o ? o.text : ""}`))
    : isMetaCompetitor ? all.filter(ownAd)
    : all;
  // Shops show prices in the currency your browser or account is set to (AliExpress in US$, Amazon.de in złoty for a Polish
  // browser). Prices are stored in the workspace's own currency (złoty for Poland, euro for Germany), and the price as the page
  // showed it is kept on each product (origPrice/origCurrency) so the page can show "US$7.99 ≈ 28.83 zł".
  // 1688 stays in yuan: the supplier matching converts it itself.
  if (request.marketplace !== "china_1688") {
    const { data: wsRow } = await admin.from("workspace").select("currency,country").eq("id", ws).maybeSingle();
    const target = String(wsRow?.currency ?? "PLN").toUpperCase();
    const homeDefault = request.marketplace === "allegro" || request.marketplace === "ceneo" ? "PLN" : target;
    const shown = typeof body.currency === "string" && /^[A-Za-z]{3}$/.test(body.currency) ? body.currency.toUpperCase() : homeDefault;
    if (shown !== target) {
      const rate = await fxRate(shown, target);
      for (const o of offers as { price: number | null; origPrice?: number | null; origCurrency?: string }[]) {
        if (o.price === null) continue;
        o.origPrice = o.price; o.origCurrency = shown;
        o.price = rate ? Math.round(o.price * rate * 100) / 100 : null;
      }
    }
  }
  // Ad pages can honestly show zero ads; a count alone is still a reading.
  // Meta's own "~N results" counts the loose matches too: scale it by the share of read ads that were really about the keyword.
  const metaTotal = int(body.offerTotal, 1e13);
  const total = (isTikTok || isMetaCompetitor) && offers.length < all.length ? offers.length
    : isMetaProduct && all.length && metaTotal !== null ? Math.round((metaTotal * offers.length) / all.length)
    : metaTotal;
  if (!offers.length && total === null) {
    await admin.from("scan_request").update({ status: "failed", error: "No offers were read from the page", completed_at: new Date().toISOString() }).eq("id", request.id);
    return NextResponse.json({ ok: true });
  }
  const prices = offers.map((o) => o.price).filter((p): p is number => p !== null).sort((a, b) => a - b);
  const median = prices.length ? prices[Math.floor(prices.length / 2)]! : null;
  const { error: saveError } = await admin.from("market_snapshot").insert({
    workspace_id: ws, category_id: request.category_id, marketplace: request.marketplace, keyword: request.keyword, competitor, week: weekStart(new Date()),
    offer_total: total, cards: offers.length, median_price: median, sponsored_share: offers.length ? Math.round((offers.filter((o) => o.sponsored).length / offers.length) * 100) / 100 : null, offers,
  });
  // A result that could not be stored is a failed scan, never a "done" one with nothing behind it.
  if (saveError) {
    console.error("scan-result: could not save", request.marketplace, saveError.message);
    await admin.from("scan_request").update({ status: "failed", error: `Could not save the result: ${saveError.message}`.slice(0, 200), completed_at: new Date().toISOString() }).eq("id", request.id);
    return NextResponse.json({ ok: false, error: "Could not save" });
  }
  await admin.from("scan_request").update({ status: "done", completed_at: new Date().toISOString() }).eq("id", request.id);
  // A 1688 search for Opportunities: the AI picks the offers that are the same product right after the result is saved.
  // Research you asked for: its like-for-like selling price (Opportunities) is worked out as soon as the Allegro/Amazon list arrives.
  if (competitor === null && (request.marketplace === "allegro" || request.marketplace === "amazon") && offers.length) {
    const keyword = String(request.keyword);
    after(async () => { try { await matchPrices(admin, ws, 1, keyword); } catch { /* Match now on Opportunities tries again */ } });
  }
  if (request.marketplace === "china_1688") after(async () => { try { await matchSuppliers(admin, ws, 2); } catch { /* the Opportunities page tries again */ } });
  // A long keyword that found no ads on Meta or TikTok is searched once more with a simpler phrase ("wentylator sufitowy z
  // oświetleniem" -> "wentylator z oświetleniem"); those ads are stored under the same keyword.
  if (competitor === null && !request.search_term && (request.marketplace === "meta_ads" || request.marketplace === "tiktok_ads") && offers.length === 0) {
    const simpler = adSearchTerm(String(request.keyword));
    if (simpler.toLowerCase() !== String(request.keyword).toLowerCase()) {
      await admin.from("scan_request").insert({ workspace_id: ws, category_id: request.category_id, keyword: request.keyword, marketplace: request.marketplace, search_term: simpler });
    }
  }
  // Market research only searches the keyword. Competitors are looked up on their own, under Competitors.
  return NextResponse.json({ ok: true });
}
