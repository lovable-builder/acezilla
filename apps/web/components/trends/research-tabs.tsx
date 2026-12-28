import "server-only";
import { CopyLink } from "@/components/trends/copy-link";
import Link from "next/link";
import type { SupabaseClient } from "@supabase/supabase-js";
import { loadCompetitorAds, PLATFORM_NAME, type CompetitorAd } from "@/lib/competitor-ads";
import { asDomain, brandOf, NICHE_SOURCES, SOURCE_SHORT, STALE_DAYS, termFor, WEBSITE_LIBRARIES } from "@/lib/domain";
import { normKeyword } from "@/lib/explorer";
import { ago, int } from "@/lib/format";
import { BrandForm, DeleteCompetitorButton, RemoveBrand, ScanNicheButton } from "./explorer";
import { ScanProgress, type ScanRow } from "./scan-progress";
import { marketFor } from "@/lib/market";

const LIB_NAME: Record<string, string> = { google_ads: "Google ads", meta_ads: "Meta ads", tiktok_ads: "TikTok ads", bing_ads: "Bing ads" };

/** Competitors: every company or website you looked up (separately from Market research), and for the chosen one its ads. */
export async function CompetitorsTab({ supabase, ws, selected }: { supabase: SupabaseClient; ws: string; selected: string | null }) {
  const place = (await marketFor(supabase, ws)).name;
  const [{ data: reqs }, { data: snaps }, { ads }] = await Promise.all([
    supabase.from("scan_request").select("keyword,marketplace,status,error,created_at,started_at,competitor").eq("workspace_id", ws).not("competitor", "is", null).order("created_at", { ascending: false }).limit(600),
    supabase.from("market_snapshot").select("keyword,marketplace,competitor,cards,offer_total,scanned_at").eq("workspace_id", ws).not("competitor", "is", null).order("scanned_at", { ascending: false }).limit(600),
    loadCompetitorAds(supabase, ws, 365, { competitorOnly: true }),
  ]);
  // Each competitor is what you typed: a website (lampy.pl) or a company name (rofhaus), with the term each library searched.
  const comps = new Map<string, { at: string; terms: Set<string> }>();
  for (const r of reqs ?? []) {
    const c = String(r.competitor);
    const e = comps.get(c) ?? { at: r.created_at as string, terms: new Set<string>([c]) };
    e.terms.add(String(r.keyword).toLowerCase());
    comps.set(c, e);
  }
  // Results whose lookup was already cleared from the queue still belong to a competitor.
  for (const r of snaps ?? []) {
    const c = String(r.competitor);
    const e = comps.get(c) ?? { at: r.scanned_at as string, terms: new Set<string>([c]) };
    e.terms.add(String(r.keyword).toLowerCase());
    comps.set(c, e);
  }
  const list = [...comps.entries()].map(([c, e]) => [c, e.at] as const);
  const w = selected ? selected.trim().toLowerCase() : list[0]?.[0] ?? null;
  // Only ads found by this competitor's own lookups (not keyword scans that share a word with its name).
  const adsFor = (c: string) => ads.filter((a) => a.competitors.includes(c));

  if (!list.length && !w) {
    return (
      <section className="card az-empty">
        <h3>No competitor looked up yet</h3>
        <p className="muted">Type a competitor&apos;s company name (for example Rofhaus) or website (for example lampy.pl) in the box above. A website is looked up on Google Ads Transparency, the Meta Ad Library and the TikTok Ad Library for {place}; a company name on Meta and TikTok.</p>
      </section>
    );
  }

  let detail: React.ReactNode = null;
  if (w) {
    const mine = adsFor(w).sort((a, b) => (b.daysRunning ?? -1) - (a.daysRunning ?? -1));
    const count = (p: CompetitorAd["platform"]) => mine.filter((a) => a.platform === p).length;
    const longest = mine[0];
    const site = asDomain(w) !== null && w.includes(".");
    const lib = WEBSITE_LIBRARIES.filter((l) => site || l !== "google_ads").map((l) => {
      const r = (reqs ?? []).find((x) => x.marketplace === l && String(x.competitor) === w);
      return { l, term: r ? String(r.keyword) : site ? termFor(l, w) : w, r };
    });
    // The newest lookup per library, with what it read: the live card follows these and refreshes the page until all finish.
    const scanRows: ScanRow[] = lib.flatMap(({ l, r }) => {
      if (!r) return [];
      const snap = (snaps ?? []).find((n) => n.marketplace === l && String(n.competitor) === w && (n.scanned_at as string) >= (r.created_at as string));
      return [{ marketplace: l, label: LIB_NAME[l] ?? l, status: r.status as ScanRow["status"], startedAt: (r.started_at as string | null) ?? null, error: (r.error as string | null) ?? null, read: snap ? Number(snap.cards) : null, total: snap?.offer_total === null || snap?.offer_total === undefined ? null : Number(snap.offer_total) }];
    });
    detail = (
      <>
        <header className="kx-head">
          <div className="kx-title">
            <h2 className="az-kw">{w}</h2>
            <p className="muted">{site ? <>TikTok is searched by advertiser name “{brandOf(w)}”; Google, Meta and Bing by the website.</> : <>Searched by company name on Meta, TikTok and Bing. Type their website too to see their Google ads.</>}</p>
          </div>
          <div className="kx-actions"><Link className="btn btn-sm btn-ghost" href={`/trends/ads?q=${encodeURIComponent(site ? brandOf(w) : w)}`}>Open in Competitor ads</Link></div>
        </header>
        <div className="az-kpis">
          {site && <div className="az-kpi"><span>Google ads</span><b className="tabnum">{int(count("google_ads"))}</b><small className="muted">Ads Transparency, {place}</small></div>}
          <div className="az-kpi"><span>Meta ads</span><b className="tabnum">{int(count("meta_ads"))}</b><small className="muted">{site ? "ads that mention the website" : "ads found by the name"}</small></div>
          <div className="az-kpi"><span>TikTok ads</span><b className="tabnum">{int(count("tiktok_ads"))}</b><small className="muted">EU ad library</small></div>
          <div className="az-kpi"><span>Bing ads</span><b className="tabnum">{int(count("bing_ads"))}</b><small className="muted">Bing & Copilot, {place}</small></div>
          <div className="az-kpi"><span>Longest running</span><b className="tabnum">{longest?.daysRunning != null ? `${int(longest.daysRunning)} days` : "—"}</b><small className="muted">{longest ? `${PLATFORM_NAME[longest.platform]} · an ad kept this long usually pays` : "no ads read yet"}</small></div>
        </div>
        <ScanProgress rows={scanRows} keyword={w} competitor={{ site, terms: lib.map((x) => x.term) }} />
        <section className="card">
          <div className="az-card-head"><h3>Their ads</h3><small className="muted tabnum">{int(mine.length)} read</small></div>
          {mine.length === 0 ? <p className="muted">No ads read yet. Results arrive while Chrome is open; an empty result means the libraries show no ads for {place}.</p> : (
            <table className="t ca-table">
              <thead><tr><th>Advertiser</th><th style={{ textAlign: "left" }}>Platform</th><th style={{ textAlign: "left" }} className="ca-opt">Shown since</th><th className="num">Days running</th><th className="ca-opt" /></tr></thead>
              <tbody>
                {mine.slice(0, 50).map((a) => (
                  <tr key={`${a.platform}-${a.id}`}>
                    <td><b>{a.advertiser}</b></td>
                    <td style={{ textAlign: "left" }}><span className={`tag ca-${a.platform}`}>{PLATFORM_NAME[a.platform]}</span></td>
                    <td style={{ textAlign: "left" }} className="tabnum ca-opt">{a.started ?? "—"}{a.ended ? <small className="muted"> to {a.ended}</small> : null}</td>
                    <td className="num tabnum">{a.daysRunning === null ? "—" : int(a.daysRunning)}</td>
                    <td className="num ca-opt">{a.url ? <a className="link" href={a.url} target="_blank" rel="noopener noreferrer nofollow">Open ad ↗</a> : null} <CopyLink url={a.url} keyword={a.keywords[0]} /></td>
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
          <span key={d} className={`az-hchip${d === w ? " on" : ""}`}>
            <Link href={`/competitors?w=${encodeURIComponent(d)}`} scroll={false}>{d} <span className="muted tabnum">{int(adsFor(d).length)} ads · {ago(at)}</span></Link>
            <DeleteCompetitorButton competitor={d} />
          </span>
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
  if (!cats.length) return (
    <section className="card az-empty">
      <h3>No niches yet</h3>
      <p className="muted">A niche is a group of keywords you watch together (for example “camping”: materac dmuchany, namiot, śpiwór). Add one under Trends; this tab then shows which of its keywords still need a scan on each site.</p>
      <div><Link className="btn btn-sm" href="/trends">Go to Trends to add a niche</Link></div>
    </section>
  );
  return (
    <>
      <section className="card nx-intro">
        <p className="nx-lead">Which keywords of each niche have fresh data on every site. Press <b>Scan what&apos;s missing</b> to fill the gaps in one go.</p>
        <div className="nx-legend" aria-label="Legend">
          <span><i className="nx-dot nx-ok" />scanned in the last {STALE_DAYS} days</span>
          <span><i className="nx-dot nx-old" />older than {STALE_DAYS} days, counts as missing</span>
          <span><i className="nx-dot nx-none" />never scanned</span>
        </div>
      </section>
      {cats.map((c) => {
        const kws = [...new Set(c.keywords.map(normKeyword).filter((k) => k.length >= 2))];
        const missing = kws.reduce((n, k) => n + NICHE_SOURCES.filter((m) => { const at = last.get(`${m}|${k}`); return !at || new Date(at).getTime() < staleBefore; }).length, 0);
        const total = kws.length * NICHE_SOURCES.length;
        return (
          <section key={c.id} className="card">
            <div className="az-card-head">
              <div>
                <h3>{c.name}</h3>
                <small className="muted tabnum">{int(kws.length)} keyword{kws.length === 1 ? "" : "s"}{total ? ` · ${missing === 0 ? "all up to date" : `${int(missing)} of ${int(total)} scans missing or old`}` : ""}</small>
              </div>
              {canWrite && <ScanNicheButton id={c.id} missing={missing} />}
            </div>
            {kws.length === 0 ? <p className="muted">This niche has no keywords yet. Add some under Trends.</p> : (
              <div className="nx-scroll">
                <table className="t nx-table">
                  <thead><tr><th>Keyword</th>{NICHE_SOURCES.map((m) => <th key={m}>{SOURCE_SHORT[m]}</th>)}</tr></thead>
                  <tbody>
                    {kws.map((k) => (
                      <tr key={k}>
                        <td><Link className="link nx-kw" href={`/trends/explore?q=${encodeURIComponent(k)}`} title={`Open “${k}” in Keywords`}>{k}</Link></td>
                        {NICHE_SOURCES.map((m) => {
                          const at = last.get(`${m}|${k}`);
                          const stale = !at || new Date(at).getTime() < staleBefore;
                          const cls = !at ? "nx-none" : stale ? "nx-old" : "nx-ok";
                          return <td key={m} className={`tabnum ${cls}`} title={at ? `${SOURCE_SHORT[m]}: last scan ${ago(at)}${stale ? " (old)" : ""}` : `${SOURCE_SHORT[m]}: never scanned`}><i className={`nx-dot ${cls}`} />{at ? ago(at) : "never"}</td>;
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

type SnapOffer = { id: string; name?: string; price?: number | null; sold?: number | null; url?: string | null; text?: string; site?: string; when?: string | null; shops?: number };

/** Your brands: who sells under your name on Allegro and Ceneo (and cheaper than you), and what the forums say. */
export async function BrandsTab({ supabase, ws, canWrite }: { supabase: SupabaseClient; ws: string; canWrite: boolean }) {
  const { data: brands } = await supabase.from("brand_watch").select("brand").eq("workspace_id", ws).order("created_at");
  const list = (brands ?? []).map((b) => String(b.brand));
  const keys = list.map((b) => normKeyword(b));
  const [{ data: snaps }, { data: mine }] = await Promise.all([
    keys.length ? supabase.from("market_snapshot").select("keyword,marketplace,offers,scanned_at").eq("workspace_id", ws).in("marketplace", ["allegro", "ceneo", "forums"]).in("keyword", keys).order("scanned_at", { ascending: false }).limit(60) : Promise.resolve({ data: [] as { keyword: string; marketplace: string; offers: unknown; scanned_at: string }[] }),
    supabase.from("store_product").select("name,price").eq("workspace_id", ws).not("price", "is", null).limit(2000),
  ]);
  const latest = (kw: string, m: string) => (snaps ?? []).find((s) => s.keyword === kw && s.marketplace === m);
  return (
    <>
      <section className="card">
        <div className="az-card-head"><h3>Your brands</h3><small className="muted">checked every week on Allegro, Ceneo and the forums</small></div>
        {list.length > 0 && <div className="az-history">{list.map((b) => <span key={b} className="az-hchip"><span className="az-hchip-text">{b}</span>{canWrite && <RemoveBrand brand={b} />}</span>)}</div>}
        {canWrite && <BrandForm count={list.length} />}
        {!list.length && <p className="muted" style={{ margin: 0 }}>Add 2ACE, rimfya, 2acetech or any name you sell under. You will see every Allegro and Ceneo offer that uses it (resellers, copies, offers cheaper than yours) and forum threads that mention it.</p>}
      </section>
      {list.map((b) => {
        const kw = normKeyword(b);
        const word = b.toLowerCase();
        const has = (o: SnapOffer) => (o.name ?? "").toLowerCase().includes(word);
        const al = latest(kw, "allegro"), ce = latest(kw, "ceneo"), fo = latest(kw, "forums");
        const alOffers = ((al?.offers as SnapOffer[] | null) ?? []).filter(has);
        const ceOffers = ((ce?.offers as SnapOffer[] | null) ?? []).filter(has);
        const threads = (fo?.offers as SnapOffer[] | null) ?? [];
        // Your own lowest price for this brand, to spot offers that undercut you.
        const ownPrices = (mine ?? []).filter((p) => String(p.name).toLowerCase().includes(word)).map((p) => Number(p.price)).filter((x) => x > 0);
        const floor = ownPrices.length ? Math.min(...ownPrices) : null;
        const cheaper = alOffers.filter((o) => floor !== null && o.price != null && o.price < floor * 0.97);
        return (
          <section key={b} className="card">
            <div className="az-card-head"><h3>{b}</h3><small className="muted">{al || ce || fo ? `last checked ${ago(((al ?? ce ?? fo)!.scanned_at) as string)}` : "waiting for the first check"}</small></div>
            <div className="az-kpis">
              <div className="az-kpi"><span>Allegro offers with your name</span><b className="tabnum">{al ? int(alOffers.length) : "—"}</b><small className="muted tabnum">{al ? `${int(alOffers.reduce((t, o) => t + (o.sold ?? 0), 0))} sold recently` : "not checked yet"}</small></div>
              <div className="az-kpi"><span>Cheaper than you</span><b className={`tabnum ${cheaper.length ? "neg" : ""}`}>{floor === null ? "—" : int(cheaper.length)}</b><small className="muted tabnum">{floor === null ? "no own product with this name and a price yet" : `below your lowest price, ${int(floor)} zł`}</small></div>
              <div className="az-kpi"><span>On Ceneo</span><b className="tabnum">{ce ? int(ceOffers.length) : "—"}</b><small className="muted tabnum">{ce ? `${int(ceOffers.reduce((t, o) => t + (o.shops ?? 0), 0))} shop offers` : "not checked yet"}</small></div>
              <div className="az-kpi"><span>Forum threads</span><b className="tabnum">{fo ? int(threads.length) : "—"}</b><small className="muted">Elektroda, Wykop, Reddit</small></div>
            </div>
            {[...cheaper, ...alOffers.filter((o) => !cheaper.includes(o))].slice(0, 8).map((o) => (
              <div key={`a${o.id}`} className="rowline"><span>{o.url ? <a className="link" href={o.url} target="_blank" rel="noopener noreferrer nofollow">{o.name}</a> : o.name} <span className="tag">Allegro</span></span><span className={`tabnum ${cheaper.includes(o) ? "neg" : ""}`}>{o.price != null ? `${int(o.price)} zł` : "—"}{o.sold ? ` · ${int(o.sold)} sold` : ""}{cheaper.includes(o) ? " · cheaper than you" : ""}</span></div>
            ))}
            {ceOffers.slice(0, 5).map((o) => (
              <div key={`c${o.id}`} className="rowline"><span>{o.url ? <a className="link" href={o.url} target="_blank" rel="noopener noreferrer nofollow">{o.name}</a> : o.name} <span className="tag">Ceneo</span></span><span className="tabnum">{o.price != null ? `from ${int(o.price)} zł` : "—"}{o.shops ? ` · ${int(o.shops)} shops` : ""}</span></div>
            ))}
            {threads.slice(0, 5).map((t) => (
              <div key={`f${t.id}`} className="rowline"><span>{t.url ? <a className="link" href={t.url} target="_blank" rel="noopener noreferrer nofollow">{t.name}</a> : t.name}{t.text ? <small className="muted"> · {t.text.slice(0, 140)}</small> : null}</span><span className="tag">{t.site}</span></div>
            ))}
          </section>
        );
      })}
    </>
  );
}
