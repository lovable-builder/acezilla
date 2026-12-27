import Link from "next/link";
import { notFound } from "next/navigation";
import { parseMarketBrief } from "@acezilla/models";
import { getWorkspaceContext } from "@/lib/workspace";
import { loadBoard } from "@/lib/trends";
import { loadBestSellers } from "@/lib/best-sellers";
import { ConfidenceMeter, DirectionTag, ScoreRing, Sparkline } from "@/components/trends/marks";
import { BriefButton } from "@/components/trends/buttons";
import { NicheActions, NicheWords } from "@/components/trends/niche-controls";
import { AdList, BriefView, SellerList } from "@/components/trends/sellers";
import { SOURCE_LABEL } from "@/lib/trend-labels";

export const dynamic = "force-dynamic";

const SHOPS = new Set(["allegro", "amazon", "aliexpress"]);

export default async function Category({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const { supabase, current } = await getWorkspaceContext();
  if (!current) notFound();
  const { rows } = await loadBoard(supabase, current.id);
  const row = rows.find((r) => r.category.slug === slug);
  if (!row) notFound();
  const { category: c, latest, history } = row;
  const words = new Set(c.keywords.map((k) => k.toLowerCase()));
  const [{ data: drafts }, { data: acc }, { data: sig }, { data: briefRow }, sellers] = await Promise.all([
    supabase.from("budget_recommendations").select("id,platform,suggested_shift_pct,status").eq("category_id", c.id).order("week", { ascending: false }).limit(5),
    supabase.from("prediction_accuracy").select("hit").eq("category_id", c.id),
    supabase.from("trend_signals").select("detail").eq("category_id", c.id).eq("source", "google_trends").order("week", { ascending: false }).limit(1),
    supabase.from("ai_summary").select("content,day").eq("workspace_id", current.id).eq("kind", `market:${c.id}`).order("day", { ascending: false }).limit(1).maybeSingle(),
    loadBestSellers(supabase, current.id, 60),
  ]);
  const mine = sellers.filter((r) => r.categoryId === c.id || words.has(r.keyword.toLowerCase()));
  const top = mine.filter((r) => SHOPS.has(r.market)).sort((a, b) => (b.units ?? -1) - (a.units ?? -1)).slice(0, 10);
  const ads = mine.filter((r) => r.market === "meta_ads" || r.market === "google_ads").sort((a, b) => (b.units ?? -1) - (a.units ?? -1)).slice(0, 8);
  const suggestions = ((sig?.[0]?.detail as { suggestions?: string[] } | undefined)?.suggestions ?? []).slice(0, 12);
  const sources = latest?.rationale.sources ?? [];
  const hits = acc ?? [];
  const content = briefRow?.content as { brief?: unknown; basedOn?: { sellers: number; metaKeywords: number; competitors: number; hashtags: number } } | undefined;
  const brief = content ? parseMarketBrief(content.brief) : null;

  return (
    <>
      <div className="az-crumb"><Link href="/trends">Trends</Link><span>/</span>{c.name}</div>
      <header className="az-pagehead">
        <div>
          <h1 className="page">{c.name}</h1>
          <p className="sub">{latest ? `Trend score ${latest.score}/100 from ${latest.sources_used} source${latest.sources_used === 1 ? "" : "s"}.` : "Market evidence from the scanner."}{c.launch_date ? ` Launching ${c.launch_date}.` : ""}</p>
        </div>
        <div className="inline-actions">
          <Link className="btn btn-sm btn-ghost" href={`/plan?s=niche:${c.id}`}>Media plan & budget</Link>
          <BriefButton categoryId={c.id} label={brief ? "Rewrite the AI brief" : "Write the AI media-buying brief"} />
          <NicheActions id={c.id} name={c.name} />
        </div>
      </header>

      {latest && (
        <div className="az-kpis">
          <div className="az-kpi"><span>Trend score</span><ScoreRing score={latest.score} /></div>
          <div className="az-kpi"><span>Direction</span><b><DirectionTag direction={latest.direction} /></b></div>
          <div className="az-kpi"><span>Confidence</span><b><ConfidenceMeter level={latest.confidence} /></b></div>
          {hits.length >= 4 && <div className="az-kpi"><span>Track record</span><b className="tabnum">{Math.round((hits.filter((h) => h.hit).length / hits.length) * 100)}%</b></div>}
          {top.length > 0 && <div className="az-kpi"><span>Products scanned</span><b className="tabnum">{mine.filter((r) => SHOPS.has(r.market)).length}</b></div>}
        </div>
      )}

      {brief && content && briefRow && (
        <section className="card"><div className="eyebrow">AI media-buying brief</div><BriefView brief={brief} day={briefRow.day as string} basedOn={content.basedOn} /></section>
      )}

      {top.length > 0 && (
        <section className="card">
          <div className="az-card-head"><h3>Best sellers in this niche</h3><Link href={`/trends/best-sellers?niche=${c.slug}`} className="link">See all →</Link></div>
          <SellerList rows={top} currency={current.currency} country={current.country} />
        </section>
      )}

      <div className="grid2">
        {history.length > 1 && (
          <section className="card"><h3>Last {history.length} weeks</h3><Sparkline points={history.map((h) => h.score)} width={560} height={90} /></section>
        )}
        {sources.length > 0 && (
          <section className="card">
            <h3>Where the score comes from</h3>
            {sources.map((u) => { const meta = SOURCE_LABEL[u.source as string]; return (
              <div key={u.source} className="rowline"><span><b>{meta?.name ?? u.source}</b>{meta?.own ? <span className="tag own">Your ads</span> : null}</span><span className="tabnum">{u.score} · {u.weeks} wk</span></div>
            ); })}
          </section>
        )}
      </div>

      {ads.length > 0 && <section className="card"><h3>Ads running the longest</h3><AdList rows={ads} country={current.country} /></section>}

      <div className="grid2">
        {suggestions.length > 0 && <section className="card"><h3>What {current.country === "DE" ? "Germany" : "Poland"} types into Google</h3><div className="tags">{suggestions.map((k) => <span key={k} className="tag">{k}</span>)}</div></section>}
        <section className="card"><h3>Tracked words</h3><NicheWords id={c.id} keywords={c.keywords} /></section>
      </div>

      {(drafts ?? []).length > 0 && (
        <section className="card"><h3>Budget drafts</h3>
          {(drafts ?? []).map((d) => <div key={d.id as string} className="rowline"><span>{String(d.platform)} {Number(d.suggested_shift_pct) > 0 ? "+" : ""}{Number(d.suggested_shift_pct)}%</span><span className={`status ${d.status}`}>{String(d.status)}</span></div>)}
          <Link href="/decisions" className="link">Open drafts</Link>
        </section>
      )}
    </>
  );
}
