import Link from "next/link";
import { NEXT_STEP_LABEL, OPP_SOURCES, OPP_SOURCE_LABEL, type NextStep, type OppSource } from "@acezilla/models";
import { ViewSwitch } from "@/components/app/view-switch";
import { PendingSubmit } from "@/components/app/pending-submit";
import { cachedOpportunities } from "@/lib/cached";
import { latestBrief, type OppView, type SourcingRow, type SupplierRow } from "@/lib/opportunities";
import { FindOn1688, WaitFor1688 } from "@/components/trends/find-1688";
import { ScrollTo } from "@/components/app/scroll-to";
import { createAdminClient } from "@/lib/supabase/admin";
import { getWorkspaceContext } from "@/lib/workspace";
import { ago, int } from "@/lib/format";
import { matchNow, refreshBrief, saveSourcing, setFeedback } from "./actions";

export const maxDuration = 120;
export const metadata = { title: "Opportunities · acezilla" };
export const dynamic = "force-dynamic";

type View = "all" | "new" | "tried" | "learned";
type Item = OppView["list"][number];
const anchor = (key: string) => `op-${key.replace(/[^a-z0-9]+/gi, "-")}`;
const STATUS_LABEL = { tried: "Tried", sold: "Sold well", flop: "Didn't sell", skip: "Skipped" } as const;
const STATUS_CLASS = { tried: "rd-season", sold: "rd-rise", flop: "rd-spike", skip: "rd-quiet" } as const;
const pctText = (v: number) => `${Math.round(v * 100)}%`;
/** Where each next step happens in acezilla. */
const stepHref = (step: NextStep, it: Item | undefined) => {
  const q = encodeURIComponent(it?.phrases[0] ?? it?.name ?? "");
  return step === "research" ? `/trends/explore?q=${q}` : step === "copy" ? "/copy/listing" : step === "prepare_ads" ? "/plan" : `/trends/opportunities?all=1#${anchor(it?.key ?? "")}`;
};

function Feedback({ it, v }: { it: Item; v: View }) {
  const opts: [string, string][] = it.status ? [["sold", "Sold well"], ["flop", "Didn't sell"], ["clear", "Clear"]] : [["tried", "Tried it"], ["skip", "Skip"]];
  return (
    <div className="rd-actions">
      {opts.map(([status, label]) => (
        <form key={status} action={setFeedback}>
          <input type="hidden" name="key" value={it.key} /><input type="hidden" name="name" value={it.name} /><input type="hidden" name="v" value={v} />
          <input type="hidden" name="status" value={status} /><input type="hidden" name="score" value={it.score} />
          <input type="hidden" name="signals" value={it.signals.map((s) => s.source).join(",")} />
          <button className={`btn btn-sm ${status === "sold" || status === "tried" ? "" : "btn-ghost"}`} type="submit">{label}</button>
        </form>
      ))}
    </div>
  );
}

