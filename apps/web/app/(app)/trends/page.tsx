import Link from "next/link";
import { getWorkspaceContext } from "@/lib/workspace";
import { loadBoard } from "@/lib/trends";
import { ConfidenceMeter, DirectionTag, ScoreRing, Sparkline } from "@/components/trends/marks";
import { SOURCE_LABEL } from "@/lib/trend-labels";
import { RefreshButton } from "@/components/trends/buttons";
import { NewNiche } from "@/components/trends/niche-controls";

export const metadata = { title: "Trends · acezilla" };
export const dynamic = "force-dynamic";

export default async function Trends({ searchParams }: { searchParams: Promise<{ dir?: string }> }) {
  const sp = await searchParams;
  const { supabase, current } = await getWorkspaceContext();
  if (!current) return <div className="empty"><b>No workspace</b>Create one in Setup.</div>;
  const { rows, week } = await loadBoard(supabase, current.id);
  const filter = ["rising", "flat", "falling"].includes(sp.dir ?? "") ? sp.dir : null;
  const shown = rows.filter((r) => !filter || r.latest?.direction === filter);
  const sorted = [...shown].sort((a, b) => (b.latest?.score ?? -1) - (a.latest?.score ?? -1));
  return (
    <>
      <div className="section-head">
        <div>
          <h1 className="page" style={{ margin: 0 }}>What is about to sell</h1>
          <p className="sub">One score per niche, 0 to 100. Above 58 is rising, below 42 is falling. {week ? `Latest full week: ${week}.` : "No scores yet."}</p>
        </div>
        <div className="trend-head-actions"><NewNiche /><RefreshButton /></div>
      </div>
      <div className="chips" role="group" aria-label="Filter by direction">
        <Link href="/trends" className={`chip${!filter ? " on" : ""}`}>All</Link>
        <Link href="/trends?dir=rising" className={`chip${filter === "rising" ? " on" : ""}`}>▲ Rising</Link>
        <Link href="/trends?dir=flat" className={`chip${filter === "flat" ? " on" : ""}`}>▬ Flat</Link>
        <Link href="/trends?dir=falling" className={`chip${filter === "falling" ? " on" : ""}`}>▼ Falling</Link>
      </div>
      <div className="trend-list">
        {sorted.map(({ category: c, latest, history, previous }) => (
          <Link key={c.id} href={`/trends/${c.slug}`} className="trend-row">
            {latest ? <ScoreRing score={latest.score} /> : <span className="score" aria-hidden="true" />}
            <div>
              <h3>{c.name}</h3>
              <small>{latest ? `${latest.sources_used} of 3 sources${previous !== null ? ` · ${latest.score - previous >= 0 ? "+" : ""}${latest.score - previous} vs last week` : ""}` : "No score yet. Press Refresh now."}</small>
              <div className="tags">{(latest?.rationale.sources ?? []).map((s) => <span key={s.source} className={`tag${SOURCE_LABEL[s.source]?.own ? " own" : ""}`}>{SOURCE_LABEL[s.source]?.name ?? s.source}</span>)}</div>
            </div>
            <span>{latest ? <DirectionTag direction={latest.direction} /> : <span className="muted">—</span>}</span>
            <span>{latest ? <ConfidenceMeter level={latest.confidence} /> : <span className="muted">—</span>}</span>
            <Sparkline points={history.map((h) => h.score)} />
            <span className="go" aria-hidden="true">›</span>
          </Link>
        ))}
        {sorted.length === 0 && <div className="empty"><b>Nothing matches this filter</b><Link href="/trends" className="link">Show all niches</Link></div>}
      </div>
      <p className="muted">Open a niche to rename it, delete it or change its words. Tracking a keyword in Market research adds it to a niche here.</p>
      <p className="muted">Sources not connected yet: Google search demand needs Google Ads reconnected, and competitor ads need Meta Ad Library approval. Until then a score rests on fewer sources, so its confidence stays low and no budget drafts are made.</p>
    </>
  );
}
