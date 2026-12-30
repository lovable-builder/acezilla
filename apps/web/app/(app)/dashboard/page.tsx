import Link from "next/link";
import { getWorkspaceContext } from "@/lib/workspace";
import { todayUtc } from "@/lib/data";
import { cachedBestSellers, cachedBoard, cachedOpportunities, cachedOrders } from "@/lib/cached";
import { latestBrief } from "@/lib/opportunities";
import { marketName } from "@/lib/best-sellers";
import { demandStats, isHeatNiche, shiftDate, weatherAdvice, marketOf, type KeywordDemand } from "@acezilla/models";
import { marketForecast, todayPL } from "@/lib/weather";
import { growthText, radarWhy, type RadarRow } from "@/components/trends/radar-view";
import { DraftButtons, RefreshButton } from "@/components/trends/buttons";
import { PLATFORM_NAME } from "@/components/trends/drafts";
import { MarketCarousel, PrepCarousel, RadarCarousel, RevenuePulse, SeoPulse, WeatherPulse } from "@/components/trends/overview-motion";
import type { MarketSlide, PrepSlide, RadarSlide } from "@/components/motion/overview-scenes";
import { upcomingEvents } from "@/lib/prep-alerts";
import { NEXT_STEP_LABEL, STEP_LABEL, daysUntil } from "@acezilla/models";

export const metadata = { title: "Overview · acezilla" };
export const dynamic = "force-dynamic";

const SHOPS = new Set(["allegro", "amazon", "aliexpress"]);
const ADS = new Set(["meta_ads", "google_ads", "google_search", "tiktok_ads", "bing_ads"]);
const pct = (now: number, before: number) => (before > 0 ? Math.round(((now - before) / before) * 100) : null);

