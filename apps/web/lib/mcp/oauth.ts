import "server-only";
import { createHash, randomBytes } from "node:crypto";
import { createAdminClient } from "@/lib/supabase/admin";
import { newSecret, sha } from "./auth";

/**
 * A small OAuth 2.1 server for the MCP (what claude.ai and the Claude apps use to connect): dynamic client registration,
 * authorization code with PKCE (S256), refresh tokens. Access tokens last one hour, refresh tokens 60 days and rotate.
 */
export const siteOrigin = (req: Request) => process.env.NEXT_PUBLIC_SITE_URL?.replace(/\/$/, "") || new URL(req.url).origin;
const ACCESS_S = 3600;
const REFRESH_DAYS = 60;

export const cors = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Methods": "GET, POST, OPTIONS", "Access-Control-Allow-Headers": "Content-Type, Authorization, MCP-Protocol-Version" };
export const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json", "Cache-Control": "no-store", ...cors } });

export function metadata(origin: string) {
  return {
    issuer: origin,
    authorization_endpoint: `${origin}/oauth/authorize`,
    token_endpoint: `${origin}/api/oauth/token`,
    registration_endpoint: `${origin}/api/oauth/register`,
    response_types_supported: ["code"],
    grant_types_supported: ["authorization_code", "refresh_token"],
    code_challenge_methods_supported: ["S256"],
    token_endpoint_auth_methods_supported: ["none"],
    scopes_supported: ["acezilla"],
  };
}

/** Only https redirect addresses, or localhost for tools on your own computer. */
export const okRedirect = (u: string) => { try { const x = new URL(u); return x.protocol === "https:" || (x.protocol === "http:" && ["localhost", "127.0.0.1"].includes(x.hostname)); } catch { return false; } };

export async function registerClient(name: string, redirectUris: string[]) {
  const client_id = `azc_${randomBytes(16).toString("hex")}`;
  const { error } = await createAdminClient().from("mcp_client").insert({ client_id, name: name.slice(0, 80) || "Claude", redirect_uris: redirectUris });
  if (error) throw new Error(error.message);
  return client_id;
}

export async function getClient(clientId: string) {
  const { data } = await createAdminClient().from("mcp_client").select("client_id,name,redirect_uris").eq("client_id", clientId).maybeSingle();
  return data as { client_id: string; name: string; redirect_uris: string[] } | null;
}

export async function issueCode(clientId: string, userId: string, redirectUri: string, challenge: string) {
  const code = newSecret("azk");
  await createAdminClient().from("mcp_code").insert({ code_hash: sha(code), client_id: clientId, user_id: userId, redirect_uri: redirectUri, challenge, expires_at: new Date(Date.now() + 10 * 60_000).toISOString() });
  return code;
}

async function tokens(userId: string, clientId: string, label: string) {
  const access = newSecret("azo"), refresh = newSecret("azr");
  await createAdminClient().from("mcp_token").insert({ user_id: userId, label, kind: "oauth", client_id: clientId, token_hash: sha(access), refresh_hash: sha(refresh), expires_at: new Date(Date.now() + ACCESS_S * 1000).toISOString() });
  return { access_token: access, token_type: "Bearer", expires_in: ACCESS_S, refresh_token: refresh, scope: "acezilla" };
}

const s256 = (v: string) => createHash("sha256").update(v).digest("base64url");

export async function exchangeCode(p: URLSearchParams) {
  const code = p.get("code"), verifier = p.get("code_verifier"), clientId = p.get("client_id"), redirect = p.get("redirect_uri");
  if (!code || !verifier || !clientId) return null;
  const admin = createAdminClient();
  const { data } = await admin.from("mcp_code").select("client_id,user_id,redirect_uri,challenge,expires_at,used_at").eq("code_hash", sha(code)).maybeSingle();
  if (!data || data.used_at || Date.parse(String(data.expires_at)) < Date.now() || data.client_id !== clientId || (redirect && redirect !== data.redirect_uri) || s256(verifier) !== data.challenge) return null;
  await admin.from("mcp_code").update({ used_at: new Date().toISOString() }).eq("code_hash", sha(code));
  const client = await getClient(clientId);
  return tokens(String(data.user_id), clientId, client?.name ?? "Claude");
}

export async function refresh(p: URLSearchParams) {
  const r = p.get("refresh_token");
  if (!r) return null;
  const admin = createAdminClient();
  const { data } = await admin.from("mcp_token").select("id,user_id,client_id,label,created_at").eq("refresh_hash", sha(r)).is("revoked_at", null).maybeSingle();
  if (!data || Date.parse(String(data.created_at)) < Date.now() - REFRESH_DAYS * 86400000) return null;
  // Rotate: the old pair stops working.
  await admin.from("mcp_token").update({ revoked_at: new Date().toISOString() }).eq("id", data.id);
  return tokens(String(data.user_id), String(data.client_id ?? ""), String(data.label));
}