const money = (n: number) => n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/** Your own sourcing for one product (typed in by hand, e.g. from 1688 and your forwarder's invoice) and its landed cost. */
function Sourcing({ it, v, currency, src }: { it: Item; v: View; currency: string; src: SourcingRow | undefined }) {
  const l = src?.landed;
  const num = (name: string, label: string, value: number | null | undefined, hint: string, step = "0.01") => (
    <label title={hint}>{label}<input className="field tabnum" name={name} type="number" min="0" step={step} defaultValue={value ?? ""} /></label>
  );
  return (
    <details className="ab-edit" open={!!src && !l}>
      <summary>{src ? `Your sourcing: ${l ? `${money(l.cost)} ${currency} a piece` : "exchange rate missing"}` : "Add your sourcing (1688 price, freight, duty)"}</summary>
      {l && (
        <p className="muted op-parts tabnum">
          Goods {money(l.goods)}{src!.currency !== currency ? ` (${src!.price} ${src!.currency} × ${l.fx.toFixed(4)})` : ""} + agent {money(l.agent)} + freight {money(l.shipping)} + duty {money(l.duty)} + other {money(l.other)} = <b>{money(l.landed)}</b> landed, + delivery {money(l.delivery)} = <b>{money(l.cost)} {currency}</b> a piece. Import VAT is left out (you get it back).
        </p>
      )}
      <form action={saveSourcing} className="op-src">
        <input type="hidden" name="key" value={it.key} /><input type="hidden" name="name" value={it.name} /><input type="hidden" name="v" value={v} />
        <label className="op-src-wide">Supplier link<input className="field" name="url" type="url" placeholder="https://detail.1688.com/…" defaultValue={src?.url ?? ""} /></label>
        <label>Price a piece<input className="field tabnum" name="price" type="number" min="0.01" step="0.01" required defaultValue={src?.price ?? ""} /></label>
        <label>Currency<select className="field" name="currency" defaultValue={src?.currency ?? "CNY"}>{["CNY", "USD", "EUR", "PLN"].map((c) => <option key={c}>{c}</option>)}</select></label>
        {num("qty", "Pieces in the order", src?.qty ?? 100, "How many pieces you order at once; freight and other order costs are split over them.", "1")}
        {num("agent_pct", "Agent fee %", src?.agentPct, "Your buying agent's fee, as % of the goods.")}
        {num("shipping", `Freight, whole order (${currency})`, src?.shipping, "What the forwarder charges to bring the whole order to you.")}
        {num("duty_pct", "Customs duty %", src?.dutyPct, "Duty rate for this product type, on goods + freight.")}
        {num("other", `Other, whole order (${currency})`, src?.other, "Clearance, certificates, labels and other one-off costs of the order.")}
        {num("delivery", `Packing + delivery a piece (${currency})`, src?.delivery, "What you pay to pack and send one piece to the customer.")}
        {num("sell", `Your selling price (${currency})`, src?.sell, "Optional. Empty = the market price of matching offers at home.")}
        <div className="op-src-wide rd-actions"><PendingSubmit className="btn btn-sm" label="Save" pending="Saving…" hint="" /></div>
      </form>
      {src && (
        <form action={saveSourcing}>
          <input type="hidden" name="key" value={it.key} /><input type="hidden" name="v" value={v} /><input type="hidden" name="remove" value="1" />
          <button className="btn btn-sm btn-ghost" type="submit">Remove sourcing</button>
        </form>
      )}
    </details>
  );
}

/** 1688 suppliers for one product: the search your Chrome scanner ran and the offers the AI judged to be the same product. */
function Suppliers({ it, v, currency, src, sup, fx }: { it: Item; v: View; currency: string; src: SourcingRow | undefined; sup: SupplierRow | undefined; fx: number | undefined }) {
  const examples = [...it.phrases, ...(it.market?.examples.map((e) => e.name) ?? [])].slice(0, 5);
  const find = (label?: string) => <FindOn1688 itemKey={it.key} name={it.name} examples={examples} label={label} ghost={!!label} />;
  if (!sup) return <div className="op-1688">{find()} <small className="muted">Reads 1688 in your own Chrome (logged in) and keeps only the same product.</small></div>;
  if (sup.status === "searching") return (
    <div className="op-1688"><WaitFor1688 />
      <small className="muted">Searching 1688 for “{sup.query}”{sup.en ? ` (${sup.en})` : ""} {ago(sup.requested_at)}: keep Chrome open and logged in to 1688. If 1688 shows a check, your scanner asks you to solve it.</small> {find("Search again")}
    </div>
  );
  if (sup.status === "failed") return <div className="op-1688"><small className="neg">1688 search failed: {sup.error ?? "no reason given"}</small> {find("Try again")}</div>;
  if (!sup.offers?.length) return <div className="op-1688"><small className="muted">No 1688 offer for “{sup.query}” was the same product.</small> {find("Search again")}</div>;
  return (
    <details className="ab-edit op-1688" open={!src}>
      <summary>1688 suppliers: {sup.offers.length} matching offer{sup.offers.length === 1 ? "" : "s"} for “{sup.query}”</summary>
      <ul className="op-sup">
        {sup.offers.map((o) => {
          const qty = Math.max(src?.qty ?? 100, o.moq ?? 1);
          const url = o.url ?? `https://detail.1688.com/offer/${o.id}.html`;
          return (
            <li key={o.id}>
              {o.image ? <img src={o.image} alt="" loading="lazy" referrerPolicy="no-referrer" /> : <span />}
              <div>
                <a className="link" href={url} target="_blank" rel="noreferrer">{o.name.slice(0, 70)} ↗</a>
                <small className="muted tabnum">{o.price !== null ? <b>¥{money(o.price)}</b> : "no price"}{o.price !== null && fx && currency !== "CNY" ? ` ≈ ${money(o.price * fx)} ${currency}` : ""}{o.moq ? ` · min. ${int(o.moq)} pcs` : ""}{o.sold ? ` · ${int(o.sold)} sold` : ""}{o.shop ? ` · ${o.shop.slice(0, 40)}` : ""}</small>
              </div>
              {o.price !== null && (
                <form action={saveSourcing}>
                  <input type="hidden" name="key" value={it.key} /><input type="hidden" name="name" value={it.name} /><input type="hidden" name="v" value={v} />
                  <input type="hidden" name="price" value={o.price} /><input type="hidden" name="currency" value="CNY" /><input type="hidden" name="url" value={url} /><input type="hidden" name="qty" value={qty} />
                  {([["agent_pct", src?.agentPct], ["shipping", src?.shipping], ["duty_pct", src?.dutyPct], ["other", src?.other], ["delivery", src?.delivery], ["sell", src?.sell]] as const).map(([k, val]) => val != null && <input key={k} type="hidden" name={k} value={val} />)}
                  <span title="Use this price and link in your sourcing (your freight, duty and fees are kept)"><PendingSubmit className="btn btn-sm btn-ghost" label="Use this" pending="Saving…" hint="" /></span>
                </form>
              )}
            </li>
          );
        })}
      </ul>
      <small className="muted">Prices are 1688 list prices for one piece before agent fee and freight. {find("Search again")}</small>
    </details>
  );
}

