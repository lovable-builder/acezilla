import Link from "next/link";
import { getWorkspaceContext } from "@/lib/workspace";
import { ago, int, money } from "@/lib/format";
import { Card } from "@/components/ui/card";
import { createAdminClient } from "@/lib/supabase/admin";
import { ScannerControls } from "@/components/trends/scanner-controls";
import { ensureCategories } from "@/lib/trends";

export const metadata = { title: "Allegro scanner · acezilla" };
export const dynamic = "force-dynamic";

export default async function ScannerPage() {
  const { supabase, current } = await getWorkspaceContext();
  if (!current) return <Card>Create a workspace first.</Card>;
  const [{ data: requests }, { data: snaps }] = await Promise.all([
    supabase.from("scan_request").select("id,keyword,marketplace,status,error,created_at,completed_at").eq("workspace_id", current.id).order("created_at", { ascending: false }).limit(12),
    supabase.from("market_snapshot").select("keyword,marketplace,week,scanned_at,offer_total,cards,median_price,sponsored_share,offers").eq("workspace_id", current.id).order("scanned_at", { ascending: false }).limit(12),
  ]);
  // Tokens are not readable from the browser, so ask through a count the server can see.
  const { data: live } = await createAdminClient().from("scanner_token").select("last_used_at").eq("workspace_id", current.id).is("revoked_at", null).order("last_used_at", { ascending: false, nullsFirst: false });
  const cats = await ensureCategories(supabase, current.id);
  const { data: recentSnaps } = await supabase.from("market_snapshot").select("keyword,marketplace").eq("workspace_id", current.id).gte("scanned_at", new Date(Date.now() - 7 * 86400000).toISOString());
  const recent = [...new Set((recentSnaps ?? []).map((r) => `${r.marketplace}|${String(r.keyword).toLowerCase()}`))];
  const hasToken = (live ?? []).length > 0;
  const lastSeen = (live ?? [])[0]?.last_used_at as string | null | undefined;
  const label: Record<string, string> = { pending: "Waiting", claimed: "Running", done: "Done", failed: "Failed" };
  return (
    <>
      <div>
        <Link href="/connections" className="link">← Connections</Link>
        <h1 className="page" style={{ margin: "6px 0 0" }}>Market scanner (Allegro and Amazon.pl)</h1>
        <p className="sub">A small Chrome extension reads Allegro search results in your own browser and sends them here. After about six weekly scans it becomes a trend signal: how much the top offers in each niche are selling.</p>
      </div>
      <div className="stat-row">
        <div className="stat"><b>{hasToken ? "Token active" : "No token"}</b><span>{lastSeen ? `Scanner last seen ${ago(lastSeen)}` : "Scanner has not connected yet"}</span></div>
        <div className="stat"><b className="tabnum">{int((snaps ?? []).length)}</b><span>Recent scans stored</span></div>
      </div>
      <div className="panel">
        <h3>Set up</h3>
        <ol className="muted" style={{ margin: 0, paddingLeft: 18, fontSize: 14, display: "flex", flexDirection: "column", gap: 4 }}>
          <li>Install the extension from the <code>apps/extension</code> folder (Chrome › Extensions › Developer mode › Load unpacked).</li>
          <li>Make a token below and paste it, with <b>{process.env.NEXT_PUBLIC_APP_URL ?? "https://acezilla.vercel.app"}</b>, into the extension's options.</li>
          <li>Tick the searches you want below and press <b>Scan</b>. The extension runs the searches slowly while Chrome is open and you are logged in to Allegro.</li>
        </ol>
        <ScannerControls hasToken={hasToken} canWrite categories={cats.map((c) => ({ id: c.id, name: c.name, keywords: c.keywords }))} recent={recent} />
      </div>
      <div className="panel">
        <h3>Requests</h3>
        {(requests ?? []).length === 0 ? <span className="muted">None yet.</span> : (requests ?? []).map((r) => (
          <div key={r.id as string} className="rowline"><span><b>{r.keyword as string}</b> <span className="tag">{({ allegro: "Allegro", amazon: "Amazon.pl", aliexpress: "AliExpress", meta_ads: "Meta ads", google_ads: "Google ads", tiktok: "TikTok" } as Record<string, string>)[r.marketplace as string] ?? "Allegro"}</span> <span className="muted">· {ago(r.created_at as string)}</span></span><span className={`status ${r.status === "done" ? "applied" : r.status === "failed" ? "rejected" : ""}`}>{label[r.status as string]}{r.error ? `: ${r.error}` : ""}</span></div>
        ))}
      </div>
      <div className="panel">
        <h3>What the scanner saw</h3>
        {(snaps ?? []).length === 0 ? <span className="muted">Nothing yet.</span> : (snaps ?? []).map((s, i) => (
          <div key={i} className="rowline"><span><b>{s.keyword as string}</b> <span className="tag">{({ allegro: "Allegro", amazon: "Amazon.pl", aliexpress: "AliExpress", meta_ads: "Meta ads", google_ads: "Google ads", tiktok: "TikTok" } as Record<string, string>)[s.marketplace as string] ?? "Allegro"}</span> <span className="muted">· {ago(s.scanned_at as string)}</span></span><span className="tabnum">{s.marketplace === "meta_ads" ? `${int(Number(s.offer_total ?? 0))} active ads in Poland · ${int(s.cards as number)} read`
            : s.marketplace === "google_ads" ? `${int(Number(s.offer_total ?? 0))} ads in Poland · ${[...new Set(((s.offers as { name: string }[]) ?? []).map((o) => o.name).filter(Boolean))].slice(0, 3).join(", ")}`
            : s.marketplace === "tiktok" ? `${int(s.cards as number)} hashtags · top: ${((s.offers as { id: string }[]) ?? []).slice(0, 3).map((o) => o.id).join(" ")}`
            : `${s.offer_total ? `${int(Number(s.offer_total))} offers · ` : ""}${int(s.cards as number)} read · median ${s.median_price ? money(Number(s.median_price), current.currency) : "—"} · ${Math.round(Number(s.sponsored_share ?? 0) * 100)}% sponsored`}</span></div>
        ))}
      </div>
    </>
  );
}
