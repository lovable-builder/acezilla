import { CHANNEL_NAME, type BudgetPlan, type ChannelScore, type MediaPlan } from "@acezilla/models";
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
