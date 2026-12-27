import Link from "next/link";
import { getWorkspaceContext } from "@/lib/workspace";
import { ensureCategories } from "@/lib/trends";
import { CHANNEL_NAME, isHeatNiche, simulateAds, type AdChannel } from "@acezilla/models";
import { MonteCarloView } from "@/components/plan/monte-carlo";
import { marketForecast, todayPL } from "@/lib/weather";
import { marketOf } from "@acezilla/models";
import { WeatherCard } from "@/components/trends/weather-card";
import { buildPlanContext, econQuery, loadAnalysis, loadMediaPlan, parseScope, planFor, readEconomics, scopeKey, type Scope } from "@/lib/media-plan";
import { AnalysisCard, BudgetAdviceBar, Campaigns, Forecast, Glossary, MoneyStory, Ranking, platformStatus } from "@/components/plan/views";
import { WritePlanButton } from "@/components/plan/write-button";
import { BuyingForm, type FormDefaults } from "@/components/plan/buying-form";
import { int, x } from "@/lib/format";

export const metadata = { title: "Media plan · acezilla" };
export const dynamic = "force-dynamic";
export const maxDuration = 60;

type SP = Record<string, string | undefined> & { s?: string; b?: string; p?: string };

export default async function MediaPlanPage({ searchParams }: { searchParams: Promise<SP> }) {
  const sp = await searchParams;
  const { supabase, current } = await getWorkspaceContext();
  if (!current) return null;
  const [cats, { data: checks }] = await Promise.all([
    ensureCategories(supabase, current.id),
    supabase.from("keyword_check").select("id,keyword").eq("workspace_id", current.id).order("checked_at", { ascending: false }).limit(20),
  ]);
  const options: { key: string; label: string; kind: string }[] = [
    ...cats.map((c) => ({ key: `niche:${c.id}`, label: c.name, kind: "Niche" })),
    ...(checks ?? []).map((k) => ({ key: `keyword:${k.id as string}`, label: k.keyword as string, kind: "Keyword" })),
  ];
  const scope: Scope | null = parseScope(sp.s) ?? parseScope(options[0]?.key);
  const eq = econQuery(sp);

  const ctx = scope ? await buildPlanContext(supabase, current, scope) : null;
  const head = (
    <header className="az-pagehead">
      <div><div className="eyebrow">Growth</div><h1 className="page">Media plan</h1><p className="sub">Which ad platforms matter for a niche or keyword, how to split the money, and which campaigns to run. Built from the market: competitors' ads, what sells on Allegro and other shops, and search demand. Suggest-only: nothing is sent to any ad account.</p></div>
    </header>
  );
  if (!ctx || !scope) return <>{head}<section className="card"><p>Check a keyword in <Link className="link" href="/trends/explore">Market research</Link> or add a niche first; the plan is built from that evidence.</p></section></>;

  const input = readEconomics(sp, ctx);
  const heat = isHeatNiche(ctx.signals.keywords, ctx.label);
  const [ai, saved, forecastDays] = await Promise.all([loadAnalysis(supabase, current.id, scope), loadMediaPlan(supabase, current.id, scope), heat ? marketForecast(marketOf(current.country)) : Promise.resolve([])]);
  const { scores, budget, forecast, signals, advice, testOnly, aiSkip, monthly, phase, aiBudget, useAi } = planFor(ctx, sp, input, ai?.analysis ?? null);
  const e = input.econ;
  // Links keep the AI switch; the budget stays out of them when the AI chose it.
  const keepAi: Record<string, string> = sp.ai === "0" ? { ai: "0" } : {};
  const bq: Record<string, string> = aiBudget ? {} : { b: String(monthly) };
  const cur = current.currency;
  const s = signals;
  const funded = new Set<string>(budget.lines.map((l) => l.channel));
  const stale = saved && (saved.monthly !== monthly || saved.phase !== phase);
  const key = scopeKey(scope);
  const status = platformStatus(scores, budget, forecast, e, cur, input.assume, input.channels, aiSkip);

  // What the step-by-step questions start from: the grey defaults and the blended click estimate.
  const basis = (src: string, why = "") => src === "niche estimate" ? `estimate for this niche: ${why}` : src === "your ads" ? "your last 90 days of ads" : src === "you" ? "your number" : "typical starting numbers (scan this niche to adapt them)";
  const spendSum = budget.lines.reduce((t, l) => t + l.monthly, 0);
  const blend = (f: (c: AdChannel) => number) => spendSum > 0 ? budget.lines.reduce((t, l) => t + f(l.channel) * l.monthly, 0) / spendSum : 0;
  const form: FormDefaults = {
    products: e.products, price: e.price, margin: input.places[input.marginBase].margin, marginBase: input.marginBase, organic: e.organicMonthly, budget: monthly, phase, from: input.from,
    allChannels: scores.map((c) => ({ key: c.channel, name: CHANNEL_NAME[c.channel], score: c.score })),
    advice: advice && advice.paying.length ? { minimum: advice.minimum, maxUseful: advice.maxUseful, recommended: advice.recommended } : null,
    fees: { allegro: input.places.allegro.fee, website: input.places.website.fee, tiktok: input.places.tiktok.fee },
    cpc: blend((c) => input.assume[c].cpc) || 1, cr: blend((c) => input.assume[c].cr) || 0.01,
    channels: budget.lines.map((l) => { const a = input.assume[l.channel]; return { key: l.channel, name: CHANNEL_NAME[l.channel], cpc: a.cpc, cr: a.cr, basis: basis(a.source, a.why) }; }),
    aiBudget: aiBudget?.monthly ?? null,
  };
  const initial: Record<string, string> = { ...eq, ...(sp.b ? { b: sp.b } : {}), ...(sp.p ? { p: sp.p } : {}), ...keepAi };

  return (
    <>
      {head}
      <section className="card mp-controls">
        <div className="az-filters">
          <div className="az-seg" role="group" aria-label="Plan for">
            {options.map((o) => <Link key={o.key} href={`/plan?${new URLSearchParams({ s: o.key, p: phase }).toString()}`} className={o.key === key ? "on" : ""} title={o.kind}>{o.label}</Link>)}
          </div>
        </div>
        <div className="az-card-head"><h3>Media buying for {ctx.label}</h3><small className="muted">All answers on one page. Empty fields use the grey value.</small></div>
        <BuyingForm key={`${key}:${ai?.at ?? ""}`} scope={key} label={ctx.label} currency={cur} defaults={form} initial={initial} hasAnalysis={!!ai} />
      </section>

      <section id="ai" className="card az-ai">
        <div className="az-card-head"><h3>AI market analysis</h3><small className="muted">Trend, sales and competitors' ads, studied before the budget is set</small></div>
        {ai ? <AnalysisCard a={ai.analysis} day={ai.day} currency={cur} aiBudget={aiBudget} used={useAi} />
          : <p className="muted">Not run yet for {ctx.label}. Press “Analyse the market with AI” above: it studies the search trend and season, what sells on Allegro and other shops, and where competitors advertise, then sets the budget and which platforms get it. Until then the plan below uses the maths only.</p>}
      </section>

      {heat && <WeatherCard days={forecastDays} today={todayPL()} niches={[ctx.label]} />}

      <div id="results" className="az-kpis">
        <div className="az-kpi"><span>Search demand (Google, 12 wk)</span><b className="tabnum">{s.demand.recent === null ? "—" : int(s.demand.recent)}</b><small className="muted">{s.demand.growthPct === null ? "Check the keyword for 5-year data" : `${s.demand.growthPct >= 0 ? "+" : ""}${s.demand.growthPct}% vs a year ago`}</small></div>
        <div className="az-kpi"><span>You keep per order</span><b className="tabnum">{int(input.places.website.keep)} {cur} <small className="muted">website</small></b><small className="muted tabnum">Allegro {int(input.places.allegro.keep)} · TikTok {int(input.places.tiktok.keep)} {cur} · after each place's fees</small></div>
        <div className="az-kpi"><span>Most to pay per sale</span><b className="tabnum">{int(e.price * (e.targetAcos ?? e.margin))} {cur}</b><small className="muted tabnum">on your website (your aim){e.targetAcosBy?.allegro_ads ? ` · Allegro ${int(e.price * e.targetAcosBy.allegro_ads)} ${cur}` : ""}{budget.website && phase === "launch" ? ` · website test may go to break-even ${int(e.price * (e.marginBy?.[budget.website] ?? e.margin))} ${cur} in month one` : ""}</small></div>
        <div className="az-kpi"><span>Competitors advertising</span><b className="tabnum">{s.meta?.activeAds ?? s.googleAdvertisers ?? "—"}</b><small className="muted">{s.meta ? `${s.meta.longRunning} Meta ads running 30+ days` : "Scan Meta Ad Library for this"}</small></div>
      </div>

      <section className="card">
        <div className="az-card-head"><h3>Where your {int(monthly)} {cur} goes</h3><small className="muted">{aiBudget ? "Budget set by the AI analysis. " : ""}Each platform: spend on it, or why not</small></div>
        {advice && <BudgetAdviceBar advice={advice} monthly={monthly} currency={cur} href={(b) => `/plan?${new URLSearchParams({ s: key, ...eq, ...keepAi, b: String(b), p: phase }).toString()}#results`} />}
        {testOnly && <div className="note-bar"><b>Test month.</b> At today's estimates no platform pays at your “{input.aim === "profit" ? "profit on every order" : input.aim}” aim. A media buyer still tests: this month each platform may spend only up to break-even (you neither win nor lose on the first sale), and the spend stops where the next sale would cost more than you keep. After 2 weeks keep only what beats your aim; the real click prices and conversion rates then replace the estimates.</div>}
        {input.pickInvalid && <div className="note-bar">The platform choice in this link could not be read, so all platforms are used. Open “Change answers” and tick the ones you want.</div>}
        <MoneyStory scores={scores} budget={budget} f={forecast} econ={e} currency={cur} status={status} chosen={input.channels} />
      </section>

      <div className="az-grid-main">
        <section className="card">
          <div className="az-card-head"><h3>Platform ranking</h3><small className="muted">0–100: how strongly this niche shows buyers on each platform</small></div>
          <Ranking scores={scores} funded={funded} status={status} />
        </section>
        <section className="card">
          <div className="az-card-head"><h3>The words, simply</h3></div>
          <Glossary econ={e} currency={cur} places={input.places} />
        </section>
      </div>

      {forecast && (
        <section className="card">
          <div className="az-card-head"><h3>What this budget returns</h3><small className="muted">One month at {int(e.products)} products, {int(e.price)} {cur} average price; each platform judged on what you keep where its buyers pay</small></div>
          <Forecast f={forecast} econ={e} currency={cur} />
        </section>
      )}
      {forecast && (
        <section className="card">
          <div className="az-card-head"><h3>Monte Carlo: every way this month could go</h3><small className="muted">{int(2000)} simulated months with the uncertainty of each number</small></div>
          <MonteCarloView mc={simulateAds(forecast, e, input.assume)} currency={cur} targetRoas={forecast.target.roas} />
        </section>
      )}

      <section className="card az-ai">
        <div className="az-ai-head">
          <div><h3>Campaigns</h3><p className="muted">{saved ? `Written ${saved.day} for ${int(saved.monthly)} ${cur}/month, ${saved.phase}.` : "The AI turns the ranking and split above into campaigns: structure, keywords in the local language, audiences, creative angles, bidding, and scale/stop rules tied to your break-even."}</p></div>
          <div className="inline-actions">
            {budget.lines.length > 0 && <WritePlanButton scope={key} monthly={monthly} phase={phase} econ={{ ...eq, ...keepAi }} label={saved ? (stale ? "Rewrite for this budget" : "Rewrite campaigns") : "Write campaigns with AI"} />}
            <a className="btn btn-ghost" href={`/api/plan/brief?${new URLSearchParams({ s: key, ...bq, p: phase, ...eq, ...keepAi }).toString()}`}>Download .md</a>
          </div>
        </div>
        {stale && <div className="note-bar">The campaigns below were written for a different budget or stage. Their daily amounts don't match the split above until you rewrite them.</div>}
        {saved && <Campaigns plan={saved.plan} currency={cur} />}
      </section>
    </>
  );
}
