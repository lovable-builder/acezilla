"use client";
import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";

/** What the server knows before you answer: the grey defaults, where they come from, and the click estimates. */
export interface WizardDefaults {
  products: number; price: number; margin: number; organic: number; budget: number; phase: "launch" | "scale";
  from: { products: string; price: string; margin: string; organic: string };
  /** Blended estimate over the platforms the budget funds, for the live numbers in the questions. */
  cpc: number; cr: number;
  channels: { key: string; name: string; cpc: number; cr: number; basis: string }[];
}

type Answers = Record<string, string>;
const AIMS = [
  { key: "profit", share: 0.7, title: "Profit on every order", text: "Ads may take at most 70% of what you keep per order. Safest; spends least." },
  { key: "breakeven", share: 1, title: "Break even while I learn", text: "Ads may take everything you keep per order. You earn nothing on ad sales but learn what sells." },
  { key: "growth", share: 1.25, title: "Win customers, accept a loss", text: "Ads may take up to 125% of what you keep. You lose on the first order and win it back on repeat orders." },
] as const;
const KEYS = ["n", "pr", "cost", "ship", "fee", "m", "aim", "org", "b", "p", "goal", "stock"];

const num = (v: string | undefined) => { if (v === undefined || v.trim() === "") return null; const n = Number(v.replace(",", ".")); return Number.isFinite(n) ? n : null; };

