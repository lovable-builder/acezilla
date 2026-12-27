import { redirect } from "next/navigation";
import Link from "next/link";
import { Suspense } from "react";
import { KeywordSearchFromUrl } from "@/components/trends/explorer-url";
import { calibrationFrom, classifyRise, demandStats, forecastTerm, forumThemes, keywordPotential, parseVerdict, radarTiming, type ForecastStats, type KeywordDemand } from "@acezilla/models";
import { getWorkspaceContext } from "@/lib/workspace";
import { ensureCategories } from "@/lib/trends";
import { likeExact, loadKeywordMarket } from "@/lib/explorer";
import { MARKET_NAME, type Market } from "@/lib/best-sellers";
import { SellerList } from "@/components/trends/sellers";
import { TrendChart, MonthBars, monthName } from "@/components/trends/charts";
import { DeleteCheckButton, RunCompetitorButton, TrackInNiche, VerdictButton } from "@/components/trends/explorer";
import { competitorQuery } from "@/lib/domain";
import { KeywordRail, TrackButton } from "@/components/trends/keyword-rail";
import { ScanProgress, type ScanRow } from "@/components/trends/scan-progress";
import { ScoreRing } from "@/components/trends/marks";
import { ago, int, money } from "@/lib/format";
import { BrandsTab, NichesTab } from "@/components/trends/research-tabs";
import { polandTempHistory } from "@/lib/weather";
import { forecastClip, type ForecastClip } from "@/lib/forecast-clip";
import { KeywordForecast } from "@/components/trends/keyword-forecast";
import { ForumMotion } from "@/components/trends/forum-motion";

export const metadata = { title: "Market research · acezilla" };
export const dynamic = "force-dynamic";
export const maxDuration = 60;

