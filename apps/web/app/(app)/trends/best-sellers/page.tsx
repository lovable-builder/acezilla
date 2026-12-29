import Link from "next/link";
import { getWorkspaceContext } from "@/lib/workspace";
import { ensureCategories } from "@/lib/trends";
import { cachedBestSellers } from "@/lib/cached";
import { marketName, type Market, type SellerRow } from "@/lib/best-sellers";
import { BestSellerTabs, SellerList } from "@/components/trends/sellers";
import { int, money } from "@/lib/format";

export const metadata = { title: "Best sellers · acezilla" };
export const dynamic = "force-dynamic";

const SHOPS: Market[] = ["allegro", "aliexpress", "amazon"];
type SP = { q?: string; kw?: string; niche?: string; market?: string; min?: string; pmin?: string; pmax?: string; sort?: string; ads?: string; days?: string; n?: string };
const SORTS: Record<string, string> = { pieces: "Most pieces sold", revenue: "Highest revenue (pieces × price)", gain: "Selling fastest now (since last scan)", rating: "Best rated", cheap: "Price: low to high", dear: "Price: high to low" };

/** Lower-case and without Polish accents, so "wentylator sufitowy" finds "Wentylator SUFITOWY" and "zarowka" finds "żarówka". */
const fold = (s: string) => s.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/ł/g, "l");
const num = (v: string | undefined) => { const n = Number(v); return v && Number.isFinite(n) && n >= 0 ? n : null; };

