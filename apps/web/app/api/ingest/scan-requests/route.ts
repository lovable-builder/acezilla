import { NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { workspaceForToken } from "@/lib/scanner";

export const dynamic = "force-dynamic";
const STALE_CLAIM_MIN = 10;

/** The browser scanner asks what to look up. It gets at most a few keywords at a time and they are marked as taken. */
export async function GET(req: Request) {
  const ws = await workspaceForToken(req);
  if (!ws) return NextResponse.json({ error: "Invalid token" }, { status: 401 });
  const admin = createAdminClient();
  // ?peek=1 only checks that the token works and how many searches are waiting. Nothing is claimed.
  if (new URL(req.url).searchParams.get("peek") === "1") {
    const { count } = await admin.from("scan_request").select("id", { count: "exact", head: true }).eq("workspace_id", ws).eq("status", "pending");
    return NextResponse.json({ ok: true, waiting: count ?? 0 });
  }
  // A claim that was never finished (Chrome closed mid-scan) goes back in the queue.
  await admin.from("scan_request").update({ status: "pending", claimed_at: null }).eq("workspace_id", ws).eq("status", "claimed").lt("claimed_at", new Date(Date.now() - STALE_CLAIM_MIN * 60000).toISOString());
  const { data } = await admin.from("scan_request").select("id,keyword,marketplace").eq("workspace_id", ws).eq("status", "pending").order("created_at").limit(3);
  const ids = (data ?? []).map((r) => r.id as string);
  if (ids.length) await admin.from("scan_request").update({ status: "claimed", claimed_at: new Date().toISOString() }).in("id", ids);
  return NextResponse.json({ requests: data ?? [] });
}