function Row({ it, v, currency, src, sup, fx, go }: { it: Item; v: View; currency: string; src: SourcingRow | undefined; sup: SupplierRow | undefined; fx: number | undefined; go?: string }) {
  const sellName = currency === "EUR" ? "Amazon" : "Allegro";
  return (
    <article className="rd-row op-row" id={anchor(it.key)}>
      {go === anchor(it.key) && <ScrollTo id={go} />}
      <div className="rd-main">
        <div className="rd-title"><span className="rd-term">{it.name}</span>{it.phrases.length > 1 && <span className="muted"> · also “{it.phrases.filter((p) => p.toLowerCase() !== it.name.toLowerCase()).slice(0, 2).join("”, “")}”</span>}</div>
        <div className="rd-tags">
          {it.status && <span className={`rd-level ${STATUS_CLASS[it.status]}`}>{STATUS_LABEL[it.status]}</span>}
          {it.places.slice(0, 6).map((p) => <span key={p} className="tag">{p}</span>)}
          {it.fit && <span className="tag rd-fit">Fits your niches</span>}
        </div>
        <ul className="op-sigs">
          {it.signals.map((s) => (
            <li key={s.source}><b>{OPP_SOURCE_LABEL[s.source]}</b> <span>{s.detail}</span>{s.href && <> <Link className="link" href={s.href}>Open →</Link></>}</li>
          ))}
        </ul>
        <details className="ab-edit">
          <summary>Why this score</summary>
          <p className="muted op-parts">{it.parts.map((p, i) => <span key={i}>{i ? " · " : ""}{p.label} <b className={`tabnum ${p.points < 0 ? "neg" : ""}`}>{p.points >= 0 ? "+" : "−"}{Math.abs(p.points)}</b></span>)}</p>
        </details>
        <Suppliers it={it} v={v} currency={currency} src={src} sup={sup} fx={fx} />
        <Sourcing it={it} v={v} currency={currency} src={src} />
      </div>
      <div className="rd-chart op-room">
        {it.margin ? <>
          <b className={`tabnum ${it.margin.pct >= 0.25 ? "pos" : it.margin.pct < 0.1 ? "neg" : ""}`}>{pctText(it.margin.pct)} margin</b>
          <small className="muted tabnum">profit {money(it.margin.profit)} {currency} a piece</small>
          <small className="muted tabnum">your cost {money(it.margin.buy)} · sell {money(it.margin.sell)} {currency}{it.margin.sellFrom === "yours" ? " (your price)" : ""}</small>
          <small className="muted">after VAT and ~11% {sellName} fee</small>
        </> : it.market ? <>
          <b className="tabnum">sells for ~{int(it.market.sell)} {currency}</b>
          <small className="muted">add your sourcing to see the margin</small>
        </> : <small className="muted">No matching {sellName} price yet: research it first</small>}
        {it.market && (
          <details className="ab-edit">
            <summary>Which {sellName} offers</summary>
            <small className="muted tabnum">Median of {it.market.sellN} offers the AI matched as “{it.market.product}” in the “{it.market.keyword}” research.</small>
            {it.market.examples.map((e, i) => (
              <small key={i} className="muted tabnum">{e.url ? <a className="link" href={e.url} target="_blank" rel="noreferrer">{e.name.slice(0, 50)}</a> : e.name.slice(0, 50)} · {int(e.price)} {currency}</small>
            ))}
          </details>
        )}
        {it.offers !== null && <small className="muted tabnum">{int(it.offers)} offers at home</small>}
        {it.ads !== null && <small className="muted tabnum">{int(it.ads)} ads found</small>}
      </div>
      <div className="rd-num">
        <b className="tabnum op-score">{it.score}</b>
        <small className="muted">score · {it.signals.length} source{it.signals.length === 1 ? "" : "s"}</small>
        <Link className="btn btn-sm btn-ghost" href={`/trends/explore?q=${encodeURIComponent(it.phrases[0] ?? it.name)}`}>Research</Link>
        <Feedback it={it} v={v} />
      </div>
    </article>
  );
}

