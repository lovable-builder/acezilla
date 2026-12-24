import { CHANNEL_NAME, type AdForecast, type BudgetPlan, type ChannelForecast, type ChannelScore, type MediaPlan, type ProductEconomics } from "@acezilla/models";
import { int } from "@/lib/format";

const ROLE: Record<ChannelScore["role"], string> = { core: "Core", test: "Test", later: "Later" };
const ROLE_CLASS: Record<ChannelScore["role"], string> = { core: "prio-high", test: "prio-medium", later: "prio-low" };

export function Ranking({ scores, funded }: { scores: ChannelScore[]; funded: Set<string> }) {
  return (
    <ol className="mp-rank">
      {scores.map((c, i) => (
        <li key={c.channel} className={funded.has(c.channel) ? "" : "mp-off"}>
          <span className="mp-n tabnum">{i + 1}</span>
          <div className="mp-body">
            <div className="mp-head"><b>{CHANNEL_NAME[c.channel]}</b><span className={`prio ${ROLE_CLASS[c.role]}`}>{ROLE[c.role]}</span>{!funded.has(c.channel) && <span className="tag">not funded</span>}<span className="mp-score tabnum">{c.score}</span></div>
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
const VERDICT: Record<ChannelForecast["verdict"], { label: string; cls: string }> = { profitable: { label: "Profitable", cls: "pos" }, thin: { label: "Thin", cls: "mp-warn" }, loss: { label: "Loses money", cls: "neg" }, cut: { label: "Not funded: misses your target", cls: "muted" } };

/** What the budget buys and returns: per platform and in total, against your break-even, plus how much of the catalog it can test. */
export function Forecast({ f, econ, currency }: { f: AdForecast; econ: ProductEconomics; currency: string }) {
  const m = (n: number) => `${int(n)} ${currency}`;
  const cov = Math.min(1, f.catalog.productsCovered / Math.max(1, f.catalog.products));
  return (
    <div className="mp-fc">
      <div className="az-kpis mp-fc-kpis">
        <div className="az-kpi"><span>Expected ad sales</span><b className="tabnum">{m(f.total.sales)}</b><small className="muted tabnum">{f.total.orders} orders from {int(f.total.clicks)} clicks</small></div>
        <div className="az-kpi"><span>Expected ROAS</span><b className={`tabnum ${f.total.roas !== null && f.total.roas >= f.breakEven.roas ? "pos" : "neg"}`}>{f.total.roas === null ? "—" : `${f.total.roas.toFixed(2)}x`}</b><small className="muted tabnum">break-even {f.breakEven.roas.toFixed(2)}x</small></div>
        <div className="az-kpi"><span>ACOS (ad spend ÷ ad sales)</span><b className={`tabnum ${f.total.acos !== null && f.total.acos <= f.breakEven.acos ? "pos" : "neg"}`}>{pct(f.total.acos)}</b><small className="muted tabnum">break-even {pct(f.breakEven.acos)} = your margin</small></div>
        <div className="az-kpi"><span>TACOS (ad spend ÷ all sales)</span><b className="tabnum">{pct(f.total.tacos)}</b><small className="muted tabnum">with {m(econ.organicMonthly)} of sales without ads</small></div>
        <div className="az-kpi"><span>Profit after ads</span><b className={`tabnum ${f.total.profit >= 0 ? "pos" : "neg"}`}>{f.total.profit >= 0 ? "" : "−"}{m(Math.abs(f.total.profit))}</b><small className="muted tabnum">ad sales × {pct(econ.margin)} margin − {m(f.total.spend)} spend{f.total.held > 0 ? ` (${m(f.total.held)} held back)` : ""}</small></div>
        <div className="az-kpi"><span>Whole month profit</span><b className={`tabnum ${f.total.businessProfit >= 0 ? "pos" : "neg"}`}>{f.total.businessProfit >= 0 ? "" : "−"}{m(Math.abs(f.total.businessProfit))}</b><small className="muted tabnum">(ad sales + {m(econ.organicMonthly)} without ads) × {pct(econ.margin)} − ad spend</small></div>
      </div>

      <div className="mp-cov">
        <div className="mp-cov-head"><b>Your catalog</b><span className="tabnum">{int(f.catalog.productsCovered)} of {int(f.catalog.products)} products can be tested</span></div>
        <i className="mp-bar"><s style={{ width: `${cov * 100}%` }} /></i>
        <small className="muted tabnum">A product needs about {int(f.catalog.clicksToJudge)} clicks (≈ {m(f.catalog.costToJudge)}) before you can tell if it sells. {cov < 1 ? `Testing all ${int(f.catalog.products)} needs about ${m(f.catalog.budgetForAll)} a month.` : `About ${f.catalog.clicksPerProduct} clicks per product this month.`}</small>
      </div>

      <table className="t tabnum">
        <thead><tr><th>Platform</th><th className="num">Spend</th><th className="num">CPC</th><th className="num">Conv. rate</th><th className="num">Clicks</th><th className="num">Orders</th><th className="num">Ad sales</th><th className="num">ROAS</th><th className="num">ACOS</th><th className="num">Break-even CPC</th><th className="num">Profit</th><th style={{ textAlign: "left" }}>Verdict</th></tr></thead>
        <tbody>
          {f.lines.map((l) => (
            <tr key={l.channel}>
              <td>{CHANNEL_NAME[l.channel]} <span className="tag" title="Where the CPC and conversion rate come from">{l.source}</span></td>
              <td className="num">{int(l.spend)}{l.planned !== l.spend ? <small className="muted"> of {int(l.planned)}</small> : null}</td><td className="num">{l.cpc.toFixed(2)}</td><td className="num">{pct(l.cr)}</td><td className="num">{int(l.clicks)}</td><td className="num">{l.orders}</td><td className="num">{int(l.sales)}</td>
              <td className="num">{l.roas === null ? "—" : `${l.roas.toFixed(2)}x`}</td><td className="num">{pct(l.acos)}</td><td className="num">{l.breakEvenCpc.toFixed(2)}</td>
              <td className={`num ${l.profit >= 0 ? "pos" : "neg"}`}>{int(l.profit)}</td><td style={{ textAlign: "left" }}><span className={VERDICT[l.verdict].cls}>{VERDICT[l.verdict].label}</span></td>
            </tr>
          ))}
          <tr className="mp-total"><td>Total</td><td className="num">{int(f.total.spend)}</td><td /><td /><td className="num">{int(f.total.clicks)}</td><td className="num">{f.total.orders}</td><td className="num">{int(f.total.sales)}</td><td className="num">{f.total.roas === null ? "—" : `${f.total.roas.toFixed(2)}x`}</td><td className="num">{pct(f.total.acos)}</td><td /><td className={`num ${f.total.profit >= 0 ? "pos" : "neg"}`}>{int(f.total.profit)}</td><td /></tr>
        </tbody>
      </table>

      {f.goal && (
        <div className="note-bar tabnum">To sell <b>{m(f.goal.sales)}</b> a month through ads: about {f.goal.orders} orders, {int(f.goal.clicks)} clicks and <b>{m(f.goal.spend)}</b> of ad spend at these rates. {f.goal.affordable ? "That stays inside your margin." : "That costs more than the gross profit it brings."}</div>
      )}
      <ul className="mp-notes">{f.notes.map((n) => <li key={n}>{n}</li>)}</ul>
    </div>
  );
}
