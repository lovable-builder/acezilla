/**
 * TikTok Commercial Content API (the EU ad library under the Digital Services Act). Read-only: it finds ads that ran in a
 * country for a search term. Server-to-server with a client access token; no browser, no puzzle checks.
 * Docs: developers.tiktok.com/docs/en/commercial-content-api-getting-started
 */
const TOKEN_URL = "https://open.tiktokapis.com/v2/oauth/token/";
const QUERY_URL = "https://open.tiktokapis.com/v2/research/adlib/ad/query/";
export const ADLIB_FIELDS = "ad.id,ad.first_shown_date,ad.last_shown_date,ad.status,ad.reach,advertiser.business_id,advertiser.business_name";

export class TikTokAdlibError extends Error {
  constructor(message: string, readonly status?: number, readonly retryable = false) { super(message); }
}

export interface AdlibCredentials { clientKey: string; clientSecret: string }
export interface AdlibOptions { fetch?: typeof fetch; maxRetries?: number; now?: () => Date }
export interface AdlibAd { id: string; advertiser: string; advertiserId: string | null; firstShown: string | null; lastShown: string | null; active: boolean; reach: string | null }
export interface AdlibResult { ads: AdlibAd[]; hasMore: boolean }

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const ymd = (d: Date) => d.toISOString().slice(0, 10).replace(/-/g, "");
/** "20261201" -> "2026-12-01"; anything else -> null. */
export const isoDate = (v: unknown) => (typeof v === "string" && /^\d{8}$/.test(v) ? `${v.slice(0, 4)}-${v.slice(4, 6)}-${v.slice(6, 8)}` : null);

/** A client access token (valid about two hours). The secret is sent only to TikTok and never returned or logged. */
export async function adlibToken(c: AdlibCredentials, o: AdlibOptions = {}): Promise<{ token: string; expiresIn: number }> {
  const f = o.fetch ?? fetch;
  const res = await f(TOKEN_URL, { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ client_key: c.clientKey, client_secret: c.clientSecret, grant_type: "client_credentials" }).toString() });
  const j: any = await res.json().catch(() => ({}));
  if (!res.ok || typeof j.access_token !== "string") throw new TikTokAdlibError(j.error_description ? `TikTok refused the app keys: ${String(j.error_description).slice(0, 160)}` : `TikTok token request failed (HTTP ${res.status})`, res.status);
  return { token: j.access_token, expiresIn: Number(j.expires_in) || 7200 };
}

/**
 * Ads shown in `country` in the last `days` days that match `term`, newest first, up to `limit` (TikTok returns 10 per page).
 * Retries rate limits and server errors; maps TikTok's error body to a readable message without echoing anything secret.
 */
export async function searchAdlib(token: string, p: { term: string; country: string; days?: number; limit?: number; fuzzy?: boolean }, o: AdlibOptions = {}): Promise<AdlibResult> {
  const f = o.fetch ?? fetch;
  const now = (o.now ?? (() => new Date()))();
  const from = new Date(now.getTime() - Math.min(365, Math.max(1, p.days ?? 90)) * 86400e3);
  const body: Record<string, unknown> = {
    filters: { ad_published_date_range: { min: ymd(from), max: ymd(now) }, country_code_list: [p.country.toUpperCase()] },
    search_term: p.term.slice(0, 50), search_type: p.fuzzy === false ? "exact_phrase" : "fuzzy_phrase", max_count: 10,
  };
  const ads: AdlibAd[] = [];
  let hasMore = false;
  const limit = Math.min(100, Math.max(1, p.limit ?? 50));
  for (let page = 0; page < 10 && ads.length < limit; page++) {
    let json: any;
    for (let attempt = 0; ; attempt++) {
      const res = await f(`${QUERY_URL}?fields=${encodeURIComponent(ADLIB_FIELDS)}`, { method: "POST", headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" }, body: JSON.stringify(body) });
      json = await res.json().catch(() => ({}));
      const code = json?.error?.code;
      if (res.ok && (!code || code === "ok")) break;
      const retryable = res.status === 429 || res.status >= 500;
      if (retryable && attempt < (o.maxRetries ?? 2)) { await sleep(2 ** attempt * 1000); continue; }
      const msg = res.status === 401 ? "TikTok rejected the access token" : res.status === 403 ? "This TikTok app is not approved for the Commercial Content API (scope research.adlib.basic)" : res.status === 429 ? "TikTok's daily limit for the ad library is reached; try tomorrow" : String(json?.error?.message ?? `TikTok ad library HTTP ${res.status}`).slice(0, 200);
      throw new TikTokAdlibError(msg, res.status, retryable);
    }
    const data = json?.data ?? {};
    for (const it of Array.isArray(data.ads) ? data.ads : []) {
      const ad = it?.ad ?? {}; const adv = it?.advertiser ?? {};
      const id = String(ad.id ?? "");
      if (!/^\d{6,}$/.test(id) || ads.some((a) => a.id === id)) continue;
      ads.push({ id, advertiser: String(adv.business_name ?? "").slice(0, 120), advertiserId: adv.business_id ? String(adv.business_id) : null, firstShown: isoDate(ad.first_shown_date), lastShown: isoDate(ad.last_shown_date), active: String(ad.status ?? "").toLowerCase() === "active", reach: ad.reach?.unique_users_seen ? String(ad.reach.unique_users_seen).slice(0, 12) : null });
    }
    hasMore = data.has_more === true || data.has_more === "true";
    if (!hasMore || !data.search_id) break;
    body.search_id = data.search_id;
  }
  return { ads: ads.slice(0, limit), hasMore: hasMore || ads.length > limit };
}
