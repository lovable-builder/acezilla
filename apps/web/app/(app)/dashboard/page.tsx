import Link from "next/link";
import { getWorkspaceContext } from "@/lib/workspace";
import { loadBoard } from "@/lib/trends";
import { loadOrders, todayUtc } from "@/lib/data";
import { loadBestSellers } from "@/lib/best-sellers";
import { demandStats, isHeatNiche, shiftDate, type KeywordDemand } from "@acezilla/models";
import { polandForecast, todayPL } from "@/lib/weather";
import { WeatherCard } from "@/components/trends/weather-card";
import { growthText, radarWhy, type RadarRow } from "@/components/trends/radar-view";
import { DirectionTag, ScoreRing, Sparkline } from "@/components/trends/marks";
import { DraftButtons, RefreshButton } from "@/components/trends/buttons";
import { PLATFORM_NAME } from "@/components/trends/drafts";
import { MarketCarousel, RadarCarousel } from "@/components/trends/overview-motion";
import type { MarketSlide, RadarSlide } from "@/components/motion/overview-scenes";
import { int, money } from "@/lib/format";

export const metadata = { title: "Overview · acezilla" };
export const dynamic = "force-dynamic";

const SHOPS = new Set(["allegro", "amazon", "aliexpress"]);
const ADS = new Set(["meta_ads", "google_ads", "google_search", "tiktok_ads", "bing_ads"]);
const pct = (now: number, before: number) => (before > 0 ? Math.round(((now - before) / before) * 100) : null);

function Delta({ v }: { v: number | null }) {
  if (v === null) return null;
  return <small className={`az-delta ${v >= 0 ? "up" : "down"}`}>{v >= 0 ? "▲" : "▼"} {Math.abs(v)}% vs previous 30 days</small>;
}