export default async function Overview() {
  const { supabase, current } = await getWorkspaceContext();
  if (!current) return <div className="empty"><b>No workspace yet</b>Create one in Workspace.</div>;
  const today = todayUtc();
  const [{ rows, week }, orders, sellers, { data: drafts }, { data: sites }, forecast, { data: checks }, opps, brief] = await Promise.all([
    cachedBoard(current.id),
    cachedOrders(current.id, shiftDate(today, -60)),
    cachedBestSellers(current.id, 30),
    supabase.from("budget_recommendations").select("id,platform,suggested_shift_pct,rationale,status,categories(name)").eq("workspace_id", current.id).eq("status", "draft").order("created_at", { ascending: false }).limit(20),
    supabase.from("seo_site").select("id,host,seo_audit(scores,status,created_at)").eq("workspace_id", current.id).order("created_at", { referencedTable: "seo_audit", ascending: false }),
    marketForecast(marketOf(current.country)),
    supabase.from("keyword_check").select("keyword,demand,tracked,checked_at").eq("workspace_id", current.id).order("tracked", { ascending: false }).order("checked_at", { ascending: false }).limit(8),
    cachedOpportunities(current.id).catch(() => null),
    latestBrief(supabase, current.id).catch(() => null),
  ]);
  // Top 3 moves: from this week's AI brief, else the top of the ranked list.
  const oppBy = new Map((opps?.list ?? []).map((o) => [o.key, o]));
  const topMoves = brief ? brief.brief.moves.slice(0, 3).map((m) => ({ key: m.key, title: m.title, why: m.why, step: NEXT_STEP_LABEL[m.step], score: oppBy.get(m.key)?.score ?? null }))
    : (opps?.list ?? []).filter((o) => !o.status).slice(0, 3).map((o) => ({ key: o.key, title: o.name, why: o.signals[0]?.detail ?? "", step: `${o.signals.length} source${o.signals.length === 1 ? "" : "s"}`, score: o.score }));
  const { data: radar } = await supabase.from("radar_term").select("term,en,product,product_category,fits,level,status,best_growth,breakout,windows,category_ids,days_seen,first_seen,last_seen,shape")
    .eq("workspace_id", current.id).eq("product", true).eq("status", "new").in("level", ["breaking_out", "spike", "rising"]).gte("last_seen", shiftDate(today, -7)).order("rank", { ascending: false }).limit(5);
  const radarAlerts = (radar ?? []) as RadarRow[];
  // Coming up: each occasion (shopping day or radar find) with its remaining steps, soonest next step first.
  const groups = new Map<string, PrepSlide>();
  for (const e of await upcomingEvents(supabase, current.id, current.country, today, 200)) {
    const days = daysUntil(e.date, today);
    if (days < 0) continue;
    const k = `${e.source}:${e.subject}:${e.target ?? ""}`;
    const g = groups.get(k) ?? { key: k, emoji: e.emoji, name: e.subject, date: e.target, daysTo: e.target ? daysUntil(e.target, today) : null, radar: e.source === "radar", sells: e.sells, steps: [] };
    g.steps.push({ step: e.step, label: STEP_LABEL[e.step], date: e.date, days });
    groups.set(k, g);
  }
  const prepSlides = [...groups.values()].map((g) => ({ ...g, steps: g.steps.sort((a, b) => a.days - b.days).slice(0, 4) }))
    .sort((a, b) => a.steps[0]!.days - b.steps[0]!.days).slice(0, 8);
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
        .map((r) => ({ name: r.name, market: marketName(r.market, current.country), price: r.price, units: r.units, recent: r.unitsKind === "recent", image: r.image })),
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
  const todayPl = todayPL();
  const advice = weatherAdvice(forecast, todayPl);
  const ahead = forecast.filter((d) => d.date >= todayPl).map((d) => ({ date: d.date, max: d.max }));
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
      {topMoves.length > 0 && (
        <section className="card op-brief">
          <div className="az-card-head"><h3>{brief ? "Your best moves this week" : "Top opportunities"}</h3><Link className="link" href="/trends/opportunities">See all →</Link></div>
          {brief && <p className="op-headline">{brief.brief.headline}</p>}
          <ol className="op-mini">
            {topMoves.map((m) => (
              <li key={m.key}>
                <b className="tabnum op-score">{m.score ?? "·"}</b>
                <div><Link className="rd-term" href={`/trends/opportunities#op-${m.key.replace(/[^a-z0-9]+/gi, "-")}`}>{m.title}</Link> <span className="tag rd-fit">{m.step}</span><p>{m.why}</p></div>
              </li>
            ))}
          </ol>
        </section>
      )}
      <div className="az-ov-grid">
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
      </div>

      <div className="az-ov-grid">
      {prepSlides.length > 0 && (
        <section className="card">
          <div className="az-card-head"><h3>Coming up: get ready</h3><span className="inline-actions"><Link className="link" href="/trends/radar">Radar</Link><Link href="/workspace" className="link">Email alerts →</Link></span></div>
          <PrepCarousel market={marketOf(current.country).name} slides={prepSlides} />
        </section>
      )}
      {heat.length > 0 && ahead.length > 0 && (
        <section className="card">
          <div className="az-card-head"><h3>Weather and your hot-weather niches</h3><Link href="/trends" className="link">Niches →</Link></div>
          <WeatherPulse niches={heat.map((c) => c.name)} advice={advice.text} urgent={advice.action === "raise" || advice.action === "keep_high"} days={ahead} />
        </section>
      )}
      {orders.length > 0 && (
        <section className="card">
          <div className="az-card-head"><h3>Revenue, last 30 days</h3><Link href="/sales" className="link">Sales →</Link></div>
          <RevenuePulse currency={current.currency} revenue={rev} revPct={pct(rev, revBefore)} orders={recent.length} ordPct={pct(recent.length, before.length)} aov={aov} aovPct={pct(aov, aovBefore)} daily={daily} />
        </section>
      )}

      {seo.length > 0 && (
        <section className="card">
          <div className="az-card-head"><h3>Search visibility</h3><span className="inline-actions">{seo.slice(0, 3).map((x) => <Link key={x.id} className="link" href={`/seo/${x.id}`}>{x.host}</Link>)}<Link href="/seo" className="link">SEO & AI search →</Link></span></div>
          <SeoPulse sites={seo.map((x) => ({ host: x.host, seo: x.scores!.seo, geo: x.scores!.geo, aeo: x.scores!.aeo }))} />
        </section>
      )}
      </div>

    </>
  );
}
