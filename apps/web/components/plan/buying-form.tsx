"use client";
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { analyzeMediaMarket } from "@/app/(app)/plan/actions";

/** What the server knows before you answer: the grey defaults, where they come from, and the click estimates. */
export interface FormDefaults {
  products: number; price: number; margin: number; organic: number; budget: number; phase: "launch" | "scale";
  from: { products: string; price: string; margin: string; organic: string };
  /** Fee % per place you sell, as used now (typed or typical). */
  fees: { allegro: number; website: number; tiktok: number };
  /** Every platform, best first. */
  allChannels: { key: string; name: string; score: number }[];
  /** Fair budget range from the current answers (null when no platform pays). */
  advice: { minimum: number; maxUseful: number; recommended: number } | null;
  /** Where a single margin applies: Allegro when you sell there, else your website. */
  marginBase: "allegro" | "website";
  /** Blended estimate over the funded platforms, for the live numbers. */
  cpc: number; cr: number;
  channels: { key: string; name: string; cpc: number; cr: number; basis: string }[];
  /** The budget the AI analysis chose (already kept inside the fair range), when an analysis exists and is on. */
  aiBudget: number | null;
}

type Answers = Record<string, string>;
const AIMS = [
  { key: "profit", share: 0.7, title: "Profit on every order", text: "Ads take at most 70% of what you keep. Safest." },
  { key: "breakeven", share: 1, title: "Break even while I learn", text: "Ads may take all you keep per order, to learn what sells." },
  { key: "growth", share: 1.25, title: "Win customers", text: "Up to 125% of what you keep; repeat orders pay it back." },
] as const;
const KEYS = ["n", "pr", "cost", "ship", "fee", "fee_a", "fee_w", "fee_t", "m", "ch", "aim", "org", "b", "p", "goal", "stock", "ai"];
const num = (v: string | undefined) => { if (v === undefined || v.trim() === "") return null; const n = Number(v.replace(",", ".")); return Number.isFinite(n) ? n : null; };

