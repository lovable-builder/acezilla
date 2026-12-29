import "server-only";
import { createHash, randomBytes } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { createAdminClient } from "@/lib/supabase/admin";

/**
 * Who is calling the MCP. A personal key (Claude Code, Claude desktop) or an OAuth access token (claude.ai, phone) both map
 * to one acezilla user; every tool then only sees the workspaces that user is a member of. Only hashes are stored.
 */
export const sha = (t: string) => createHash("sha256").update(t).digest("hex");
export const newSecret = (prefix: string) => `${prefix}_${randomBytes(32).toString("hex")}`;

export interface McpWorkspace { id: string; name: string; country: string | null; currency: string; role: string }
export interface McpUser { userId: string; tokenId: string; workspaces: McpWorkspace[] }

/** A new personal key for this user, shown once. */
export async function createKey(userId: string, label: string): Promise<string> {
  const token = newSecret("azm");
  const { error } = await createAdminClient().from("mcp_token").insert({ user_id: userId, label: label.slice(0, 60) || "Personal key", kind: "key", token_hash: sha(token) });
  if (error) throw new Error(error.message);
  return token;
}

export async function workspacesFor(admin: SupabaseClient, userId: string): Promise<McpWorkspace[]> {
  const { data: m } = await admin.from("org_member").select("org_id,role").eq("user_id", userId);
  const role = new Map((m ?? []).map((r) => [String(r.org_id), String(r.role)]));
  if (!role.size) return [];
  const { data: ws } = await admin.from("workspace").select("id,name,country,currency,org_id").in("org_id", [...role.keys()]).order("created_at");
  return (ws ?? []).map((w) => ({ id: String(w.id), name: String(w.name), country: (w.country as string | null) ?? null, currency: String(w.currency ?? "PLN"), role: role.get(String(w.org_id)) ?? "viewer" }));
}

/** The caller for a Bearer token (personal key or unexpired OAuth token), or null. */
export async function mcpUser(req: Request): Promise<McpUser | null> {
  const m = /^Bearer\s+(az[mo]_[0-9a-f]{64})$/.exec(req.headers.get("authorization") ?? "");
  if (!m) return null;
  const admin = createAdminClient();
  const { data } = await admin.from("mcp_token").select("id,user_id,expires_at,last_used_at").eq("token_hash", sha(m[1]!)).is("revoked_at", null).maybeSingle();
  if (!data || (data.expires_at && Date.parse(String(data.expires_at)) < Date.now())) return null;
  const last = data.last_used_at ? Date.parse(String(data.last_used_at)) : 0;
  if (Date.now() - last > 10 * 60_000) await admin.from("mcp_token").update({ last_used_at: new Date().toISOString() }).eq("id", data.id);
  return { userId: String(data.user_id), tokenId: String(data.id), workspaces: await workspacesFor(admin, String(data.user_id)) };
}

export const canWrite = (w: McpWorkspace) => ["owner", "admin", "buyer"].includes(w.role);
