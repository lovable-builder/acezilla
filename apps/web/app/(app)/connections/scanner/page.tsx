import Link from "next/link";
import { getWorkspaceContext } from "@/lib/workspace";
import { ago, int, money } from "@/lib/format";
import { Card } from "@/components/ui/card";
import { createAdminClient } from "@/lib/supabase/admin";
import { RequestActions, ScannerControls } from "@/components/trends/scanner-controls";
import { ensureCategories } from "@/lib/trends";
import { DeleteOlderButton, DeleteScanButton } from "@/components/trends/explorer";
import { tiktokApiReady } from "@/lib/tiktok-adlib";
import { ClearRequests } from "@/components/trends/clear-requests";
import { BrandMark } from "@/components/brand/brand-mark";
import extension from "../../../../../extension/manifest.json";

export const metadata = { title: "Scanner · acezilla" };
export const dynamic = "force-dynamic";

export default async function ScannerPage() {
  const { supabase, current } = await getWorkspaceContext();
  if (!current) return <Card>Create a workspace first.</Card>;
  const [{ data: requests }, { data: snaps }, { data: statusRows }] = await Promise.all([
    supabase.from("scan_request").select("id,keyword,marketplace,status,error,created_at,completed_at,geo").eq("workspace_id", current.id).order("created_at", { ascending: false }).limit(40),
    supabase.from("market_snapshot").select("keyword,marketplace,week,scanned_at,offer_total,cards,median_price,sponsored_share,offers").eq("workspace_id", current.id).order("scanned_at", { ascending: false }).limit(12),
    supabase.from("scan_request").select("status").eq("workspace_id", current.id).limit(5000),
  ]);
  const waitingN = (statusRows ?? []).filter((r) => r.status === "pending" || r.status === "claimed").length;
  const finishedN = (statusRows ?? []).filter((r) => r.status === "done" || r.status === "failed").length;
  // Tokens are not readable from the browser, so ask through a count the server can see.
  const { data: live } = await createAdminClient().from("scanner_token").select("last_used_at").eq("workspace_id", current.id).is("revoked_at", null).order("last_used_at", { ascending: false, nullsFirst: false });
  const cats = await ensureCategories(supabase, current.id);
  const { data: allSnaps } = await supabase.from("market_snapshot").select("keyword,marketplace,scanned_at").eq("workspace_id", current.id).order("scanned_at", { ascending: false }).limit(3000);
  const past = new Map<string, { keyword: string; marketplace: string; n: number; last: string }>();
  for (const r of allSnaps ?? []) { const key = `${r.marketplace}|${String(r.keyword).toLowerCase()}`; const p = past.get(key); if (p) p.n++; else past.set(key, { keyword: r.keyword as string, marketplace: r.marketplace as string, n: 1, last: r.scanned_at as string }); }
  const MK: Record<string, string> = { allegro: "Allegro", amazon: current.country === "DE" ? "Amazon.de" : "Amazon.pl", aliexpress: "AliExpress", meta_ads: "Meta ads", google_ads: "Google ads", google_search: "Google search ads", tiktok: "TikTok", tiktok_ads: "TikTok ads", bing_ads: "Bing ads", ceneo: "Ceneo", forums: "Forums", google_trends: "Google Trends", listing: "Listing page", ad_detail: "Ad details", landing: "Landing page" };
  const GEO: Record<string, string> = { US: " · US", DE: " · Germany", PL: " · Poland" };
  const hasToken = (live ?? []).length > 0;
  const lastSeen = (live ?? [])[0]?.last_used_at as string | null | undefined;
  const label: Record<string, string> = { pending: "Waiting", claimed: "Running", done: "Done", failed: "Failed" };
  // Problems first (they need you), then running, then waiting, then done.
  const rank: Record<string, number> = { failed: 0, claimed: 1, pending: 2, done: 3 };
  const queue = [...(requests ?? [])].sort((a, b) => (rank[a.status as string] ?? 9) - (rank[b.status as string] ?? 9));
  return (
    <>
      <header className="az-pagehead">
        <div>
          <div className="eyebrow"><Link href="/connections" className="link">Setup</Link> · Scanner</div>
          <h1 className="page">Scanner</h1>
          <p className="sub">The engine behind Market research. The acezilla market scanner, a Chrome extension with the dragon logo, reads Allegro, Ceneo, Amazon, AliExpress, the Meta, Google and TikTok ad libraries, Google search ads, Google Trends and forums for Poland and Germany in your own browser and sends the results here. Searching happens in <Link className="link" href="/trends/explore">Market research</Link>.</p>
        </div>
      </header>
      <div className="stat-row">
        <div className="stat"><b>{hasToken ? "Token active" : "No token"}</b><span>{lastSeen ? `Scanner last seen ${ago(lastSeen)}` : "Scanner has not connected yet"}</span></div>
        <div className="stat"><b className="tabnum">{int((snaps ?? []).length)}</b><span>Recent scans stored</span></div>
        <div className="stat"><b>{tiktokApiReady() ? "TikTok ads: API" : "TikTok ads: Chrome"}</b><span>{tiktokApiReady() ? "Official Commercial Content API, runs on the server" : "Add TikTok API keys in Vercel to skip the puzzle check"}</span></div>
      </div>
      <div className="panel sc-dl">
        <BrandMark size={52} />
        <div className="sc-dl-text">
          <h3>acezilla market scanner <span className="badge tabnum" style={{ marginLeft: 0 }}>v{extension.version}</span></h3>
          <p className="muted">The Chrome extension that reads shops, ad libraries, Google Trends and forums for you. Download it, unzip it, then in Chrome open <code>chrome://extensions</code>, turn on Developer mode and press <b>Load unpacked</b> on the <code>acezilla-scanner</code> folder. Updating: remove the old one first, or load the new folder over it.</p>
        </div>
        <a className="btn" href="/downloads/acezilla-scanner.zip" download>Download for Chrome</a>
      </div>
      <div className="panel">
        <h3>Set up</h3>
        <ol className="muted" style={{ margin: 0, paddingLeft: 18, fontSize: 14, display: "flex", flexDirection: "column", gap: 4 }}>
          <li>Download the extension above, unzip it and load the <code>acezilla-scanner</code> folder in Chrome (Extensions › Developer mode › Load unpacked).</li>
          <li>Make a token below and paste it, with <b>{process.env.NEXT_PUBLIC_APP_URL ?? "https://acezilla.pl"}</b>, into the extension (click its dragon icon › Connection settings). A purple ! on the icon means a site is waiting for you.</li>
          <li>Search in <Link className="link" href="/trends/explore">Market research</Link>. The extension runs the searches slowly while Chrome is open; it stops and asks you when a site shows a consent box or a check.</li>
        </ol>
        <ScannerControls hasToken={hasToken} canWrite categories={cats.map((c) => ({ id: c.id, name: c.name, keywords: c.keywords }))} />
      </div>
      {tiktokApiReady() ? (
        <div className="panel" id="tiktok-api"><h3>TikTok ads: official API</h3><p className="muted" style={{ margin: 0 }}>TikTok scans run on the server through the Commercial Content API. Chrome is not used for them, so there are no puzzle checks.</p></div>
      ) : (
        <div className="panel" id="tiktok-api">
          <h3>TikTok ads without puzzle checks</h3>
          <p className="muted" style={{ margin: "0 0 8px" }}>TikTok shows a puzzle when a browser reads its Ad Library. Its official Commercial Content API has the same EU ads (Poland included) with no browser and no puzzles. It is free; TikTok approves it, usually within 2 working days.</p>
          <ol className="muted" style={{ margin: 0, paddingLeft: 18, fontSize: 14, display: "flex", flexDirection: "column", gap: 4 }}>
            <li>Create a <a className="link" href="https://developers.tiktok.com/" target="_blank" rel="noreferrer">TikTok for Developers</a> account with your business email.</li>
            <li>Fill in the <a className="link" href="https://developers.tiktok.com/application/commercial-content-api" target="_blank" rel="noreferrer">Commercial Content API application</a>. Use: market research on ads shown in Poland for the products you sell.</li>
            <li>When approved, open <a className="link" href="https://developers.tiktok.com/research/" target="_blank" rel="noreferrer">developers.tiktok.com/research</a>, pick the project and press the eye icon to show the <b>Client key</b> and <b>Client secret</b>.</li>
            <li>In Vercel (acezilla › Settings › Environment Variables, Production) add <code>TIKTOK_ADLIB_CLIENT_KEY</code> and <code>TIKTOK_ADLIB_CLIENT_SECRET</code>, then redeploy. This card turns into “official API” and TikTok scans move to the server by themselves.</li>
          </ol>
        </div>
      )}
      <div className="panel">
        <div className="az-card-head"><h3>Requests <span className="muted tabnum">({int(waitingN)} waiting · {int(finishedN)} finished)</span></h3><ClearRequests waiting={waitingN} finished={finishedN} /></div>
        {queue.length === 0 ? <span className="muted">Nothing queued.</span> : queue.map((r) => (
          <div key={r.id as string} className="rowline"><span><b>{r.keyword as string}</b> <span className="tag">{MK[r.marketplace as string] ?? (r.marketplace as string)}{r.geo ? `${GEO[r.geo as string] ?? ""} (Coming from abroad)` : ""}</span> <span className="muted">· {ago(r.created_at as string)}</span></span><span style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap", justifyContent: "flex-end" }}><span className={`status ${r.status === "done" ? "applied" : r.status === "failed" ? "rejected" : ""}`}>{label[r.status as string]}{r.error ? `: ${r.error}` : ""}</span><RequestActions id={r.id as string} status={r.status as string} /></span></div>
        ))}
      </div>
      {past.size > 0 && (
        <div className="panel">
          <div className="az-card-head"><h3>Past searches <span className="muted tabnum">({past.size})</span></h3><DeleteOlderButton /></div>
          <p className="muted" style={{ margin: 0 }}>Delete a search with × to remove all its results (for example old Allegro scans with wrong links), or clear everything older than a few days.</p>
          <div className="az-history">
            {[...past.values()].map((p) => (
              <span key={`${p.marketplace}|${p.keyword}`} className="az-hchip">
                <span className="az-hchip-text">{p.keyword} <span className="tag">{MK[p.marketplace] ?? p.marketplace}</span> <span className="muted tabnum">{p.n}× · {ago(p.last)}</span></span>
                <DeleteScanButton keyword={p.keyword} marketplace={p.marketplace} label={MK[p.marketplace] ?? p.marketplace} />
              </span>
            ))}
          </div>
        </div>
      )}
      <div className="panel">
        <h3>What the scanner saw</h3>
        {(snaps ?? []).length === 0 ? <span className="muted">Nothing yet.</span> : (snaps ?? []).map((s, i) => (
          <div key={i} className="rowline"><span><b>{s.keyword as string}</b> <span className="tag">{MK[s.marketplace as string] ?? "Allegro"}</span> <span className="muted">· {ago(s.scanned_at as string)}</span></span><span className="tabnum">{s.marketplace === "meta_ads" ? `${int(Number(s.offer_total ?? 0))} active ads in Poland · ${int(s.cards as number)} read`
            : s.marketplace === "google_ads" ? `${int(Number(s.offer_total ?? 0))} ads in Poland · ${[...new Set(((s.offers as { name: string }[]) ?? []).map((o) => o.name).filter(Boolean))].slice(0, 3).join(", ")}`
            : s.marketplace === "google_search" ? `${int(Number(s.offer_total ?? 0))} shops bid on it · ${((s.offers as { id: string }[]) ?? []).slice(0, 4).map((o) => o.id).join(", ")}`
            : s.marketplace === "tiktok" ? `${int(s.cards as number)} hashtags · top: ${((s.offers as { id: string }[]) ?? []).slice(0, 3).map((o) => o.id).join(" ")}`
            : `${s.offer_total ? `${int(Number(s.offer_total))} offers · ` : ""}${int(s.cards as number)} read · median ${s.median_price ? money(Number(s.median_price), current.currency) : "—"} · ${Math.round(Number(s.sponsored_share ?? 0) * 100)}% sponsored`}</span></div>
        ))}
      </div>
    </>
  );
}
