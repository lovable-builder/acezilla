import Link from "next/link";
import { getWorkspaceContext } from "@/lib/workspace";
import { ensureCategories } from "@/lib/trends";
import { AD_MARKETS, AD_PLATFORMS, loadCompetitorAds, PLATFORM_NAME, type AdPlatform, type CompetitorAd } from "@/lib/competitor-ads";
import { int } from "@/lib/format";

export const metadata = { title: "Competitor ads · acezilla" };
export const dynamic = "force-dynamic";

type SP = { q?: string; kw?: string; niche?: string; p?: string; sort?: string; min?: string; view?: string; page?: string; days?: string; market?: string };
const SORTS: Record<string, string> = { longest: "Running the longest", newest: "Newest first", advertiser: "Advertiser A–Z" };
const PER_PAGE = 25;
const fold = (s: string) => s.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/ł/g, "l");

export default async function CompetitorAds({ searchParams }: { searchParams: Promise<SP> }) {
  const sp = await searchParams;
  const { supabase, current } = await getWorkspaceContext();
  if (!current) return null;
  const days = [30, 90, 180, 365].includes(Number(sp.days)) ? Number(sp.days) : 90;
  const [{ ads, counts }, cats] = await Promise.all([loadCompetitorAds(supabase, current.id, days), ensureCategories(supabase, current.id)]);

  const platform = AD_PLATFORMS.includes(sp.p as AdPlatform) ? (sp.p as AdPlatform) : null;
  const cat = cats.find((c) => c.slug === sp.niche);
  const inNiche = (a: CompetitorAd) => !cat || a.categoryIds.includes(cat.id) || a.keywords.some((k) => cat.keywords.some((ck) => ck.toLowerCase() === k));
  const keywords = [...new Set(ads.filter(inNiche).flatMap((a) => a.keywords))].sort();
  const kw = sp.kw && keywords.includes(sp.kw.toLowerCase()) ? sp.kw.toLowerCase() : null;
  const words = fold(sp.q ?? "").split(/\s+/).filter((w) => w.length >= 2);
  const min = Number(sp.min) > 0 ? Number(sp.min) : null;
  const sort = sp.sort && SORTS[sp.sort] ? sp.sort : "longest";
  const view = sp.view === "advertisers" ? "advertisers" : "ads";

  const base = ads.filter((a) => inNiche(a) && (!kw || a.keywords.includes(kw)) && (!words.length || words.every((w) => fold(`${a.advertiser} ${a.keywords.join(" ")}`).includes(w))) && (min === null || (a.daysRunning ?? 0) >= min));
  const shown = base.filter((a) => !platform || a.platform === platform);
  const order: Record<string, (a: CompetitorAd, b: CompetitorAd) => number> = {
    longest: (a, b) => (b.daysRunning ?? -1) - (a.daysRunning ?? -1),
    newest: (a, b) => (b.started ?? "").localeCompare(a.started ?? ""),
    advertiser: (a, b) => a.advertiser.localeCompare(b.advertiser, "pl"),
  };
  shown.sort(order[sort]);

  // Advertisers: who runs the most ads and for how long. Long-running advertisers are the ones whose ads pay.
  const byAdv = new Map<string, { name: string; ads: number; platforms: Set<AdPlatform>; longest: number | null; keywords: Set<string>; url: string | null }>();
  for (const a of shown) {
    const k = fold(a.advertiser);
    const e = byAdv.get(k) ?? { name: a.advertiser, ads: 0, platforms: new Set<AdPlatform>(), longest: null, keywords: new Set<string>(), url: a.url };
    e.ads++; e.platforms.add(a.platform); a.keywords.forEach((x) => e.keywords.add(x));
    if (a.daysRunning !== null && (e.longest === null || a.daysRunning > e.longest)) e.longest = a.daysRunning;
    byAdv.set(k, e);
  }
  const advertisers = [...byAdv.values()].sort((a, b) => b.ads - a.ads || (b.longest ?? 0) - (a.longest ?? 0));

  const rows = view === "ads" ? shown : advertisers;
  const pages = Math.max(1, Math.ceil(rows.length / PER_PAGE));
  const page = Math.min(pages, Math.max(1, Number(sp.page) || 1));
  const slice = rows.slice((page - 1) * PER_PAGE, page * PER_PAGE);
  const qs = (o: Partial<SP>) => { const s = new URLSearchParams(Object.entries({ ...sp, ...o }).filter(([, v]) => v !== undefined && v !== "") as [string, string][]); return `/trends/ads?${s.toString()}`; };
  const maxDays = Math.max(30, ...shown.map((a) => a.daysRunning ?? 0));
  const libCounts = counts.filter((c) => (!platform || c.platform === platform) && (!kw || c.keyword === kw) && (!cat || cat.keywords.some((k) => k.toLowerCase() === c.keyword))).sort((a, b) => (b.total ?? 0) - (a.total ?? 0));
  const libTotal = libCounts.reduce((s, c) => s + (c.total ?? 0), 0);
  const active = [sp.q, kw, cat, min, sp.sort && sp.sort !== "longest" ? sp.sort : null].filter(Boolean).length;

  return (
    <>
      <header className="az-pagehead">
        <div>
          <h1 className="page">Competitor ads</h1>
          <p className="sub">Every ad your scanner read from the Meta, TikTok and Google ad libraries, in one place. An ad that keeps running for months is usually one that pays for itself.</p>
        </div>
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
          <Link href="/trends/explore?tab=competitors" className="btn btn-sm btn-ghost">Look up a competitor website</Link>
          <Link href="/trends/explore" className="btn btn-sm btn-ghost">Scan a keyword</Link>
        </div>
      </header>

      <form method="get" action="/trends/ads" className="card bs-filter">
        <input type="hidden" name="p" value={platform ?? ""} />
        <input type="hidden" name="view" value={view} />
        <div className="az-search-row">
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true"><path d="M11 19a8 8 0 1 0 0-16 8 8 0 0 0 0 16zM21 21l-4.3-4.3" /></svg>
          <input name="q" defaultValue={sp.q ?? ""} placeholder="Search advertisers or keywords" aria-label="Search ads" maxLength={80} />
          <button className="btn" type="submit">Search</button>
        </div>
        <input type="checkbox" id="ca-filters" className="bs-toggle-in" defaultChecked={active > 0} />
        <label htmlFor="ca-filters" className="bs-toggle btn btn-sm btn-ghost">Filters{active > 0 ? ` (${active} on)` : ""}</label>
        <div className="bs-panel">
        <div className="bs-grid">
          <label>Market<select name="market" defaultValue="PL">{AD_MARKETS.map((m) => <option key={m.code} value={m.code}>{m.name}</option>)}<option disabled>More markets later</option></select></label>
          <label>Niche<select name="niche" defaultValue={cat?.slug ?? ""}><option value="">All niches</option>{cats.map((c) => <option key={c.id} value={c.slug}>{c.name}</option>)}</select></label>
          <label>Found for keyword<select name="kw" defaultValue={kw ?? ""}><option value="">All keywords ({keywords.length})</option>{keywords.map((k) => <option key={k} value={k}>{k}</option>)}</select></label>
          <label>Sort by<select name="sort" defaultValue={sort}>{Object.entries(SORTS).map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></label>
          <label>Running at least<select name="min" defaultValue={sp.min ?? ""}><option value="">any time</option><option value="7">7 days</option><option value="30">30 days</option><option value="90">90 days</option><option value="180">180 days</option></select></label>
          <label>Seen in the last<select name="days" defaultValue={String(days)}><option value="30">30 days</option><option value="90">90 days</option><option value="180">180 days</option><option value="365">a year</option></select></label>
        </div>
        <div className="bs-foot">
          <span className="muted">Ad libraries are read for Poland only for now.</span>
          <div className="inline-actions">
            {active > 0 && <Link href={`/trends/ads${platform ? `?p=${platform}` : ""}`} className="btn btn-sm btn-ghost">Clear {active} filter{active === 1 ? "" : "s"}</Link>}
            <button className="btn btn-sm" type="submit">Apply filters</button>
          </div>
        </div>
        </div>
      </form>

      <div className="az-kpis">
        <div className="az-kpi"><span>Ads collected</span><b className="tabnum">{int(shown.length)}</b><small className="muted tabnum">{AD_PLATFORMS.map((p) => `${PLATFORM_NAME[p]} ${int(base.filter((a) => a.platform === p).length)}`).join(" · ")}</small></div>
        <div className="az-kpi"><span>Advertisers</span><b className="tabnum">{int(advertisers.length)}</b><small className="muted">running these ads</small></div>
        <div className="az-kpi"><span>Running 30+ days</span><b className="tabnum">{int(shown.filter((a) => (a.daysRunning ?? 0) >= 30).length)}</b><small className="muted">proven enough to keep paying for</small></div>
        <div className="az-kpi"><span>In the libraries</span><b className="tabnum">{libTotal ? int(libTotal) : "—"}</b><small className="muted">ads the libraries report for these keywords; up to 60 are read per scan</small></div>
      </div>

      <section className="card">
        <div className="ca-bar">
          <div className="az-seg" role="tablist" aria-label="Platform">
            <Link href={qs({ p: undefined, page: undefined })} className={!platform ? "on" : ""}>All <span className="tabnum">{int(base.length)}</span></Link>
            {AD_PLATFORMS.map((p) => <Link key={p} href={qs({ p, page: undefined })} className={platform === p ? "on" : ""}>{PLATFORM_NAME[p]} <span className="tabnum">{int(base.filter((a) => a.platform === p).length)}</span></Link>)}
          </div>
          <div className="az-seg" role="tablist" aria-label="View">
            <Link href={qs({ view: undefined, page: undefined })} className={view === "ads" ? "on" : ""}>Ads</Link>
            <Link href={qs({ view: "advertisers", page: undefined })} className={view === "advertisers" ? "on" : ""}>Advertisers</Link>
          </div>
        </div>

        {!rows.length ? (
          <p className="muted">{ads.length ? "No ad matches these filters." : <>No ads read yet. Type a competitor&apos;s website or a keyword in <Link href="/trends/explore">Market research</Link> to find ads on Google, Meta and TikTok.</>}</p>
        ) : view === "ads" ? (
          <table className="t ca-table">
            <thead><tr><th>Advertiser</th><th style={{ textAlign: "left" }}>Platform</th><th style={{ textAlign: "left" }} className="ca-opt">Found for</th><th style={{ textAlign: "left" }} className="ca-opt">Shown since</th><th className="num">Days running</th>{shown.some((a) => a.reach) && <th className="num ca-opt">Reach</th>}<th className="ca-opt" /></tr></thead>
            <tbody>
              {(slice as CompetitorAd[]).map((a) => (
                <tr key={`${a.platform}-${a.id}`}>
                  <td><b>{a.url ? <a href={a.url} target="_blank" rel="noopener noreferrer nofollow">{a.advertiser}</a> : a.advertiser}</b></td>
                  <td style={{ textAlign: "left" }}><span className={`tag ca-${a.platform}`}>{PLATFORM_NAME[a.platform]}</span></td>
                  <td style={{ textAlign: "left" }} className="muted ca-opt">{a.keywords.slice(0, 3).join(", ")}{a.keywords.length > 3 ? ` +${a.keywords.length - 3}` : ""}</td>
                  <td style={{ textAlign: "left" }} className="tabnum ca-opt">{a.started ?? "—"}{a.ended ? <small className="muted"> to {a.ended}</small> : null}</td>
                  <td className="num"><span className="ca-days"><i><s style={{ width: `${Math.min(100, ((a.daysRunning ?? 0) / maxDays) * 100)}%` }} /></i><b className="tabnum">{a.daysRunning === null ? "—" : int(a.daysRunning)}</b></span></td>
                  {shown.some((x) => x.reach) && <td className="num tabnum ca-opt">{a.reach ?? "—"}</td>}
                  <td className="num ca-opt">{a.url ? <a className="link" href={a.url} target="_blank" rel="noopener noreferrer nofollow">Open ad ↗</a> : null}</td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : (
          <table className="t ca-table">
            <thead><tr><th>Advertiser</th><th className="num">Ads</th><th style={{ textAlign: "left" }}>Platforms</th><th className="num">Longest running</th><th style={{ textAlign: "left" }}>Found for</th><th /></tr></thead>
            <tbody>
              {(slice as typeof advertisers).map((a) => (
                <tr key={a.name}>
                  <td><b>{a.name}</b></td>
                  <td className="num tabnum">{int(a.ads)}</td>
                  <td style={{ textAlign: "left" }}>{[...a.platforms].map((p) => <span key={p} className={`tag ca-${p}`}>{PLATFORM_NAME[p]}</span>)}</td>
                  <td className="num tabnum">{a.longest === null ? "—" : `${int(a.longest)} days`}</td>
                  <td style={{ textAlign: "left" }} className="muted">{[...a.keywords].slice(0, 3).join(", ")}{a.keywords.size > 3 ? ` +${a.keywords.size - 3}` : ""}</td>
                  <td className="num"><Link className="link" href={qs({ q: a.name, view: undefined, page: undefined })}>See ads</Link></td>
                </tr>
              ))}
            </tbody>
          </table>
        )}

        {pages > 1 && (
          <nav className="ca-pages" aria-label="Pages">
            {page > 1 ? <Link href={qs({ page: String(page - 1) })} className="btn btn-sm btn-ghost" scroll={false}>← Previous</Link> : <span />}
            <span className="muted tabnum">Page {page} of {pages} · {int(rows.length)} {view === "ads" ? "ads" : "advertisers"}</span>
            {page < pages ? <Link href={qs({ page: String(page + 1) })} className="btn btn-sm btn-ghost" scroll={false}>Next →</Link> : <span />}
          </nav>
        )}
      </section>

      {libCounts.length > 0 && (
        <section className="card">
          <div className="az-card-head"><h3>What the libraries report</h3><small className="muted">Latest scan per keyword. To read more of them, scan the keyword again.</small></div>
          <table className="t tabnum">
            <thead><tr><th>Keyword</th><th style={{ textAlign: "left" }}>Platform</th><th className="num">Ads in the library</th><th className="num">Read by acezilla</th><th style={{ textAlign: "left" }}>Scanned</th></tr></thead>
            <tbody>{libCounts.slice(0, 30).map((c) => <tr key={`${c.platform}-${c.keyword}`}><td>{c.keyword}</td><td style={{ textAlign: "left" }}><span className={`tag ca-${c.platform}`}>{PLATFORM_NAME[c.platform]}</span></td><td className="num">{c.total === null ? "—" : int(c.total)}</td><td className="num">{int(c.read)}</td><td style={{ textAlign: "left" }}>{c.scannedAt.slice(0, 10)}</td></tr>)}</tbody>
          </table>
        </section>
      )}
    </>
  );
}
