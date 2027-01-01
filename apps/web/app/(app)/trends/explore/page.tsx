import { redirect } from "next/navigation";
import { CopyLink } from "@/components/trends/copy-link";
import Link from "next/link";
import { Suspense } from "react";
import { KeywordSearchFromUrl } from "@/components/trends/explorer-url";
import { calibrationFrom, classifyRise, demandStats, forecastTerm, forumThemes, keywordPotential, marketOf, parseVerdict, radarTiming, type ForecastStats, type KeywordDemand } from "@acezilla/models";
import { getWorkspaceContext } from "@/lib/workspace";
import { classifier, ensureCategories } from "@/lib/trends";
import { likeExact, loadKeywordMarket } from "@/lib/explorer";
import { marketName, type Market } from "@/lib/best-sellers";
import { SellerList } from "@/components/trends/sellers";
import { TrendChart, MonthBars, monthName } from "@/components/trends/charts";
import { DeleteCheckButton, ReadTrendsButton, RunCompetitorButton, VerdictButton } from "@/components/trends/explorer";
import { TrackKeyword } from "@/components/trends/niche-controls";
import { competitorQuery } from "@/lib/domain";
import { KeywordRail } from "@/components/trends/keyword-rail";
import { ScanProgress, type ScanRow } from "@/components/trends/scan-progress";
import { ScoreRing } from "@/components/trends/marks";
import { ago, int, money } from "@/lib/format";
import { BrandsTab, NichesTab } from "@/components/trends/research-tabs";
import { marketTempHistory } from "@/lib/weather";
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
  const mk = marketOf(current.country);
  const searchMarket = { code: mk.code, name: mk.name, adjective: mk.adjective, shops: [...mk.shops], defaults: [...mk.defaultShops], forums: mk.forums.map((f) => f.replace(/\.(pl|de|net|com)$/, "").replace(/^./, (c) => c.toUpperCase())).join(", ") };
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
      trend.length >= 30 ? marketTempHistory(marketOf(current.country)).catch(() => []) : Promise.resolve([]),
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
    // The newest Google Trends job for this keyword (the Chrome scanner reads Trends when Google blocks the server).
    const trendsJob = (reqs ?? []).find((r) => r.marketplace === "google_trends") as { status: string; error: string | null } | undefined;
    const scanRows: ScanRow[] = [];
    for (const r of reqs ?? []) {
      if (scanRows.some((x) => x.marketplace === r.marketplace)) continue;
      const open = r.status === "pending" || r.status === "claimed";
      if (!open && new Date(r.created_at as string).getTime() < since) continue;
      const snap = (snaps ?? []).find((n) => n.marketplace === r.marketplace && n.scanned_at >= (r.created_at as string));
      scanRows.push({ marketplace: r.marketplace as string, label: marketName(r.marketplace, current.country), status: r.status as ScanRow["status"], startedAt: (r.started_at as string | null) ?? null, error: (r.error as string | null) ?? null, read: snap ? Number(snap.cards) : null, total: snap?.offer_total === null || snap?.offer_total === undefined ? null : Number(snap.offer_total) });
    }
    const ORDER = ["allegro", "aliexpress", "amazon", "ceneo", "meta_ads", "tiktok_ads", "google_search", "bing_ads", "forums", "google_ads", "tiktok"];
    scanRows.sort((a, b) => ORDER.indexOf(a.marketplace) - ORDER.indexOf(b.marketplace));
    const lastScan = (snaps ?? [])[0]?.scanned_at as string | undefined;
    const verdictAt = (sel.verdict as { at?: string } | null)?.at;
    const verdictStale = !!(verdict && lastScan && verdictAt && lastScan > verdictAt);
    const best = [...market.shops].filter((x) => x.market !== "amazon").sort((a, b) => (b.topPieces ?? -1) - (a.topPieces ?? -1))[0];
    // A scan that is still running (or was never started) leads the page; a finished one moves to the bottom as "where the data comes from".
    const scanBusy = scanRows.length === 0 || scanRows.some((r) => r.status === "pending" || r.status === "claimed");
    const scanCard = <ScanProgress rows={scanRows} keyword={keyword} country={current.country} trends={{ id: sel.id as string, has: (demand?.trend?.length ?? 0) > 0 }} />;
    const noAds = market.metaAds === null && (market.tiktokAds ?? null) === null && (market.bingAds ?? null) === null;
    const adRows = ads.slice(0, 40);
    const FIRST_ADS = 10;
    const FIRST_THREADS = 5;
    const adRow = (a: (typeof ads)[number]) => (
      <tr key={`${a.platform}-${a.id}`}>
        <td><b className="kx-adv">{a.advertiser}</b></td>
        <td style={{ textAlign: "left" }}><span className={`tag ca-${a.platform}`}>{a.platform === "meta_ads" ? "Meta" : a.platform === "bing_ads" ? "Bing" : a.platform === "google_search" ? "Google" : "TikTok"}</span></td>
        <td style={{ textAlign: "left", maxWidth: 360 }} className="ca-opt"><small className="muted" title={a.text ?? undefined}>{a.text ? (a.text.length > 140 ? `${a.text.slice(0, 140)}…` : a.text) : "—"}</small></td>
        <td style={{ textAlign: "left" }} className="tabnum ca-opt">{a.started ?? "—"}</td>
        <td className="num tabnum">{a.days === null ? "—" : int(a.days)}</td>
        <td className="num ca-opt">{a.url ? <a className="link" href={a.url} target="_blank" rel="noopener noreferrer nofollow">Open ad ↗</a> : null} <CopyLink url={a.url} keyword={keyword} /></td>
        <td className="num"><RunCompetitorButton advertiser={a.advertiser} site={a.site} known={known.has(competitorQuery(a.advertiser, a.site).toLowerCase())} /></td>
      </tr>
    );
    const forumRow = (f: (typeof forums)[number]) => (
      <div key={f.url ?? f.title} className="rowline" style={{ alignItems: "flex-start" }}>
        <span style={{ display: "flex", flexDirection: "column", gap: 2 }}>
          {f.url ? <a className="link" href={f.url} target="_blank" rel="noopener noreferrer nofollow">{f.title}</a> : <b>{f.title}</b>}
          {f.text && <small className="muted">{f.text}</small>}
        </span>
        <span className="tag">{f.site}{f.when ? ` · ${f.when}` : ""}</span>
      </div>
    );
    const shownForums = forums.slice(0, 12);
    const related = (demand.suggestions?.length ?? 0) > 0 ? [...new Set([...(verdict?.relatedToTest ?? []), ...(demand.suggestions ?? [])])].slice(0, 30) : [];
    detail = (
      <>
        <header className="kx-head">
          <div className="kx-title">
            <h2 className="az-kw">{keyword}</h2>
            <p className="muted">Checked {ago(sel.checked_at as string)}{sel.tracked ? " · tracked, refreshed every Monday" : ""}</p>
          </div>
          <div className="kx-actions">
            <TrackKeyword id={sel.id as string} keyword={keyword} tracked={!!sel.tracked}
              niches={cats.map((c) => ({ id: c.id, name: c.name, slug: c.slug }))}
              suggested={classifier(cats)(keyword, false)}
              inNiche={(() => { const c = cats.find((x) => x.keywords.some((k) => k.toLowerCase() === keyword.toLowerCase())); return c ? { id: c.id, name: c.name, slug: c.slug } : null; })()} />
            <Link className="btn btn-sm btn-ghost" href={`/plan?s=keyword:${sel.id as string}`}>Media plan & budget</Link>
            <details className="kx-more">
              <summary className="btn btn-sm btn-ghost" aria-label="More actions">More ▾</summary>
              <div className="kx-menu">
                <DeleteCheckButton id={sel.id as string} keyword={keyword} />
              </div>
            </details>
          </div>
        </header>

        {/* At a glance: one tile per question, each one leads to its section below. */}
        <div className="az-kpis kx-kpis">
          <div className="az-kpi" title={`How often ${mk.name} searched this on Google in the last 12 weeks, on a 0–100 scale where 100 is the busiest week of the last 5 years.`}>
            <span>Google interest, last 12 weeks</span>
            {stats.recent === null ? <b className="az-kpi-none">No Google data</b> : <b className="tabnum">{`${Math.round(stats.recent)}/100`}</b>}
            <small className="muted">{stats.recent === null ? (demand.trendsSkipped ? "Google Trends was not ticked" : "Google Trends sent nothing this time") : stats.yearAgo !== null ? `a year ago ${Math.round(stats.yearAgo)}/100` : "relative to the 5-year peak"}</small>
          </div>
          <div className="az-kpi" title="Google interest in the last 12 weeks compared with the same weeks a year ago.">
            <span>Growth vs a year ago</span>
            {stats.growthPct === null ? <b className="az-kpi-none">Not enough data</b> : <b className={`tabnum ${stats.growthPct >= 0 ? "pos" : "neg"}`}>{`${stats.growthPct >= 0 ? "+" : ""}${stats.growthPct}%`}</b>}
            <small className="muted">{stats.peakMonth !== null ? `peaks in ${monthName(stats.peakMonth)}` : "needs a year of Google data"}</small>
          </div>
          <div className="az-kpi" title="Pieces sold by the top 5 offers on the marketplace where they sold the most (Amazon not counted: it hides sales).">
            <span>Best marketplace</span>
            {best && best.topPieces !== null ? <b className="tabnum">{`${int(best.topPieces)} pcs`}</b> : <b className="az-kpi-none">Waiting</b>}
            <small className="muted">{best ? `top 5 sold on ${marketName(best.market, current.country)}` : "waiting for the scan"}</small>
          </div>
          <div className="az-kpi" title={`Ads for this keyword running now in the Meta, TikTok and Bing ad libraries for ${mk.name}.`}>
            <span>Ads running in {mk.name}</span>
            {noAds ? <b className="az-kpi-none">Not scanned</b> : <b className="tabnum">{int((market.metaAds ?? 0) + (market.tiktokAds ?? 0) + (market.bingAds ?? 0))}</b>}
            <small className="muted tabnum">{noAds ? "scan Meta, TikTok or Bing ads to see" : `Meta ${market.metaAds ?? "—"} · TikTok ${market.tiktokAds ?? "—"} · Bing ${market.bingAds ?? "—"}`}</small>
          </div>
          <a href="#verdict" className="az-kpi kx-kpi-link" title="Score out of 100 from demand, growth, proven sales and competition. The full breakdown and the AI verdict are at the bottom.">
            <span>Potential</span>
            <b className="tabnum">{potential.score}<small className="kx-of">/100</small></b>
            <small className="muted">{potential.label} · see the verdict ↓</small>
          </a>
        </div>

        <nav className="kx-jump" aria-label="Jump to a section">
          <a href="#demand">1 Demand</a><a href="#selling">2 Is it selling</a><a href="#ads">3 Competition & ads</a><a href="#buyers">4 What buyers say</a><a href="#products">5 Products</a><a href="#verdict">6 Verdict</a>
        </nav>

        {scanBusy && scanCard}

        <section className="kx-sec" id="demand">
          <div className="kx-sec-head"><span className="kx-sec-n">01</span><div><h2>Demand: do people search for it?</h2><p>Google searches in {mk.name} over 5 years, the season, and what comes next.</p></div></div>
          <section className="card">
            <div className="az-card-head"><h3>Google searches in {mk.name}, last 5 years</h3>{stats.growthPct !== null && <span className={`az-delta ${stats.growthPct >= 0 ? "up" : "down"}`}>{stats.growthPct >= 0 ? "▲" : "▼"} {Math.abs(stats.growthPct)}% vs a year ago</span>}</div>
            {demand.trendTerm && (demand.trend ?? []).length > 0 && <p className="muted kx-trend-term">Read for “{demand.trendTerm}”: Google had too few searches in {mk.name} for the full phrase.</p>}
            {(demand.trend ?? []).length >= 2 ? <TrendChart points={demand.trend ?? []} />
              : trendsJob && (trendsJob.status === "pending" || trendsJob.status === "claimed") ? <p className="muted">Your Chrome scanner is reading Google Trends for this keyword (Google blocks our server). It shows here in about a minute.</p>
              : demand.trendsSkipped ? <div className="inline-actions"><p className="muted">Google Trends was not ticked for this search, so it was not read.</p><ReadTrendsButton id={sel.id as string} /></div>
              : <div className="inline-actions"><p className="muted">{trendsJob?.status === "failed" ? trendsJob.error ?? "Google Trends could not be read." : "Google Trends did not answer for this keyword (it sometimes blocks automated requests)."}</p><ReadTrendsButton id={sel.id as string} label="Try again" /></div>}
            {stats.monthly.length >= 12 && (
              <div className="az-season">
                <div><h4>When people search</h4><p className="muted">Peak month: <b>{monthName(stats.peakMonth ?? 0)}</b>{stats.seasonality !== null ? ` · ${stats.seasonality >= 0.4 ? "strongly seasonal" : stats.seasonality >= 0.15 ? "somewhat seasonal" : "steady all year"}` : ""}</p></div>
                <MonthBars monthly={stats.monthly} peak={stats.peakMonth} />
              </div>
            )}
          </section>
          {clip && (
            <section className="card">
              <div className="az-card-head"><h3>What happens next: the 12-month forecast</h3><small className="muted">same model as the trend radar</small></div>
              <KeywordForecast key={sel.id as string} clip={clip} />
            </section>
          )}
          {related.length > 0 && (
            <section className="card">
              <div className="az-card-head"><h3>What {mk.name} types after “{keyword}”</h3><small className="muted">click one to check it too</small></div>
              <div className="az-tagcloud">
                {related.map((s) => <Link key={s} href={`/trends/explore?q=${encodeURIComponent(s)}`} className="az-tagchip"><b>{s}</b></Link>)}
              </div>
            </section>
          )}
        </section>

        <section className="kx-sec" id="selling">
          <div className="kx-sec-head"><span className="kx-sec-n">02</span><div><h2>Is it selling?</h2><p>Pieces sold by the top 5 offers on each marketplace, how many offers compete, and the usual price.</p></div></div>
          {market.shops.length > 0 ? (
            <div className="az-kpis">
              {market.shops.map((s) => (
                <div key={s.market} className="az-kpi">
                  <span>{marketName(s.market, current.country)}</span>
                  <b className="tabnum">{s.topPieces !== null ? `${int(s.topPieces)} ${s.market === "amazon" ? "ratings" : "pcs"}` : "—"}</b>
                  <small className="muted">{s.market === "amazon" ? "top 5 by ratings (Amazon hides sales)" : s.market === "ceneo" ? "top 5 bought recently" : "top 5 sold"}</small>
                  <small className="muted tabnum">{s.offerTotal !== null ? `${int(s.offerTotal)} offers` : `${s.products} read`}{s.medianPrice !== null ? ` · median ${money(s.medianPrice, current.currency)}` : ""}{s.sponsoredShare !== null ? ` · ${Math.round(s.sponsoredShare * 100)}% sponsored` : ""}</small>
                </div>
              ))}
            </div>
          ) : <p className="kx-empty">No marketplace results yet. They arrive while Chrome with the acezilla scanner is open, usually within a few minutes.</p>}
        </section>

        <section className="kx-sec" id="ads">
          <div className="kx-sec-head"><span className="kx-sec-n">03</span><div><h2>Competition & ads</h2><p>Who pays to advertise this keyword, for how long, and what competitors did to their prices.</p></div></div>
          {(market.googleBidders || (market.tiktokAds ?? 0) > 0 || (market.bingAds ?? null) !== null || market.metaAds !== null) && (
            <div className="az-kpis">
              {market.googleBidders && <div className="az-kpi"><span>Google search ads</span><b className="tabnum">{int(market.googleBidders.count)} shops bid</b><small className="muted">{market.googleBidders.sites.length ? <>{market.googleBidders.sites.slice(0, 4).join(", ")}{market.googleBidders.count > 4 ? ` and ${int(market.googleBidders.count - 4)} more` : ""}</> : "no sponsored results on google.pl"}</small></div>}
              {market.metaAds !== null && <div className="az-kpi"><span>Meta ads in {mk.name}</span><b className="tabnum">{int(market.metaAds)}</b><small className="muted">active ads for this keyword</small></div>}
              {(market.tiktokAds ?? 0) > 0 && <div className="az-kpi"><span>TikTok ads in {mk.name}</span><b className="tabnum">{int(market.tiktokAds!)}</b><small className="muted">ads in TikTok&apos;s EU ad library</small></div>}
              {(market.bingAds ?? null) !== null && <div className="az-kpi"><span>Bing ads in {mk.name}</span><b className="tabnum">{int(market.bingAds!)}</b><small className="muted">search ads on Bing and Copilot (Microsoft&apos;s EU ad library)</small></div>}
            </div>
          )}
          {ads.length > 0 ? (
            <section className="card">
              <div className="az-card-head"><h3>Who advertises “{keyword}”</h3><small className="muted tabnum">{int(ads.length)} ads · {int(new Set(ads.map((a) => a.advertiser)).size)} advertisers · longest running first</small></div>
              <p className="muted kx-hint">An ad that runs for months usually pays. Press <b>Research</b> next to the advertisers that are real competitors to see all their ads.</p>
              <input type="checkbox" id="kx-ads-more" className="kx-more-in" hidden />
              <div className="kx-table-wrap">
                <table className="t ca-table">
                  <thead><tr><th>Advertiser</th><th style={{ textAlign: "left" }}>Platform</th><th style={{ textAlign: "left" }} className="ca-opt">What the ad says</th><th style={{ textAlign: "left" }} className="ca-opt">Shown since</th><th className="num">Days running</th><th className="ca-opt" /><th className="num">Competitor</th></tr></thead>
                  <tbody>{adRows.slice(0, FIRST_ADS).map(adRow)}</tbody>
                  {adRows.length > FIRST_ADS && <tbody className="kx-rest">{adRows.slice(FIRST_ADS).map(adRow)}</tbody>}
                </table>
              </div>
              {adRows.length > FIRST_ADS && (
                <label htmlFor="kx-ads-more" className="btn btn-sm btn-ghost kx-more-btn">
                  <span className="kx-show">Show all {int(adRows.length)} ads</span><span className="kx-hide">Show the first {FIRST_ADS}</span>
                </label>
              )}
            </section>
          ) : <p className="kx-empty">{noAds ? "Ads not scanned yet. Tick Meta, TikTok or Bing ads above and check the keyword again." : "No ads read for this keyword in the Meta, TikTok or Bing ad libraries."}</p>}

          {watch.some((w) => w.watch.raised.length + w.watch.cut.length + w.watch.gone.length > 0) && (
            <section className="card">
              <div className="az-card-head"><h3>Competitor prices and stock-outs</h3><small className="muted">latest scan against the one before</small></div>
              {watch.map(({ market: mk, watch: w }) => (w.raised.length + w.cut.length + w.gone.length === 0 ? null : (
                <div key={mk} className="kx-watch">
                  <b>{marketName(mk, current.country)} <span className="muted">· since {ago(w.since)}{w.newOffers ? ` · ${w.newOffers} new offers` : ""}</span></b>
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
        </section>

        <section className="kx-sec" id="buyers">
          <div className="kx-sec-head"><span className="kx-sec-n">04</span><div><h2>What buyers say</h2><p>Questions and threads on {mk.adjective} forums: what people worry about before they buy.</p></div></div>
          {forums.length > 0 ? (
            <section className="card">
              <div className="az-card-head"><h3>What people ask on forums</h3><small className="muted">Elektroda, Wykop and Reddit, via Google · {int(forums.length)} threads</small></div>
              <ForumMotion
                keyword={keyword}
                total={forums.length}
                sites={[...forums.reduce((m, f) => m.set(f.site || "Other", (m.get(f.site || "Other") ?? 0) + 1), new Map<string, number>())].map(([site, count]) => ({ site, count })).sort((a, b) => b.count - a.count)}
                themes={forumThemes(forums)}
                questions={(forums.filter((f) => /\?|jak|jaki|który|czy /i.test(f.title)).length ? forums.filter((f) => /\?|jak|jaki|który|czy /i.test(f.title)) : forums).slice(0, 3).map((f) => ({ title: f.title, site: f.site }))}
              />
              <div className="kx-rows">{shownForums.slice(0, FIRST_THREADS).map(forumRow)}</div>
              {shownForums.length > FIRST_THREADS && (
                <details className="kx-fold">
                  <summary className="btn btn-sm btn-ghost">Show {int(shownForums.length - FIRST_THREADS)} more threads</summary>
                  <div className="kx-rows">{shownForums.slice(FIRST_THREADS).map(forumRow)}</div>
                </details>
              )}
            </section>
          ) : <p className="kx-empty">No forum threads yet. Tick Forums above and check the keyword again to see what people ask.</p>}
        </section>

        <section className="kx-sec" id="products">
          <div className="kx-sec-head"><span className="kx-sec-n">05</span><div><h2>Products that sell</h2><p>The best-selling offers the scanner read, with pieces sold and price.</p></div></div>
          {products.length > 0 ? (() => {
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
                    {sites.map((m) => <Link key={m} href={`${base}&m=${m}`} className={pick === m ? "on" : ""} scroll={false}>{marketName(m, current.country)} <span className="tabnum muted">{products.filter((p) => p.market === m).length}</span></Link>)}
                  </div>
                </div>
                <SellerList rows={rows} currency={current.currency} showKeyword={false} country={current.country} />
              </section>
            );
          })() : <p className="kx-empty">No products read yet. They arrive with the marketplace scan.</p>}
        </section>

        <section className="kx-sec" id="verdict">
          <div className="kx-sec-head"><span className="kx-sec-n">06</span><div><h2>Verdict</h2><p>The score adds up everything above; the AI reads it and says whether to test this product.</p></div></div>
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
        </section>

        {!scanBusy && (
          <section className="kx-sec" id="sources">
            <div className="kx-sec-head"><span className="kx-sec-n">··</span><div><h2>Where this data comes from</h2><p>The last scan, site by site. Scan again to refresh it.</p></div></div>
            {scanCard}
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
          <p className="sub">Type a product keyword. You get 5 years of Google demand in {mk.name}, real sales on {mk.code === "PL" ? "Allegro, AliExpress and Amazon.pl" : "Amazon.de and AliExpress"}, who advertises on Meta, TikTok, Google and Bing, and an AI verdict. To look up a company or a website, use <Link className="link" href="/competitors">Competitor research</Link>.</p>
        </div>
        <Link href="/connections/scanner" className="btn btn-sm btn-ghost">{waiting || failed ? <span className="tabnum">Scanner: {int(waiting)} waiting{failed ? ` · ${int(failed)} failed` : ""}</span> : "Scanner"}</Link>
      </header>
      <Suspense fallback={null}><KeywordSearchFromUrl market={searchMarket} /></Suspense>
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
              {cats.some((c) => c.keywords.length > 0)
                ? <div className="az-tagcloud">{cats.flatMap((c) => c.keywords).slice(0, 16).map((kw) => <Link key={kw} href={`/trends/explore?q=${encodeURIComponent(kw)}`} className="az-tagchip"><b>{kw}</b></Link>)}</div>
                : <p className="muted">Type a product keyword in the box above, for example “materac dmuchany”.</p>}
            </section>
          )}
        </>
      )}
    </>
  );
}
