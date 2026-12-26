import { CHANNEL_NAME, type MonteCarlo, type Spread } from "@acezilla/models";
import { int } from "@/lib/format";

const signed = (n: number, cur: string) => `${n < 0 ? "−" : ""}${int(Math.abs(n))} ${cur}`;
const xx = (n: number) => `${n.toFixed(2)}x`;
const pc = (n: number) => `${Math.round(n * 100)}%`;

function Row({ label, s, fmt, hint }: { label: string; s: Spread; fmt: (n: number) => string; hint?: string }) {
  return (
    <tr>
      <th scope="row">{label}{hint ? <small className="muted"> {hint}</small> : null}</th>
      <td className="num tabnum">{fmt(s.p10)}</td>
      <td className="num tabnum"><b>{fmt(s.p50)}</b></td>
      <td className="num tabnum">{fmt(s.p90)}</td>
    </tr>
  );
}

/** Profit of every simulated month as a histogram: red below zero, green above. */
function ProfitChart({ mc, currency }: { mc: MonteCarlo; currency: string }) {
  const W = 560, H = 120, max = Math.max(1, ...mc.histogram.map((b) => b.count));
  const lo = mc.histogram[0]?.from ?? 0, hi = mc.histogram[mc.histogram.length - 1]?.to ?? 1;
  const xOf = (v: number) => ((v - lo) / Math.max(1, hi - lo)) * W;
  const bw = W / Math.max(1, mc.histogram.length);
  return (
    <figure className="mc-chart">
      <svg viewBox={`0 0 ${W} ${H + 18}`} role="img" aria-label={`Profit across ${mc.runs} simulated months`}>
        {mc.histogram.map((b, i) => {
          const h = (b.count / max) * H;
          return <rect key={i} x={i * bw + 1} y={H - h} width={Math.max(1, bw - 2)} height={h} rx={2} fill={(b.from + b.to) / 2 < 0 ? "var(--neg)" : "var(--pos)"} opacity={0.85}><title>{`${signed(b.from, currency)} to ${signed(b.to, currency)}: ${b.count} months`}</title></rect>;
        })}
        {lo < 0 && hi > 0 && <line x1={xOf(0)} x2={xOf(0)} y1={0} y2={H} stroke="var(--ink2)" strokeDasharray="3 3" />}
        <text x={0} y={H + 14} fontSize={11} fill="var(--ink3)">{signed(lo, currency)}</text>
        {lo < 0 && hi > 0 && <text x={xOf(0)} y={H + 14} fontSize={11} fill="var(--ink2)" textAnchor="middle">0</text>}
        <text x={W} y={H + 14} fontSize={11} fill="var(--ink3)" textAnchor="end">{signed(hi, currency)}</text>
      </svg>
      <figcaption className="muted">Profit after ads in each simulated month</figcaption>
    </figure>
  );
}

export function MonteCarloView({ mc, currency, targetRoas }: { mc: MonteCarlo; currency: string; targetRoas: number }) {
  if (!mc.spend) return <p className="muted" style={{ margin: 0 }}>No platform is funded at this budget, so there is nothing to simulate.</p>;
  const m = (n: number) => signed(n, currency);
  const good = mc.pProfit >= 0.7, bad = mc.pProfit < 0.4;
  return (
    <div className="mc">
      <p className="mc-head">
        In <b className={`tabnum ${good ? "pos" : bad ? "neg" : ""}`}>{pc(mc.pProfit)}</b> of {int(mc.runs)} simulated months the ads made a profit, and in <b className="tabnum">{pc(mc.pTarget)}</b> they reached your target ROAS of <span className="tabnum">{xx(targetRoas)}</span>.
        {" "}The worst month in 20 ends at <b className={`tabnum ${mc.p5Profit < 0 ? "neg" : "pos"}`}>{m(mc.p5Profit)}</b>.
      </p>
      <div className="mc-grid">
        <div className="mc-scroll">
          <table className="t tabnum mc-table">
            <thead><tr><th /><th className="num">Bad month<br /><small className="muted">1 in 10 is worse</small></th><th className="num">Typical</th><th className="num">Good month<br /><small className="muted">1 in 10 is better</small></th></tr></thead>
            <tbody>
              <Row label="Ad sales" s={mc.sales} fmt={m} />
              <Row label="Orders" s={mc.orders} fmt={(n) => int(n)} />
              <Row label="Profit after ads" s={mc.profit} fmt={m} />
              <Row label="ROAS, modeled" s={mc.roas} fmt={xx} hint="(sales the ads caused)" />
              <Row label="ROAS, platform" s={mc.platformRoas} fmt={xx} hint="(what dashboards report)" />
            </tbody>
          </table>
        </div>
        <ProfitChart mc={mc} currency={currency} />
      </div>
      {mc.lines.length > 1 && (
        <div className="mc-scroll">
          <table className="t tabnum mc-table">
            <thead><tr><th>Platform</th><th className="num">Spend</th><th className="num">Chance of profit</th><th className="num">ROAS, modeled</th><th className="num">ROAS, platform</th></tr></thead>
            <tbody>
              {mc.lines.map((l) => (
                <tr key={l.channel}>
                  <th scope="row">{CHANNEL_NAME[l.channel]}</th>
                  <td className="num tabnum">{m(l.spend)}</td>
                  <td className={`num tabnum ${l.pProfit >= 0.7 ? "pos" : l.pProfit < 0.4 ? "neg" : ""}`}>{pc(l.pProfit)}</td>
                  <td className="num tabnum">{xx(l.roas.p10)}–{xx(l.roas.p90)}</td>
                  <td className="num tabnum">{xx(l.platformRoas.p10)}–{xx(l.platformRoas.p90)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {mc.drivers.length > 0 && (
        <p className="muted mc-drivers">
          What decides the result most: {mc.drivers.map((d, i) => <span key={`${d.channel}-${d.what}`}>{i ? ", " : ""}<b>{CHANNEL_NAME[d.channel]} {d.what === "cr" ? "conversion rate" : "click price"}</b> <span className="tabnum">({pc(d.share)})</span></span>)}.
          {" "}Typing your real numbers for these (step 3 above) narrows the range the most.
        </p>
      )}
      <p className="muted mc-note">How it works: the same month is run {int(mc.runs)} times. Each run draws the click price and conversion rate of every platform around the plan&apos;s numbers (a narrow spread for numbers from your own ads, a wide one for typical starting numbers), moves all platforms together for season and competition, adds the chance in counting orders, and varies the order value. The budget split stays as planned.</p>
    </div>
  );
}
