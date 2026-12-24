import Link from "next/link";
import { getWorkspaceContext } from "@/lib/workspace";
import { ensureCategories } from "@/lib/trends";
import { CHANNEL_NAME } from "@acezilla/models";
import { buildPlanContext, clampBudget, computePlan, econQuery, loadMediaPlan, parseScope, readEconomics, scopeKey, type Phase, type Scope } from "@/lib/media-plan";
import { Campaigns, Forecast, Ranking, Split } from "@/components/plan/views";
import { WritePlanButton } from "@/components/plan/write-button";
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
  const monthly = clampBudget(Number(sp.b ?? 3000));
  const phase: Phase = sp.p === "scale" ? "scale" : "launch";
  const eq = econQuery(sp);
  const href = (o: Record<string, string>) => `/plan?${new URLSearchParams({ s: sp.s ?? (scope ? scopeKey(scope) : ""), b: String(monthly), p: phase, ...eq, ...o }).toString()}`;

  const ctx = scope ? await buildPlanContext(supabase, current, scope) : null;
  const head = (
    <header className="az-pagehead">
      <div><div className="eyebrow">Growth</div><h1>Media plan</h1><p className="muted">Which ad platforms matter for a niche or keyword, how to split the money, and which campaigns to run. Built from your scans, search demand and your own ad results, using the Claude Ads planning method. Suggest-only: nothing is sent to any ad account.</p></div>
    </header>
  );
  if (!ctx || !scope) return <>{head}<section className="card"><p>Check a keyword in the <Link href="/trends/explore">Keyword explorer</Link> or add a niche first; the plan is built from that evidence.</p></section></>;

  const input = readEconomics(sp, ctx);
  const { scores, budget, forecast } = computePlan(ctx, monthly, phase, input);
  const e = input.econ;
  const saved = await loadMediaPlan(supabase, current.id, scope);
  const cur = current.currency;
  const s = ctx.signals;
  const funded = new Set<string>(budget.lines.map((l) => l.channel));
  const stale = saved && (saved.monthly !== monthly || saved.phase !== phase);
  const key = scopeKey(scope);

  return (
    <>
      {head}
      <section className="card mp-controls">
        <div className="az-filters">
          <div className="az-seg" role="group" aria-label="Plan for">
            {options.map((o) => <Link key={o.key} href={href({ s: o.key })} className={o.key === key ? "on" : ""} title={o.kind}>{o.label}</Link>)}
          </div>
        </div>
        <form method="get" action="/plan" className="mp-form">
          <input type="hidden" name="s" value={key} />
          <div className="mp-econ">
            <label>Monthly ad budget ({cur})<input name="b" type="number" min={300} max={500000} step={100} defaultValue={monthly} className="tabnum" /></label>
            <label>Stage<select name="p" defaultValue={phase}><option value="launch">Launch (test, keep a reserve)</option><option value="scale">Scale (proven spend)</option></select></label>
            <label>Products to advertise<input name="n" type="number" min={1} max={100000} step={1} defaultValue={sp.n ?? ""} placeholder={String(e.products)} className="tabnum" /><small>{input.from.products === "you" ? "your number" : "how many products in this niche? (10 assumed)"}</small></label>
            <label>Average selling price ({cur})<input name="pr" type="number" min={1} step="any" defaultValue={sp.pr ?? ""} placeholder={String(e.price)} className="tabnum" /><small>{input.from.price}</small></label>
            <label>Gross margin %<input name="m" type="number" min={1} max={95} step="any" defaultValue={sp.m ?? ""} placeholder={String(Math.round(e.margin * 100))} className="tabnum" /><small>after product cost, shipping, fees · {input.from.margin}</small></label>
            <label>Sales without ads ({cur}/month)<input name="org" type="number" min={0} step={100} defaultValue={sp.org ?? ""} placeholder={String(e.organicMonthly)} className="tabnum" /><small>for TACOS · {input.from.organic}</small></label>
            <label>Ad sales goal ({cur}/month)<input name="goal" type="number" min={0} step={100} defaultValue={sp.goal ?? ""} placeholder="optional" className="tabnum" /><small>what it would cost to reach</small></label>
          </div>
          <details className="mp-assume" open={Object.keys(eq).some((k) => k.startsWith("cpc_") || k.startsWith("cr_"))}>
            <summary>Cost per click and conversion rate per platform</summary>
            <table className="t tabnum">
              <thead><tr><th>Platform</th><th className="num">CPC ({cur})</th><th className="num">Conversion rate %</th><th style={{ textAlign: "left" }}>Now using</th></tr></thead>
              <tbody>
                {budget.lines.map((l) => { const a = input.assume[l.channel]; return (
                  <tr key={l.channel}><td>{CHANNEL_NAME[l.channel]}</td>
                    <td className="num"><input name={`cpc_${l.channel}`} type="number" min={0.01} step="any" defaultValue={sp[`cpc_${l.channel}`] ?? ""} placeholder={a.cpc.toFixed(2)} /></td>
                    <td className="num"><input name={`cr_${l.channel}`} type="number" min={0.01} max={50} step="any" defaultValue={sp[`cr_${l.channel}`] ?? ""} placeholder={(a.cr * 100).toFixed(1)} /></td>
                    <td style={{ textAlign: "left" }}>{a.source === "typical" ? "typical for Polish electronics shops" : a.source === "your ads" ? "your last 90 days of ads" : "your number"}</td></tr>
                ); })}
              </tbody>
            </table>
          </details>
          <div><button className="btn" type="submit">Update plan</button></div>
        </form>
      </section>

      <div className="az-kpis">
        <div className="az-kpi"><span>Search demand (Google, 12 wk)</span><b className="tabnum">{s.demand.recent === null ? "—" : int(s.demand.recent)}</b><small className="muted">{s.demand.growthPct === null ? "Check the keyword for 5-year data" : `${s.demand.growthPct >= 0 ? "+" : ""}${s.demand.growthPct}% vs a year ago`}</small></div>
        <div className="az-kpi"><span>Break-even ROAS</span><b className="tabnum">{x(s.money.breakEvenRoas)}</b><small className="muted">{s.money.targetRoas ? `Target ${x(s.money.targetRoas)}` : <Link href="/strategy">Set your margin</Link>}</small></div>
        <div className="az-kpi"><span>Break-even cost per sale</span><b className="tabnum">{budget.breakEvenCpa === null ? "—" : `${int(budget.breakEvenCpa)} ${cur}`}</b><small className="muted">{s.money.aov ? `Average order ${int(s.money.aov)} ${cur}` : "No average order yet"}</small></div>
        <div className="az-kpi"><span>Competitors advertising</span><b className="tabnum">{s.meta?.activeAds ?? s.googleAdvertisers ?? "—"}</b><small className="muted">{s.meta ? `${s.meta.longRunning} Meta ads running 30+ days` : "Scan Meta Ad Library for this"}</small></div>
      </div>

      <div className="az-grid-main">
        <section className="card">
          <div className="az-card-head"><h3>Platform ranking</h3><small className="muted">0–100 from demand, shop sales, competitor ads, price and your own results</small></div>
          <Ranking scores={scores} funded={funded} />
        </section>
        <section className="card">
          <div className="az-card-head"><h3>Budget split</h3><b className="tabnum">{int(monthly)} {cur}/month</b></div>
          {budget.lines.length ? <Split budget={budget} currency={cur} /> : <p className="muted">This budget is below every platform's minimum. Raise it.</p>}
        </section>
      </div>

      {forecast && (
        <section className="card">
          <div className="az-card-head"><h3>What this budget returns</h3><small className="muted">One month at {int(e.products)} products, {int(e.price)} {cur} average price, {Math.round(e.margin * 100)}% margin</small></div>
          <Forecast f={forecast} econ={e} currency={cur} />
        </section>
      )}

      <section className="card az-ai">
        <div className="az-ai-head">
          <div><h3>Campaigns</h3><p className="muted">{saved ? `Written ${saved.day} for ${int(saved.monthly)} ${cur}/month, ${saved.phase}.` : "The AI turns the ranking and split above into campaigns: structure, Polish keywords, audiences, creative angles, bidding, and scale/stop rules tied to your break-even."}</p></div>
          <div className="inline-actions">
            {budget.lines.length > 0 && <WritePlanButton scope={key} monthly={monthly} phase={phase} econ={eq} label={saved ? (stale ? "Rewrite for this budget" : "Rewrite campaigns") : "Write campaigns with AI"} />}
            <a className="btn btn-ghost" href={`/api/plan/brief?${new URLSearchParams({ s: key, b: String(monthly), p: phase, ...eq }).toString()}`}>Download .md</a>
          </div>
        </div>
        {stale && <div className="note-bar">The campaigns below were written for a different budget or stage. Their daily amounts don't match the split above until you rewrite them.</div>}
        {saved && <Campaigns plan={saved.plan} currency={cur} />}
      </section>
    </>
  );
}