export default async function Opportunities({ searchParams }: { searchParams: Promise<{ v?: string; q?: string; src?: string; min?: string; sort?: string; note?: string; error?: string; go?: string; all?: string }> }) {
  const t0 = Date.now();
  const sp = await searchParams;
  const { current } = await getWorkspaceContext();
  if (!current) return null;
  const t1 = Date.now();
  const [o, brief] = await Promise.all([cachedOpportunities(current.id), latestBrief(createAdminClient(), current.id)]);
  // Timing of every open, so a slow page shows in the Vercel logs with where the time went.
  const t2 = Date.now();
  console.log(`[perf] opportunities workspace ${t1 - t0} ms, data ${t2 - t1} ms`);
  // Opening the page never starts AI work: matching names, prices and the brief run only when you press their buttons
  // (AI writes used to mark the data as changed, so the next visit had to rebuild everything).

  const view: View = (["all", "new", "tried", "learned"] as const).includes(sp.v as View) ? (sp.v as View) : "all";
  const q = (sp.q ?? "").trim().toLowerCase().slice(0, 80);
  const src = (OPP_SOURCES as string[]).includes(sp.src ?? "") ? (sp.src as OppSource) : null;
  const min = [2, 3].includes(Number(sp.min)) ? Number(sp.min) : 1;
  const sort = sp.sort === "margin" || sp.sort === "sources" ? sp.sort : "score";
  let rows = o.list.filter((it) => view === "new" ? !it.status : view === "tried" ? !!it.status : true)
    .filter((it) => (!q || [it.name, ...it.phrases].some((t) => t.toLowerCase().includes(q))) && (!src || it.signals.some((s) => s.source === src)) && it.signals.length >= min);
  if (sort === "margin") rows = [...rows].sort((a, b) => (b.margin?.pct ?? -9) - (a.margin?.pct ?? -9));
  if (sort === "sources") rows = [...rows].sort((a, b) => b.signals.length - a.signals.length || b.score - a.score);
  // The top 20 first; the rest only when asked (long pages are slow to draw).
  // A card you just saved (go=) may be below the top 20: then show them all so it can scroll to it.
  const all = sp.all === "1" || (!!sp.go && rows.findIndex((it) => anchor(it.key) === sp.go) >= 20);
  const shown = rows.slice(0, all ? 200 : 20);
  const filtering = !!(q || src || min > 1 || sort !== "score");
  const multi = o.list.filter((it) => it.signals.length >= 2).length;
  const byKey = new Map(o.list.map((it) => [it.key, it]));
  const href = (v: View) => `/trends/opportunities?${new URLSearchParams({ v })}`;

  return (
    <>
      <header className="az-pagehead">
        <div>
          <div className="eyebrow">Intelligence</div>
          <h1 className="page">Opportunities</h1>
          <p className="sub">Every signal acezilla collects, joined per product: rising abroad, rising on Google at home, your market research, what sells in your scans and the best-seller lists. The same product from different shops and languages is one card. Mark what you tried and what sold: the ranking learns from it.</p>
        </div>
        <form action={refreshBrief}><PendingSubmit label="Write this week's brief" pending="Writing…" className="btn" hint="up to a minute: the AI matches new names, then picks the moves. No Firecrawl credits" /></form>
      </header>
      {sp.error && <p className="card cp-error">{sp.error}</p>}
      {sp.note && <div className="card az-callout"><span>{sp.note}</span></div>}

      <div className="az-kpis">
        <div className="az-kpi"><span>Products found</span><b className="tabnum">{int(o.list.length)}</b><small className="muted">from 5 sources, nothing new read</small></div>
        <div className="az-kpi"><span>Backed by 2+ sources</span><b className={`tabnum ${multi ? "pos" : ""}`}>{int(multi)}</b><small className="muted">the strongest signs</small></div>
        <div className="az-kpi"><span>Your hit rate</span><b className="tabnum">{o.hit.rate === null ? "—" : pctText(o.hit.rate)}</b><small className="muted">{o.hit.sold + o.hit.flop ? `${o.hit.sold} sold well of ${o.hit.sold + o.hit.flop} judged` : "mark tried products as sold or not"}</small></div>
        <div className="az-kpi"><span>Being tried</span><b className="tabnum">{o.hit.tried}</b><small className="muted">waiting for your verdict</small></div>
      </div>

      <section className="card op-brief">
        <div className="az-card-head"><h3>Your best moves this week</h3><small className="muted">{brief ? `AI brief, written ${ago(brief.created_at)}` : "not written yet"}</small></div>
        {brief ? (
          <>
            <p className="op-headline">{brief.brief.headline}</p>
            <ol className="op-moves">
              {brief.brief.moves.map((m) => { const it = byKey.get(m.key); return (
                <li key={m.key}>
                  <div className="op-move-head"><b>{m.title}</b><span className="tag rd-fit">{NEXT_STEP_LABEL[m.step]}</span></div>
                  <p className="rd-why">{m.why}</p>
                  <div className="rd-tags">
                    {m.figures.map((f, i) => <span key={i} className="tag tabnum">{f.label}: {f.value}</span>)}
                    {it && <Link className="link" href={`/trends/opportunities?all=1#${anchor(m.key)}`}>{it.name} · score {it.score}</Link>}
                    <Link className="link" href={stepHref(m.step, it)}>{NEXT_STEP_LABEL[m.step]} →</Link>
                  </div>
                </li>
              ); })}
            </ol>
            {brief.brief.unverified.length > 0 && <p className="muted" style={{ fontSize: 13 }}>Check these figures, they were not found in the data: {brief.brief.unverified.join(", ")}.</p>}
          </>
        ) : <p className="muted" style={{ margin: 0 }}>Press “Write this week&apos;s brief” when you want one (AI runs only when you press it). Suggest-only: nothing is ordered, listed or advertised for you.</p>}
      </section>

      <ViewSwitch label="Opportunities view" items={[
        { href: href("all"), title: "All products", desc: `Ranked by score, ${o.list.length} products.`, on: view === "all" },
        { href: href("new"), title: "New to you", desc: "Not tried or skipped yet: where to look next.", on: view === "new" },
        { href: href("tried"), title: "Tried", desc: "What you tried, and whether it sold.", on: view === "tried" },
        { href: href("learned"), title: "What it learned", desc: "Which sources lead to sales for you.", on: view === "learned" },
      ]} />

      {view === "learned" ? (
        <>
          <section className="card">
            <div className="az-card-head"><h3>How much each source counts for you</h3><small className="muted">from products you marked Sold well or Didn&apos;t sell</small></div>
            <table className="t">
              <thead><tr><th>Source</th><th>Sold well</th><th>Didn&apos;t sell</th><th>Weight</th></tr></thead>
              <tbody>
                {OPP_SOURCES.map((s) => { const mine = o.feedback.filter((f) => f.signals.includes(s)); return (
                  <tr key={s}><td>{OPP_SOURCE_LABEL[s]}</td><td className="tabnum">{mine.filter((f) => f.status === "sold").length}</td><td className="tabnum">{mine.filter((f) => f.status === "flop").length}</td>
                    <td className={`tabnum ${o.learned[s] > 1 ? "pos" : o.learned[s] < 1 ? "neg" : ""}`}>×{o.learned[s].toFixed(2)}</td></tr>
                ); })}
              </tbody>
            </table>
            <p className="muted" style={{ fontSize: 13 }}>Every source starts at ×1.00. A source whose products keep selling for you climbs to ×1.25, one whose products don&apos;t sell drops to ×0.75. Skips don&apos;t count: skipping says nothing about sales.</p>
          </section>
          <section className="card">
            <div className="az-card-head"><h3>Your marks</h3><small className="muted">{o.feedback.length} products</small></div>
            {o.feedback.length ? (
              <ul className="op-marks">{o.feedback.map((f) => <li key={f.key}><span className={`rd-level ${STATUS_CLASS[f.status]}`}>{STATUS_LABEL[f.status]}</span> <b>{f.name}</b> <small className="muted">{f.signals.map((s) => OPP_SOURCE_LABEL[s as OppSource] ?? s).join(", ")} · {ago(f.updated_at)}</small></li>)}</ul>
            ) : <p className="muted" style={{ margin: 0 }}>Nothing marked yet. Press “Tried it” on a product you order, then “Sold well” or “Didn&apos;t sell” once you know.</p>}
          </section>
        </>
      ) : (
        <>
          <form method="get" action="/trends/opportunities" className="card bs-filter">
            <input type="hidden" name="v" value={view} />
            <div className="az-search-row">
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true"><path d="M11 19a8 8 0 1 0 0-16 8 8 0 0 0 0 16zM21 21l-4.3-4.3" /></svg>
              <input name="q" defaultValue={sp.q ?? ""} placeholder="Search products, e.g. fan, led, strap" aria-label="Search products" maxLength={80} />
              <button className="btn" type="submit">Search</button>
            </div>
            <div className="bs-grid">
              <label>Source<select name="src" defaultValue={src ?? ""}><option value="">All sources</option>{OPP_SOURCES.map((s) => <option key={s} value={s}>{OPP_SOURCE_LABEL[s]}</option>)}</select></label>
              <label>Backed by<select name="min" defaultValue={String(min)}><option value="1">1+ source</option><option value="2">2+ sources</option><option value="3">3+ sources</option></select></label>
              <label>Sort by<select name="sort" defaultValue={sort}><option value="score">Score</option><option value="sources">Most sources</option><option value="margin">Margin</option></select></label>
            </div>
            <div className="bs-foot">
              <small className="muted">Showing {shown.length} of {rows.length}{filtering ? ` (filtered from ${o.list.length})` : ""}</small>
              {!all && rows.length > shown.length && <Link className="btn btn-sm btn-ghost" href={`/trends/opportunities?${new URLSearchParams({ ...Object.fromEntries(Object.entries(sp).filter(([k, x]) => x && !["note", "error", "go"].includes(k))) as Record<string, string>, all: "1" })}`}>Show all {rows.length}</Link>}
              <div className="inline-actions">
                {filtering && <Link href={href(view)} className="btn btn-sm btn-ghost">Clear</Link>}
                <button className="btn btn-sm" type="submit">Apply</button>
              </div>
            </div>
          </form>
          {o.unmatched > 0 && (
            <form action={matchNow} className="card az-callout">
              <span><b className="tabnum">{o.unmatched}</b> names from different shops are not matched to products yet, so the same product may show as two cards. Press Match now to join them (AI runs only when you press it).</span>
              <PendingSubmit label="Match now" pending="Matching…" className="btn btn-sm" hint="about 15 seconds per 40 names" />
            </form>
          )}
          {shown.length ? <section className="card rd-list">{shown.map((it) => <Row key={it.key} it={it} v={view} currency={o.currency} src={o.sourcing?.[it.key]} sup={o.suppliers?.[it.key]} fx={o.fx?.CNY} go={sp.go} />)}</section>
            : null}
          {!all && rows.length > shown.length && <p className="muted" style={{ fontSize: 13 }}>{rows.length - shown.length} more below the top 20. <Link className="link" href={`/trends/opportunities?${new URLSearchParams({ ...Object.fromEntries(Object.entries(sp).filter(([k, x]) => x && !["note", "error", "go"].includes(k))) as Record<string, string>, all: "1" })}`}>Show all {rows.length} →</Link></p>}
          {shown.length ? null : <section className="card"><p className="muted" style={{ margin: 0 }}>{filtering ? "Nothing matches these filters." : view === "tried" ? "Nothing marked yet." : "No opportunities yet: research keywords in Market research, read Coming from abroad or Best sellers → Everything first."}</p></section>}
        </>
      )}
      <p className="muted" style={{ fontSize: 13 }}>The score adds the strongest source (up to 45 points), each further source (20, 12, 6), room at home (few offers +8, crowded −6), proof that others advertise it (+4), the estimated margin (40%+ gives +10, under 10% gives −8) and fit with your niches (+6). The margin uses your own sourcing only (add it on a card: supplier price, agent fee, freight, duty, other order costs, packing and delivery; foreign prices use today's NBP exchange rate) against your selling price or, if you leave it empty, the median of the offers at home the AI matched as the same product. It is after VAT and a ~11% marketplace fee; import VAT is left out because you get it back. Suggest-only: acezilla never orders, lists or advertises anything for you.</p>
    </>
  );
}
