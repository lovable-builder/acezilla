import { test } from "node:test";
import assert from "node:assert/strict";
import { adlibToken, isoDate, searchAdlib, TikTokAdlibError } from "./tiktok-adlib";

const res = (status: number, b: unknown) => ({ ok: status < 400, status, json: async () => b }) as Response;
type Call = { url: string; init?: RequestInit };
function router(handler: (c: Call, i: number) => Response) {
  const calls: Call[] = [];
  const f = (async (url: string, init?: RequestInit) => { const c = { url, init }; calls.push(c); return handler(c, calls.length - 1); }) as unknown as typeof fetch;
  return { f, calls };
}
const page = (ids: string[], more: boolean | string, searchId?: string) => ({ data: { ads: ids.map((id) => ({ ad: { id, first_shown_date: "20261101", last_shown_date: "20261220", status: "active", reach: { unique_users_seen: "11K" } }, advertiser: { business_id: "77", business_name: `Shop ${id}` } })), has_more: more, search_id: searchId }, error: { code: "ok" } });

test("token: client_credentials form post, secret never in the error", async () => {
  const { f, calls } = router(() => res(200, { access_token: "AT", expires_in: 7199, token_type: "Bearer" }));
  const t = await adlibToken({ clientKey: "ck", clientSecret: "s3cret" }, { fetch: f });
  assert.equal(t.token, "AT");
  const body = new URLSearchParams(String(calls[0]!.init?.body));
  assert.equal(body.get("grant_type"), "client_credentials");
  assert.equal(calls[0]!.init?.method, "POST");
  const bad = router(() => res(400, { error: "invalid_client", error_description: "Client key or secret is invalid" }));
  await assert.rejects(adlibToken({ clientKey: "ck", clientSecret: "s3cret" }, { fetch: bad.f }), (e: Error) => e instanceof TikTokAdlibError && !e.message.includes("s3cret"));
});

test("search: Poland filter, date range, fields, pagination by search_id", async () => {
  const { f, calls } = router((_c, i) => res(200, i === 0 ? page(["1000001", "1000002"], "true", "S1") : page(["1000003"], false)));
  const r = await searchAdlib("AT", { term: "wentylator sufitowy", country: "pl", days: 30, limit: 50 }, { fetch: f, now: () => new Date("2026-12-24T00:00:00Z") });
  assert.equal(r.ads.length, 3);
  assert.equal(r.hasMore, false);
  assert.match(calls[0]!.url, /fields=ad\.id%2Cad\.first_shown_date/);
  const b0 = JSON.parse(String(calls[0]!.init?.body));
  assert.deepEqual(b0.filters.country_code_list, ["PL"]);
  assert.deepEqual(b0.filters.ad_published_date_range, { min: "20261124", max: "20261224" });
  assert.equal(b0.search_id, undefined);
  assert.equal(JSON.parse(String(calls[1]!.init?.body)).search_id, "S1");
  assert.equal((calls[0]!.init?.headers as Record<string, string>).Authorization, "Bearer AT");
  assert.deepEqual(r.ads[0], { id: "1000001", advertiser: "Shop 1000001", advertiserId: "77", firstShown: "2026-11-01", lastShown: "2026-12-20", active: true, reach: "11K" });
});

test("search: retries 429 then succeeds; 403 explains approval", async () => {
  const { f } = router((_c, i) => (i === 0 ? res(429, { error: { code: "rate_limit_exceeded" } }) : res(200, page(["1000009"], false))));
  const r = await searchAdlib("AT", { term: "x", country: "PL" }, { fetch: f, maxRetries: 1 });
  assert.equal(r.ads.length, 1);
  const denied = router(() => res(403, { error: { code: "scope_not_authorized", message: "no" } }));
  await assert.rejects(searchAdlib("AT", { term: "x", country: "PL" }, { fetch: denied.f }), /not approved/);
});

test("isoDate accepts only YYYYMMDD", () => {
  assert.equal(isoDate("20261201"), "2026-12-01");
  assert.equal(isoDate("2026-12-01"), null);
  assert.equal(isoDate(5), null);
});
