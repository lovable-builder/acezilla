"use server";
import { cookies } from "next/headers";
import { revalidatePath } from "next/cache";
import { isMarketCode, MARKETS } from "@acezilla/models";
import { getWorkspaceContext, WS_COOKIE } from "@/lib/workspace";
import { createAdminClient } from "@/lib/supabase/admin";
import { seedMarketWorkspace } from "@/lib/market";

export async function switchWorkspace(formData: FormData) {
  const id = String(formData.get("workspace") ?? "");
  const { workspaces } = await getWorkspaceContext();
  if (workspaces.some((w) => w.id === id)) (await cookies()).set(WS_COOKIE, id, { path: "/", httpOnly: true, sameSite: "lax" });
  revalidatePath("/", "layout");
}

/**
 * The flag switcher. Each market is a workspace linked to the shop workspace (market_of), so every research page simply
 * follows the workspace. The first time a market is opened its workspace is created with the shop's niches in that language.
 */
export async function switchMarket(formData: FormData) {
  const code = String(formData.get("market") ?? "");
  if (!isMarketCode(code)) return;
  const { supabase, workspaces, current } = await getWorkspaceContext();
  if (!current) return;
  const rootId = current.market_of ?? current.id;
  const root = workspaces.find((w) => w.id === rootId) ?? current;
  let targetId = root.country === code ? root.id : workspaces.find((w) => w.market_of === root.id && w.country === code)?.id;
  if (!targetId) {
    const { data: auth } = await supabase.auth.getUser();
    if (!auth.user) return;
    const { data: ws } = await supabase.from("workspace").select("org_id").eq("id", root.id).single();
    const { data: member } = await supabase.from("org_member").select("role").eq("org_id", ws?.org_id).eq("user_id", auth.user.id).maybeSingle();
    if (!ws || !member || !["owner", "admin", "buyer"].includes(member.role as string)) return;
    const admin = createAdminClient();
    const m = MARKETS[code];
    const { data: made } = await admin.from("workspace").insert({ org_id: ws.org_id, name: root.name, currency: m.currency, country: code, market_of: root.id }).select("id").maybeSingle();
    if (made) await seedMarketWorkspace(admin, root.id, made.id as string, m);
    // Two clicks at once: the unique index lets only one through; use the one that exists.
    targetId = (made?.id as string | undefined) ?? ((await admin.from("workspace").select("id").eq("market_of", root.id).eq("country", code).maybeSingle()).data?.id as string | undefined);
    if (!targetId) return;
  }
  (await cookies()).set(WS_COOKIE, targetId, { path: "/", httpOnly: true, sameSite: "lax" });
  revalidatePath("/", "layout");
}
