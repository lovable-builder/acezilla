import Link from "next/link";
import type { LeadGeo } from "@acezilla/models";
import { Step, StepFlow } from "@/components/app/step-flow";
import { PendingSubmit } from "@/components/app/pending-submit";
import { CompareChart } from "@/components/trends/charts";
import { AutoRefresh } from "@/components/seo/auto-refresh";
import { GEO_NAME, LEAD_GEOS, loadAbroad, type AbroadItem } from "@/lib/abroad";
import { getWorkspaceContext } from "@/lib/workspace";
import { ago, int } from "@/lib/format";
import { editTwin, readAbroadNow, researchIdea } from "./actions";

export const metadata = { title: "Coming from abroad · acezilla" };
export const dynamic = "force-dynamic";

const FLAG: Record<LeadGeo | "PL", string> = { US: "🇺🇸", GB: "🇬🇧", PL: "🇵🇱" };
const COLOR: Record<LeadGeo | "PL", string> = { PL: "var(--accent)", US: "var(--warn)", GB: "var(--go)" };
const pct = (v: number | null) => (v === null ? "—" : `${v >= 0 ? "+" : "−"}${Math.abs(Math.round(v * 100))}%`);
const day = (w: string) => new Date(`${w}T00:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });
/** The last three years: enough to see last year's season and this year's rise without squashing the lines. */
const recent = (s: [string, number][]) => s.slice(-156);
/** Google in the country the phrase is searched in, so you see the product shoppers there mean (photos for a quick look). */
const HOST: Record<LeadGeo | "PL", { host: string; hl: string }> = { US: { host: "www.google.com", hl: "en" }, GB: { host: "www.google.co.uk", hl: "en-GB" }, PL: { host: "www.google.pl", hl: "pl" } };
const google = (q: string, geo: LeadGeo | "PL", photos = false) => `https://${HOST[geo].host}/search?q=${encodeURIComponent(q)}&hl=${HOST[geo].hl}&gl=${geo.toLowerCase()}${photos ? "&udm=2" : ""}`;
function G({ q, geo, bold = false }: { q: string; geo: LeadGeo | "PL"; bold?: boolean }) {
  return (
    <>
      <a className="rd-google" href={google(q, geo)} target="_blank" rel="noopener noreferrer" title={`Search “${q}” on Google (${geo === "PL" ? "Poland" : GEO_NAME[geo]})`}>{bold ? <b>{q}</b> : q}<span aria-hidden="true"> ↗</span></a>
      {" "}<a className="link ab-photos" href={google(q, geo, true)} target="_blank" rel="noopener noreferrer" title={`Photos of “${q}” on Google`}>photos</a>
    </>
  );
}

function Card({ it, twins, usual }: { it: AbroadItem; twins: Map<string, { phrase: string; source: string }>; usual: Awaited<ReturnType<typeof loadAbroad>>["usual"] }) {
  const b = it.best;
  return (
    <article className="card ab-card">
      <header className="ab-head">
        <div>
          <h3><G q={it.keyword} geo="PL" /></h3>
          <p className="muted">{FLAG[b.geo]} In {GEO_NAME[b.geo]} as “<G q={b.phrase} geo={b.geo} />”</p>
        </div>
        <div className="ab-figs tabnum">
          <span><small>{GEO_NAME[b.geo]}</small><b className="pos">{pct(b.leadChange)}</b></span>
          <span><small>Poland</small><b>{b.plTooFew ? "too few searches" : pct(b.plChange)}</b></span>
        </div>
      </header>
      <ul className="ab-facts">
        {b.leadOnset && <li>The rise in {GEO_NAME[b.geo]} started around <b>{day(b.leadOnset)}</b>.</li>}
        {b.arrival ? (
          <li>{b.arrival.due ? <><b>Due in Poland now</b>: the usual delay has passed and Poland is still quiet, so the window is open.</> : <>Expected in Poland around <b>{day(b.arrival.week)}</b></>}{" "}
            <span className="muted">({b.arrival.basis === "own" && b.lag ? `this product has followed ${GEO_NAME[b.geo]} about ${b.lag.weeks} weeks later, match ${Math.round(b.lag.r * 100)}%` : `Poland is usually ${usual[b.geo]?.weeks} weeks behind ${GEO_NAME[b.geo]}, from ${usual[b.geo]?.from} products`})</span></li>
        ) : b.cls !== "already_here" && <li className="muted">No reliable delay yet: acezilla needs 2+ years of matching data or a few more products to learn it.</li>}
        <li>Room on Allegro: {it.allegro.offers === null ? <span className="muted">not scanned yet (<Link className="link" href={`/trends/explore?q=${encodeURIComponent(it.keyword)}`}>research it</Link>)</span> : <><b className="tabnum">{int(it.allegro.offers)}</b> offers{it.allegro.sponsored !== null && <span className="muted tabnum"> · {Math.round(it.allegro.sponsored * 100)}% sponsored</span>}</>}</li>
        {it.readings.filter((r) => r.geo !== b.geo).map((r) => <li key={r.geo} className="muted">{FLAG[r.geo]} {GEO_NAME[r.geo]} (“<G q={r.phrase} geo={r.geo} />”): <span className="tabnum">{pct(r.leadChange)}</span> vs last year.</li>)}
      </ul>
      <CompareChart lines={[
        { label: `🇵🇱 Poland · ${it.keyword}`, points: recent(it.series.pl), color: COLOR.PL },
        ...LEAD_GEOS.filter((g) => it.series.byGeo[g]).map((g) => ({ label: `${FLAG[g]} ${GEO_NAME[g]} · ${twins.get(`${it.keyword}|${g}`)?.phrase ?? ""}`, points: recent(it.series.byGeo[g]!), color: COLOR[g], dashed: true })),
      ]} />
      <details className="ab-edit">
        <summary>Phrase wrong? Edit</summary>
        {LEAD_GEOS.map((g) => (
          <form key={g} action={editTwin} className="az-search-row">
            <input type="hidden" name="keyword" value={it.keyword} /><input type="hidden" name="geo" value={g} />
            <label className="muted">{FLAG[g]} {GEO_NAME[g]}</label>
            <input name="phrase" defaultValue={twins.get(`${it.keyword}|${g}`)?.phrase ?? ""} maxLength={80} aria-label={`Search phrase in ${GEO_NAME[g]}`} />
            <button className="btn btn-sm btn-ghost" type="submit">Save and read again</button>
          </form>
        ))}
      </details>
    </article>
  );
}

export default async function Abroad({ searchParams }: { searchParams: Promise<{ note?: string; error?: string }> }) {
  const sp = await searchParams;
  const { supabase, current } = await getWorkspaceContext();
  if (!current) return null;
  const head = (
    <header className="az-pagehead">
      <div>
        <h1 className="page">Coming from abroad</h1>
        <p className="sub">Products rising in the US and the UK while Poland is still quiet. Trends there usually reach Poland weeks to months later: this is the time to stock up, list and collect reviews.</p>
      </div>
    </header>
  );
  if (current.market_of) return <>{head}<p className="card">This page watches Poland’s lead markets. Switch to 🇵🇱 Poland at the top of the menu to see it.</p></>;

  const v = await loadAbroad(supabase, current.id);
  const quiet = v.items.filter((i) => i.best.cls === "rising_there_quiet_here");
  const onWay = v.items.filter((i) => i.best.cls === "on_its_way");
  const rest = v.items.filter((i) => i.best.cls === "already_here" || i.best.cls === "no_signal");
  const unread = v.keywords.filter((k) => !v.items.some((i) => i.keyword === k));

  return (
    <>
      {head}
      <AutoRefresh active={v.waiting > 0} every={10000} />
      {sp.error && <p className="card cp-error">{sp.error}</p>}
      {sp.note && <p className="card ab-note">{sp.note}</p>}
      <section className="card ab-status">
        <div>
          <b className="tabnum">{v.keywords.length}</b> Polish keywords watched in 🇺🇸 the US and 🇬🇧 the UK · last read {v.lastRead ? ago(v.lastRead) : "never"}
          {v.waiting > 0 && <> · <b className="tabnum">{v.waiting}</b> reads waiting in the Chrome scanner</>}
          <br /><small className="muted">
            {LEAD_GEOS.map((g) => `${FLAG[g]} ${v.usual[g] ? `Poland usually ${v.usual[g]!.weeks} weeks behind ${GEO_NAME[g]} (from ${v.usual[g]!.from} products)` : `delay behind ${GEO_NAME[g]} not learned yet`}`).join(" · ")}.
            {" "}Read weekly. Needs the scanner 0.11.3 or newer.
          </small>
        </div>
        <form action={readAbroadNow}><PendingSubmit label="Read now" pending="Queuing…" className="btn btn-sm" /></form>
      </section>

      <StepFlow id="abroad">
        <Step label="1 · Rising there, quiet here" hint="Clearly up on last year abroad, flat or too small in Poland. The best moment to get in." badge={quiet.length ? String(quiet.length) : undefined}>
          {quiet.length ? <div className="ab-grid">{quiet.map((it) => <Card key={it.keyword} it={it} twins={v.twins} usual={v.usual} />)}</div>
            : <p className="muted">{v.items.length ? "Nothing rising abroad that Poland has not picked up yet." : unread.length ? "No readings yet: press Read now and keep Chrome open." : "Track keywords in Market research to watch them abroad."}</p>}
        </Step>
        <Step label="2 · On its way" hint="Rising abroad, and Poland has just started: the window is closing." badge={onWay.length ? String(onWay.length) : undefined}>
          {onWay.length ? <div className="ab-grid">{onWay.map((it) => <Card key={it.keyword} it={it} twins={v.twins} usual={v.usual} />)}</div> : <p className="muted">None right now.</p>}
        </Step>
        <Step label="3 · Already here or no lead" hint="Poland rose first or at the same time, or nothing is rising abroad. Listed for honesty.">
          {rest.length ? (
            <details><summary>{rest.length} keywords</summary>
              <table className="t"><thead><tr><th style={{ textAlign: "left" }}>Keyword</th><th>Abroad</th><th className="num">There vs last year</th><th className="num">Poland vs last year</th><th>Status</th></tr></thead>
                <tbody>{rest.map((it) => <tr key={it.keyword}><td style={{ textAlign: "left" }}><G q={it.keyword} geo="PL" /></td><td>{FLAG[it.best.geo]} “<G q={it.best.phrase} geo={it.best.geo} />”</td><td className="num tabnum">{pct(it.best.leadChange)}</td><td className="num tabnum">{it.best.plTooFew ? "too few" : pct(it.best.plChange)}</td><td>{it.best.cls === "already_here" ? "Already here" : "Not rising abroad"}</td></tr>)}</tbody>
              </table>
            </details>
          ) : <p className="muted">—</p>}
          {unread.length > 0 && <p className="muted">Not read yet: {unread.join(", ")}.</p>}
        </Step>
        <Step label="4 · New from abroad" hint="Searches that started rising in the US and the UK around your products and that you do not watch yet. Research one to see if Poland has it.">
          {v.ideas.length ? (
            <ul className="ab-ideas">{v.ideas.map((i) => (
              <li key={`${i.geo}|${i.query}`}>
                <span>{FLAG[i.geo]} <G q={i.query} geo={i.geo} bold /> {i.breakout ? <span className="tag">Breakout</span> : i.value ? <span className="muted tabnum">+{int(i.value)}%</span> : null}<br /><small className="muted">rising near “{i.from}”</small></span>
                <form action={researchIdea}><input type="hidden" name="query" value={i.query} /><PendingSubmit label="Research in Poland" pending="Translating…" className="btn btn-sm btn-ghost" /></form>
              </li>
            ))}</ul>
          ) : <p className="muted">They appear after the first reads.</p>}
        </Step>
      </StepFlow>
      <p className="muted">Google Trends shows interest, not sales, and each country’s line is scaled 0–100 on its own. The dates are hints from past patterns, never promises.</p>
    </>
  );
}
