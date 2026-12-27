/**
 * Microsoft Advertising Ad Library (Bing and Copilot search ads served in the EU/EEA, kept under the Digital Services Act).
 * Public and free: no key, no login. Read-only: it finds ads by words in the ad or by advertiser.
 * Docs: learn.microsoft.com/en-us/advertising/guides/ad-library-api
 */
const BASE = "https://adlibrary.api.bingads.microsoft.com/api/v1";
/** Microsoft's own country numbers (not ISO). */
export const BING_COUNTRY = { PL: 151, DE: 72 } as const;

export class BingAdlibError extends Error {
  constructor(message: string, readonly status?: number) { super(message); }
}

/** `wait429Ms`: how long to wait after "too many requests" (Microsoft allows about 10 requests a minute per address). */
export interface BingOptions { fetch?: typeof fetch; maxRetries?: number; wait429Ms?: number }
export interface BingAd {
  id: string; advertiser: string; advertiserId: string | null; title: string; description: string;
  displayUrl: string; destinationUrl: string | null; image: string | null;
}
export interface BingAdDetails { started: string | null; ended: string | null; impressions: string | null; countryShare: number | null }
export interface BingAdvertiser { id: string; name: string; country: string | null; verified: boolean }

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const date = (v: unknown) => (typeof v === "string" && /^\d{4}-\d{2}-\d{2}/.test(v) ? v.slice(0, 10) : null);
const str = (v: unknown, max: number) => (typeof v === "string" ? v.trim().slice(0, max) : "");

/**
 * Microsoft refuses search text with letters outside plain ASCII ("Search text contains invalid characters"), so Polish
 * letters are folded ("oświetlenie" -> "oswietlenie", "ł" -> "l") and anything but letters, digits, spaces, dots and dashes dropped.
 */
export function bingSearchText(s: string): string {
  return s.replace(/ł/g, "l").replace(/Ł/g, "L").normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^A-Za-z0-9 .\-]/g, " ").replace(/\s+/g, " ").trim().slice(0, 100);
}

async function get(path: string, params: Record<string, string | number | undefined>, o: BingOptions): Promise<any> {
  const f = o.fetch ?? fetch;
  const qs = Object.entries(params).filter(([, v]) => v !== undefined && v !== "").map(([k, v]) => `${k}=${encodeURIComponent(String(v))}`).join("&");
  const url = `${BASE}/${path}${qs ? `?${qs}` : ""}`;
  for (let attempt = 0; ; attempt++) {
    const res = await f(url, { headers: { Accept: "application/json" } });
    if (res.ok) return res.json().catch(() => ({}));
    if (res.status === 404) return null;
    const retryable = res.status === 429 || res.status >= 500;
    // "Too many requests" clears within about a minute: wait it out (3 x 20 s) rather than failing the scan.
    if (retryable && attempt < (o.maxRetries ?? 3)) { await sleep(res.status === 429 ? (o.wait429Ms ?? 20_000) : 2 ** attempt * 1000); continue; }
    throw new BingAdlibError(res.status === 429 ? "Microsoft's ad library is busy; try again in a few minutes" : `Microsoft ad library HTTP ${res.status}`, res.status);
  }
}

