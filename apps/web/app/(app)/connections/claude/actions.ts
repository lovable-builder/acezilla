"use server";
import { revalidatePath } from "next/cache";
import { createAdminClient } from "@/lib/supabase/admin";
import { requireWriter } from "@/lib/workspace";
import { createKey } from "@/lib/mcp/auth";

/** A new personal key for Claude Code / Claude desktop. Shown once; only its hash is kept. */
export async function makeClaudeKey(label: string): Promise<{ ok: true; token: string } | { ok: false; error: string }> {
  try {
    const { user } = await requireWriter();
    const token = await createKey(user.id, label.trim() || "Claude Code");
    revalidatePath("/connections/claude");
    return { ok: true, token };
  } catch (e) { return { ok: false, error: e instanceof Error ? e.message : "Could not make a key" }; }
}

/** Stops one key or Claude sign-in (yours only). */
export async function revokeClaudeAccess(id: string): Promise<{ ok: boolean }> {
  try {
    const { user } = await requireWriter();
    await createAdminClient().from("mcp_token").update({ revoked_at: new Date().toISOString() }).eq("id", id).eq("user_id", user.id);
    revalidatePath("/connections/claude");
    return { ok: true };
  } catch { return { ok: false }; }
}
