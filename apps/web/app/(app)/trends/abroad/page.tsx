import Link from "next/link";
import type { LeadGeo, MarketCode } from "@acezilla/models";
import { Step, StepFlow } from "@/components/app/step-flow";
import { PendingSubmit } from "@/components/app/pending-submit";
import { CompareChart } from "@/components/trends/charts";
import { AutoRefresh } from "@/components/seo/auto-refresh";
import { GEO_NAME, LEAD_GEOS, loadAbroad, type AbroadIdea, type AbroadItem } from "@/lib/abroad";
import { getWorkspaceContext } from "@/lib/workspace";
import { ago, int } from "@/lib/format";
import { editTwin, readAbroadNow, researchIdea } from "./actions";

export const metadata = { title: "Coming from abroad · acezilla" };
export const dynamic = "force-dynamic";

type Geo = LeadGeo | MarketCode;
const FLAG: Record<Geo, string> = { US: "🇺🇸", GB: "🇬🇧", PL: "🇵🇱", DE: "🇩🇪" };
const COLOR: Record<Geo, string> = { PL: "var(--accent)", DE: "var(--accent)", US: "var(--warn)", GB: "var(--go)" };
const pct = (v: number | null) => (v === null ? "—" : `${v >= 0 ? "+" : "−"}${Math.abs(Math.round(v * 100))}%`);
const day = (w: string) => new Date(`${w}T00:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });
/** The last three years: enough to see last year's season and this year's rise without squashing the lines. */
const recent = (s: [string, number][]) => s.slice(-156);
/** Google in the country the phrase is searched in, so you see the product shoppers there mean (photos for a quick look). */
const HOST: Record<Geo, { host: string; hl: string }> = { US: { host: "www.google.com", hl: "en" }, GB: { host: "www.google.co.uk", hl: "en-GB" }, PL: { host: "www.google.pl", hl: "pl" }, DE: { host: "www.google.de", hl: "de" } };
const NAME: Record<Geo, string> = { ...GEO_NAME, PL: "Poland", DE: "Germany" };
const google = (q: string, geo: Geo, photos = false) => `https://${HOST[geo].host}/search?q=${encodeURIComponent(q)}&hl=${HOST[geo].hl}&gl=${geo.toLowerCase()}${photos ? "&udm=2" : ""}`;
function G({ q, geo, bold = false, photos = true }: { q: string; geo: Geo; bold?: boolean; photos?: boolean }) {
  return (
    <span className="ab-q">
      <a className="rd-google" href={google(q, geo)} target="_blank" rel="noopener noreferrer" title={`Search “${q}” on Google (${NAME[geo]})`}>{bold ? <b>{q}</b> : q}<span aria-hidden="true"> ↗</span></a>
      {photos && <a className="ab-photos" href={google(q, geo, true)} target="_blank" rel="noopener noreferrer" title={`Photos of “${q}” on Google`}>photos</a>}
    </span>
  );
}
type View = Awaited<ReturnType<typeof loadAbroad>>;

/** One rising search abroad: open it on Google to see the product, then research it at home. */
function IdeaRow({ i, home }: { i: AbroadIdea; home: View["home"] }) {
  return (
    <tr>
      <td className="ab-idea-name">{FLAG[i.geo]} <G q={i.query} geo={i.geo} photos={false} /></td>
      <td className="num tabnum">{i.breakout ? <span className="tag">Breakout</span> : i.value ? `+${int(i.value)}%` : "—"}</td>
      <td><a className="link ab-photos" href={google(i.query, i.geo, true)} target="_blank" rel="noopener noreferrer">photos</a></td>
      <td className="num"><form action={researchIdea}><input type="hidden" name="query" value={i.query} /><PendingSubmit label={`Research in ${home.name}`} pending="Translating…" className="btn btn-sm btn-ghost" /></form></td>
    </tr>
  );
}

function Card({ it, v }: { it: AbroadItem; v: View }) {
  const b = it.best; const { twins, usual, home, shop } = v; const H = home.name;
  return (
    <article className="card ab-card">
      <header className="ab-head">
        <div>
          <h3><G q={it.keyword} geo={home.code} /></h3>
          <p className="muted">{FLAG[b.geo]} In {GEO_NAME[b.geo]} as “<G q={b.phrase} geo={b.geo} />”</p>
        </div>
        <div className="ab-figs tabnum">
          <span><small>{GEO_NAME[b.geo]}</small><b className="pos">{pct(b.leadChange)}</b></span>
          <span><small>{H}</small><b>{b.plTooFew ? "too few searches" : pct(b.plChange)}</b></span>
        </div>
      </header>
      <ul className="ab-facts">
        {b.leadOnset && <li>The rise in {GEO_NAME[b.geo]} started around <b>{day(b.leadOnset)}</b>.</li>}
        {b.arrival ? (
          <li>{b.arrival.due ? <><b>Due in {H} now</b>: the usual delay has passed and {H} is still quiet, so the window is open.</> : <>Expected in {H} around <b>{day(b.arrival.week)}</b></>}{" "}
            <span className="muted">({b.arrival.basis === "own" && b.lag ? `this product has followed ${GEO_NAME[b.geo]} about ${b.lag.weeks} weeks later, match ${Math.round(b.lag.r * 100)}%` : `${H} is usually ${usual[b.geo]?.weeks} weeks behind ${GEO_NAME[b.geo]}, from ${usual[b.geo]?.from} products`})</span></li>
        ) : b.cls !== "already_here" && <li className="muted">No reliable delay yet: acezilla needs 2+ years of matching data or a few more products to learn it.</li>}
        <li>Room on {shop.name}: {it.allegro.offers === null ? <span className="muted">not scanned yet (<Link className="link" href={`/trends/explore?q=${encodeURIComponent(it.keyword)}`}>research it</Link>)</span> : <><b className="tabnum">{int(it.allegro.offers)}</b> offers{it.allegro.sponsored !== null && <span className="muted tabnum"> · {Math.round(it.allegro.sponsored * 100)}% sponsored</span>}</>}</li>
        {it.readings.filter((r) => r.geo !== b.geo).map((r) => <li key={r.geo} className="muted">{FLAG[r.geo]} {GEO_NAME[r.geo]} (“<G q={r.phrase} geo={r.geo} />”): <span className="tabnum">{pct(r.leadChange)}</span> vs last year.</li>)}
      </ul>
      <CompareChart lines={[
        { label: `${home.flag} ${H} · ${it.keyword}`, points: recent(it.series.pl), color: COLOR[home.code] },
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
  const v = await loadAbroad(supabase, current.id);
  const H = v.home.name;
  const quiet = v.items.filter((i) => i.best.cls === "rising_there_quiet_here");
  const onWay = v.items.filter((i) => i.best.cls === "on_its_way");
  const rest = v.items.filter((i) => i.best.cls === "already_here" || i.best.cls === "no_signal");
  const unread = v.keywords.filter((k) => !v.items.some((i) => i.keyword === k));
  // Ideas grouped by the product they rose next to, so a long list reads as a few short ones.
  const groups = [...v.ideas.reduce((m, i) => m.set(i.from, [...(m.get(i.from) ?? []), i]), new Map<string, AbroadIdea[]>())].sort((a, b) => b[1].length - a[1].length);
  const SHOW = 6;

  return (
    <>
      <header className="az-pagehead">
        <div>
          <h1 className="page">Coming from abroad</h1>
          <p className="sub">Products rising in 🇺🇸 the US and 🇬🇧 the UK while {v.home.flag} {H} is still quiet. Trends there usually reach {H} weeks to months later: this is the time to stock up, list and collect reviews.</p>
        </div>
      </header>
      <AutoRefresh active={v.waiting > 0} every={10000} />
      {sp.error && <p className="card cp-error">{sp.error}</p>}
      {sp.note && <p className="card ab-note">{sp.note}</p>}
      <section className="card ab-status">
        <div className="ab-kpis tabnum">
          <span><small>Keywords watched</small><b>{int(v.keywords.length)}</b></span>
          <span><small>Last read</small><b>{v.lastRead ? ago(v.lastRead) : "never"}</b></span>
          <span><small>Waiting in the scanner</small><b>{int(v.waiting)}</b></span>
          {LEAD_GEOS.map((g) => <span key={g}><small>{FLAG[g]} {H} behind {GEO_NAME[g]}</small><b>{v.usual[g] ? `${v.usual[g]!.weeks} weeks` : "learning"}</b></span>)}
        </div>
        <div className="ab-status-go">
          <form action={readAbroadNow}><PendingSubmit label="Read now" pending="Queuing…" className="btn btn-sm" /></form>
          <small className="muted">Read weekly · scanner 0.11.3+</small>
        </div>
      </section>

      <StepFlow id="abroad">
        <Step label="1 · Rising there, quiet here" hint={`Clearly up on last year abroad, flat or too small in ${H}. The best moment to get in.`} badge={quiet.length ? String(quiet.length) : undefined}>
          {quiet.length ? <div className="ab-grid">{quiet.map((it) => <Card key={it.keyword} it={it} v={v} />)}</div>
            : <p className="muted">{v.items.length ? `Nothing rising abroad that ${H} has not picked up yet.` : unread.length ? "No readings yet: press Read now and keep Chrome open." : "Track keywords in Market research to watch them abroad."}</p>}
        </Step>
        <Step label="2 · On its way" hint={`Rising abroad, and ${H} has just started: the window is closing.`} badge={onWay.length ? String(onWay.length) : undefined}>
          {onWay.length ? <div className="ab-grid">{onWay.map((it) => <Card key={it.keyword} it={it} v={v} />)}</div> : <p className="muted">None right now.</p>}
        </Step>
        <Step label="3 · Already here or no lead" hint={`${H} rose first or at the same time, or nothing is rising abroad. Listed for honesty.`}>
          {rest.length ? (
            <details><summary>{rest.length} keywords</summary>
              <div className="ab-scroll"><table className="t"><thead><tr><th style={{ textAlign: "left" }}>Keyword</th><th style={{ textAlign: "left" }}>Abroad</th><th className="num">There vs last year</th><th className="num">{H} vs last year</th><th>Status</th></tr></thead>
                <tbody>{rest.map((it) => <tr key={it.keyword}><td style={{ textAlign: "left" }}><G q={it.keyword} geo={v.home.code} /></td><td style={{ textAlign: "left" }}>{FLAG[it.best.geo]} <G q={it.best.phrase} geo={it.best.geo} /></td><td className="num tabnum">{pct(it.best.leadChange)}</td><td className="num tabnum">{it.best.plTooFew ? "too few" : pct(it.best.plChange)}</td><td>{it.best.cls === "already_here" ? "Already here" : "Not rising abroad"}</td></tr>)}</tbody>
              </table></div>
            </details>
          ) : <p className="muted">—</p>}
          {unread.length > 0 && <p className="muted ab-unread">Not read yet ({unread.length}): {unread.join(" · ")}</p>}
        </Step>
        <Step label="4 · New from abroad" hint={`Searches that started rising in the US and the UK around your products and that you do not watch yet. Open one on Google to see the product, then research it in ${H}.`} badge={v.ideas.length ? String(v.ideas.length) : undefined}>
          {groups.length ? (
            <div className="ab-groups">{groups.map(([from, list]) => (
              <section key={from} className="card ab-group">
                <h4>Around “<G q={from} geo={v.home.code} photos={false} />” <span className="muted tabnum">{list.length} rising</span></h4>
                <table className="t ab-ideas-t">
                  <tbody>{list.slice(0, SHOW).map((i) => <IdeaRow key={`${i.geo}|${i.query}`} i={i} home={v.home} />)}</tbody>
                </table>
                {list.length > SHOW && (
                  <details className="ab-more"><summary>Show {list.length - SHOW} more</summary>
                    <table className="t ab-ideas-t"><tbody>{list.slice(SHOW).map((i) => <IdeaRow key={`${i.geo}|${i.query}`} i={i} home={v.home} />)}</tbody></table>
                  </details>
                )}
              </section>
            ))}</div>
          ) : <p className="muted">They appear after the first reads.</p>}
        </Step>
      </StepFlow>
      <p className="muted">Google Trends shows interest, not sales, and each country’s line is scaled 0–100 on its own. The dates are hints from past patterns, never promises.</p>
    </>
  );
}
