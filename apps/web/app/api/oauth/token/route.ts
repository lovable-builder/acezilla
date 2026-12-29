import { cors, exchangeCode, json, refresh } from "@/lib/mcp/oauth";

/** Token endpoint: authorization code (with PKCE) or refresh token in, access token out. */
export async function POST(req: Request) {
  const type = req.headers.get("content-type") ?? "";
  const p = type.includes("application/json") ? new URLSearchParams(Object.entries((await req.json().catch(() => ({}))) as Record<string, string>)) : new URLSearchParams(await req.text());
  const grant = p.get("grant_type");
  const out = grant === "authorization_code" ? await exchangeCode(p) : grant === "refresh_token" ? await refresh(p) : undefined;
  if (out === undefined) return json({ error: "unsupported_grant_type" }, 400);
  if (!out) return json({ error: "invalid_grant" }, 400);
  return json(out);
}
export const OPTIONS = () => new Response(null, { status: 204, headers: cors });