export default async function Overview() {
  const { supabase, current } = await getWorkspaceContext();
  if (!current) return <div className="empty"><b>No workspace yet</b>Create one in Workspace.</div>;
  const today = todayUtc();
  const [{ rows, week }, orders, sellers, { data: drafts }, { data: sites }, forecast, { data: checks }] = await Promise.all([
    loadBoard(supabase, current.id),
    loadOrders(supabase, current.id, shiftDate(today, -60)),
    loadBestSellers(supabase, current.id, 30),
    supabase.from("budget_recommendations").select("id,platform,suggested_shift_pct,rationale,status,categories(name)").eq("workspace_id", current.id).eq("status", "draft").order("created_at", { ascending: false }).limit(20),
    supabase.from("seo_site").select("id,host,seo_audit(scores,status,created_at)").eq("workspace_id", current.id).order("created_at", { referencedTable: "seo_audit", ascending: false }),
    polandForecast(),
    supabase.from("keyword_check").select("keyword,demand,tracked,checked_at").eq("workspace_id", current.id).order("tracked", { ascending: false }).order("checked_at", { ascending: false }).limit(8),
  ]);
  const { data: radar } = await supabase.from("radar_term").select("term,en,product,product_category,fits,level,status,best_growth,breakout,windows,category_ids,days_seen,first_seen,last_seen,shape")
    .eq("workspace_id", current.id).eq("product", true).eq("status", "new").in("level", ["breaking_out", "spike", "rising"]).gte("last_seen", shiftDate(today, -7)).order("rank", { ascending: false }).limit(5);
  const radarAlerts = (radar ?? []) as RadarRow[];
  const heat = rows.map((r) => r.category).filter((c) => isHeatNiche(c.keywords, c.name));
  const cut = shiftDate(today, -30);
  const recent = orders.filter((o) => o.createdAt.slice(0, 10) > cut);
  const before = orders.filter((o) => o.createdAt.slice(0, 10) <= cut);
  const rev = recent.reduce((s, o) => s + o.revenue, 0), revBefore = before.reduce((s, o) => s + o.revenue, 0);
  const aov = recent.length ? rev / recent.length : 0, aovBefore = before.length ? revBefore / before.length : 0;
  const daily = Array.from({ length: 30 }, (_, i) => { const d = shiftDate(today, i - 29); return recent.filter((o) => o.createdAt.slice(0, 10) === d).reduce((s, o) => s + o.revenue, 0); });

  const list = (drafts ?? []) as unknown as { id: string; platform: string; suggested_shift_pct: number; rationale: string; categories: { name: string } | null }[];
  const top = [...list].sort((a, b) => Math.abs(Number(b.suggested_shift_pct)) - Math.abs(Number(a.suggested_shift_pct)))[0];
  const scored = rows.filter((r) => r.latest).sort((a, b) => b.latest!.score - a.latest!.score);
  // One carousel slide per keyword you searched (tracked first): its top shop products, Google interest and ads found.
  const marketSlides: MarketSlide[] = (checks ?? []).map((c) => {
    const kw = (c.keyword as string).toLowerCase();
    const mine = sellers.filter((r) => r.keyword.toLowerCase() === kw);
    const trend = ((c.demand as KeywordDemand | null)?.trend ?? []) as [string, number][];
    return {
      keyword: c.keyword as string,
      sellers: mine.filter((r) => SHOPS.has(r.market)).sort((a, b) => (b.units ?? -1) - (a.units ?? -1)).slice(0, 4)
        .map((r) => ({ name: r.name, market: r.market, price: r.price, units: r.units, recent: r.unitsKind === "recent", image: r.image })),
      ads: mine.filter((r) => ADS.has(r.market)).length,
      interest: trend.slice(-52).map(([, v]) => v),
      growthPct: demandStats(trend).growthPct,
    };
  }).filter((m) => m.sellers.length > 0 || m.interest.length > 0 || m.ads > 0);
  const radarSlides: RadarSlide[] = [
    ...radarAlerts.map((r): RadarSlide => ({ kind: "find", term: r.term, en: r.en && r.en.toLowerCase() !== r.term ? r.en : null, level: r.level, growth: growthText(r), why: radarWhy(r), growthPct: r.breakout ? 5000 : r.best_growth })),
    ...(scored.length ? [{ kind: "board", niches: scored.map((r) => ({ name: r.category.name, score: r.latest!.score, direction: r.latest!.direction })) } as RadarSlide] : []),
  ];
  const radarLinks = radarSlides.map((s) => (s.kind === "find" ? "/trends/radar" : "/trends"));
  const seo = (sites ?? []).map((s) => ({ id: s.id as string, host: s.host as string, scores: ((s.seo_audit as { scores: { seo: number; geo: number; aeo: number } | null; status: string }[] | null) ?? []).find((a) => a.status === "done")?.scores ?? null })).filter((s) => s.scores);

  return (
    <>
      <header className="az-pagehead">
        <div>
          <h1 className="page">Overview</h1>
          <p className="sub">{top ? `${top.categories?.name ?? "A niche"}: move ${Math.abs(Number(top.suggested_shift_pct))}% ${Number(top.suggested_shift_pct) < 0 ? "away from" : "to"} ${PLATFORM_NAME[top.platform] ?? top.platform}. ${top.rationale}` : scored[0] ? `${scored[0].category.name} leads the radar${week ? ` for the week of ${week}` : ""}.` : "Your shops, the market and your search visibility in one place."}</p>
        </div>
        <RefreshButton label="Refresh the radar" />
      </header>

      {top && <div className="card az-callout"><b>Budget draft waiting</b><DraftButtons id={top.id} status="draft" /></div>}
      {radarSlides.length > 0 && (
        <section className="card">
          <div className="az-card-head"><h3>Trend radar</h3><span className="inline-actions"><Link className="link" href="/trends/radar">Radar finds</Link><Link className="link" href="/trends">All niches →</Link></span></div>
          <RadarCarousel slides={radarSlides} links={radarLinks} />
        </section>
      )}
      {marketSlides.length > 0 && (
        <section className="card">
          <div className="az-card-head"><h3>What sells in your markets</h3><span className="inline-actions"><Link className="link" href="/trends/explore">Market research</Link><Link href="/trends/best-sellers" className="link">All best sellers →</Link></span></div>
          <MarketCarousel slides={marketSlides} currency={current.currency} />
        </section>
      )}
      {heat.length > 0 && <WeatherCard days={forecast} today={todayPL()} niches={heat.map((c) => c.name)} />}

      {orders.length > 0 && (
        <div className="az-kpis">
          <div className="az-kpi"><span>Revenue, last 30 days</span><b className="tabnum">{money(rev, current.currency)}</b><Delta v={pct(rev, revBefore)} /></div>
          <div className="az-kpi"><span>Orders</span><b className="tabnum">{int(recent.length)}</b><Delta v={pct(recent.length, before.length)} /></div>
          <div className="az-kpi"><span>Average order</span><b className="tabnum">{money(aov, current.currency)}</b><Delta v={pct(aov, aovBefore)} /></div>
          <div className="az-kpi az-kpi-chart"><span>Revenue per day</span><Sparkline points={daily} width={220} height={44} /></div>
        </div>
      )}

      <div className="az-grid-main">
        {scored.length > 0 && (
          <section className="card">
            <div className="az-card-head"><h3>Niche scores</h3><Link href="/trends" className="link">All trends →</Link></div>
            <div className="az-rows">
              {scored.map(({ category: c, latest, history }) => (
                <Link key={c.id} href={`/trends/${c.slug}`} className="az-row">
                  <ScoreRing score={latest!.score} />
                  <div className="az-row-main"><b>{c.name}</b><small className="muted">{latest!.sources_used} source{latest!.sources_used === 1 ? "" : "s"}</small></div>
                  <DirectionTag direction={latest!.direction} />
                  {history.length > 1 ? <Sparkline points={history.map((h) => h.score)} width={96} height={28} /> : <span />}
                </Link>
              ))}
            </div>
          </section>
        )}
        {seo.length > 0 && (
          <section className="card">
            <div className="az-card-head"><h3>Search visibility</h3><Link href="/seo" className="link">SEO & AI search →</Link></div>
            <div className="az-rows">
              {seo.map((s) => (
                <Link key={s.id} href={`/seo/${s.id}`} className="az-row az-row-seo">
                  <div className="az-row-main"><b>{s.host}</b><small className="muted">SEO · GEO · AEO</small></div>
                  {(["seo", "geo", "aeo"] as const).map((k) => <span key={k} title={`${k.toUpperCase()} score, out of 100`} className={`az-score ${s.scores![k] >= 70 ? "good" : s.scores![k] >= 45 ? "mid" : "low"}`}>{s.scores![k]}</span>)}
                </Link>
              ))}
            </div>
          </section>
        )}
      </div>

    </>
  );
}