/** The media-buying questions on one page. Every answer is optional: empty fields use the grey value. */
export function BuyingForm({ scope, label, currency, defaults, initial, hasAnalysis }: { scope: string; label: string; currency: string; defaults: FormDefaults; initial: Answers; hasAnalysis: boolean }) {
  const router = useRouter();
  const [a, setA] = useState<Answers>(initial);
  const [pending, start] = useTransition();
  const [msg, setMsg] = useState<string | null>(null);
  const set = (k: string, v: string) => setA((x) => ({ ...x, [k]: v }));
  const money = (n: number) => `${Math.round(n).toLocaleString("pl-PL")} ${currency}`;

  // Live numbers, from your answers or the defaults.
  const products = num(a.n) ?? defaults.products;
  const price = num(a.pr) ?? defaults.price;
  const cost = num(a.cost);
  const fee = { allegro: num(a.fee_a ?? a.fee) ?? defaults.fees.allegro, website: num(a.fee_w) ?? defaults.fees.website, tiktok: num(a.fee_t) ?? defaults.fees.tiktok };
  const single = num(a.m) !== null ? num(a.m)! / 100 : defaults.margin;
  const marginAt = (d: keyof typeof fee) => Math.max(0, cost !== null ? (price - cost - (num(a.ship) ?? 0) - price * (fee[d] / 100)) / price : single + (fee[defaults.marginBase] - fee[d]) / 100);
  const margin = marginAt("website");
  const keep = price * margin, keepA = price * marginAt("allegro"), keepT = price * marginAt("tiktok");
  const aim = AIMS.find((x) => x.key === a.aim) ?? AIMS[1];
  const aiOn = hasAnalysis && a.ai !== "0";
  const budget = num(a.b) ?? (aiOn && defaults.aiBudget ? defaults.aiBudget : defaults.budget);
  const pickedRaw = (a.ch ?? "").split(/[,.\s]+/).filter((k) => defaults.allChannels.some((c) => c.key === k));
  const chosen = pickedRaw.length ? defaults.allChannels.map((c) => c.key).filter((k) => pickedRaw.includes(k)) : defaults.allChannels.map((c) => c.key);
  const judge = Math.ceil(2 / Math.max(defaults.cr, 0.001));
  const each = judge * defaults.cpc;
  const perMonth = Math.max(1, Math.floor(budget / Math.max(each, 1)));
  const clicks = budget / Math.max(defaults.cpc, 0.01);
  const acos = defaults.cpc / Math.max(defaults.cr * price, 0.01);

  const query = (over: Answers = {}) => {
    const q = new URLSearchParams({ s: scope });
    for (const [k, v] of Object.entries({ ...a, ...over })) if (v !== undefined && String(v).trim() !== "" && (KEYS.includes(k) || k.startsWith("cpc_") || k.startsWith("cr_"))) q.set(k, k === "ch" ? String(v) : String(v).replace(",", "."));
    // No typed budget: with an AI analysis the AI's budget is used; without one, the current default.
    if (!q.has("b") && !aiOn) q.set("b", String(defaults.budget));
    return q;
  };
  const apply = () => start(() => { router.push(`/plan?${query().toString()}#results`); });
  const analyse = () => start(async () => {
    setMsg(null);
    const q = query({ ai: "" });
    const r = await analyzeMediaMarket(scope, a.p ?? defaults.phase, Object.fromEntries([...q.entries()].filter(([k]) => k !== "s" && k !== "b")));
    if (!r.ok) { setMsg(r.message); return; }
    // The analysis decides the budget unless you typed one.
    if (!num(a.b)) q.delete("b");
    q.delete("ai");
    router.push(`/plan?${q.toString()}#ai`);
    router.refresh();
  });

  const F = (k: string, l: string, placeholder: string | number, st = "any") => (
    <label className="wz-field" key={k}>{l}
      <input type="number" min={0} step={st} inputMode="decimal" value={a[k] ?? ""} placeholder={String(placeholder)} className="tabnum"
        onChange={(e) => set(k, e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); apply(); } }} />
    </label>
  );

  return (
    <form className="mb-form" onSubmit={(e) => { e.preventDefault(); apply(); }} aria-label={`Media buying for ${label}`}>
      <div className="mb-sec">
        <h4>Products and price</h4>
        <div className="mb-row">{F("n", "Products to advertise", defaults.products, "1")}{F("pr", `Order value, no VAT (${currency})`, defaults.price)}</div>
        <div className="wz-live tabnum">
          {perMonth >= products
            ? <>Testing one product takes about <b>{judge} clicks ≈ {money(each)}</b>. {money(budget)} covers all {products.toLocaleString("pl-PL")} in month one.</>
            : <>One product needs about <b>{judge} clicks ≈ {money(each)}</b> to judge (about 2 sales). {money(budget)} tests about <b>{perMonth} products a month</b>: start with your best sellers, swap out the losers, and all {products.toLocaleString("pl-PL")} are tested in about <b>{Math.ceil(products / perMonth)} months</b>.</>}
        </div>
        <small className="muted">Grey values: products {defaults.from.products}; price {defaults.from.price}.</small>
      </div>

      <div className="mb-sec">
        <h4>Costs and fees per place you sell</h4>
        <div className="mb-row">{F("cost", "Product cost", "buy price")}{F("ship", "Shipping", 0)}</div>
        <div className="wz-row3">{F("fee_a", "Allegro fee %", defaults.fees.allegro)}{F("fee_w", "Website fee %", defaults.fees.website)}{F("fee_t", "TikTok fee %", defaults.fees.tiktok)}</div>
        {cost === null && F("m", defaults.marginBase === "allegro" ? "…or just your Allegro margin %" : "…or just your website margin %", Math.round(defaults.margin * 100))}
        <div className="wz-live tabnum">You keep <b className={keep > 0 ? "pos" : "neg"}>{money(keep)}</b> on your website, <b className={keepA > 0 ? "pos" : "neg"}>{money(keepA)}</b> on Allegro, <b className={keepT > 0 ? "pos" : "neg"}>{money(keepT)}</b> on TikTok per order.</div>
      </div>

      <div className="mb-sec mb-wide">
        <h4>What should the ads achieve?</h4>
        <div className="wz-choices">
          {AIMS.map((x) => (
            <button type="button" key={x.key} className={`wz-choice${aim.key === x.key ? " on" : ""}`} onClick={() => set("aim", x.key)}>
              <b>{x.title}</b><span>{x.text}</span><em>max {money(keep * x.share)} per sale on your website · {money(keepA * x.share)} on Allegro</em>
            </button>
          ))}
        </div>
        <div className="wz-live tabnum">Target ACOS <b>{Math.round(margin * aim.share * 100)}%</b> on your website. A typical platform here runs at about <b>{Math.round(acos * 100)}%</b>: {acos <= margin * aim.share ? "inside your limit." : "above it, so some platforms will be cut or only tested."}</div>
      </div>

      <div className="mb-sec mb-wide">
        <h4>Where you want to advertise</h4>
        <div className="wz-pick">
          {defaults.allChannels.map((c) => {
            const on = chosen.includes(c.key);
            return (
              <label key={c.key} className={`wz-tick${on ? " on" : ""}`}>
                <input type="checkbox" checked={on} onChange={() => {
                  if (on && chosen.length === 1) return;
                  const next = on ? chosen.filter((x) => x !== c.key) : [...chosen, c.key];
                  set("ch", next.length === defaults.allChannels.length ? "" : defaults.allChannels.map((x) => x.key).filter((k) => next.includes(k)).join(","));
                }} />
                <b>{c.name}</b><span className="muted tabnum">score {c.score}</span>
              </label>
            );
          })}
        </div>
        <small className="muted">The AI analysis may skip a ticked platform when the market gives no reason to spend there; tick only what you can run. If you untick everything but one, that one stays.</small>
      </div>

      <div className="mb-sec">
        <h4>Budget and stage</h4>
        <div className="mb-row">{F("b", `Ad budget / month (${currency})`, aiOn && defaults.aiBudget ? `AI: ${defaults.aiBudget}` : defaults.budget)}</div>
        {aiOn && defaults.aiBudget && !num(a.b) && <small className="muted">Empty = the AI analysis decides ({money(defaults.aiBudget)}). Type a number to override it.</small>}
        {defaults.advice && (
          <div className="wz-advice tabnum">
            Fair for this niche: <b>{defaults.advice.maxUseful - defaults.advice.minimum < 100 ? `about ${money(defaults.advice.maxUseful)}` : `${money(defaults.advice.minimum)} – ${money(defaults.advice.maxUseful)}`}</b>. {budget < defaults.advice.minimum ? "Yours is too low for the paying platforms to learn." : budget > defaults.advice.maxUseful ? "Above it, the extra stays unspent." : "Yours is inside."}
          </div>
        )}
        <div className="wz-choices wz-choices-2">
          {([["launch", "Testing", "Keep a 10% reserve for the winner."], ["scale", "Scaling", "Proven ads: spend it all."]] as const).map(([k, t, d]) => (
            <button type="button" key={k} className={`wz-choice${(a.p ?? defaults.phase) === k ? " on" : ""}`} onClick={() => set("p", k)}><b>{t}</b><span>{d}</span></button>
          ))}
        </div>
        <div className="wz-live tabnum">About <b>{Math.round(clicks).toLocaleString("pl-PL")} clicks</b> and <b>{Math.round(clicks * defaults.cr)} orders</b> a month at the estimated rates.</div>
      </div>

      <div className="mb-sec">
        <h4>Optional</h4>
        <div className="mb-row">{F("org", `Sales without ads / month (${currency})`, defaults.organic)}{F("goal", `Ad sales goal / month (${currency})`, "none")}</div>
        <div className="mb-row">{F("stock", "Units you can ship / month", "no limit", "1")}</div>
        {defaults.channels.length > 0 && (
          <details className="wz-adv">
            <summary>Your real click prices and conversion rates</summary>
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
      </div>

      <div className="mb-actions mb-wide">
        <button type="button" className="btn" disabled={pending} onClick={analyse}>{pending ? "Working…" : hasAnalysis ? "Re-analyse the market with AI" : "Analyse the market with AI"}</button>
        <button type="submit" className="btn btn-ghost" disabled={pending}>Update the plan</button>
        {hasAnalysis && <label className="mb-aitoggle"><input type="checkbox" checked={aiOn} onChange={(e) => set("ai", e.target.checked ? "" : "0")} /> Use the AI analysis</label>}
        {msg && <span className="muted" role="status">{msg}</span>}
        <small className="muted">The AI reads the search trend, what sells on Allegro and other shops, and competitors&apos; ads, with your numbers above, then sets the budget and the platforms. A platform still gets money only if a sale costs less than you keep there. Nothing is sent to any ad account.</small>
      </div>
    </form>
  );
}
