import Link from "next/link";
import { getWorkspaceContext } from "@/lib/workspace";
import { ensureCategories } from "@/lib/trends";
import { loadBestSellers, MARKET_NAME, type Market } from "@/lib/best-sellers";
import { AdList, SellerList } from "@/components/trends/sellers";
import { int } from "@/lib/format";

export const metadata = { title: "Best sellers · acezilla" };
export const dynamic = "force-dynamic";

const SHOPS: Market[] = ["allegro", "amazon", "aliexpress"];

export default async function BestSellers({ searchParams }: { searchParams: Promise<{ market?: string; niche?: string }> }) {
  const { market, niche } = await searchParams;
  const { supabase, current } = await getWorkspaceContext();
  if (!current) return null;
  const [rows, cats] = await Promise.all([loadBestSellers(supabase, current.id, 60), ensureCategories(supabase, current.id)]);
  const cat = cats.find((c) => c.slug === niche);
  const inNiche = (r: (typeof rows)[number]) => !cat || r.categoryId === cat.id || cat.keywords.some((k) => k.toLowerCase() === r.keyword.toLowerCase());
  const shopRows = rows.filter((r) => SHOPS.includes(r.market) && inNiche(r));
  const marketsWithData = SHOPS.filter((m) => shopRows.some((r) => r.market === m));
  const picked = marketsWithData.includes(market as Market) ? (market as Market) : null;
  const list = shopRows.filter((r) => !picked || r.market === picked).sort((a, b) => (b.units ?? -1) - (a.units ?? -1)).slice(0, 60);
  const ads = rows.filter((r) => (r.market === "meta_ads" || r.market === "google_ads") && inNiche(r)).sort((a, b) => (b.units ?? -1) - (a.units ?? -1)).slice(0, 12);
  const tags = rows.filter((r) => r.market === "tiktok").sort((a, b) => (b.views ?? 0) - (a.views ?? 0)).slice(0, 12);
  const nichesWithData = cats.filter((c) => rows.some((r) => r.categoryId === c.id || c.keywords.some((k) => k.toLowerCase() === r.keyword.toLowerCase())));
  const pieces = list.reduce((s, r) => s + (r.units ?? 0), 0);
  const q = (p: { market?: string | null; niche?: string | null }) => {
    const s = new URLSearchParams();
    const m = p.market === undefined ? picked : p.market; const n = p.niche === undefined ? cat?.slug : p.niche;
    if (m) s.set("market", m); if (n) s.set("niche", n);
    const t = s.toString(); return `/trends/best-sellers${t ? `?${t}` : ""}`;
  };

  return (
    <>
      <header className="az-pagehead">
        <div>
          <h1 className="page">Best sellers</h1>
          <p className="sub">What sells the most pieces on Allegro, Amazon.pl and AliExpress (ships from Poland), and the ads that keep running. From your scanner, last 60 days.</p>
        </div>
        <Link href="/connections/scanner" className="btn btn-sm btn-ghost">Scan more keywords</Link>
      </header>

      <div className="az-kpis">
        <div className="az-kpi"><span>Products</span><b className="tabnum">{int(list.length)}</b></div>
        <div className="az-kpi"><span>Pieces counted</span><b className="tabnum">{int(pieces)}</b></div>
        <div className="az-kpi"><span>Markets</span><b className="tabnum">{marketsWithData.length}</b></div>
        {ads.length > 0 && <div className="az-kpi"><span>Competitor ads</span><b className="tabnum">{ads.length}</b></div>}
      </div>

      <div className="az-filters">
        {marketsWithData.length > 1 && (
          <div className="az-seg" role="group" aria-label="Market">
            <Link href={q({ market: null })} className={!picked ? "on" : ""}>All markets</Link>
            {marketsWithData.map((m) => <Link key={m} href={q({ market: m })} className={picked === m ? "on" : ""}>{MARKET_NAME[m]}</Link>)}
          </div>
        )}
        {nichesWithData.length > 1 && (
          <div className="az-seg" role="group" aria-label="Niche">
            <Link href={q({ niche: null })} className={!cat ? "on" : ""}>All niches</Link>
            {nichesWithData.map((c) => <Link key={c.id} href={q({ niche: c.slug })} className={cat?.id === c.id ? "on" : ""}>{c.name}</Link>)}
          </div>
        )}
      </div>

      <section className="card"><SellerList rows={list} currency={current.currency} /></section>

      {ads.length > 0 && <section className="card"><div className="az-card-head"><h3>Competitor ads running the longest</h3><small className="muted">Long-running ads usually pay for themselves</small></div><AdList rows={ads} /></section>}

      {tags.length > 0 && (
        <section className="card">
          <h3>Trending on TikTok in Poland</h3>
          <div className="az-tagcloud">
            {tags.map((t) => <a key={t.id} href={t.url ?? undefined} target="_blank" rel="noopener noreferrer nofollow" className="az-tagchip"><b>{t.name || t.id}</b>{t.views ? <span className="tabnum">{int(t.views)} views</span> : null}</a>)}
          </div>
        </section>
      )}
    </>
  );
}
