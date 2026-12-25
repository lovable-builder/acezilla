import { NextResponse, after } from "next/server";
import { metaAdvertisers, tiktokAdvertiserMatches, weekStart } from "@acezilla/models";
import { runTikTokApiScans, tiktokApiReady } from "@/lib/tiktok-adlib";
import { createAdminClient } from "@/lib/supabase/admin";
import { workspaceForToken } from "@/lib/scanner";

export const dynamic = "force-dynamic";

const int = (v: unknown, max = 1e9) => (typeof v === "number" && Number.isFinite(v) && v >= 0 && v <= max ? Math.round(v) : null);
/** Only https links to the sites the scanner reads, so a stored link can never point somewhere unexpected. */
const LINK_HOSTS = /(^|\.)(allegro\.pl|allegroimg\.com|amazon\.pl|media-amazon\.com|ssl-images-amazon\.com|aliexpress\.com|aliexpress-media\.com|alicdn\.com|facebook\.com|fbcdn\.net|google\.com|googlesyndication\.com|ytimg\.com|tiktok\.com|tiktokcdn\.com|ceneo\.pl|ceneostatic\.pl|elektroda\.pl|wykop\.pl|reddit\.com)$/;
const link = (v: unknown) => { if (typeof v !== "string" || v.length > 600) return null; try { const u = new URL(v); return u.protocol === "https:" && LINK_HOSTS.test(u.hostname) ? u.toString() : null; } catch { return null; } };
const num = (v: unknown, max = 1e7) => (typeof v === "number" && Number.isFinite(v) && v >= 0 && v <= max ? Math.round(v * 100) / 100 : null);

/** Daily ECB rate to PLN, cached for 12 hours per server instance. null when it cannot be fetched: then prices are left out rather than stored in the wrong currency. */
const rates = new Map<string, { rate: number; at: number }>();
async function toPln(currency: string): Promise<number | null> {
  if (currency === "PLN") return 1;
  if (!/^[A-Z]{3}$/.test(currency)) return null;
  const hit = rates.get(currency);
  if (hit && Date.now() - hit.at < 12 * 3600e3) return hit.rate;
  try {
    const res = await fetch(`https://api.frankfurter.app/latest?from=${currency}&to=PLN`, { signal: AbortSignal.timeout(5000) });
    const j = (await res.json()) as { rates?: { PLN?: number } };
    const rate = j.rates?.PLN;
    if (typeof rate !== "number" || !(rate > 0)) return null;
    rates.set(currency, { rate, at: Date.now() });
    return rate;
  } catch { return null; }
}

/** The browser scanner hands back what it saw for one keyword. Everything is checked and clamped: this endpoint is open to anyone holding a token. */
export async function POST(req: Request) {
  const ws = await workspaceForToken(req);
  if (!ws) return NextResponse.json({ error: "Invalid token" }, { status: 401 });
  let body: Record<string, unknown>;
  try { body = (await req.json()) as Record<string, unknown>; } catch { return NextResponse.json({ error: "Bad JSON" }, { status: 400 }); }
  const admin = createAdminClient();
  const requestId = typeof body.requestId === "string" ? body.requestId : "";
  const { data: request } = await admin.from("scan_request").select("id,keyword,category_id,status,marketplace").eq("id", requestId).eq("workspace_id", ws).maybeSingle();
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
  // TikTok's ad library matches advertiser NAMES only, so a product phrase brings unrelated companies ("Sp. z o.o." matches
  // "z"). Keep the ads whose advertiser really matches; TikTok's own total is then meaningless, so it becomes the count kept.
  const isTikTok = request.marketplace === "tiktok_ads";
  const offers = isTikTok ? all.filter((o) => tiktokAdvertiserMatches(String(request.keyword), o.name)) : all;
  // AliExpress may show dollars or euros depending on the browser; everything is stored in złoty.
  const currency = typeof body.currency === "string" ? body.currency.toUpperCase() : "PLN";
  if (currency !== "PLN") {
    const rate = await toPln(currency);
    for (const o of offers) o.price = rate && o.price !== null ? Math.round(o.price * rate * 100) / 100 : null;
  }
  // Ad pages can honestly show zero ads; a count alone is still a reading.
  const total = isTikTok && offers.length < all.length ? offers.length : int(body.offerTotal, 1e13);
  if (!offers.length && total === null) {
    await admin.from("scan_request").update({ status: "failed", error: "No offers were read from the page", completed_at: new Date().toISOString() }).eq("id", request.id);
    return NextResponse.json({ ok: true });
  }
  const prices = offers.map((o) => o.price).filter((p): p is number => p !== null).sort((a, b) => a - b);
  const median = prices.length ? prices[Math.floor(prices.length / 2)]! : null;
  await admin.from("market_snapshot").insert({
    workspace_id: ws, category_id: request.category_id, marketplace: request.marketplace, keyword: request.keyword, week: weekStart(new Date()),
    offer_total: total, cards: offers.length, median_price: median, sponsored_share: offers.length ? Math.round((offers.filter((o) => o.sponsored).length / offers.length) * 100) / 100 : null, offers,
  });
  await admin.from("scan_request").update({ status: "done", completed_at: new Date().toISOString() }).eq("id", request.id);
  if (request.marketplace === "google_search") await queueTransparency(admin, ws, request.category_id as string | null, offers.map((o) => o.id));
  // A keyword's Meta advertisers are the real competitors: check the same shops on TikTok (it searches by advertiser name).
  if (request.marketplace === "meta_ads" && !String(request.keyword).includes(".")) await queueTikTokFollowUp(admin, ws, request.category_id as string | null, metaAdvertisers(offers));
  return NextResponse.json({ ok: true });
}

