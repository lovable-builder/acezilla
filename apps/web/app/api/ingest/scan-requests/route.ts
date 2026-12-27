import { NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { workspaceForToken } from "@/lib/scanner";
import { tiktokApiReady } from "@/lib/tiktok-adlib";

export const dynamic = "force-dynamic";
const STALE_CLAIM_MIN = 10;
const BATCH = 6;
/** Stuck claims are put back at most every 5 minutes per server instance, not on every check-in (each one was a logged write). */
const RESET_EVERY_MS = 5 * 60_000;
const lastReset = new Map<string, number>();
type QueueRow = { id: string; keyword: string; marketplace: string; category_id: string | null; created_at: string; competitor: string | null; search_term: string | null };

/**
 * What you searched in Market research (no niche) goes before the background niche scans, oldest first within each.
 * The batch is then ordered round-robin across sites, so the scanner can move to another site quickly instead of waiting
 * out the polite pause between two pages of the same site.
 */
function pickBatch(queue: QueueRow[], n: number): QueueRow[] {
  const sorted = [...queue].sort((a, b) => Number(a.category_id !== null) - Number(b.category_id !== null) || a.created_at.localeCompare(b.created_at)).slice(0, n);
  const bySite = new Map<string, QueueRow[]>();
  for (const r of sorted) bySite.set(r.marketplace, [...(bySite.get(r.marketplace) ?? []), r]);
  const out: QueueRow[] = [];
  while (out.length < sorted.length) for (const list of bySite.values()) { const r = list.shift(); if (r) out.push(r); }
  return out;
}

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
  if (Date.now() - (lastReset.get(ws) ?? 0) > RESET_EVERY_MS) {
    lastReset.set(ws, Date.now());
    await admin.from("scan_request").update({ status: "pending", claimed_at: null }).eq("workspace_id", ws).eq("status", "claimed").lt("claimed_at", new Date(Date.now() - STALE_CLAIM_MIN * 60000).toISOString());
  }
  // With the TikTok API configured, TikTok scans are done on the server, so Chrome never gets them.
  let q = admin.from("scan_request").select("id,keyword,marketplace,category_id,created_at,competitor,search_term").eq("workspace_id", ws).eq("status", "pending");
  if (tiktokApiReady()) q = q.neq("marketplace", "tiktok_ads");
  // Bing ads come from Microsoft's public library on the server; Chrome never gets them.
  q = q.neq("marketplace", "bing_ads");
  // Google Trends jobs only go to scanners that can read Trends (0.9.7+); an older one would open the wrong page.
  const [maj = 0, min = 0, pat = 0] = (req.headers.get("x-acezilla-scanner") ?? "0").split(".").map((n) => Number(n) || 0);
  if (maj * 1e6 + min * 1e3 + pat < 9007) q = q.neq("marketplace", "google_trends");
  const { data: queue } = await q.order("created_at").limit(60);
  const picked = pickBatch((queue ?? []) as QueueRow[], BATCH);
  const ids = picked.map((r) => r.id);
  if (ids.length) await admin.from("scan_request").update({ status: "claimed", claimed_at: new Date().toISOString() }).in("id", ids);
  return NextResponse.json({ requests: picked.map(({ id, keyword, marketplace, competitor, search_term }) => ({ id, keyword: search_term || keyword, marketplace, kind: competitor ? "competitor" : "keyword" })), more: (queue ?? []).length > picked.length });
}