function firstImage(assetJson: unknown): string | null {
  if (typeof assetJson !== "string" || !assetJson.startsWith("[")) return null;
  try {
    const a = JSON.parse(assetJson) as { AssetType?: string; AssetUrl?: string }[];
    const img = a.find((x) => x.AssetType === "Image" && typeof x.AssetUrl === "string" && /^https:\/\//.test(x.AssetUrl));
    return img?.AssetUrl ?? null;
  } catch { return null; }
}

/**
 * Ads matching `text` (words in the ad, its link or the advertiser) or run by `advertiserId`, shown in `country`.
 * Returns up to `limit` ads and Microsoft's own total count.
 */
export async function searchBingAds(p: { text?: string; advertiserId?: string; country?: number; limit?: number }, o: BingOptions = {}): Promise<{ ads: BingAd[]; total: number }> {
  const top = Math.min(24, Math.max(1, p.limit ?? 24)); // Microsoft refuses more than 24 per request
  const j = await get("Ads", { searchText: p.text ? bingSearchText(p.text) : undefined, advertiserId: p.advertiserId, countryCodes: p.country, top }, o);
  const ads: BingAd[] = [];
  for (const it of Array.isArray(j?.value) ? j.value : []) {
    const id = String(it?.AdId ?? "");
    if (!/^\d{4,}$/.test(id) || ads.some((a) => a.id === id)) continue;
    const dest = str(it.DestinationUrl, 500);
    ads.push({
      id, advertiser: str(it.AdvertiserName, 120), advertiserId: it.AdvertiserId ? String(it.AdvertiserId) : null,
      title: str(it.Title, 200), description: str(it.Description, 300), displayUrl: str(it.DisplayUrl, 200),
      destinationUrl: /^https?:\/\//.test(dest) ? dest : null, image: firstImage(it.AssetJson),
    });
  }
  const total = Number(j?.["@odata.count"]);
  return { ads, total: Number.isFinite(total) ? Math.max(total, ads.length) : ads.length };
}

/** When one ad first and last ran in the EU, its impressions range, and the share of them in `country` (a country name, e.g. "Poland"). */
export async function bingAdDetails(id: string, countryName = "Poland", o: BingOptions = {}): Promise<BingAdDetails | null> {
  if (!/^\d{4,}$/.test(id)) return null;
  const j = await get(`Ads(${id})`, { $expand: "AdDetails($expand=ImpressionsByCountry)" }, o);
  const d = j?.AdDetails;
  if (!d) return null;
  const share = (Array.isArray(d.ImpressionsByCountry) ? d.ImpressionsByCountry : []).find((c: any) => c?.Country === countryName)?.ImpressionShare;
  const n = typeof share === "string" ? Number.parseFloat(share) : NaN;
  return { started: date(d.StartDate), ended: date(d.EndDate), impressions: str(d.TotalImpressionsRange, 40) || null, countryShare: Number.isFinite(n) ? n : null };
}

/** Advertisers whose name contains `name` (Microsoft matches loosely). */
export async function searchBingAdvertisers(name: string, o: BingOptions = {}, limit = 10): Promise<BingAdvertiser[]> {
  const j = await get("Advertisers", { searchText: bingSearchText(name).slice(0, 80), top: Math.min(25, Math.max(1, limit)) }, o);
  return (Array.isArray(j?.value) ? j.value : []).filter((a: any) => a?.AdvertiserId).map((a: any) => ({
    id: String(a.AdvertiserId), name: str(a.AdvertiserName, 120), country: str(a.AdvertiserCountry, 60) || null, verified: a.IsVerified === true,
  }));
}

/**
 * Simpler searches for a keyword that found nothing. Microsoft needs every word, as written, in the ad, so Polish endings
 * ("z oświetleniem") miss: try the first two words, then the first word alone (5+ letters, so it still means something).
 */
export function bingSimplerTerms(keyword: string): string[] {
  const w = bingSearchText(keyword).split(" ").filter(Boolean);
  const out: string[] = [];
  if (w.length >= 3) out.push(w.slice(0, 2).join(" "));
  if (w.length >= 2 && w[0]!.length >= 5) out.push(w[0]!);
  return out;
}

/** The public page of one ad in Microsoft's library. */
export const bingAdUrl = (id: string) => `https://adlibrary.ads.microsoft.com/ad/${id}`;

/** True when an ad leads to `domain` (its shown link or its real link), so a website lookup keeps only that site's own ads. */
export function bingAdIsForDomain(ad: Pick<BingAd, "displayUrl" | "destinationUrl">, domain: string): boolean {
  const d = domain.toLowerCase().replace(/^www\./, "");
  const host = (u: string) => u.toLowerCase().replace(/^https?:\/\//, "").replace(/^www\./, "").split(/[/?#]/)[0] ?? "";
  return [ad.displayUrl, ad.destinationUrl ?? ""].some((u) => { const h = host(u); return h === d || h.endsWith(`.${d}`); });
}
