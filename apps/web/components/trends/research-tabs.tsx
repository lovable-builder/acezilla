import "server-only";
import Link from "next/link";
import type { SupabaseClient } from "@supabase/supabase-js";
import { loadCompetitorAds, PLATFORM_NAME, type CompetitorAd } from "@/lib/competitor-ads";
import { asDomain, brandOf, NICHE_SOURCES, SOURCE_SHORT, STALE_DAYS, termFor, WEBSITE_LIBRARIES } from "@/lib/domain";
import { normKeyword } from "@/lib/explorer";
import { ago, int } from "@/lib/format";
import { ScanNicheButton } from "./explorer";

const STATUS: Record<string, string> = { pending: "Waiting", claimed: "Running", done: "Done", failed: "Failed" };

/** Competitors: every website you looked up, and for the chosen one its ads on Google, Meta and TikTok. */
export async function CompetitorsTab({ supabase, ws, selected }: { supabase: SupabaseClient; ws: string; selected: string | null }) {
  const [{ data: reqs }, { ads }] = await Promise.all([
    supabase.from("scan_request").select("keyword,marketplace,status,error,created_at").eq("workspace_id", ws).in("marketplace", [...WEBSITE_LIBRARIES]).order("created_at", { ascending: false }).limit(600),
    loadCompetitorAds(supabase, ws, 365),
  ]);
  // A website is anything looked up on Google Ads Transparency or Meta that reads as a domain.
  const sites = new Map<string, string>();
  for (const r of reqs ?? []) {
    if (r.marketplace === "tiktok_ads") continue;
    const d = asDomain(String(r.keyword));
    if (d && String(r.keyword).includes(".") && !sites.has(d)) sites.set(d, r.created_at as string);
  }
  const list = [...sites.entries()];
  const w = selected ? asDomain(selected) : list[0]?.[0] ?? null;
  const adsFor = (d: string) => { const terms = new Set([d, brandOf(d)]); return ads.filter((a) => a.keywords.some((k) => terms.has(k.toLowerCase()))); };

  if (!list.length && !w) {
    return (
      <section className="card az-empty">
        <h3>No competitor looked up yet</h3>
        <p className="muted">Type a competitor&apos;s website in the box above (for example lampy.pl). The scanner looks it up on Google Ads Transparency, the Meta Ad Library and the TikTok Ad Library for Poland.</p>
      </section>
    );
  }

  let detail: React.ReactNode = null;
  if (w) {
    const mine = adsFor(w).sort((a, b) => (b.daysRunning ?? -1) - (a.daysRunning ?? -1));
    const count = (p: CompetitorAd["platform"]) => mine.filter((a) => a.platform === p).length;
    const longest = mine[0];
    const lib = WEBSITE_LIBRARIES.map((l) => {
      const term = termFor(l, w).toLowerCase();
      const r = (reqs ?? []).find((x) => x.marketplace === l && String(x.keyword).toLowerCase() === term);
      return { l, term, r };
    });
    detail = (
      <>
        <header className="kx-head">
          <div className="kx-title">
            <h2 className="az-kw">{w}</h2>
            <p className="muted">TikTok is searched by advertiser name “{brandOf(w)}”; Google and Meta by the website.</p>
          </div>
          <div className="kx-actions"><Link className="btn btn-sm btn-ghost" href={`/trends/ads?q=${encodeURIComponent(brandOf(w))}`}>Open in Competitor ads</Link></div>
        </header>
        <div className="az-kpis">
          <div className="az-kpi"><span>Google ads</span><b className="tabnum">{int(count("google_ads"))}</b><small className="muted">Ads Transparency, Poland</small></div>
          <div className="az-kpi"><span>Meta ads</span><b className="tabnum">{int(count("meta_ads"))}</b><small className="muted">ads that mention the website</small></div>
          <div className="az-kpi"><span>TikTok ads</span><b className="tabnum">{int(count("tiktok_ads"))}</b><small className="muted">EU ad library</small></div>
          <div className="az-kpi"><span>Longest running</span><b className="tabnum">{longest?.daysRunning != null ? `${int(longest.daysRunning)} days` : "—"}</b><small className="muted">{longest ? `${PLATFORM_NAME[longest.platform]} · an ad kept this long usually pays` : "no ads read yet"}</small></div>
        </div>
        <section className="card">
          <div className="az-card-head"><h3>Scan status</h3></div>
          {lib.map(({ l, term, r }) => (
            <div key={l} className="rowline">
              <span><b>{SOURCE_SHORT[l]}</b> <span className="muted">· {term}</span></span>
              <span className={`status ${r?.status === "done" ? "applied" : r?.status === "failed" ? "rejected" : ""}`}>{r ? `${STATUS[r.status as string] ?? r.status}${r.error ? `: ${r.error}` : ""} · ${ago(r.created_at as string)}` : "Not looked up"}</span>
            </div>
          ))}
        </section>
        <section className="card">
          <div className="az-card-head"><h3>Their ads</h3><small className="muted tabnum">{int(mine.length)} read</small></div>
          {mine.length === 0 ? <p className="muted">No ads read yet. Results arrive while Chrome is open; an empty result means the libraries show no ads for Poland.</p> : (
            <table className="t ca-table">
              <thead><tr><th>Advertiser</th><th style={{ textAlign: "left" }}>Platform</th><th style={{ textAlign: "left" }} className="ca-opt">Shown since</th><th className="num">Days running</th><th className="ca-opt" /></tr></thead>
              <tbody>
                {mine.slice(0, 50).map((a) => (
                  <tr key={`${a.platform}-${a.id}`}>
                    <td><b>{a.advertiser}</b></td>
                    <td style={{ textAlign: "left" }}><span className={`tag ca-${a.platform}`}>{PLATFORM_NAME[a.platform]}</span></td>
                    <td style={{ textAlign: "left" }} className="tabnum ca-opt">{a.started ?? "—"}{a.ended ? <small className="muted"> to {a.ended}</small> : null}</td>
                    <td className="num tabnum">{a.daysRunning === null ? "—" : int(a.daysRunning)}</td>
                    <td className="num ca-opt">{a.url ? <a className="link" href={a.url} target="_blank" rel="noopener noreferrer nofollow">Open ad ↗</a> : null}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </section>
      </>
    );
  }

  return (
    <>
      <div className="az-history" aria-label="Competitors you looked up">
        {list.map(([d, at]) => (
          <Link key={d} href={`/trends/explore?tab=competitors&w=${encodeURIComponent(d)}`} className={`az-hchip${d === w ? " on" : ""}`} scroll={false}>
            <span className="az-hchip-text">{d} <span className="muted tabnum">{int(adsFor(d).length)} ads · {ago(at)}</span></span>
          </Link>
        ))}
      </div>
      {detail}
    </>
  );
}

/** Niches: for each niche, every keyword × source with the age of its last scan, and one button to fill the gaps. */
export async function NichesTab({ supabase, ws, cats, canWrite }: { supabase: SupabaseClient; ws: string; cats: { id: string; name: string; keywords: string[] }[]; canWrite: boolean }) {
  const { data: snaps } = await supabase.from("market_snapshot").select("keyword,marketplace,scanned_at").eq("workspace_id", ws).in("marketplace", [...NICHE_SOURCES]).order("scanned_at", { ascending: false }).limit(5000);
  const last = new Map<string, string>();
  for (const s of snaps ?? []) { const k = `${s.marketplace}|${String(s.keyword).toLowerCase()}`; if (!last.has(k)) last.set(k, s.scanned_at as string); }
  const staleBefore = Date.now() - STALE_DAYS * 86400e3;
  if (!cats.length) return <section className="card az-empty"><h3>No niches yet</h3><p className="muted">Add a niche under Trends to see its coverage here.</p></section>;
  return (
    <>
      <p className="muted" style={{ margin: 0 }}>Each cell is the last scan of that keyword on that source. Older than {STALE_DAYS} days counts as missing.</p>
      {cats.map((c) => {
        const kws = [...new Set(c.keywords.map(normKeyword).filter((k) => k.length >= 2))];
        const missing = kws.reduce((n, k) => n + NICHE_SOURCES.filter((m) => { const at = last.get(`${m}|${k}`); return !at || new Date(at).getTime() < staleBefore; }).length, 0);
        return (
          <section key={c.id} className="card">
            <div className="az-card-head"><h3>{c.name} <span className="muted tabnum">({int(kws.length)} keywords)</span></h3>{canWrite && <ScanNicheButton id={c.id} missing={missing} />}</div>
            {kws.length === 0 ? <p className="muted">This niche has no keywords yet.</p> : (
              <div style={{ overflowX: "auto" }}>
                <table className="t">
                  <thead><tr><th>Keyword</th>{NICHE_SOURCES.map((m) => <th key={m}>{SOURCE_SHORT[m]}</th>)}</tr></thead>
                  <tbody>
                    {kws.map((k) => (
                      <tr key={k}>
                        <td><Link className="link" href={`/trends/explore?q=${encodeURIComponent(k)}`}>{k}</Link></td>
                        {NICHE_SOURCES.map((m) => {
                          const at = last.get(`${m}|${k}`);
                          const stale = !at || new Date(at).getTime() < staleBefore;
                          return <td key={m} className={`tabnum ${stale ? "muted" : ""}`}>{at ? ago(at) : "—"}{at && stale ? " · old" : ""}</td>;
                        })}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        );
      })}
    </>
  );
}
