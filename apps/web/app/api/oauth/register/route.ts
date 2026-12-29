import { cors, json, okRedirect, registerClient } from "@/lib/mcp/oauth";

/** Dynamic client registration (RFC 7591): Claude registers itself before signing in. Public clients only (PKCE). */
export async function POST(req: Request) {
  const body = (await req.json().catch(() => null)) as { client_name?: string; redirect_uris?: string[] } | null;
  const uris = Array.isArray(body?.redirect_uris) ? body!.redirect_uris.filter((u) => typeof u === "string" && okRedirect(u)).slice(0, 10) : [];
  if (!uris.length) return json({ error: "invalid_redirect_uri", error_description: "redirect_uris must be https (or localhost)." }, 400);
  const client_id = await registerClient(String(body?.client_name ?? "Claude"), uris);
  return json({ client_id, client_name: body?.client_name ?? "Claude", redirect_uris: uris, grant_types: ["authorization_code", "refresh_token"], response_types: ["code"], token_endpoint_auth_method: "none" }, 201);
}
export const OPTIONS = () => new Response(null, { status: 204, headers: cors });