export default async function Explorer({ searchParams }: { searchParams: Promise<{ k?: string; m?: string; tab?: string; w?: string }> }) {
  const { k, m: tab, tab: view0, w } = await searchParams;
  // Competitor research is its own page now; old links to the tab land there.
  if (view0 === "competitors") redirect(w ? `/competitors?w=${encodeURIComponent(w)}` : "/competitors");
  const view = view0 === "niches" || view0 === "brands" ? view0 : "keywords";
  const { supabase, current } = await getWorkspaceContext();
  if (!current) return null;
  const { data: queueRows } = await supabase.from("scan_request").select("status").eq("workspace_id", current.id).in("status", ["pending", "claimed", "failed"]).limit(2000);
  const waiting = (queueRows ?? []).filter((r) => r.status !== "failed").length;
  const failed = (queueRows ?? []).length - waiting;
  const { data: checks } = await supabase.from("keyword_check").select("id,keyword,demand,verdict,checked_at,tracked").eq("workspace_id", current.id).order("checked_at", { ascending: false }).limit(80);
  const list = checks ?? [];
  const sel = list.find((c) => c.id === k) ?? (k ? undefined : list[0]);
  const cats = await ensureCategories(supabase, current.id);

  let detail: React.ReactNode = null;
  if (sel && view === "keywords") {
    const keyword = sel.keyword as string;
    const demand = sel.demand as KeywordDemand;
    const stats = demandStats(demand.trend ?? []);
    const trend = demand.trend ?? [];
    const [{ market, products, scanned, watch, forums, ads }, { data: reqs }, { data: snaps }, temps, { data: modelRow }, { data: lookedUp }] = await Promise.all([
      loadKeywordMarket(supabase, current.id, keyword),
      supabase.from("scan_request").select("marketplace,status,error,started_at,created_at").eq("workspace_id", current.id).is("competitor", null).ilike("keyword", likeExact(keyword)).order("created_at", { ascending: false }).limit(24),
      supabase.from("market_snapshot").select("marketplace,cards,offer_total,scanned_at").eq("workspace_id", current.id).is("competitor", null).ilike("keyword", likeExact(keyword)).order("scanned_at", { ascending: false }).limit(24),
      trend.length >= 30 ? polandTempHistory().catch(() => []) : Promise.resolve([]),
      trend.length >= 30 ? supabase.from("radar_model").select("stats").eq("workspace_id", current.id).maybeSingle() : Promise.resolve({ data: null }),
      // Competitors already looked up, so their "Research" button just opens the result instead of scanning again.
      supabase.from("market_snapshot").select("competitor").eq("workspace_id", current.id).not("competitor", "is", null).limit(1000),
    ]);
    const known = new Set((lookedUp ?? []).map((r) => String(r.competitor).toLowerCase()));
    // The radar's forecaster on this keyword's 5-year Google series: season, Polish shopping days, weather, trend, and what earlier forecasts got wrong.
    let clip: ForecastClip | null = null;
    if (trend.length >= 30) {
      try {
        const series = new Map(trend);
        const f = forecastTerm(series, { temps, calib: calibrationFrom((modelRow?.stats as ForecastStats | null) ?? null) });
        if (f) clip = forecastClip(keyword, trend, f, radarTiming({ ...classifyRise(series), forecast: f }, new Date().toISOString().slice(0, 10)));
      } catch (e) { console.warn("[explore] forecast failed:", e instanceof Error ? e.message : e); }
    }
    const potential = keywordPotential(stats, market, demand);
    const verdict = parseVerdict(sel.verdict);
    // The newest request per site from this check (or still running): that is what the progress bar follows.
    const since = new Date(sel.checked_at as string).getTime() - 10 * 60000;
    const scanRows: ScanRow[] = [];
    for (const r of reqs ?? []) {
      if (scanRows.some((x) => x.marketplace === r.marketplace)) continue;
      const open = r.status === "pending" || r.status === "claimed";
      if (!open && new Date(r.created_at as string).getTime() < since) continue;
      const snap = (snaps ?? []).find((n) => n.marketplace === r.marketplace && n.scanned_at >= (r.created_at as string));
      scanRows.push({ marketplace: r.marketplace as string, label: MARKET_NAME[r.marketplace as Market] ?? String(r.marketplace), status: r.status as ScanRow["status"], startedAt: (r.started_at as string | null) ?? null, error: (r.error as string | null) ?? null, read: snap ? Number(snap.cards) : null, total: snap?.offer_total === null || snap?.offer_total === undefined ? null : Number(snap.offer_total) });
    }
    const ORDER = ["allegro", "aliexpress", "amazon", "ceneo", "meta_ads", "tiktok_ads", "google_search", "bing_ads", "forums", "google_ads", "tiktok"];
    scanRows.sort((a, b) => ORDER.indexOf(a.marketplace) - ORDER.indexOf(b.marketplace));
    const lastScan = (snaps ?? [])[0]?.scanned_at as string | undefined;
    const verdictAt = (sel.verdict as { at?: string } | null)?.at;
    const verdictStale = !!(verdict && lastScan && verdictAt && lastScan > verdictAt);
    const best = [...market.shops].filter((x) => x.market !== "amazon").sort((a, b) => (b.topPieces ?? -1) - (a.topPieces ?? -1))[0];
    detail = (
      <>
        <header className="kx-head">
          <div className="kx-title">
            <h2 className="az-kw">{keyword}</h2>
            <p className="muted">Checked {ago(sel.checked_at as string)}{sel.tracked ? " · tracked, refreshed every Monday" : ""}</p>
          </div>
          <div className="kx-actions">
            <TrackButton id={sel.id as string} tracked={!!sel.tracked} />
            <Link className="btn btn-sm btn-ghost" href={`/plan?s=keyword:${sel.id as string}`}>Media plan & budget</Link>
            <details className="kx-more">
              <summary className="btn btn-sm btn-ghost" aria-label="More actions">More ▾</summary>
              <div className="kx-menu">
                <div className="kx-menu-label">Add to a niche</div>
                <TrackInNiche keyword={keyword} niches={cats.map((c) => ({ id: c.id, name: c.name }))} />
                <div className="kx-menu-sep" />
                <DeleteCheckButton id={sel.id as string} keyword={keyword} />
              </div>
            </details>
          </div>
        </header>
        <div className="az-kpis">
          <div className="az-kpi"><span>Google interest, last 12 weeks</span><b className="tabnum">{stats.recent === null ? "—" : `${Math.round(stats.recent)}/100`}</b><small className="muted">{stats.yearAgo !== null ? `a year ago ${Math.round(stats.yearAgo)}/100` : "relative to the 5-year peak"}</small></div>
          <div className="az-kpi"><span>Growth vs a year ago</span><b className={`tabnum ${stats.growthPct === null ? "" : stats.growthPct >= 0 ? "pos" : "neg"}`}>{stats.growthPct === null ? "—" : `${stats.growthPct >= 0 ? "+" : ""}${stats.growthPct}%`}</b><small className="muted">{stats.peakMonth !== null ? `peaks in ${monthName(stats.peakMonth)}` : "not enough history"}</small></div>
          <div className="az-kpi"><span>Best marketplace</span><b className="tabnum">{best && best.topPieces !== null ? `${int(best.topPieces)} pcs` : "—"}</b><small className="muted">{best ? `top 5 sold on ${MARKET_NAME[best.market as Market] ?? best.market}` : "waiting for the scan"}</small></div>
          <div className="az-kpi"><span>Ads running in Poland</span><b className="tabnum">{market.metaAds === null && (market.tiktokAds ?? null) === null && (market.bingAds ?? null) === null ? "—" : int((market.metaAds ?? 0) + (market.tiktokAds ?? 0) + (market.bingAds ?? 0))}</b><small className="muted">{market.metaAds === null && (market.tiktokAds ?? null) === null && (market.bingAds ?? null) === null ? "scan Meta, TikTok or Bing ads to see" : `Meta ${market.metaAds ?? "—"} · TikTok ${market.tiktokAds ?? "—"} · Bing ${market.bingAds ?? "—"}`}</small></div>
        </div>

        {clip && (
          <section className="card">
            <div className="az-card-head"><h3>What happens next: the 12-month forecast</h3><small className="muted">same model as the trend radar</small></div>
            <KeywordForecast key={sel.id as string} clip={clip} />
          </section>
        )}

        <ScanProgress rows={scanRows} keyword={keyword} />

        <div className="az-grid-main">
          <section className="card az-potential">
            <div className="az-card-head"><h3>Potential</h3><span className={`az-label az-label-${potential.label.split(" ")[0]!.toLowerCase()}`}>{potential.label}</span></div>
            <div className="az-potential-body">
              <ScoreRing score={potential.score} />
              <div className="az-factors">
                {potential.factors.map((f) => (
                  <div key={f.label} className="az-factor">
                    <div><b>{f.label}</b><span className="tabnum">{f.points}/{f.max}</span></div>
                    <i><s style={{ width: `${(f.points / f.max) * 100}%` }} /></i>
                    <small className="muted">{f.note}</small>
                  </div>
                ))}
              </div>
            </div>
          </section>
          <section className="card">
            <div className="az-card-head"><h3>AI verdict</h3><VerdictButton id={sel.id as string} label={verdictStale ? "Update with new data" : verdict ? "Ask again" : "Get the AI verdict"} /></div>
            {verdictStale && <div className="note-bar">New scan results arrived after this verdict was written. Update it so the AI sees them.</div>}
            {verdict ? (
              <div className="brief">
                <p className="brief-summary">{verdict.verdict}</p>
                {verdict.why.length ? <><h4>Why</h4><ul>{verdict.why.map((w) => <li key={w}>{w}</li>)}</ul></> : null}
                {verdict.risks.length ? <><h4>Risks</h4><ul>{verdict.risks.map((w) => <li key={w}>{w}</li>)}</ul></> : null}
                {verdict.next.length ? <><h4>Next</h4><ol className="brief-steps">{verdict.next.map((w) => <li key={w}>{w}</li>)}</ol></> : null}
              </div>
            ) : <p className="muted">{scanned.length ? "Ready: the AI reads the score, Google demand and what the scanner found." : "Best after the marketplace scan has arrived, so the AI can see real sales."}</p>}
          </section>
        </div>

        <section className="card">
          <div className="az-card-head"><h3>Google searches in Poland, last 5 years</h3>{stats.growthPct !== null && <span className={`az-delta ${stats.growthPct >= 0 ? "up" : "down"}`}>{stats.growthPct >= 0 ? "▲" : "▼"} {Math.abs(stats.growthPct)}% vs a year ago</span>}</div>
          <TrendChart points={demand.trend ?? []} />
          {stats.monthly.length >= 12 && (
            <div className="az-season">
              <div><h4>When people search</h4><p className="muted">Peak month: <b>{monthName(stats.peakMonth ?? 0)}</b>{stats.seasonality !== null ? ` · ${stats.seasonality >= 0.4 ? "strongly seasonal" : stats.seasonality >= 0.15 ? "somewhat seasonal" : "steady all year"}` : ""}</p></div>
              <MonthBars monthly={stats.monthly} peak={stats.peakMonth} />
            </div>
          )}
        </section>

        {market.shops.length > 0 && (
          <section className="card">
            <h3>Marketplaces</h3>
            <div className="az-kpis">
              {market.shops.map((s) => (
                <div key={s.market} className="az-kpi">
                  <span>{MARKET_NAME[s.market as Market] ?? s.market}</span>
                  <b className="tabnum">{s.topPieces !== null ? `${int(s.topPieces)} ${s.market === "amazon" ? "ratings" : "pcs"}` : "—"}</b>
                  <small className="muted tabnum">{s.market === "amazon" ? "top 5 by ratings (Amazon hides sales)" : s.market === "ceneo" ? "top 5 bought recently" : "top 5 sold"} · {s.offerTotal !== null ? `${int(s.offerTotal)} offers` : `${s.products} read`}{s.medianPrice !== null ? ` · median ${money(s.medianPrice, current.currency)}` : ""}{s.sponsoredShare !== null ? ` · ${Math.round(s.sponsoredShare * 100)}% sponsored` : ""}</small>
                </div>
              ))}
              {market.googleBidders && <div className="az-kpi"><span>Google search ads</span><b className="tabnum">{int(market.googleBidders.count)} shops bid</b><small className="muted">{market.googleBidders.sites.length ? <>{market.googleBidders.sites.slice(0, 4).map((d, i) => <span key={d}>{i ? ", " : ""}{d} <RunCompetitorButton advertiser={d} site={d} known={known.has(competitorQuery(d, d).toLowerCase())} /></span>)}</> : "no sponsored results on google.pl"}</small></div>}
              {(market.tiktokAds ?? 0) > 0 && <div className="az-kpi"><span>TikTok ads in Poland</span><b className="tabnum">{int(market.tiktokAds!)}</b><small className="muted">ads in TikTok&apos;s EU ad library</small></div>}
              {(market.bingAds ?? null) !== null && <div className="az-kpi"><span>Bing ads in Poland</span><b className="tabnum">{int(market.bingAds!)}</b><small className="muted">search ads on Bing and Copilot (Microsoft&apos;s EU ad library)</small></div>}
              {market.metaAds !== null && <div className="az-kpi"><span>Meta ads in Poland</span><b className="tabnum">{int(market.metaAds)}</b><small className="muted">active ads for this keyword</small></div>}
            </div>
          </section>
        )}

        {ads.length > 0 && (
          <section className="card">
            <div className="az-card-head"><h3>Who advertises “{keyword}”</h3><small className="muted tabnum">{int(ads.length)} ads read on Meta, TikTok and Bing · {int(new Set(ads.map((a) => a.advertiser)).size)} advertisers · longest running first · press Research next to the ones that are real competitors</small></div>
            <table className="t ca-table">
              <thead><tr><th>Advertiser</th><th style={{ textAlign: "left" }}>Platform</th><th style={{ textAlign: "left" }} className="ca-opt">What the ad says</th><th style={{ textAlign: "left" }} className="ca-opt">Shown since</th><th className="num">Days running</th><th className="ca-opt" /><th className="num">Competitor</th></tr></thead>
              <tbody>
                {ads.slice(0, 40).map((a) => (
                  <tr key={`${a.platform}-${a.id}`}>
                    <td><b>{a.advertiser}</b></td>
                    <td style={{ textAlign: "left" }}><span className={`tag ca-${a.platform}`}>{a.platform === "meta_ads" ? "Meta" : a.platform === "bing_ads" ? "Bing" : "TikTok"}</span></td>
                    <td style={{ textAlign: "left", maxWidth: 360 }} className="ca-opt"><small className="muted">{a.text ? (a.text.length > 140 ? `${a.text.slice(0, 140)}…` : a.text) : "—"}</small></td>
                    <td style={{ textAlign: "left" }} className="tabnum ca-opt">{a.started ?? "—"}</td>
                    <td className="num tabnum">{a.days === null ? "—" : int(a.days)}</td>
                    <td className="num ca-opt">{a.url ? <a className="link" href={a.url} target="_blank" rel="noopener noreferrer nofollow">Open ad ↗</a> : null}</td>
                    <td className="num"><RunCompetitorButton advertiser={a.advertiser} site={a.site} known={known.has(competitorQuery(a.advertiser, a.site).toLowerCase())} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </section>
        )}

        {watch.some((w) => w.watch.raised.length + w.watch.cut.length + w.watch.gone.length > 0) && (
          <section className="card">
            <div className="az-card-head"><h3>Competitor prices and stock-outs</h3><small className="muted">latest scan against the one before</small></div>
            {watch.map(({ market: mk, watch: w }) => (w.raised.length + w.cut.length + w.gone.length === 0 ? null : (
              <div key={mk} style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                <b>{MARKET_NAME[mk]} <span className="muted">· since {ago(w.since)}{w.newOffers ? ` · ${w.newOffers} new offers` : ""}</span></b>
                {w.gone.length > 0 && <div className="note-bar">{w.gone.length} offer{w.gone.length === 1 ? "" : "s"} that sold well {w.gone.length === 1 ? "is" : "are"} gone (sold out or ended): their buyers are looking elsewhere this week, a good time to push your ads.</div>}
                {[...w.gone.slice(0, 5).map((g) => ({ k: `g${g.id}`, name: g.name, url: g.url, text: `gone · was ${g.price !== null ? money(g.price, current.currency) : "—"}${g.sold ? ` · ${int(g.sold)} sold` : ""}`, cls: "pos" })),
                  ...w.raised.slice(0, 5).map((p) => ({ k: `r${p.id}`, name: p.name, url: p.url, text: `${money(p.before, current.currency)} → ${money(p.after, current.currency)} (+${p.changePct}%)`, cls: "pos" })),
                  ...w.cut.slice(0, 5).map((p) => ({ k: `c${p.id}`, name: p.name, url: p.url, text: `${money(p.before, current.currency)} → ${money(p.after, current.currency)} (${p.changePct}%)`, cls: "neg" }))].map((r) => (
                  <div key={r.k} className="rowline"><span>{r.url ? <a className="link" href={r.url} target="_blank" rel="noopener noreferrer nofollow">{r.name}</a> : r.name}</span><span className={`tabnum ${r.cls}`}>{r.text}</span></div>
                ))}
              </div>
            )))}
          </section>
        )}

        {products.length > 0 && (() => {
          const sites = [...new Set(products.map((p) => p.market))];
          const pick = tab && sites.includes(tab as Market) ? tab : "all";
          // "All" shows the best few from every site, so one site's huge numbers do not hide the others.
          const rows = pick === "all" ? sites.flatMap((m) => products.filter((p) => p.market === m).slice(0, 5)) : products.filter((p) => p.market === pick).slice(0, 30);
          const base = `/trends/explore?k=${sel.id as string}`;
          return (
            <section className="card">
              <div className="az-card-head"><h3>Top products for “{keyword}”</h3>
                <div className="az-seg" role="group" aria-label="Site">
                  <Link href={base} className={pick === "all" ? "on" : ""} scroll={false}>All</Link>
                  {sites.map((m) => <Link key={m} href={`${base}&m=${m}`} className={pick === m ? "on" : ""} scroll={false}>{MARKET_NAME[m as Market] ?? m} <span className="tabnum muted">{products.filter((p) => p.market === m).length}</span></Link>)}
                </div>
              </div>
              <SellerList rows={rows} currency={current.currency} showKeyword={false} />
            </section>
          );
        })()}

        {forums.length > 0 && (
          <section className="card">
            <div className="az-card-head"><h3>What people ask on forums</h3><small className="muted">Elektroda, Wykop and Reddit, via Google · {int(forums.length)} threads</small></div>
            <ForumMotion
              keyword={keyword}
              total={forums.length}
              sites={[...forums.reduce((m, f) => m.set(f.site || "Other", (m.get(f.site || "Other") ?? 0) + 1), new Map<string, number>())].map(([site, count]) => ({ site, count })).sort((a, b) => b.count - a.count)}
              themes={forumThemes(forums)}
              questions={(forums.filter((f) => /\?|jak|jaki|który|czy /i.test(f.title)).length ? forums.filter((f) => /\?|jak|jaki|który|czy /i.test(f.title)) : forums).slice(0, 3).map((f) => ({ title: f.title, site: f.site }))}
            />
            {forums.slice(0, 12).map((f) => (
              <div key={f.url ?? f.title} className="rowline" style={{ alignItems: "flex-start" }}>
                <span style={{ display: "flex", flexDirection: "column", gap: 2 }}>
                  {f.url ? <a className="link" href={f.url} target="_blank" rel="noopener noreferrer nofollow">{f.title}</a> : <b>{f.title}</b>}
                  {f.text && <small className="muted">{f.text}</small>}
                </span>
                <span className="tag">{f.site}{f.when ? ` · ${f.when}` : ""}</span>
              </div>
            ))}
          </section>
        )}

        {(demand.suggestions?.length ?? 0) > 0 && (
          <section className="card">
            <h3>What Poland types after “{keyword}”</h3>
            <p className="muted">Click one to check it too.</p>
            <div className="az-tagcloud">
              {[...new Set([...(verdict?.relatedToTest ?? []), ...demand.suggestions])].slice(0, 30).map((s) => <Link key={s} href={`/trends/explore?q=${encodeURIComponent(s)}`} className="az-tagchip"><b>{s}</b></Link>)}
            </div>
          </section>
        )}
      </>
    );
  }

  const tabs = [["keywords", "Keywords", "/trends/explore?tab=keywords"], ["niches", "Niches", "/trends/explore?tab=niches"], ["brands", "Your brands", "/trends/explore?tab=brands"]] as const;
  return (
    <>
      <header className="az-pagehead">
        <div>
          <div className="eyebrow">Intelligence</div>
          <h1 className="page">Market research</h1>
          <p className="sub">One place to search Poland. Type a product keyword to see 5 years of Google demand, real sales on Allegro, AliExpress and Amazon.pl, who advertises on Meta, TikTok and Google, then an AI verdict. Everything here is searched by the keyword; look up a company or website in Competitor research.</p>
        </div>
        <Link href="/connections/scanner" className="btn btn-sm btn-ghost">{waiting || failed ? <span className="tabnum">Scanner: {int(waiting)} waiting{failed ? ` · ${int(failed)} failed` : ""}</span> : "Scanner"}</Link>
      </header>
      <Suspense fallback={null}><KeywordSearchFromUrl /></Suspense>
      <div className="az-seg" role="tablist" aria-label="Research view">
        {tabs.map(([id, label, href]) => <Link key={id} href={href} role="tab" aria-selected={view === id} className={view === id ? "on" : ""} scroll={false}>{label}</Link>)}
      </div>
      {view === "brands" ? <BrandsTab supabase={supabase} ws={current.id} canWrite />
        : view === "niches" ? <NichesTab supabase={supabase} ws={current.id} cats={cats.map((c) => ({ id: c.id, name: c.name, keywords: c.keywords }))} canWrite />
        : (
        <>
          <KeywordRail selected={(sel?.id as string | undefined) ?? null} items={[...list].sort((a, b) => Number(!!b.tracked) - Number(!!a.tracked)).map((c) => ({ id: c.id as string, keyword: c.keyword as string, score: (c.verdict as { score?: number } | null)?.score ?? null, tracked: !!c.tracked, ago: ago(c.checked_at as string) }))} />
          {detail ?? (
            <section className="card az-empty">
              <h3>Start with one of your niche keywords</h3>
              <p className="muted">Each check shows Google demand at once; the marketplace scans follow in your Chrome within a minute or two.</p>
              <div className="az-tagcloud">{cats.flatMap((c) => c.keywords).slice(0, 16).map((kw) => <Link key={kw} href={`/trends/explore?q=${encodeURIComponent(kw)}`} className="az-tagchip"><b>{kw}</b></Link>)}</div>
            </section>
          )}
        </>
      )}
    </>
  );
}
