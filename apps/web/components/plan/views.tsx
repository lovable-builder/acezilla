import { CHANNEL_NAME, DESTINATION, type BudgetAdvice, INCREMENTAL, MIN_DAILY, type AdChannel, type ChannelAssumption, type AdForecast, type BudgetPlan, type ChannelForecast, type ChannelScore, type MediaAnalysis, type MediaPlan, type ProductEconomics } from "@acezilla/models";
import { int } from "@/lib/format";

const ROLE: Record<ChannelScore["role"], string> = { core: "Core", test: "Test", later: "Later" };
const ROLE_CLASS: Record<ChannelScore["role"], string> = { core: "prio-high", test: "prio-medium", later: "prio-low" };

export type PlatformStatus = { kind: "spend" | "expensive" | "small" | "later" | "off"; short: string; amount: number; text: string; daily: number };

/**
 * One plain-language answer per platform: spend on it, or why not. The four answers are the only ones the plan can give:
 * spend; skip because a sale costs more in ads than your aim allows; skip because the budget cannot cover its daily minimum;
 * or later, because the niche shows too little sign of buyers there.
 */
const WHERE: Record<string, string> = { website: "on your website", allegro: "on Allegro", tiktok: "on TikTok" };

export function platformStatus(scores: ChannelScore[], budget: BudgetPlan, f: AdForecast | null, econ: ProductEconomics, currency: string, assume?: Record<AdChannel, ChannelAssumption>, chosen?: AdChannel[] | null, aiSkip?: Map<AdChannel, string>): Map<AdChannel, PlatformStatus> {
  const m = (n: number) => `${int(n)} ${currency}`;
  const out = new Map<AdChannel, PlatformStatus>();
  for (const c of scores) {
    const planned = budget.lines.find((l) => l.channel === c.channel);
    const fl = f?.lines.find((l) => l.channel === c.channel);
    const name = CHANNEL_NAME[c.channel];
    // Each platform is judged where its buyers pay: what you keep there, and your aim applied to it.
    const mg = econ.marginBy?.[c.channel] ?? econ.margin;
    const keep = econ.price * mg;
    const limit = econ.price * (econ.targetAcosBy?.[c.channel] ?? econ.targetAcos ?? mg);
    const where = WHERE[DESTINATION[c.channel]];
    const drop = budget.dropped?.find((d) => d.channel === c.channel);
    if (chosen && !chosen.includes(c.channel)) {
      out.set(c.channel, { kind: "off", short: "Off: you unticked it", amount: 0, daily: 0, text: `You chose not to advertise on ${name}. Tick it in the questions to let the plan consider it (score ${c.score} of 100).` });
      continue;
    }
    if (aiSkip?.has(c.channel)) {
      out.set(c.channel, { kind: "off", short: "Skipped by the AI analysis", amount: 0, daily: 0, text: `${aiSkip.get(c.channel) || `The market analysis found no good reason to spend on ${name} now.`} Tick it yourself in the form to fund it anyway (the economics still apply).` });
      continue;
    }
    if (fl && fl.verdict === "cut") {
      const cps = fl.cr > 0 ? fl.cpc / fl.cr : Infinity;
      out.set(c.channel, { kind: "expensive", short: "Skipped: too expensive", amount: 0, daily: 0,
        text: `One sale on ${name} would cost about ${m(cps)} in ads (${fl.cpc.toFixed(2)} ${currency} per click, and only ${(fl.cr * 100).toFixed(1)}% of clicks buy). Your limit is ${m(limit)} per sale, so its ${m(fl.planned)} is not spent here${f && f.lines.some((x) => x.moved > 0) ? `; part of it moves to ${f.lines.filter((x) => x.moved > 0).map((x) => CHANNEL_NAME[x.channel]).join(" and ")}, which still pays` : ""}. Buyers pay ${where}, where you keep ${m(keep)}. It starts to pay at ${(limit * fl.cr).toFixed(2)} ${currency} per click or less.` });
    } else if (fl && fl.verdict === "test") {
      const cps = fl.orders > 0 ? fl.spend / fl.orders : fl.cpc / Math.max(fl.cr, 0.0001);
      out.set(c.channel, { kind: "spend", short: "Test (capped)", amount: fl.spend, daily: fl.spend / 30,
        text: `A capped test of ${m(fl.spend)} (about ${m(fl.spend / 30)} a day). At the estimated rates a sale costs about ${m(cps)} and you keep ${m(keep)} ${where}, so it is just past paying on paper. Two weeks of real clicks show the truth: keep it if a sale costs less than ${m(limit)}, stop it if it costs more than ${m(keep)}. Expect about ${Math.round(fl.orders)} orders.` });
    } else if (fl && fl.spend > 0) {
      const cps = fl.orders > 0 ? fl.spend / fl.orders : fl.cpc / Math.max(fl.cr, 0.0001);
      const left = keep - cps;
      out.set(c.channel, { kind: "spend", short: "Spend", amount: fl.spend, daily: fl.spend / 30,
        text: `About ${m(fl.spend / 30)} a day. Expect about ${Math.round(fl.orders)} orders worth ${m(fl.sales)}. Each sale costs about ${m(cps)} in ads and you keep ${m(keep)} per order ${where}, so each sale ${left >= 0 ? `leaves you ${m(left)}` : `loses ${m(-left)}`}.${fl.moved > 0 ? ` Includes ${m(fl.moved)} moved from skipped platforms: the extra buys dearer clicks, so it stops where one more sale would cost more than your ${m(limit)} limit.` : ""}${fl.limitedBy === "stock" ? " Lowered so you don't sell more than your stock." : fl.limitedBy === "depth" ? ` It stops at ${m(fl.maxSpend)}: past that each extra sale would cost more than your ${m(limit)} limit, even though the average sale stays at about ${m(cps)}.` : ""}${budget.website === c.channel ? ` This is your website's learning line: in the first month it may spend up to break-even (${m(limit)} per sale) to learn which searches and products sell in your own shop.` : ""}` });
    } else if (planned && !f) {
      out.set(c.channel, { kind: "spend", short: "Spend", amount: planned.monthly, daily: planned.daily, text: `About ${m(planned.daily)} a day.` });
    } else if (drop?.reason === "uneconomic" && assume) {
      const a = assume[c.channel], cr = a.cr * (INCREMENTAL[c.channel] ?? 1), cps = cr > 0 ? a.cpc / cr : Infinity;
      out.set(c.channel, { kind: "expensive", short: cps <= limit * 1.1 ? "Skipped: just over your limit" : "Skipped: too expensive", amount: 0, daily: 0,
        text: `${cps <= limit * 1.1 ? `Close: ${m(cps)} against your ${m(limit)} limit. Exact-match keywords on your best products could bring it under. ` : ""}One sale on ${name} would cost about ${m(cps)} in ads (${a.cpc.toFixed(2)} ${currency} per click, about ${(cr * 100).toFixed(1)}% of clicks buy). Buyers pay ${where}, where your limit is ${m(limit)} per sale, so it gets no money. It starts to pay at ${(limit * cr).toFixed(2)} ${currency} per click or less.` });
    } else if (!planned && drop) {
      out.set(c.channel, { kind: "small", short: "Skipped: budget too small", amount: 0, daily: 0,
        text: `${name} needs at least ${m(MIN_DAILY[c.channel])} a day (${m(MIN_DAILY[c.channel] * 30)} a month) before its results mean anything. The budget goes to the stronger platforms first; raise it to add ${name}.` });
    } else {
      out.set(c.channel, { kind: "later", short: "Later", amount: 0, daily: 0,
        text: `Few signs of buyers for this niche on ${name} yet (score ${c.score} of 100). Look again after more scans.` });
    }
  }
  return out;
}

/** A fair budget for this niche, and whether yours is too low, inside the range, or more than the market can use. */
export function BudgetAdviceBar({ advice, monthly, currency, href }: { advice: BudgetAdvice; monthly: number; currency: string; href: (b: number) => string }) {
  const m = (n: number) => `${int(n)} ${currency}`;
  const names = advice.paying.map((c) => CHANNEL_NAME[c]).join(", ");
  if (!advice.paying.length) {
    return <div className="note-bar">No platform pays at these numbers, so no budget is worth suggesting yet. A higher price, lower costs or the “break even” aim bring platforms back.</div>;
  }
  const low = monthly < advice.minimum, high = monthly > advice.maxUseful;
  const span = Math.max(1, advice.maxUseful * 1.15);
  return (
    <div className={`ms-advice${low ? " low" : high ? " high" : ""}`}>
      <div className="ms-advice-head tabnum">
        <span>Fair budget for this niche</span>
        <b>{advice.maxUseful - advice.minimum < 100 ? <>about {m(advice.maxUseful)}</> : <>{m(advice.minimum)} – {m(advice.maxUseful)}</>} / month</b>
        <span>Suggested <b>{m(advice.recommended)}</b></span>
      </div>
      <div className="ms-range" aria-hidden>
        <i style={{ left: `${(advice.minimum / span) * 100}%`, width: `${((advice.maxUseful - advice.minimum) / span) * 100}%` }} />
        <s style={{ left: `${Math.min(100, (monthly / span) * 100)}%` }} title={`Your budget: ${m(monthly)}`} />
      </div>
      <p className="tabnum">
        {low ? <>Your {m(monthly)} is <b>too low</b>: {names} need at least {m(advice.minimum)} a month between them to learn anything in a few weeks. Below that, results stay slow and noisy. </>
          : high ? <>Your {m(monthly)} is <b>more than this niche can use</b>: past about {m(advice.maxUseful)} the clicks get so dear on {names} that one more sale costs more than your limit, so the rest stays unspent. </>
          : <>Your {m(monthly)} is <b>inside the fair range</b> for {names}. </>}
        The suggestion is the most that still pays: above it, each extra sale would cost more than your limit. {advice.catalogBudget <= advice.recommended ? <>Testing all your products needs at least {m(advice.catalogBudget)}.</> : <>Testing your whole catalog would need {m(advice.catalogBudget)}, more than the market pays for, so start with your best sellers.</>}
        {Math.abs(monthly - advice.recommended) >= 100 && <> <a className="link" href={href(advice.recommended)}>Use {m(advice.recommended)}</a></>}
      </p>
    </div>
  );
}

/** "Media buying for dummies": what happens to the budget you typed, in sentences, with every platform's answer and its reason. */
export function MoneyStory({ scores, budget, f, econ, currency, status, chosen }: { scores: ChannelScore[]; budget: BudgetPlan; f: AdForecast | null; econ: ProductEconomics; currency: string; status: Map<AdChannel, PlatformStatus>; chosen?: AdChannel[] | null }) {
  const m = (n: number) => `${int(n)} ${currency}`;
  const total = budget.monthly;
  const spending = scores.filter((c) => status.get(c.channel)?.kind === "spend");
  const spend = f ? f.total.spend : spending.reduce((a, c) => a + (status.get(c.channel)?.amount ?? 0), 0) + budget.reserve;
  const kept = Math.max(0, total - spend);
  const best = f?.lines.find((l) => l.spend > 0 && l.planned > (budget.lines.find((b) => b.channel === l.channel)?.monthly ?? 0) + 0.5);
  const skipped = scores.filter((c) => status.get(c.channel)?.kind !== "spend");
  const moved = f ? f.lines.reduce((t, l) => t + l.moved, 0) : 0;
  const stockCapped = !!f && f.lines.some((l) => l.limitedBy === "stock");
  const reasonKept = stockCapped
    ? "more ads would bring more orders than you can ship"
    : moved > 0 || (!!f && f.lines.some((l) => l.limitedBy === "depth"))
      ? `spending even more on ${spending.map((c) => CHANNEL_NAME[c.channel]).join(" and ")} would buy dearer clicks, and past this point one more sale would cost more than your limit`
      : `the other platforms would cost more per sale than your limit`;
  return (
    <div className="ms">
      <div className="ms-head tabnum">
        <div><span>Your budget</span><b>{m(total)}</b></div>
        <div><span>Spend on ads</span><b>{m(spend)}</b></div>
        <div><span>Stays in your pocket</span><b className={kept > 0 ? "" : "muted"}>{m(kept)}</b></div>
      </div>
      <div className="mp-stack ms-bar" role="img" aria-label={`${m(spend)} spent, ${m(kept)} kept`}>
        {spending.map((c, i) => <span key={c.channel} className={`mp-c${i % 6}`} style={{ width: `${((status.get(c.channel)?.amount ?? 0) / total) * 100}%` }} title={CHANNEL_NAME[c.channel]} />)}
        {kept > 0 && <span className="ms-kept" style={{ width: `${(kept / total) * 100}%` }} title="Kept" />}
      </div>
      <p className="ms-lead">
        {spending.length === 0
          ? chosen && chosen.length < scores.length
            ? <>None of the platforms you ticked ({chosen.map((c) => CHANNEL_NAME[c]).join(", ")}) pays for itself at your numbers, so the plan spends nothing. Tick more platforms, or try a higher price, a better margin, or the "break even" aim.</>
            : <>None of the platforms pays for itself at your numbers, so the plan spends nothing. Spending anyway would cost more per sale than you earn. Try a higher price, a better margin, or the "break even" aim.</>
          : <>Put <b>{m(spend)}</b> on {spending.map((c) => CHANNEL_NAME[c.channel]).join(" and ")}.{moved > 0 ? <> That includes <b>{m(moved)}</b> taken from platforms that are too expensive and given to the ones that pay.</> : null}{kept > 0 ? <> Keep <b>{m(kept)}</b>: {reasonKept}. Unspent money is not a loss.</> : <> That is the whole budget.</>}</>}
      </p>
      <ul className="ms-list">
        {scores.map((c) => { const st = status.get(c.channel)!; const i = spending.indexOf(c); return (
          <li key={c.channel} className={`ms-${st.kind}`}>
            <div className="ms-row">
              <b>{i >= 0 && <span className={`mp-dot mp-c${i % 6}`} />}{CHANNEL_NAME[c.channel]}</b>
              <span className={`ms-tag ms-tag-${st.kind}`}>{st.short}</span>
              <b className="ms-amt tabnum">{st.kind === "spend" ? `${m(st.amount)} / month` : "0"}</b>
            </div>
            <p className="tabnum">{st.text}{best && best.channel === c.channel && budget.reserve > 0 ? ` Includes ${m(budget.reserve)} of reserve, placed on the platform that earns you most per złoty: hold it for the first 2 weeks, then give it to whichever platform actually brings the cheapest sales.` : ""}</p>
          </li>
        ); })}
      </ul>
      {skipped.length > 0 && <p className="muted ms-foot">“Skipped” is the plan protecting your money, not an error. Change your answers (price, costs, aim or budget) and the platforms come back as soon as they pay.</p>}
    </div>
  );
}

/** The words a media buyer uses, one line each. */
export function Glossary({ econ, currency, places }: { econ: ProductEconomics; currency: string; places?: Record<"allegro" | "website" | "tiktok", { fee: number; keep: number }> }) {
  const keep = econ.price * econ.margin;
  const limit = econ.price * (econ.targetAcos ?? econ.margin);
  const rows: [string, string][] = [
    ["CPC", "Cost per click: what the platform charges each time someone clicks your ad."],
    ["Conversion rate", "Out of 100 clicks, how many buy. 2% means 2 orders from 100 clicks."],
    ["Cost per sale", `CPC ÷ conversion rate. 1 ${currency} per click at 2% = 50 ${currency} of ads for one order.`],
    ["You keep per order", places
      ? `Price minus product, shipping and the fees of the place the buyer pays: ${int(places.website.keep)} ${currency} on your website (${places.website.fee}% fees), ${int(places.allegro.keep)} on Allegro (${places.allegro.fee}%), ${int(places.tiktok.keep)} on TikTok (${places.tiktok.fee}%). Google and Meta send buyers to your website, Allegro Ads to Allegro.`
      : `Price minus product, shipping and fees: ${int(keep)} ${currency} for you. A sale may never cost more than this in ads.`],
    ["Your limit", econ.targetAcosBy
      ? `The most you allow one sale to cost, set by your aim and what you keep there: ${int(econ.price * (econ.targetAcos ?? econ.margin))} ${currency} on your website, ${int(econ.price * (econ.targetAcosBy.allegro_ads ?? econ.targetAcos ?? econ.margin))} on Allegro, ${int(econ.price * (econ.targetAcosBy.tiktok ?? econ.targetAcos ?? econ.margin))} on TikTok. Platforms above it are skipped. Only the website test line may go up to break-even in the first month, to learn what sells in your shop.`
      : `The most you allow one sale to cost, set by your aim: ${int(limit)} ${currency}. Platforms above it are skipped.`],
    ["ROAS", `Ad sales ÷ ad spend. 4x = 4 ${currency} of sales for every 1 ${currency} of ads.`],
    ["Platform ROAS", "What the platform's own dashboard will show. It counts sales that would have come anyway (brand searches, returning buyers), so it is higher than the ROAS this plan is built on."],
    ["ACOS", "Ad spend ÷ ad sales, the same as ROAS turned upside down. 25% ACOS = 4x ROAS."],
    ["TACOS", "Ad spend ÷ all your sales, with and without ads. Shows what ads cost the whole shop."],
    ["Reserve", "10% kept back in the first month, then moved to whichever platform sells cheapest."],
    ["Dearer clicks", "The more you spend on one platform, the more each extra click costs: you outbid more people for the same buyers. That is why money is not all poured into the best platform."],
  ];
  return <dl className="ms-gloss">{rows.map(([k, v]) => <div key={k}><dt>{k}</dt><dd className="tabnum">{v}</dd></div>)}</dl>;
}

export function Ranking({ scores, funded, status }: { scores: ChannelScore[]; funded: Set<string>; status?: Map<AdChannel, PlatformStatus> }) {
  return (
    <ol className="mp-rank">
      {scores.map((c, i) => (
        <li key={c.channel} className={(status ? status.get(c.channel)?.kind === "spend" : funded.has(c.channel)) ? "" : "mp-off"}>
          <span className="mp-n tabnum">{i + 1}</span>
          <div className="mp-body">
            <div className="mp-head"><b>{CHANNEL_NAME[c.channel]}</b><span className={`prio ${ROLE_CLASS[c.role]}`}>{ROLE[c.role]}</span>{status ? (status.get(c.channel)?.kind !== "spend" && <span className="tag">{status.get(c.channel)?.short}</span>) : !funded.has(c.channel) && <span className="tag">not funded</span>}<span className="mp-score tabnum">{c.score}</span></div>
            <i className="mp-bar"><s style={{ width: `${c.score}%` }} /></i>
            {c.reasons.length > 0 && <ul className="mp-why">{c.reasons.map((r) => <li key={r}>{r}</li>)}</ul>}
          </div>
        </li>
      ))}
    </ol>
  );
}

export function Split({ budget, currency }: { budget: BudgetPlan; currency: string }) {
  const parts = [...budget.lines.map((l) => ({ key: l.channel, label: CHANNEL_NAME[l.channel], monthly: l.monthly })), ...(budget.reserve ? [{ key: "reserve", label: "Reserve", monthly: budget.reserve }] : [])];
  return (
    <div className="mp-split">
      <div className="mp-stack" role="img" aria-label="Budget split">
        {parts.map((p, i) => <span key={p.key} className={`mp-c${p.key === "reserve" ? "r" : i % 6}`} style={{ width: `${(p.monthly / budget.monthly) * 100}%` }} title={`${p.label}: ${int(p.monthly)} ${currency}`} />)}
      </div>
      <table className="t tabnum">
        <thead><tr><th>Platform</th><th style={{ textAlign: "left" }}>Role</th><th className="num">Share</th><th className="num">Per month</th><th className="num">Per day</th></tr></thead>
        <tbody>
          {budget.lines.map((l, i) => (
            <tr key={l.channel}><td><span className={`mp-dot mp-c${i % 6}`} />{CHANNEL_NAME[l.channel]}</td><td style={{ textAlign: "left" }}>{ROLE[l.role]}</td><td className="num tabnum">{l.share}%</td><td className="num tabnum">{int(l.monthly)} {currency}</td><td className="num tabnum">{int(l.daily)} {currency}</td></tr>
          ))}
          {budget.reserve > 0 && <tr><td><span className="mp-dot mp-cr" />Reserve for the winner</td><td style={{ textAlign: "left" }}>—</td><td className="num tabnum">{Math.round((budget.reserve / budget.monthly) * 100)}%</td><td className="num tabnum">{int(budget.reserve)} {currency}</td><td className="num">—</td></tr>}
        </tbody>
      </table>
      {budget.notes.length > 0 && <ul className="mp-notes">{budget.notes.map((n) => <li key={n}>{n}</li>)}</ul>}
    </div>
  );
}

export function Campaigns({ plan, currency }: { plan: MediaPlan; currency: string }) {
  return (
    <div className="brief">
      <p className="brief-summary">{plan.summary}</p>
      <div className="mp-camps">
        {plan.campaigns.map((c) => (
          <article key={`${c.channel}-${c.name}`} className="mp-camp">
            <header><span className="eyebrow">{CHANNEL_NAME[c.channel]}</span><h4>{c.name}</h4><b className="tabnum">{int(c.dailyBudget)} {currency}/day</b></header>
            <p className="muted">{c.objective}</p>
            <dl>
              <dt>Structure</dt><dd>{c.structure}</dd>
              <dt>Bidding</dt><dd>{c.bidding}</dd>
              <dt>KPI</dt><dd>{c.kpi}</dd>
              <dt>Scale when</dt><dd>{c.scaleRule}</dd>
              <dt>Stop when</dt><dd>{c.stopRule}</dd>
            </dl>
            {c.targeting.length > 0 && <><h5>Targeting</h5><div className="tags">{c.targeting.map((t) => <code key={t}>{t}</code>)}</div></>}
            {c.creative.length > 0 && <><h5>Creative angles</h5><ul>{c.creative.map((t) => <li key={t}>{t}</li>)}</ul></>}
          </article>
        ))}
      </div>
      {plan.phases.length > 0 && <><h4>Timeline</h4><ol className="mp-phases">{plan.phases.map((p) => <li key={p.name}><b>{p.name}</b> <span className="muted">{p.when}</span><ul>{p.actions.map((a) => <li key={a}>{a}</li>)}</ul></li>)}</ol></>}
      <div className="grid2">
        {plan.measurement.length > 0 && <div><h4>Check before spending</h4><ul>{plan.measurement.map((m) => <li key={m}>{m}</li>)}</ul></div>}
        {plan.risks.length > 0 && <div><h4>Risks</h4><ul>{plan.risks.map((m) => <li key={m}>{m}</li>)}</ul></div>}
      </div>
    </div>
  );
}

const pct = (v: number | null) => (v === null ? "—" : `${(v * 100).toFixed(v < 0.1 ? 1 : 0)}%`);
const VERDICT: Record<ChannelForecast["verdict"], { label: string; cls: string }> = { profitable: { label: "Profitable", cls: "pos" }, thin: { label: "Thin", cls: "mp-warn" }, loss: { label: "Loses money", cls: "neg" }, cut: { label: "Skipped: too expensive", cls: "muted" }, test: { label: "Test (capped)", cls: "mp-warn" } };

/** What the budget buys and returns: per platform and in total, against your break-even, plus how much of the catalog it can test. */
export function Forecast({ f, econ, currency }: { f: AdForecast; econ: ProductEconomics; currency: string }) {
  const m = (n: number) => `${int(n)} ${currency}`;
  const cov = Math.min(1, f.catalog.productsCovered / Math.max(1, f.catalog.products));
  const spent = f.lines.filter((l) => l.spend > 0 && l.platformRoas !== null);
  const platformTotal = f.total.spend > 0 && spent.length ? spent.reduce((t, l) => t + l.platformRoas! * l.spend, 0) / f.total.spend : null;
  return (
    <div className="mp-fc">
      <div className="az-kpis mp-fc-kpis">
        <div className="az-kpi"><span>Expected ad sales</span><b className="tabnum">{m(f.total.sales)}</b><small className="muted tabnum">{Math.round(f.total.orders)} orders from {int(f.total.clicks)} clicks</small></div>
        <div className="az-kpi"><span>Expected ROAS</span><b className={`tabnum ${f.total.roas !== null && f.total.roas >= f.breakEven.roas ? "pos" : "neg"}`}>{f.total.roas === null ? "—" : `${f.total.roas.toFixed(2)}x`}</b><small className="muted tabnum">break-even {f.breakEven.roas.toFixed(2)}x{platformTotal !== null ? ` · platforms will report ~${platformTotal.toFixed(2)}x` : ""}</small></div>
        <div className="az-kpi"><span>ACOS (ad spend ÷ ad sales)</span><b className={`tabnum ${f.total.acos !== null && f.total.acos <= f.breakEven.acos ? "pos" : "neg"}`}>{pct(f.total.acos)}</b><small className="muted tabnum">break-even {pct(f.breakEven.acos)} = what you keep, averaged over where these sales are made</small></div>
        <div className="az-kpi"><span>TACOS (ad spend ÷ all sales)</span><b className="tabnum">{pct(f.total.tacos)}</b><small className="muted tabnum">with {m(econ.organicMonthly)} of sales without ads</small></div>
        <div className="az-kpi"><span>Profit after ads</span><b className={`tabnum ${f.total.profit >= 0 ? "pos" : "neg"}`}>{f.total.profit >= 0 ? "" : "−"}{m(Math.abs(f.total.profit))}</b><small className="muted tabnum">ad sales × what you keep where each sale is made − {m(f.total.spend)} spend{f.total.held > 0 ? ` (${m(f.total.held)} held back)` : ""}</small></div>
        <div className="az-kpi"><span>Whole month profit</span><b className={`tabnum ${f.total.businessProfit >= 0 ? "pos" : "neg"}`}>{f.total.businessProfit >= 0 ? "" : "−"}{m(Math.abs(f.total.businessProfit))}</b><small className="muted tabnum">profit after ads + {m(econ.organicMonthly)} without ads × {pct(econ.margin)}</small></div>
      </div>

      <div className="mp-cov">
        <div className="mp-cov-head"><b>Your catalog</b><span className="tabnum">{int(f.catalog.productsCovered)} of {int(f.catalog.products)} products can be tested</span></div>
        <i className="mp-bar"><s style={{ width: `${cov * 100}%` }} /></i>
        <small className="muted tabnum">A product needs about {int(f.catalog.clicksToJudge)} clicks (≈ {m(f.catalog.costToJudge)}) before you can tell if it sells. {cov < 1 ? `Testing all ${int(f.catalog.products)} needs about ${m(f.catalog.budgetForAll)} a month.` : `About ${f.catalog.clicksPerProduct} clicks per product this month.`}</small>
      </div>

      <table className="t tabnum">
        <thead><tr><th>Platform</th><th className="num">Spend</th><th className="num">CPC</th><th className="num">Conv. rate</th><th className="num">Clicks</th><th className="num">Orders</th><th className="num">Ad sales</th><th className="num">ROAS</th><th className="num" title="What the platform's dashboard will report">Platform ROAS</th><th className="num">ACOS</th><th className="num">Break-even CPC</th><th className="num">Profit</th><th style={{ textAlign: "left" }}>Verdict</th></tr></thead>
        <tbody>
          {f.lines.map((l) => (
            <tr key={l.channel}>
              <td>{CHANNEL_NAME[l.channel]} <span className="tag" title="Where the CPC and conversion rate come from">{l.source}</span></td>
              <td className="num">{int(l.spend)}{l.moved > 0 ? <small className="muted"> incl. {int(l.moved)} moved</small> : l.planned !== l.spend ? <small className="muted"> of {int(l.planned)}</small> : null}</td><td className="num">{l.cpc.toFixed(2)}</td><td className="num">{pct(l.cr)}</td><td className="num">{int(l.clicks)}</td><td className="num">{Math.round(l.orders)}</td><td className="num">{int(l.sales)}</td>
              <td className="num">{l.roas === null ? "—" : `${l.roas.toFixed(2)}x`}</td><td className="num muted">{l.platformRoas === null ? "—" : `${l.platformRoas.toFixed(2)}x`}</td><td className="num">{pct(l.acos)}</td><td className="num">{l.breakEvenCpc.toFixed(2)}</td>
              <td className={`num ${l.profit >= 0 ? "pos" : "neg"}`}>{int(l.profit)}</td><td style={{ textAlign: "left" }}><span className={VERDICT[l.verdict].cls}>{VERDICT[l.verdict].label}</span></td>
            </tr>
          ))}
          {f.remarketing && f.remarketing.spend > 0 && (
            <tr>
              <td>Remarketing <span className="tag" title="Rule of thumb: returning visitors convert about 3× as often, clicks about 20% cheaper">website visitors</span></td>
              <td className="num">{int(f.remarketing.spend)}<small className="muted"> from unspent</small></td><td className="num">{f.remarketing.clicks ? (f.remarketing.spend / f.remarketing.clicks).toFixed(2) : "—"}</td><td className="num">{f.remarketing.clicks ? pct(f.remarketing.orders / f.remarketing.clicks) : "—"}</td><td className="num">{int(f.remarketing.clicks)}</td><td className="num">{Math.round(f.remarketing.orders)}</td><td className="num">{int(f.remarketing.sales)}</td>
              <td className="num">{f.remarketing.spend ? `${(f.remarketing.sales / f.remarketing.spend).toFixed(2)}x` : "—"}</td><td className="num muted">—</td><td className="num">{f.remarketing.sales ? pct(f.remarketing.spend / f.remarketing.sales) : "—"}</td><td /><td className={`num ${f.remarketing.profit >= 0 ? "pos" : "neg"}`}>{int(f.remarketing.profit)}</td><td style={{ textAlign: "left" }}><span className="status applied">Add on</span></td>
            </tr>
          )}
          <tr className="mp-total"><td>Total</td><td className="num">{int(f.total.spend)}</td><td /><td /><td className="num">{int(f.total.clicks)}</td><td className="num">{Math.round(f.total.orders)}</td><td className="num">{int(f.total.sales)}</td><td className="num">{f.total.roas === null ? "—" : `${f.total.roas.toFixed(2)}x`}</td><td className="num muted">{platformTotal === null ? "—" : `${platformTotal.toFixed(2)}x`}</td><td className="num">{pct(f.total.acos)}</td><td /><td className={`num ${f.total.profit >= 0 ? "pos" : "neg"}`}>{int(f.total.profit)}</td><td /></tr>
        </tbody>
      </table>

      {f.goal && (
        <div className="note-bar tabnum">To sell <b>{m(f.goal.sales)}</b> a month through ads: about {Math.round(f.goal.orders)} orders, {int(f.goal.clicks)} clicks and <b>{m(f.goal.spend)}</b> of ad spend at these rates. {f.goal.affordable ? "That stays inside your margin." : "That costs more than the gross profit it brings."}</div>
      )}
      <ul className="mp-notes">{f.notes.map((n) => <li key={n}>{n}</li>)}</ul>
    </div>
  );
}

const OUTLOOK: Record<MediaAnalysis["demand"]["outlook"], string> = { rising: "Rising", steady: "Steady", falling: "Falling", seasonal: "Seasonal", unknown: "Not enough data" };
const INTENSITY: Record<MediaAnalysis["competitors"]["intensity"], string> = { low: "Low", medium: "Medium", high: "High", unknown: "Not scanned" };
const AI_ROLE: Record<string, { label: string; cls: string }> = { core: { label: "Core", cls: "prio-high" }, test: { label: "Test", cls: "prio-medium" }, skip: { label: "Skip", cls: "prio-low" } };

/** What the AI read in the market and decided, before the split. The split below follows it within your economics. */
export function AnalysisCard({ a, day, currency, aiBudget, used }: { a: MediaAnalysis; day: string; currency: string; aiBudget: { asked: number; monthly: number; moved: "up" | "down" | null } | null; used: boolean }) {
  const m = (n: number) => `${int(n)} ${currency}`;
  return (
    <>
      <p className="mb-ai-sum">{a.summary}</p>
      <div className="mb-ai-grid">
        <div><span className="muted">Demand</span><b>{OUTLOOK[a.demand.outlook]}</b><p>{a.demand.read}</p>{a.demand.timing && <p className="muted">{a.demand.timing}</p>}</div>
        <div><span className="muted">Sales</span><b>{a.sales.proven ? "Proven" : "Not proven yet"}</b><p>{a.sales.read}</p></div>
        <div><span className="muted">Competitors</span><b>{INTENSITY[a.competitors.intensity]}</b><p>{a.competitors.read}</p>{a.competitors.gaps.length > 0 && <ul>{a.competitors.gaps.map((g) => <li key={g}>{g}</li>)}</ul>}</div>
        <div><span className="muted">Budget</span><b className="tabnum">{m(a.budget.monthly)} / month</b><p>{a.budget.why}</p>
          {used && aiBudget?.moved && <p className="muted tabnum">Kept to {m(aiBudget.monthly)}: {aiBudget.moved === "down" ? "past that, at today's estimates, each extra sale would cost more than your limit." : "below that the paying platforms can't reach their learning minimums."}</p>}
        </div>
      </div>
      {(() => {
        const v = a.voice;
        const boxes = [["Complaints", v.complaints], ["Praise", v.praise], ["Questions buyers ask", v.questions], ["Ad angles", v.angles]] as const;
        const any = boxes.some(([, l]) => l.length > 0);
        if (!any && !v.read) return null;
        return (
          <div className="mb-voice">
            <h3>What buyers say</h3>
            {v.read && <p>{v.read}</p>}
            {any && <div className="mb-ai-grid">{boxes.map(([t, l]) => (
              <div key={t}><span className="muted">{t}</span>{l.length ? <ul>{l.map((x) => <li key={x}>{x}</li>)}</ul> : <p className="muted">Nothing in the data.</p>}</div>
            ))}</div>}
            <small className="muted">From Google complaint searches, comments under the top local YouTube videos, and your own reviews, marketplace ratings and returns.</small>
          </div>
        );
      })()}
      <table className="t mb-ai-ch">
        <thead><tr><th>Platform</th><th className="num">Priority</th><th>AI call</th><th style={{ textAlign: "left" }}>Why</th></tr></thead>
        <tbody>{a.channels.map((c) => (
          <tr key={c.channel}><td>{CHANNEL_NAME[c.channel]}</td><td className="num tabnum">{c.priority}</td><td><span className={AI_ROLE[c.role]!.cls}>{AI_ROLE[c.role]!.label}</span></td><td style={{ textAlign: "left" }}>{c.why}</td></tr>
        ))}</tbody>
      </table>
      {a.risks.length > 0 && <ul className="mp-notes">{a.risks.map((r) => <li key={r}>{r}</li>)}</ul>}
      <small className="muted">Analysed {day}. {used ? "The budget and split below follow it; a platform still gets money only if a sale costs less than you keep there." : "Switched off: the plan below uses the maths only."}</small>
    </>
  );
}
