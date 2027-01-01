import { NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { scannerFamily, workspaceForToken } from "@/lib/scanner";
import { marketOf, sourceAvailable } from "@acezilla/models";
import { tiktokApiReady } from "@/lib/tiktok-adlib";

export const dynamic = "force-dynamic";
const STALE_CLAIM_MIN = 10;
const BATCH = 6;
/** Stuck claims are put back at most every 5 minutes per server instance, not on every check-in (each one was a logged write). */
const RESET_EVERY_MS = 5 * 60_000;
const lastReset = new Map<string, number>();
type QueueRow = { id: string; workspace_id: string; keyword: string; marketplace: string; category_id: string | null; created_at: string; competitor: string | null; search_term: string | null; geo: string | null };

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

/**
 * The scanner starts (Chrome opened, extension reloaded or updated, worker woke after being stopped): nothing it claimed
 * before can still be running, so its claimed jobs go straight back in the queue instead of waiting out STALE_CLAIM_MIN.
 */
export async function POST(req: Request) {
  const ws = await workspaceForToken(req);
  if (!ws) return NextResponse.json({ error: "Invalid token" }, { status: 401 });
  const sp = new URL(req.url).searchParams;
  if (sp.get("release") !== "1") return NextResponse.json({ error: "Unknown action" }, { status: 400 });
  const ids = [...(await scannerFamily(ws))].map(([id]) => id);
  // ?ids=… hands back only those jobs (the site's daily limit is used: they wait for tomorrow); without it, every claim.
  const only = (sp.get("ids") ?? "").split(",").filter((x) => /^[0-9a-f-]{36}$/i.test(x)).slice(0, 20);
  let q = createAdminClient().from("scan_request").update({ status: "pending", claimed_at: null }).in("workspace_id", ids).eq("status", "claimed");
  if (only.length) q = q.in("id", only);
  const { data } = await q.select("id");
  return NextResponse.json({ ok: true, released: data?.length ?? 0 });
}

/** The browser scanner asks what to look up. It gets at most a few keywords at a time and they are marked as taken. */
export async function GET(req: Request) {
  const ws = await workspaceForToken(req);
  if (!ws) return NextResponse.json({ error: "Invalid token" }, { status: 401 });
  const admin = createAdminClient();
  // One token serves the shop workspace and its market workspaces (Germany research); each job says which country it is for.
  const family = await scannerFamily(ws);
  const [maj = 0, min = 0, pat = 0] = (req.headers.get("x-acezilla-scanner") ?? "0").split(".").map((n) => Number(n) || 0);
  const version = maj * 1e6 + min * 1e3 + pat;
  // Scanners before 0.9.8 only know Polish sites: they get Polish jobs only.
  const ids = [...family].filter(([, c]) => version >= 9008 || c === "PL").map(([id]) => id);
  // ?peek=1 only checks that the token works and how many searches are waiting. Nothing is claimed.
  if (new URL(req.url).searchParams.get("peek") === "1") {
    const { count } = await admin.from("scan_request").select("id", { count: "exact", head: true }).in("workspace_id", ids).eq("status", "pending");
    return NextResponse.json({ ok: true, waiting: count ?? 0 });
  }
  // A claim that was never finished (Chrome closed mid-scan) goes back in the queue.
  if (Date.now() - (lastReset.get(ws) ?? 0) > RESET_EVERY_MS) {
    lastReset.set(ws, Date.now());
    await admin.from("scan_request").update({ status: "pending", claimed_at: null }).in("workspace_id", ids).eq("status", "claimed").lt("claimed_at", new Date(Date.now() - STALE_CLAIM_MIN * 60000).toISOString());
  }
  // With the TikTok API configured, TikTok scans are done on the server, so Chrome never gets them.
  let q = admin.from("scan_request").select("id,workspace_id,keyword,marketplace,category_id,created_at,competitor,search_term,geo").in("workspace_id", ids).eq("status", "pending");
  if (tiktokApiReady()) q = q.neq("marketplace", "tiktok_ads");
  // Bing ads come from Microsoft's public library on the server; Chrome never gets them.
  q = q.neq("marketplace", "bing_ads");
  // Sites whose daily limit the scanner has used (0.11.4+ says so): their jobs keep waiting instead of being handed out.
  const full = (new URL(req.url).searchParams.get("full") ?? "").split(",").filter((x) => /^[a-z_]{2,30}$/.test(x)).slice(0, 20);
  if (full.length) q = q.not("marketplace", "in", `(${full.join(",")})`);
  // Google Trends jobs only go to scanners that can read Trends (0.9.7+); an older one would open the wrong page.
  if (version < 9007) q = q.neq("marketplace", "google_trends");
  // Copy tab jobs (one listing, one ad, one landing page) need the readers added in 0.10.0.
  if (version < 10000) q = q.not("marketplace", "in", "(listing,ad_detail,landing)");
  // Coming from abroad: Google Trends for a lead market (Germany, the US) and its rising searches need 0.11.0.
  if (version < 11000) q = q.is("geo", null);
  // 1688 supplier searches need scanner 0.11.7 (0.11.8 scrolls for more offers and reads MOQ in English).
  if (version < 11007) q = q.neq("marketplace", "china_1688");
  // The UK needs 0.11.3: older scanners do not know it and would read Poland instead.
  else if (version < 11003) q = q.or("geo.is.null,geo.neq.GB");
  const { data: queue } = await q.order("created_at").limit(300);
  // Your own research (Market research, Copy, competitors: geo null) goes first; Coming from abroad's background reads
  // (geo set) wait behind it, so a page you are looking at is never stuck behind a batch of abroad reads.
  const all = ((queue ?? []) as QueueRow[]).sort((a, b) => Number(!!a.geo) - Number(!!b.geo) || a.created_at.localeCompare(b.created_at)).slice(0, 60);
  const wrong = all.filter((r) => !sourceAvailable(r.marketplace, marketOf(family.get(r.workspace_id))));
  if (wrong.length) await admin.from("scan_request").update({ status: "failed", error: "This shop is not in this market", completed_at: new Date().toISOString() }).in("id", wrong.map((r) => r.id));
  const picked = pickBatch(all.filter((r) => !wrong.includes(r)), BATCH);
  const claim = picked.map((r) => r.id);
  if (claim.length) await admin.from("scan_request").update({ status: "claimed", claimed_at: new Date().toISOString() }).in("id", claim);
  return NextResponse.json({ requests: picked.map(({ id, workspace_id, keyword, marketplace, competitor, search_term, geo }) => ({ id, keyword: search_term || keyword, marketplace, kind: competitor ? "competitor" : "keyword", country: geo ?? marketOf(family.get(workspace_id)).code, ...(geo === "US" || geo === "GB" ? { related: true } : {}) })), more: all.length - wrong.length > picked.length });
}