export function PlanWizard({ scope, label, currency, defaults, initial, startOpen }: { scope: string; label: string; currency: string; defaults: WizardDefaults; initial: Answers; startOpen: boolean }) {
  const router = useRouter();
  const [open, setOpen] = useState(startOpen);
  const [step, setStep] = useState(0);
  const [a, setA] = useState<Answers>(initial);
  const [busy, setBusy] = useState(false);
  const box = useRef<HTMLDivElement | null>(null);
  const set = (k: string, v: string) => setA((x) => ({ ...x, [k]: v }));
  const money = (n: number) => `${Math.round(n).toLocaleString("pl-PL")} ${currency}`;

  // Live numbers, from your answers or the defaults.
  const products = num(a.n) ?? defaults.products;
  const price = num(a.pr) ?? defaults.price;
  const cost = num(a.cost);
  const margin = cost !== null ? Math.max(0, (price - cost - (num(a.ship) ?? 0) - price * ((num(a.fee) ?? 0) / 100)) / price) : num(a.m) !== null ? num(a.m)! / 100 : defaults.margin;
  const keep = price * margin;
  const aim = AIMS.find((x) => x.key === a.aim) ?? AIMS[1];
  const budget = num(a.b) ?? defaults.budget;
  const clicks = budget / Math.max(defaults.cpc, 0.01);
  const judge = Math.ceil(2 / Math.max(defaults.cr, 0.001));
  const testAll = products * judge * defaults.cpc;
  const orders = clicks * defaults.cr;
  const acos = defaults.cpc / Math.max(defaults.cr * price, 0.01);

  const onEnter = () => { if (step < steps.length - 1) setStep(step + 1); else finish(); };
  // A plain function (not a component) so React keeps the same <input> between keystrokes.
  const F = ({ k, label: l, placeholder, step: st = "any" }: { k: string; label: string; placeholder: string | number; step?: string }) => (
    <Field key={k} label={l} value={a[k] ?? ""} placeholder={String(placeholder)} step={st} onChange={(v) => set(k, v)} onEnter={onEnter} />
  );

  const steps = [
    {
      key: "n", title: `How many products will you advertise in ${label}?`,
      why: "Every product needs its own clicks before you know if it sells (about two expected sales' worth). More products split the same budget thinner, so 1,000 products need far more money than 100 to test.",
      body: F({ k: "n", label: "Products", placeholder: defaults.products, step: "1" }),
      live: <>Testing one product takes about <b>{judge} clicks ≈ {money(judge * defaults.cpc)}</b>. All {products.toLocaleString("pl-PL")} would need about <b>{money(testAll)}</b> a month.</>,
      hint: defaults.from.products,
    },
    {
      key: "pr", title: "What does a typical order sell for, without VAT?",
      why: "The price sets how much one click is worth. A dearer product can afford dearer clicks, but buyers compare longer, so fewer clicks turn into orders.",
      body: F({ k: "pr", label: `Order value (${currency})`, placeholder: defaults.price }),
      live: <>At {money(price)} and the estimated {(defaults.cr * 100).toFixed(1)}% of clicks buying, one click brings about <b>{money(price * defaults.cr)}</b> of sales.</>,
      hint: defaults.from.price,
    },
    {
      key: "cost", title: "What does one order cost you?",
      why: "What you keep per order is the most a sale can cost in ads before you lose money. Everything else in the plan (break-even ROAS, the most to pay per click) comes from this number.",
      body: (
        <>
          <div className="wz-row3">
            {F({ k: "cost", label: "Product cost", placeholder: "buy price" })}
            {F({ k: "ship", label: "Shipping", placeholder: "0" })}
            {F({ k: "fee", label: "Fees %", placeholder: "~10" })}
          </div>
          {cost === null && <div className="wz-alt">{F({ k: "m", label: "…or just your margin %", placeholder: Math.round(defaults.margin * 100) })}</div>}
        </>
      ),
      live: <>You keep <b className={keep > 0 ? "pos" : "neg"}>{money(keep)}</b> per order ({Math.round(margin * 100)}% margin). Break-even ROAS: <b>{margin > 0 ? (1 / margin).toFixed(2) : "—"}x</b>.</>,
      hint: cost !== null ? "from your costs" : num(a.m) !== null ? "your margin" : defaults.from.margin,
    },
    {
      key: "aim", title: "What should the ads achieve?",
      why: "This decides which platforms get money. A platform whose expected ACOS (ad spend ÷ ad sales) is above your limit is not funded; its money is held back instead of spent at a loss.",
      body: (
        <div className="wz-choices">
          {AIMS.map((x) => (
            <button type="button" key={x.key} className={`wz-choice${aim.key === x.key ? " on" : ""}`} onClick={() => set("aim", x.key)}>
              <b>{x.title}</b><span>{x.text}</span><em>pay at most {money(keep * x.share)} per sale</em>
            </button>
          ))}
        </div>
      ),
      live: <>Target ACOS <b>{Math.round(margin * aim.share * 100)}%</b>. At today's estimates a typical platform here runs at about <b>{Math.round(acos * 100)}%</b>: {acos <= margin * aim.share ? "inside your limit." : "above your limit, so expect some platforms to be cut."}</>,
    },
    {
      key: "org", title: "How much do you sell today without ads?",
      why: "Ads are judged on all your sales too: TACOS is ad spend ÷ all sales. It also gives the whole-month profit, not just the profit of the ad sales.",
      body: F({ k: "org", label: `Sales per month (${currency})`, placeholder: defaults.organic }),
      live: <>Without ads that is about <b>{money((num(a.org) ?? defaults.organic) * margin)}</b> kept per month.</>,
      hint: defaults.from.organic,
    },
    {
      key: "b", title: "How much can you spend on ads per month?",
      why: "The budget is split across the platforms that fit this niche. Testing keeps 10% in reserve and moves it to the winner after two weeks; scaling spends it all on what already works.",
      body: (
        <>
          {F({ k: "b", label: `Ad budget / month (${currency})`, placeholder: defaults.budget })}
          <div className="wz-choices wz-choices-2">
            {([["launch", "Testing", "First months: keep a 10% reserve for the winner."], ["scale", "Scaling", "Proven ads: spend the whole budget."]] as const).map(([k, t, d]) => (
              <button type="button" key={k} className={`wz-choice${(a.p ?? defaults.phase) === k ? " on" : ""}`} onClick={() => set("p", k)}><b>{t}</b><span>{d}</span></button>
            ))}
          </div>
        </>
      ),
      live: <>About <b>{Math.round(clicks).toLocaleString("pl-PL")} clicks</b> and <b>{orders.toFixed(0)} orders</b> a month at the estimated rates, enough to test about <b>{Math.min(products, Math.floor(budget / Math.max(judge * defaults.cpc, 1)))}</b> of your {products.toLocaleString("pl-PL")} products.</>,
    },
    {
      key: "goal", optional: true, title: "Do you have a sales goal from ads?",
      why: "Optional. The plan then says what spend it would take to reach it, and whether that spend still leaves a profit.",
      body: F({ k: "goal", label: `Ad sales goal / month (${currency})`, placeholder: "optional" }),
      live: num(a.goal) ? <>That is about <b>{Math.round(num(a.goal)! / price)} orders</b>, roughly <b>{money((num(a.goal)! / price / Math.max(defaults.cr, 0.001)) * defaults.cpc)}</b> of ad spend at these rates.</> : <>Leave it empty to skip.</>,
    },
    {
      key: "stock", optional: true, title: "How many units can you ship per month?",
      why: "Optional. The forecast stops at this many orders and holds back the spend it would not need, so you never pay for sales you cannot deliver.",
      body: F({ k: "stock", label: "Units per month", placeholder: "no limit", step: "1" }),
      live: num(a.stock) ? <>{num(a.stock)! < orders ? <>Below the ~{orders.toFixed(0)} orders this budget could bring: spend will be capped.</> : <>Enough for the ~{orders.toFixed(0)} orders this budget brings.</>}</> : <>Leave it empty for no limit.</>,
    },
    {
      key: "review", title: "Check your answers",
      why: "Tap any answer to change it. Under the table you can type real click prices and conversion rates if you know them; they replace the estimates.",
      body: (
        <>
          <ul className="wz-review">
            {[
              [0, "Products", products.toLocaleString("pl-PL")], [1, "Order value", money(price)], [2, "You keep per order", `${money(keep)} (${Math.round(margin * 100)}%)`],
              [3, "Aim", aim.title], [4, "Sales without ads", money(num(a.org) ?? defaults.organic)], [5, "Ad budget", `${money(budget)} · ${(a.p ?? defaults.phase) === "scale" ? "scaling" : "testing"}`],
              [6, "Goal", num(a.goal) ? money(num(a.goal)!) : "none"], [7, "Stock", num(a.stock) ? `${num(a.stock)} units` : "no limit"],
            ].map(([i, k, v]) => <li key={k as string}><button type="button" onClick={() => setStep(i as number)}><span>{k}</span><b>{v}</b></button></li>)}
          </ul>
          {defaults.channels.length > 0 && (
            <details className="wz-adv">
              <summary>Click prices and conversion rates (optional)</summary>
              <table className="t tabnum">
                <thead><tr><th>Platform</th><th className="num">CPC ({currency})</th><th className="num">Conv. %</th><th style={{ textAlign: "left" }}>Estimate from</th></tr></thead>
                <tbody>{defaults.channels.map((c) => (
                  <tr key={c.key}><td>{c.name}</td>
                    <td className="num"><input inputMode="decimal" value={a[`cpc_${c.key}`] ?? ""} placeholder={c.cpc.toFixed(2)} onChange={(e) => set(`cpc_${c.key}`, e.target.value)} /></td>
                    <td className="num"><input inputMode="decimal" value={a[`cr_${c.key}`] ?? ""} placeholder={(c.cr * 100).toFixed(1)} onChange={(e) => set(`cr_${c.key}`, e.target.value)} /></td>
                    <td style={{ textAlign: "left" }} className="muted">{c.basis}</td></tr>
                ))}</tbody>
              </table>
            </details>
          )}
        </>
      ),
    },
  ];

  const last = steps.length - 1;
  const cur = steps[Math.min(step, last)]!;
  useEffect(() => { if (open) box.current?.querySelector<HTMLInputElement>("input")?.focus(); }, [step, open]);

  function finish(): void {
    setBusy(true);
    const q = new URLSearchParams({ s: scope });
    for (const [k, v] of Object.entries(a)) if (v !== undefined && String(v).trim() !== "" && (KEYS.includes(k) || k.startsWith("cpc_") || k.startsWith("cr_"))) q.set(k, String(v).replace(",", "."));
    if (!q.has("b")) q.set("b", String(defaults.budget));
    router.push(`/plan?${q.toString()}#results`);
    setOpen(false); setBusy(false);
  }

  if (!open) {
    return (
      <div className="wz-summary">
        <div className="wz-chips">
          <span>{products.toLocaleString("pl-PL")} products</span><span>{money(price)} per order</span><span>keep {money(keep)}</span>
          <span>{aim.title}</span><span>{money(budget)}/month</span>
        </div>
        <button type="button" className="btn btn-sm" onClick={() => { setStep(0); setOpen(true); }}>Change answers</button>
      </div>
    );
  }

  return (
    <div className="wz" role="group" aria-label="Media plan questions">
      <div className="wz-progress" aria-label={`Step ${step + 1} of ${steps.length}`}>
        {steps.map((s, i) => <button type="button" key={s.key} className={i === step ? "on" : i < step ? "done" : ""} onClick={() => setStep(i)} aria-label={`Step ${i + 1}`} />)}
      </div>
      <div className="wz-step muted tabnum">Step {step + 1} of {steps.length}{"optional" in cur && cur.optional ? " · optional" : ""}</div>
      <h2 className="wz-q">{cur.title}</h2>
      <div className="wz-body" ref={box}>{cur.body}</div>
      {"hint" in cur && cur.hint && !a[cur.key] && <small className="muted">Grey value: {cur.hint}. Leave it empty to use it.</small>}
      {"live" in cur && cur.live && <div className="wz-live tabnum">{cur.live}</div>}
      <div className="wz-why"><b>Why this matters</b><p>{cur.why}</p></div>
      <div className="wz-nav">
        <button type="button" className="btn btn-ghost" disabled={step === 0} onClick={() => setStep(step - 1)}>← Back</button>
        {step < last
          ? <button type="button" className="btn" onClick={() => setStep(step + 1)}>{"optional" in cur && cur.optional && !a[cur.key] ? "Skip" : "Next"} →</button>
          : <button type="button" className="btn" disabled={busy} onClick={finish}>{busy ? "Building…" : "Build my plan"}</button>}
      </div>
      {!startOpen && <button type="button" className="link wz-close" onClick={() => setOpen(false)}>Close without changes</button>}
    </div>
  );
}

/** One number box. Kept outside the wizard so it is not re-created on every keystroke (that would drop the cursor). */
function Field({ label, value, placeholder, step, onChange, onEnter }: { label: string; value: string; placeholder: string; step: string; onChange: (v: string) => void; onEnter: () => void }) {
  return (
    <label className="wz-field">{label}
      <input type="number" min={0} step={step} inputMode="decimal" value={value} placeholder={placeholder} className="tabnum"
        onChange={(e) => onChange(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); onEnter(); } }} />
    </label>
  );
}
