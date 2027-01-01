import Link from "next/link";
import { CHART_SOURCES, type ChartSource } from "@acezilla/connectors";
import { cachedCharts } from "@/lib/cached";
import { getWorkspaceContext } from "@/lib/workspace";
import { CATEGORY_NAME, SOURCE_NAME, SOURCE_NOTE, chartsConfigured, creditsFor, type ChartRow } from "@/lib/charts";
import { BestSellerTabs } from "@/components/trends/sellers";
import { PendingSubmit } from "@/components/app/pending-submit";
import { ago, int, money } from "@/lib/format";
import { readChartsNow } from "./actions";
import { ratesTo } from "@/lib/fx";

export const metadata = { title: "Best sellers · Everything · acezilla" };
export const dynamic = "force-dynamic";
export const maxDuration = 300;

type SP = { s?: string; cat?: string; sort?: string; q?: string; n?: string; note?: string; error?: string };
const SORTS: Record<string, string> = { top: "Best sellers first", new: "New on the list this week", climb: "Climbing fastest", most: "Most sold / most reviews" };
const fold = (s: string) => s.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/ł/g, "l");
/** The first words of a long shop title: enough to search for the product, without the list of features. */
const short = (t: string) => t.replace(/[|,(\[–—-].*$/, "").replace(/[^\p{L}\p{N} ]/gu, " ").replace(/\s+/g, " ").trim().split(" ").slice(0, 5).join(" ").toLowerCase();
const ALI = (s: ChartSource) => s === "aliexpress_pl" || s === "aliexpress_de";

export default async function Everything({ searchParams }: { searchParams: Promise<SP> }) {
  const sp = await searchParams;
  const { supabase, current } = await getWorkspaceContext();
  if (!current) return null;
  // Prices stay in the shop's own currency (US$ for Amazon US, € for Germany) with your currency underneath, at NBP's daily rate.
  const fx = await ratesTo(current.currency);
  const home: ChartSource = current.country === "DE" ? "amazon_de" : "aliexpress_pl";
  const source = CHART_SOURCES.includes(sp.s as ChartSource) ? (sp.s as ChartSource) : home;
  const view = await cachedCharts(source);
  const cats = [...new Set(view.rows.flatMap((r) => r.categories))].sort((a, b) => (CATEGORY_NAME[a] ?? a).localeCompare(CATEGORY_NAME[b] ?? b));
  const cat = sp.cat && cats.includes(sp.cat) ? sp.cat : null;
  const sort = sp.sort && SORTS[sp.sort] ? sp.sort : "top";
  const words = fold(sp.q ?? "").split(/\s+/).filter((w) => w.length >= 2);
  const limit = Math.min(400, Math.max(50, Number(sp.n) || 50));
  // Research at home only makes sense when the list is in the home language.
  const homeLang = current.country === "DE" ? source === "amazon_de" || source === "aliexpress_de" : source === "aliexpress_pl" || source === "amazon_pl";

  const filtered = view.rows.filter((r) => (!cat || r.categories.includes(cat)) && (!words.length || words.every((w) => fold(r.title).includes(w))));
  const volume = (r: ChartRow) => r.sold ?? r.monthly ?? r.reviews ?? 0;
  const key: Record<string, (a: ChartRow, b: ChartRow) => number> = {
    top: (a, b) => a.rank - b.rank || volume(b) - volume(a),
    new: (a, b) => Number(b.move.isNew) - Number(a.move.isNew) || a.rank - b.rank,
    climb: (a, b) => (b.move.rankChange ?? -1e9) - (a.move.rankChange ?? -1e9) || (b.move.soldGain ?? 0) - (a.move.soldGain ?? 0) || a.rank - b.rank,
    most: (a, b) => volume(b) - volume(a),
  };
  const sorted = filtered.sort(key[sort]!);
  const list = sorted.slice(0, limit);
  const fresh = filtered.filter((r) => r.move.isNew).length;
  const climbing = filtered.filter((r) => (r.move.rankChange ?? 0) >= 3).length;
  const href = (q: Record<string, string | undefined>) => { const s = new URLSearchParams(Object.entries({ s: source, cat: cat ?? undefined, sort, q: sp.q, ...q }).filter(([, v]) => v) as [string, string][]); return `/trends/best-sellers/everything?${s.toString()}`; };

  return (
    <>
      <header className="az-pagehead">
        <div>
          <h1 className="page">Best sellers</h1>
          <p className="sub">What sells most in whole categories, whatever you track: AliExpress and Amazon in Poland and Germany, and Amazon US. Read every Monday and compared with the week before.</p>
        </div>
      </header>
      <BestSellerTabs on="everything" />

      {chartsConfigured() && (
        <form action={readChartsNow} className="card az-search">
          <input type="hidden" name="s" value={source} />
          <div className="az-search-opts">
            <span className="muted">Read now from:</span>
            {CHART_SOURCES.map((s) => <label key={s} className="az-check"><input type="checkbox" name="src" value={s} defaultChecked={s === source} />{SOURCE_NAME[s]} <span className="muted tabnum">~{creditsFor(s)}</span></label>)}
            <PendingSubmit label="Read now" pending="Reading the lists…" className="btn btn-sm" hint="the number next to each shop is its Firecrawl credits; up to 3 minutes, keep the page open; pressing it again only redoes the lists that failed" />
          </div>
        </form>
      )}

      {sp.error && <p className="card cp-error">{sp.error}</p>}
      {sp.note && <div className="card az-callout"><span>{sp.note}</span></div>}
      {!chartsConfigured() && (
        <div className="card az-callout"><span>Not switched on yet: add <b>FIRECRAWL_API_KEY</b> in Vercel (Project → Settings → Environment Variables, Production), then redeploy. The lists are read every Monday, or press Read now.</span></div>
      )}

      <div className="az-seg" role="tablist" aria-label="Shop">
        {CHART_SOURCES.map((s) => <Link key={s} href={`/trends/best-sellers/everything?s=${s}`} role="tab" aria-selected={s === source} className={s === source ? "on" : ""} scroll={false}>{SOURCE_NAME[s]}</Link>)}
      </div>
      <p className="muted">{SOURCE_NOTE[source]}</p>

      <form method="get" action="/trends/best-sellers/everything" className="card bs-filter">
        <input type="hidden" name="s" value={source} />
        <div className="az-search-row">
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true"><path d="M11 19a8 8 0 1 0 0-16 8 8 0 0 0 0 16zM21 21l-4.3-4.3" /></svg>
          <input name="q" defaultValue={sp.q ?? ""} placeholder="Search the titles, e.g. lamp, rgb, fan" aria-label="Search products" maxLength={80} />
          <button className="btn" type="submit">Search</button>
        </div>
        <div className="bs-grid">
          <label>Category<select name="cat" defaultValue={cat ?? ""}><option value="">All categories ({cats.length})</option>{cats.map((c) => <option key={c} value={c}>{CATEGORY_NAME[c] ?? c}</option>)}</select></label>
          <label>Sort by<select name="sort" defaultValue={sort}>{Object.entries(SORTS).map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></label>
        </div>
        <div className="bs-foot">
          <span />
          <div className="inline-actions">
            {(cat || sp.q || sort !== "top") && <Link href={`/trends/best-sellers/everything?s=${source}`} className="btn btn-sm btn-ghost">Clear</Link>}
            <button className="btn btn-sm" type="submit">Apply</button>
          </div>
        </div>
      </form>

      <div className="az-kpis">
        <div className="az-kpi"><span>Products on the lists</span><b className="tabnum">{int(filtered.length)}</b><small className="muted">{view.lists} {view.lists === 1 ? "category" : "categories"}</small></div>
        <div className="az-kpi"><span>New this week</span><b className="tabnum">{view.previousRead ? int(fresh) : "—"}</b><small className="muted">{view.previousRead ? "not on last week's list" : "needs a second weekly read"}</small></div>
        <div className="az-kpi"><span>Climbing</span><b className="tabnum">{view.previousRead ? int(climbing) : "—"}</b><small className="muted">up 3 places or more</small></div>
        <div className="az-kpi"><span>Last read</span><b className="tabnum">{ago(view.lastRead)}</b><small className="muted">read again every Monday</small></div>
      </div>

      {view.errors.length > 0 && (
        <p className="card muted">Not read on the last try: {view.errors.map((e) => `${CATEGORY_NAME[e.category] ?? e.category} (${/rate limit/i.test(e.error) ? "Firecrawl's per-minute limit" : e.error.split(". ")[0]})`).join(" · ")}. Press Read now to read just these again.</p>
      )}

      <section className="card">
        <div className="az-card-head"><h3>{SORTS[sort]}{cat ? ` · ${CATEGORY_NAME[cat] ?? cat}` : ""}</h3><small className="muted tabnum">showing {int(list.length)} of {int(sorted.length)}</small></div>
        {list.length ? (
          <ol className="sellers">
            {list.map((r) => (
              <li key={r.id} className="seller">
                <span className="seller-rank tabnum" title="Place on its category list">{r.rank}</span>
                {r.image ? <img className="seller-img" src={r.image} alt="" loading="lazy" referrerPolicy="no-referrer" /> : <span className="seller-img seller-img-empty" aria-hidden="true">{SOURCE_NAME[r.source].slice(0, 1)}</span>}
                <div className="seller-main">
                  {r.url ? <a href={r.url} target="_blank" rel="noopener noreferrer nofollow" className="seller-title">{r.title}</a> : <span className="seller-title">{r.title}</span>}
                  <small className="muted">
                    {r.categories.map((c) => <span key={c} className="tag">{CATEGORY_NAME[c] ?? c}</span>)}
                    {r.move.isNew ? <> <span className="tag rd-fit">New this week</span></> : null}
                    {r.move.rankChange ? <> <span className={r.move.rankChange > 0 ? "pos" : "neg"}>{r.move.rankChange > 0 ? "▲" : "▼"} {Math.abs(r.move.rankChange)} {Math.abs(r.move.rankChange) === 1 ? "place" : "places"}</span></> : null}
                    {r.move.weeks >= 2 ? ` · ${r.move.weeks} weeks on the list` : ""}
                    {r.rating !== null ? ` · ★ ${r.rating.toFixed(1)}` : ""}
                    {" · "}<a className="link" href={`https://www.google.com/search?q=${encodeURIComponent(short(r.title))}`} target="_blank" rel="noopener noreferrer">Google ↗</a>
                    {homeLang ? <>{" · "}<Link className="link" href={`/trends/explore?q=${encodeURIComponent(short(r.title))}`}>Research at home</Link></> : null}
                  </small>
                </div>
                <div className="seller-num">
                  {ALI(r.source)
                    ? (r.sold !== null ? <><b className="tabnum">{int(r.sold)}+</b><small className="muted">sold{r.move.soldGain ? ` · +${int(r.move.soldGain)} this week` : ""}</small></> : <small className="muted">no sales figure</small>)
                    : r.monthly ? <><b className="tabnum">{int(r.monthly)}+</b><small className="muted">bought last month{r.reviews !== null ? ` · ${int(r.reviews)} reviews` : ""}</small></>
                    : (r.reviews !== null ? <><b className="tabnum">{int(r.reviews)}</b><small className="muted">reviews</small></> : <small className="muted">no reviews yet</small>)}
                </div>
                <div className="seller-num">{r.price !== null ? <><b className="tabnum">{money(r.price, r.currency ?? current.currency)}</b>{r.currency && r.currency !== current.currency && fx[r.currency] ? <small className="muted tabnum" title="At the NBP daily rate">≈ {money(r.price * fx[r.currency]!, current.currency)}</small> : null}</> : null}</div>
              </li>
            ))}
          </ol>
        ) : <p className="muted">{view.lastRead ? "No product matches. Clear the search or pick another category." : "Nothing read yet for this shop. Press Read now, or wait for Monday's read."}</p>}
        {sorted.length > list.length && <div className="bs-more"><Link href={href({ n: String(limit + 50) })} className="btn btn-sm btn-ghost" scroll={false}>Show 50 more</Link></div>}
      </section>
    </>
  );
}
