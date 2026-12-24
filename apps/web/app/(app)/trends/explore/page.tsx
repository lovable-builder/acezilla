import Link from "next/link";
import { Suspense } from "react";
import { KeywordSearchFromUrl } from "@/components/trends/explorer-url";
import { demandStats, keywordPotential, parseVerdict, type KeywordDemand } from "@acezilla/models";
import { getWorkspaceContext } from "@/lib/workspace";
import { ensureCategories } from "@/lib/trends";
import { likeExact, loadKeywordMarket } from "@/lib/explorer";
import { MARKET_NAME, type Market } from "@/lib/best-sellers";
import { SellerList } from "@/components/trends/sellers";
import { TrendChart, MonthBars, monthName } from "@/components/trends/charts";
import { DeleteCheckButton, TrackInNiche, VerdictButton } from "@/components/trends/explorer";
import { AutoRefresh } from "@/components/seo/auto-refresh";
import { ScoreRing } from "@/components/trends/marks";
import { ago, int, money } from "@/lib/format";

export const metadata = { title: "Keyword explorer · acezilla" };
export const dynamic = "force-dynamic";
export const maxDuration = 60;

export default async function Explorer({ searchParams }: { searchParams: Promise<{ k?: string }> }) {
  const { k } = await searchParams;
  const { supabase, current } = await getWorkspaceContext();
  if (!current) return null;
  const { data: checks } = await supabase.from("keyword_check").select("id,keyword,demand,verdict,checked_at").eq("workspace_id", current.id).order("checked_at", { ascending: false }).limit(50);
  const list = checks ?? [];
  const sel = list.find((c) => c.id === k) ?? (k ? undefined : list[0]);

  let detail: React.ReactNode = null;
  if (sel) {
    const keyword = sel.keyword as string;
    const demand = sel.demand as KeywordDemand;
    const stats = demandStats(demand.trend ?? []);
    const [{ market, products, scanned }, cats, { data: waiting }] = await Promise.all([
      loadKeywordMarket(supabase, current.id, keyword),
      ensureCategories(supabase, current.id),
      supabase.from("scan_request").select("marketplace,status").eq("workspace_id", current.id).ilike("keyword", likeExact(keyword)).in("status", ["pending", "claimed"]),
    ]);
    const potential = keywordPotential(stats, market, demand);
    const verdict = parseVerdict(sel.verdict);
    const pendingScans = (waiting ?? []).map((w) => MARKET_NAME[w.marketplace as Market] ?? String(w.marketplace));
    detail = (
      <>
        <AutoRefresh active={pendingScans.length > 0} every={8000} />
        <header className="az-pagehead">
          <div><div className="eyebrow">Checked {ago(sel.checked_at as string)}</div><h2 className="az-kw">{keyword}</h2></div>
          <div className="inline-actions"><Link className="btn btn-sm" href={`/plan?s=keyword:${sel.id as string}`}>Media plan</Link><TrackInNiche keyword={keyword} niches={cats.map((c) => ({ id: c.id, name: c.name }))} /><DeleteCheckButton id={sel.id as string} keyword={keyword} /></div>
        </header>
        {pendingScans.length > 0 && <div className="note-bar">Scanning {pendingScans.join(", ")} in your Chrome… results appear here by themselves (keep Chrome open with the acezilla scanner).</div>}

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
            <div className="az-card-head"><h3>AI verdict</h3><VerdictButton id={sel.id as string} label={verdict ? "Ask again" : "Get the AI verdict"} /></div>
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
                  <b className="tabnum">{s.topPieces !== null ? `${int(s.topPieces)} pcs` : "—"}</b>
                  <small className="muted tabnum">top 5 sold · {s.offerTotal !== null ? `${int(s.offerTotal)} offers` : `${s.products} read`}{s.medianPrice !== null ? ` · median ${money(s.medianPrice, current.currency)}` : ""}{s.sponsoredShare !== null ? ` · ${Math.round(s.sponsoredShare * 100)}% sponsored` : ""}</small>
                </div>
              ))}
              {market.metaAds !== null && <div className="az-kpi"><span>Meta ads in Poland</span><b className="tabnum">{int(market.metaAds)}</b><small className="muted">active ads for this keyword</small></div>}
            </div>
          </section>
        )}

        {products.length > 0 && <section className="card"><h3>Top products for “{keyword}”</h3><SellerList rows={products.slice(0, 15)} currency={current.currency} showKeyword={false} /></section>}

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

  return (
    <>
      <header className="az-pagehead">
        <div>
          <h1 className="page">Keyword explorer</h1>
          <p className="sub">Type any keyword to see if it has potential in Poland: 5 years of Google demand and seasonality right away, then real sales on Allegro, AliExpress and Amazon.pl and running Meta ads from your scanner, then an AI verdict.</p>
        </div>
      </header>
      <Suspense fallback={null}><KeywordSearchFromUrl /></Suspense>
      {list.length > 0 && (
        <div className="az-history">
          {list.map((c) => {
            const score = (c.verdict as { score?: number } | null)?.score;
            return (
              <span key={c.id as string} className={`az-hchip${sel?.id === c.id ? " on" : ""}`}>
                <Link href={`/trends/explore?k=${c.id}`}>{c.keyword as string}{typeof score === "number" ? <b className="tabnum">{score}</b> : null}</Link>
                <DeleteCheckButton id={c.id as string} keyword={c.keyword as string} compact />
              </span>
            );
          })}
        </div>
      )}
      {detail}
    </>
  );
}
