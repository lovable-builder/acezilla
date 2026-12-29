import Link from "next/link";
import { RadarTabs } from "@/components/app/view-switch";
import { RADAR_CATEGORIES, RISING, type LeadGeo, type MarketCode } from "@acezilla/models";
import { PendingSubmit } from "@/components/app/pending-submit";
import { CompareChart } from "@/components/trends/charts";
import { Sparkline } from "@/components/trends/marks";
import { fmtDay } from "@/components/trends/radar-view";
import { AutoRefresh } from "@/components/seo/auto-refresh";
import { GEO_NAME, LEAD_GEOS, loadAbroad, type AbroadItem } from "@/lib/abroad";
import { getWorkspaceContext } from "@/lib/workspace";
import { ago, int } from "@/lib/format";
import { editTwin, readAbroadNow, researchIdea } from "./actions";

export const maxDuration = 300;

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
type Tab = "quiet" | "way" | "here" | "new";
const plusDays = (d: string, n: number) => new Date(Date.parse(`${d}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10);

/** Same timing strip as Trend radar: when it should arrive and when order, content and ads have to be ready. */
function ArrivalLine({ it, home }: { it: AbroadItem; home: string }) {
  const a = it.best.arrival;
  if (!a) return <p className="rd-timing muted">{it.best.cls === "already_here" ? `${home} is already searching for it.` : "No reliable delay yet: acezilla needs 2+ years of matching data or a few more products to learn it."}</p>;
  if (a.due) return <div className="rd-timing-wrap"><div className="rd-timing"><span className="rd-when rd-when-now">Act now</span><span>The usual delay has passed and {home} is still quiet: order and list now.</span></div></div>;
  return (
    <div className="rd-timing-wrap">
      <div className="rd-timing">
        <span className="rd-when rd-when-upcoming">Arrives ~{fmtDay(a.week)}</span>
        <span>Order by <b className="tabnum">{fmtDay(plusDays(a.week, -42))}</b></span>
        <span>Content from <b className="tabnum">{fmtDay(plusDays(a.week, -21))}</b></span>
        <span>Ads from <b className="tabnum">{fmtDay(plusDays(a.week, -7))}</b></span>
      </div>
    </div>
  );
}

function why(it: AbroadItem, v: View): string {
  const b = it.best; const H = v.home.name;
  const lag = b.arrival?.basis === "own" && b.lag ? `This product has followed ${GEO_NAME[b.geo]} about ${b.lag.weeks} weeks later (match ${Math.round(b.lag.r * 100)}%).`
    : v.usual[b.geo] ? `${H} is usually ${v.usual[b.geo]!.weeks} weeks behind ${GEO_NAME[b.geo]} (from ${v.usual[b.geo]!.from} products).` : "";
  return `${pct(b.leadChange)} in ${GEO_NAME[b.geo]} vs last year${b.leadOnset ? `, rising since ${fmtDay(b.leadOnset)}` : ""}; ${H} ${b.plTooFew ? "has too few searches" : `${pct(b.plChange)}`}. ${lag}`;
}

/**
 * "Rising there, quiet here" is empty: say exactly what was tested and what the data shows, instead of implying that
 * nothing at all is rising abroad.
 */
function NothingQuiet({ v, unread }: { v: View; unread: number }) {
  const H = v.home.name;
  const read = v.items.filter((i) => i.best.leadChange !== null);
  const roseToo = read.filter((i) => (i.best.leadChange ?? 0) >= RISING);
  const thin = v.items.length - read.length;
  const top = [...read].sort((a, b) => (b.best.leadChange ?? 0) - (a.best.leadChange ?? 0)).slice(0, 8);
  return (
    <section className="card">
      <p style={{ margin: 0 }}>
        None of the <b className="tabnum">{v.items.length}</b> products read so far rose 30%+ in the US or the UK (last 12 weeks vs the same weeks a year earlier) while {H} stayed quiet.
        {roseToo.length > 0 && <> {roseToo.length} rose abroad, but {H} is rising too: see On its way / Already here.</>}
        {thin > 0 && <> {thin} have too few searches abroad to judge.</>}
        {unread > 0 && <> {unread} are not read yet.</>}
      </p>
      {top.length > 0 && (
        <p className="muted" style={{ margin: "8px 0 0", fontSize: 13 }}>
          Change abroad vs last year: {top.map((i, n) => <span key={i.keyword}>{n ? " · " : ""}{i.keyword} {FLAG[i.best.geo]} <b className={`tabnum ${(i.best.leadChange ?? 0) > 0 ? "pos" : ""}`}>{pct(i.best.leadChange)}</b></span>)}
        </p>
      )}
      <p className="muted" style={{ margin: "8px 0 0", fontSize: 13 }}>These are broad category words, which rarely jump. The searches rising abroad (New from abroad) are put into {v.home.adjective} and checked the same way on each read, up to 15 at a time.</p>
    </section>
  );
}

/** What is still waiting in the scanner and what failed, so a short list is never mistaken for a full one. */
function ReadStatus({ v }: { v: View }) {
  const waiting = (Object.entries(v.pending) as [Geo, number][]).filter(([, n]) => n > 0);
  if (!waiting.length && !v.failed.count) return null;
  return (
    <p className="muted" style={{ fontSize: 13 }}>
      {waiting.length > 0 && <>Waiting in the scanner: {waiting.map(([g, n], i) => <span key={g}>{i ? " · " : ""}{FLAG[g]} <b className="tabnum">{n}</b></span>)}{v.pending.GB ? " (the UK needs scanner 0.11.3 or newer)" : ""}. </>}
      {v.failed.count > 0 && <><b className="tabnum">{v.failed.count}</b> reads failed{v.failed.capped ? ` (${v.failed.capped} on the scanner’s daily Google Trends limit)` : ""}: Read now queues them again.</>}
    </p>
  );
}

function Row({ it, v }: { it: AbroadItem; v: View }) {
  const b = it.best; const { home, shop, twins } = v;
  const lead = it.series.byGeo[b.geo] ?? [];
  return (
    <article className="rd-row">
      <div className="rd-main">
        <div className="rd-title">
          <G q={it.keyword} geo={home.code} bold />
          <span className="muted"> · {FLAG[b.geo]} <G q={b.phrase} geo={b.geo} /></span>
        </div>
        <div className="rd-tags">
          {it.found && <span className="tag rd-fit" title={`Google listed “${it.found.query}” as a rising search in ${GEO_NAME[it.found.geo]}`}>Found rising in {FLAG[it.found.geo]} {GEO_NAME[it.found.geo]}</span>}
          <span className="tag">{b.cls === "rising_there_quiet_here" ? "Rising there, quiet here" : b.cls === "on_its_way" ? "On its way" : b.cls === "already_here" ? "Already here" : "Not rising abroad"}</span>
          <span className="tag">{shop.name}: {it.allegro.offers === null ? "not scanned" : `${int(it.allegro.offers)} offers`}</span>
          {it.readings.filter((r) => r.geo !== b.geo).map((r) => <span key={r.geo} className="tag tabnum">{FLAG[r.geo]} {pct(r.leadChange)}</span>)}
        </div>
        <p className="rd-why">{why(it, v)}</p>
        <ArrivalLine it={it} home={home.name} />
        <details className="ab-edit">
          <summary>Compare the lines · edit the phrase</summary>
          <CompareChart lines={[
            { label: `${home.flag} ${home.name} · ${it.keyword}`, points: recent(it.series.pl), color: COLOR[home.code] },
            ...LEAD_GEOS.filter((g) => it.series.byGeo[g]).map((g) => ({ label: `${FLAG[g]} ${GEO_NAME[g]} · ${twins.get(`${it.keyword}|${g}`)?.phrase ?? ""}`, points: recent(it.series.byGeo[g]!), color: COLOR[g], dashed: true })),
          ]} />
          {LEAD_GEOS.map((g) => (
            <form key={g} action={editTwin} className="az-search-row">
              <input type="hidden" name="keyword" value={it.keyword} /><input type="hidden" name="geo" value={g} />
              <label className="muted">{FLAG[g]} {GEO_NAME[g]}</label>
              <input name="phrase" defaultValue={twins.get(`${it.keyword}|${g}`)?.phrase ?? ""} maxLength={80} aria-label={`Search phrase in ${GEO_NAME[g]}`} />
              <button className="btn btn-sm btn-ghost" type="submit">Save and read again</button>
            </form>
          ))}
        </details>
      </div>
      <div className="rd-chart">
        {lead.length ? <><Sparkline points={recent(lead).map(([, n]) => n)} width={160} height={44} /><small className="muted">{FLAG[b.geo]} Google interest, last 3 years</small></> : <small className="muted">read on the next run</small>}
      </div>
      <div className="rd-num">
        <b className={`tabnum ${(b.leadChange ?? 0) > 0 ? "pos" : ""}`}>{pct(b.leadChange)}</b>
        <small className="muted">vs last year in {GEO_NAME[b.geo]}</small>
      </div>
    </article>
  );
}

export default async function Abroad({ searchParams }: { searchParams: Promise<{ note?: string; error?: string; v?: string; q?: string; g?: string; cat?: string; sort?: string }> }) {
  const sp = await searchParams;
  const { supabase, current } = await getWorkspaceContext();
  if (!current) return null;
  const v = await loadAbroad(supabase, current.id);
  const H = v.home.name;
  const quiet = v.items.filter((i) => i.best.cls === "rising_there_quiet_here");
  const onWay = v.items.filter((i) => i.best.cls === "on_its_way");
  const rest = v.items.filter((i) => i.best.cls === "already_here" || i.best.cls === "no_signal");
  const unread = v.keywords.filter((k) => !v.items.some((i) => i.keyword === k));
  const TABS: [Tab, string, number][] = [["quiet", "Rising there, quiet here", quiet.length], ["way", "On its way", onWay.length], ["here", "Already here / no lead", rest.length], ["new", "New from abroad", v.ideas.length]];
  const tab: Tab = (TABS.map((t) => t[0]) as string[]).includes(sp.v ?? "") ? (sp.v as Tab) : quiet.length || !v.ideas.length ? "quiet" : "new";
  // Filters (same bar as Best sellers → Everything): words, country, category (New from abroad), sort.
  const q = (sp.q ?? "").trim().toLowerCase().slice(0, 80);
  const geo = (LEAD_GEOS as string[]).includes(sp.g ?? "") ? (sp.g as typeof LEAD_GEOS[number]) : null;
  const ideaCats = [...new Set(v.ideas.filter((i) => i.cat).map((i) => i.from))].sort();
  const cat = sp.cat && (ideaCats.includes(sp.cat) || sp.cat === "near") ? sp.cat : null;
  const sort = sp.sort === "growth" ? "growth" : "strong";
  const hit = (...texts: string[]) => !q || texts.some((t) => t.toLowerCase().includes(q));
  const rows = (tab === "quiet" ? quiet : tab === "way" ? onWay : tab === "here" ? rest : [])
    .filter((i) => hit(i.keyword, ...i.readings.map((r) => r.phrase)) && (!geo || i.readings.some((r) => r.geo === geo)));
  const allIdeas = v.ideas.filter((i) => hit(i.query, i.from) && (!geo || i.geo === geo) && (!cat || (cat === "near" ? !i.cat : i.cat && i.from === cat)));
  if (sort === "growth") allIdeas.sort((a, b) => (b.value ?? 0) - (a.value ?? 0));
  const ideas = allIdeas.slice(0, 100);
  const filtering = !!(q || geo || cat || sort !== "strong");
  const keep = (extra: Record<string, string>) => `/trends/abroad?${new URLSearchParams({ ...(tab ? { v: tab } : {}), ...extra })}`;
  const prepare = [...quiet, ...onWay].filter((i) => i.best.arrival).sort((a, b) => Number(b.best.arrival!.due) - Number(a.best.arrival!.due) || a.best.arrival!.week.localeCompare(b.best.arrival!.week)).slice(0, 8);

  return (
    <>
      <header className="az-pagehead">
        <div>
          <div className="eyebrow">Intelligence</div>
          <h1 className="page">Coming from abroad</h1>
          <p className="sub">Products rising in 🇺🇸 the US and 🇬🇧 the UK while {v.home.flag} {H} is still quiet. Every morning it reads Google&apos;s rising searches in {RADAR_CATEGORIES.length} product categories there (like Here now does at home), plus your own keywords. Trends there usually reach {H} weeks to months later: this is the time to stock up, list and collect reviews.</p>
        </div>
        <form action={readAbroadNow}><PendingSubmit label="Read now" pending="Reading…" className="btn" hint="about 2 minutes: it reads every category in the US and the UK, keep the page open" /></form>
      </header>
      <RadarTabs on="abroad" />
      <AutoRefresh active={v.waiting > 0} every={10000} />
      {sp.error && <p className="card cp-error">{sp.error}</p>}
      {sp.note && <div className="card az-callout"><span>{sp.note}</span></div>}

      <div className="az-kpis">
        <div className="az-kpi"><span>Rising there, quiet here</span><b className={`tabnum ${quiet.length ? "pos" : ""}`}>{quiet.length}</b><small className="muted">the best moment to get in</small></div>
        <div className="az-kpi"><span>On its way</span><b className="tabnum">{onWay.length}</b><small className="muted">{H} has just started</small></div>
        <div className="az-kpi"><span>Keywords watched</span><b className="tabnum">{v.keywords.length}</b><small className="muted">{v.waiting ? `${v.waiting} reads waiting in the scanner` : `tracked + niche${v.items.some((i) => i.found) || v.keywords.length > 25 ? " + rising abroad" : ""}`}</small></div>
        {LEAD_GEOS.map((g) => <div key={g} className="az-kpi"><span>{FLAG[g]} {H} behind {GEO_NAME[g]}</span><b className="tabnum" style={{ fontSize: 18 }}>{v.usual[g] ? `${v.usual[g]!.weeks} weeks` : "learning"}</b><small className="muted">{v.usual[g] ? `from ${v.usual[g]!.from} products` : "needs a few products with 2+ years"}</small></div>)}
        <div className="az-kpi"><span>Last read</span><b className="tabnum" style={{ fontSize: 18 }}>{v.lastRead ? ago(v.lastRead) : "—"}</b><small className="muted">weekly · scanner 0.11.5</small></div>
      </div>

      <ReadStatus v={v} />

      {prepare.length > 0 && (
        <section className="card">
          <div className="az-card-head"><h3>Prepare now</h3><small className="muted">expected arrival in {H} from its delay behind the US / UK</small></div>
          <ol className="rd-prep">
            {prepare.map((it) => { const a = it.best.arrival!; return (
              <li key={it.keyword}>
                <span className="rd-prep-date tabnum">{a.due ? "now" : fmtDay(plusDays(a.week, -42))}<small className="muted">order by</small></span>
                <span className="rd-prep-what"><G q={it.keyword} geo={v.home.code} bold photos={false} /><span className="muted"> · {FLAG[it.best.geo]} {it.best.phrase}</span><br /><small className="muted">{a.due ? `due in ${H} now` : `arrives ~${fmtDay(a.week)} · content from ${fmtDay(plusDays(a.week, -21))} · ads from ${fmtDay(plusDays(a.week, -7))}`}</small></span>
              </li>
            ); })}
          </ol>
        </section>
      )}

      <div className="rd-bar">
        <div className="az-seg" role="tablist" aria-label="Coming from abroad view">
          {TABS.map(([id, label, n]) => <Link key={id} href={`/trends/abroad?${new URLSearchParams({ v: id, ...(sp.q ? { q: sp.q } : {}), ...(geo ? { g: geo } : {}) })}`} role="tab" aria-selected={tab === id} className={tab === id ? "on" : ""} scroll={false}>{label} <span className="tabnum muted">{n}</span></Link>)}
        </div>
      </div>

      <form method="get" action="/trends/abroad" className="card bs-filter">
        <input type="hidden" name="v" value={tab} />
        <div className="az-search-row">
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true"><path d="M11 19a8 8 0 1 0 0-16 8 8 0 0 0 0 16zM21 21l-4.3-4.3" /></svg>
          <input name="q" defaultValue={sp.q ?? ""} placeholder="Search products, e.g. lamp, fan, heater" aria-label="Search products" maxLength={80} />
          <button className="btn" type="submit">Search</button>
        </div>
        <div className="bs-grid">
          <label>Country<select name="g" defaultValue={geo ?? ""}><option value="">US and UK</option>{LEAD_GEOS.map((g) => <option key={g} value={g}>{FLAG[g]} {GEO_NAME[g]}</option>)}</select></label>
          {tab === "new" && <label>Category<select name="cat" defaultValue={cat ?? ""}><option value="">All ({ideaCats.length} categories + your keywords)</option><option value="near">Next to your keywords</option>{ideaCats.map((c) => <option key={c} value={c}>{c}</option>)}</select></label>}
          {tab === "new" && <label>Sort by<select name="sort" defaultValue={sort}><option value="strong">Breakouts first</option><option value="growth">Biggest growth</option></select></label>}
        </div>
        <div className="bs-foot">
          <small className="muted">{tab === "new" ? `Showing ${ideas.length} of ${allIdeas.length}${filtering ? ` (filtered from ${v.ideas.length})` : ""}` : `Showing ${rows.length}`}</small>
          <div className="inline-actions">
            {filtering && <Link href={keep({})} className="btn btn-sm btn-ghost">Clear</Link>}
            <button className="btn btn-sm" type="submit">Apply</button>
          </div>
        </div>
      </form>

      {tab === "new" ? (
        ideas.length ? (
          <section className="card rd-list">
            {ideas.map((i) => (
              <article key={`${i.geo}|${i.query}`} className="rd-row">
                <div className="rd-main">
                  <div className="rd-title">{FLAG[i.geo]} <G q={i.query} geo={i.geo} bold /></div>
                  <div className="rd-tags">{i.breakout && <span className="tag rd-fit">Breakout</span>}<span className="tag">{i.cat ? `rising in ${i.from}` : `rising near “${i.from}”`}</span></div>
                </div>
                <div className="rd-chart" />
                <div className="rd-num">
                  <b className="tabnum pos">{i.breakout ? "Breakout" : i.value ? `+${int(i.value)}%` : "—"}</b>
                  <small className="muted">Google rising search in {GEO_NAME[i.geo]}</small>
                  <form action={researchIdea} className="rd-actions"><input type="hidden" name="query" value={i.query} /><PendingSubmit label={`Research in ${H}`} pending="Translating…" className="btn btn-sm btn-ghost" /></form>
                </div>
              </article>
            ))}
          </section>
        ) : <section className="card"><p className="muted" style={{ margin: 0 }}>{filtering ? "Nothing matches these filters." : "They appear after the first reads."}</p></section>
      ) : rows.length ? (
        <section className="card rd-list">{rows.map((it) => <Row key={it.keyword} it={it} v={v} />)}</section>
      ) : tab === "quiet" && v.items.length ? <NothingQuiet v={v} unread={unread.length} /> : (
        <section className="card"><p className="muted" style={{ margin: 0 }}>{!v.items.length ? (unread.length ? "No readings yet: press Read now and keep Chrome open." : "Track keywords in Market research to watch them abroad.") : "None right now."}</p></section>
      )}
      {unread.length > 0 && tab !== "new" && <p className="muted" style={{ fontSize: 13 }}>Not read yet ({unread.length}): {unread.join(" · ")}</p>}
      <p className="muted" style={{ fontSize: 13 }}>Google Trends shows interest, not sales, and each country’s line is scaled 0–100 on its own. Year on year compares the last 12 weeks with the same weeks a year earlier, so a normal yearly peak is not a trend. The arrival date is the rise abroad plus {H}’s delay behind that country, learned from products that went through it before: a hint from past patterns, never a promise. Order 6 weeks before, content 3 weeks, ads from the week before.</p>
    </>
  );
}
