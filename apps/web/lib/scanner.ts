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

/** Which workspace a Bearer token belongs to, or null. Revoked tokens never match. */
export async function workspaceForToken(req: Request): Promise<string | null> {
  const m = /^Bearer\s+(azs_[0-9a-f]{64})$/.exec(req.headers.get("authorization") ?? "");
  if (!m) return null;
  const admin = createAdminClient();
  const { data } = await admin.from("scanner_token").select("id,workspace_id").eq("token_hash", hash(m[1]!)).is("revoked_at", null).maybeSingle();
  if (!data) return null;
  await admin.from("scanner_token").update({ last_used_at: new Date().toISOString() }).eq("id", data.id);
  return data.workspace_id as string;
}