/**
 * The shops bidding on a keyword in Google search, looked up on Google Ads Transparency by website, so their ads show up
 * under Competitor ads. Skips shops already waiting or checked in the last 14 days; at most 8 per keyword.
 */
async function queueTransparency(admin: ReturnType<typeof createAdminClient>, ws: string, categoryId: string | null, hosts: string[]) {
  const domains = [...new Set(hosts.filter((h) => /^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(h)))].slice(0, 8);
  if (!domains.length) return;
  const since = new Date(Date.now() - 14 * 86400e3).toISOString();
  const [{ data: waiting }, { data: recent }] = await Promise.all([
    admin.from("scan_request").select("keyword").eq("workspace_id", ws).eq("marketplace", "google_ads").in("status", ["pending", "claimed"]).in("keyword", domains),
    admin.from("market_snapshot").select("keyword").eq("workspace_id", ws).eq("marketplace", "google_ads").gte("scanned_at", since).in("keyword", domains),
  ]);
  const skip = new Set([...(waiting ?? []), ...(recent ?? [])].map((r) => String(r.keyword)));
  const rows = domains.filter((d) => !skip.has(d)).map((keyword) => ({ workspace_id: ws, category_id: categoryId, keyword, marketplace: "google_ads" }));
  if (rows.length) await admin.from("scan_request").insert(rows);
}

/**
 * The shops advertising a keyword on Meta, looked up on TikTok's ad library by name, so you see which real competitors also
 * advertise there. Skips names already waiting or checked in the last 14 days; at most 6 per keyword.
 */
async function queueTikTokFollowUp(admin: ReturnType<typeof createAdminClient>, ws: string, categoryId: string | null, names: string[]) {
  if (!names.length) return;
  const since = new Date(Date.now() - 14 * 86400e3).toISOString();
  const [{ data: waiting }, { data: recent }] = await Promise.all([
    admin.from("scan_request").select("keyword").eq("workspace_id", ws).eq("marketplace", "tiktok_ads").in("status", ["pending", "claimed"]).in("keyword", names),
    admin.from("market_snapshot").select("keyword").eq("workspace_id", ws).eq("marketplace", "tiktok_ads").gte("scanned_at", since).in("keyword", names),
  ]);
  const skip = new Set([...(waiting ?? []), ...(recent ?? [])].map((r) => String(r.keyword).toLowerCase()));
  const rows = names.filter((n) => !skip.has(n.toLowerCase())).map((keyword) => ({ workspace_id: ws, category_id: categoryId, keyword, marketplace: "tiktok_ads" }));
  if (!rows.length) return;
  await admin.from("scan_request").insert(rows);
  if (tiktokApiReady()) after(() => runTikTokApiScans(createAdminClient(), ws).then(() => undefined));
}