export default async function BestSellers({ searchParams }: { searchParams: Promise<SP> }) {
  const sp = await searchParams;
  const { supabase, current } = await getWorkspaceContext();
  if (!current) return null;
  const days = [7, 30, 60, 90].includes(Number(sp.days)) ? Number(sp.days) : 60;
  const [rows, cats] = await Promise.all([cachedBestSellers(current.id, days), ensureCategories(supabase, current.id)]);

  const cat = cats.find((c) => c.slug === sp.niche);
  const market = SHOPS.includes(sp.market as Market) ? (sp.market as Market) : null;
  const words = fold(sp.q ?? "").split(/\s+/).filter((w) => w.length >= 2);
  const min = num(sp.min), pmin = num(sp.pmin), pmax = num(sp.pmax);
  const sort = sp.sort && SORTS[sp.sort] ? sp.sort : "pieces";
  const hideAds = sp.ads === "hide";
  const limit = Math.min(300, Math.max(50, Number(sp.n) || 50));

  const inNiche = (r: SellerRow) => !cat || r.categoryId === cat.id || cat.keywords.some((k) => k.toLowerCase() === r.keyword.toLowerCase());
  const shopAll = rows.filter((r) => SHOPS.includes(r.market));
  const keywords = [...new Set(shopAll.filter(inNiche).map((r) => r.keyword.toLowerCase()))].sort();
  const kw = sp.kw && keywords.includes(sp.kw.toLowerCase()) ? sp.kw.toLowerCase() : null;

  const filtered = shopAll.filter((r) => inNiche(r)
    && (!kw || r.keyword.toLowerCase() === kw)
    && (!market || r.market === market)
    // Amazon shows ratings, not sales: it joins the list only when picked, or when sorting by rating or price.
    && (market === "amazon" || r.market !== "amazon" || ["rating", "cheap", "dear"].includes(sort))
    && (!words.length || words.every((w) => fold(`${r.name} ${r.keyword}`).includes(w)))
    && (min === null || (r.units ?? 0) >= min)
    && (pmin === null || (r.price !== null && r.price >= pmin))
    && (pmax === null || (r.price !== null && r.price <= pmax))
    && (!hideAds || !r.sponsored));
  const key: Record<string, (r: SellerRow) => number> = {
    pieces: (r) => r.units ?? -1, revenue: (r) => (r.units !== null && r.price !== null && r.market !== "amazon" ? r.units * r.price : -1),
    gain: (r) => r.gain ?? -1, rating: (r) => (r.rating ?? 0) * 1e6 + (r.reviews ?? r.units ?? 0), cheap: (r) => -(r.price ?? 1e9), dear: (r) => r.price ?? -1,
  };
  const sorted = filtered.sort((a, b) => key[sort]!(b) - key[sort]!(a));
  const list = sorted.slice(0, limit);
  const sellers = sorted.filter((r) => r.market !== "amazon");
  const pieces = sellers.reduce((s, r) => s + (r.units ?? 0), 0);
  const prices = sorted.map((r) => r.price).filter((p): p is number => p !== null).sort((a, b) => a - b);
  const median = prices.length ? prices[Math.floor(prices.length / 2)]! : null;
  const tags = rows.filter((r) => r.market === "tiktok").sort((a, b) => (b.views ?? 0) - (a.views ?? 0)).slice(0, 12);
  const active = [sp.q, kw, cat, market, min, pmin, pmax, hideAds || null].filter((x) => x !== null && x !== undefined && x !== "").length;
  const more = (() => { const s = new URLSearchParams(Object.entries(sp).filter(([, v]) => v) as [string, string][]); s.set("n", String(limit + 50)); return `/trends/best-sellers?${s.toString()}`; })();

  return (
    <>
      <header className="az-pagehead">
        <div>
          <h1 className="page">Best sellers</h1>
          <p className="sub">Search everything your scanner has read on {current.country === "DE" ? "Amazon.de and AliExpress (ships from Germany)" : "Allegro, AliExpress (ships from Poland) and Amazon.pl"}, then narrow it down.</p>
        </div>
        <div className="inline-actions"><Link href="/trends/ads" className="btn btn-sm btn-ghost">Competitor ads</Link><Link href="/trends/explore" className="btn btn-sm btn-ghost">Scan a new keyword</Link></div>
      </header>
      <BestSellerTabs on="keywords" />

      <form method="get" action="/trends/best-sellers" className="card bs-filter">
        <div className="az-search-row">
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true"><path d="M11 19a8 8 0 1 0 0-16 8 8 0 0 0 0 16zM21 21l-4.3-4.3" /></svg>
          <input name="q" defaultValue={sp.q ?? ""} placeholder="Search product titles, e.g. pilot, 52 cale, rgb, ściemnialny" aria-label="Search products" maxLength={80} />
          <button className="btn" type="submit">Search</button>
        </div>
        <input type="checkbox" id="bs-filters" className="bs-toggle-in" defaultChecked={active > 0} />
        <label htmlFor="bs-filters" className="bs-toggle btn btn-sm btn-ghost">Filters{active > 0 ? ` (${active} on)` : ""}</label>
        <div className="bs-panel">
        <div className="bs-grid">
          <label>Found for keyword<select name="kw" defaultValue={kw ?? ""}><option value="">All keywords ({keywords.length})</option>{keywords.map((k) => <option key={k} value={k}>{k}</option>)}</select></label>
          <label>Niche<select name="niche" defaultValue={cat?.slug ?? ""}><option value="">All niches</option>{cats.map((c) => <option key={c.id} value={c.slug}>{c.name}</option>)}</select></label>
          <label>Market<select name="market" defaultValue={market ?? ""}><option value="">Allegro + AliExpress</option>{SHOPS.map((m) => <option key={m} value={m}>{marketName(m, current.country)}{m === "amazon" ? " (ratings)" : ""}</option>)}</select></label>
          <label>Sort by<select name="sort" defaultValue={sort}>{Object.entries(SORTS).map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></label>
          <label>Sold at least<input name="min" type="number" min={0} step={10} defaultValue={sp.min ?? ""} placeholder="any" className="tabnum" /></label>
          <label>Price from ({current.currency})<input name="pmin" type="number" min={0} step={1} defaultValue={sp.pmin ?? ""} placeholder="0" className="tabnum" /></label>
          <label>Price to ({current.currency})<input name="pmax" type="number" min={0} step={1} defaultValue={sp.pmax ?? ""} placeholder="any" className="tabnum" /></label>
          <label>Seen in the last<select name="days" defaultValue={String(days)}><option value="7">7 days</option><option value="30">30 days</option><option value="60">60 days</option><option value="90">90 days</option></select></label>
        </div>
        <div className="bs-foot">
          <label className="az-check"><input type="checkbox" name="ads" value="hide" defaultChecked={hideAds} />Hide sponsored listings</label>
          <div className="inline-actions">
            {active > 0 && <Link href="/trends/best-sellers" className="btn btn-sm btn-ghost">Clear {active} filter{active === 1 ? "" : "s"}</Link>}
            <button className="btn btn-sm" type="submit">Apply filters</button>
          </div>
        </div>
        </div>
      </form>

      <div className="az-kpis">
        <div className="az-kpi"><span>Products found</span><b className="tabnum">{int(sorted.length)}</b><small className="muted">of {int(shopAll.length)} scanned</small></div>
        <div className="az-kpi"><span>Pieces sold (Allegro + AliExpress)</span><b className="tabnum">{int(pieces)}</b><small className="muted">across the results</small></div>
        <div className="az-kpi"><span>Median price</span><b className="tabnum">{median === null ? "—" : money(median, current.currency)}</b><small className="muted">of the results</small></div>
        <div className="az-kpi"><span>Sponsored</span><b className="tabnum">{sorted.length ? `${Math.round((sorted.filter((r) => r.sponsored).length / sorted.length) * 100)}%` : "—"}</b><small className="muted">of the results pay for placement</small></div>
      </div>

      <section className="card">
        <div className="az-card-head"><h3>{SORTS[sort]}</h3><small className="muted tabnum">showing {int(list.length)} of {int(sorted.length)}</small></div>
        {sorted.length ? <SellerList rows={list} currency={current.currency} showKeyword={!kw} country={current.country} /> : <p className="muted">No product matches these filters. Loosen one, or <Link href="/trends/explore">scan a new keyword</Link>.</p>}
        {sorted.length > list.length && <div className="bs-more"><Link href={more} className="btn btn-sm btn-ghost" scroll={false}>Show 50 more</Link></div>}
      </section>


      {tags.length > 0 && !active && (
        <section className="card">
          <h3>Trending on TikTok in {current.country === "DE" ? "Germany" : "Poland"}</h3>
          <div className="az-tagcloud">
            {tags.map((t) => <a key={t.id} href={t.url ?? undefined} target="_blank" rel="noopener noreferrer nofollow" className="az-tagchip"><b>{t.name || t.id}</b>{t.views ? <span className="tabnum">{int(t.views)} views</span> : null}</a>)}
          </div>
        </section>
      )}
    </>
  );
}
