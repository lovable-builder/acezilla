import "server-only";
import { createHash, randomBytes } from "node:crypto";
import { createAdminClient } from "@/lib/supabase/admin";

const hash = (t: string) => createHash("sha256").update(t).digest("hex");

/** A new token, shown to the person once. Only its hash is stored. */
export async function createScannerToken(workspaceId: string): Promise<string> {
  const token = `azs_${randomBytes(32).toString("hex")}`;
  const { error } = await createAdminClient().from("scanner_token").insert({ workspace_id: workspaceId, token_hash: hash(token) });
  if (error) throw new Error(error.message);
  return token;
}

/**
 * Tokens already checked, kept in this server instance for 5 minutes: the scanner checks in about every minute and
 * each check used to cost a database lookup. A revoked token can keep working for up to 5 minutes on a warm instance.
 */
const TOKEN_TTL_MS = 5 * 60_000;
const known = new Map<string, { ws: string; at: number }>();

/** Which workspace a Bearer token belongs to, or null. Revoked tokens stop matching within 5 minutes. */
export async function workspaceForToken(req: Request): Promise<string | null> {
  const m = /^Bearer\s+(azs_[0-9a-f]{64})$/.exec(req.headers.get("authorization") ?? "");
  if (!m) return null;
  const h = hash(m[1]!);
  const hit = known.get(h);
  if (hit && Date.now() - hit.at < TOKEN_TTL_MS) return hit.ws;
  const admin = createAdminClient();
  const { data } = await admin.from("scanner_token").select("id,workspace_id,last_used_at").eq("token_hash", h).is("revoked_at", null).maybeSingle();
  if (!data) { known.delete(h); return null; }
  known.set(h, { ws: data.workspace_id as string, at: Date.now() });
  // Note "last used" at most every 8 minutes; with the 5-minute cache it is never more than ~13 minutes old (the 15-minute "connected" badge).
  const last = data.last_used_at ? new Date(data.last_used_at as string).getTime() : 0;
  if (Date.now() - last > 8 * 60_000) await admin.from("scanner_token").update({ last_used_at: new Date().toISOString() }).eq("id", data.id);
  return data.workspace_id as string;
}
