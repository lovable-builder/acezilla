import Link from "next/link";
import { getWorkspaceContext } from "@/lib/workspace";
import { loadBoard } from "@/lib/trends";
import { loadLoop } from "@/lib/loop";
import { ConfidenceMeter, DirectionTag, ScoreRing, Sparkline } from "@/components/trends/marks";
import { DraftButtons, RefreshButton } from "@/components/trends/buttons";
import { PLATFORM_NAME } from "@/components/trends/drafts";

export const metadata = { title: "Home · acezilla" };
export const dynamic = "force-dynamic";

export default async function Home() {
  const { supabase, current } = await getWorkspaceContext();
  if (!current) return <div className="empty"><b>No workspace yet</b>Create one in Setup.</div>;
  const [{ rows, week }, loop, { data: drafts }] = await Promise.all([
    loadBoard(supabase, current.id),
    loadLoop(supabase, current.id),
    supabase.from("budget_recommendations").select("id,platform,suggested_shift_pct,rationale,status,categories(name)").eq("workspace_id", current.id).eq("status", "draft").order("created_at", { ascending: false }).limit(20),
  ]);
  const list = (drafts ?? []) as unknown as { id: string; platform: string; suggested_shift_pct: number; rationale: string; status: "draft"; categories: { name: string } | null }[];
  const top = [...list].sort((a, b) => Math.abs(Number(b.suggested_shift_pct)) - Math.abs(Number(a.suggested_shift_pct)))[0];
  const scored = rows.filter((r) => r.latest).sort((a, b) => b.latest!.score - a.latest!.score);
  const next = loop.nodes.find((n) => n.state === "problem" || n.state === "needs");
  return (
    <>
      <div className="hero">
        <h1>{top ? `${top.categories?.name ?? "A niche"}: move ${Math.abs(Number(top.suggested_shift_pct))}% ${Number(top.suggested_shift_pct) < 0 ? "away from" : "to"} ${PLATFORM_NAME[top.platform] ?? top.platform}` : scored[0] ? `${scored[0].category.name} leads this week` : "Find what will sell next"}</h1>
        <p>{top ? top.rationale : scored.length ? "No budget change is needed this week. The scores below show where interest is moving." : "Connect your sources, then refresh the radar to score your four niches."}</p>
        {top ? <div style={{ background: "var(--surface)", color: "var(--ink)", borderRadius: 14, padding: 14, width: "fit-content" }}><DraftButtons id={top.id} status="draft" /></div> : !scored.length ? <RefreshButton label="Score my niches" /> : null}
        {list.length > 1 && <Link href="/decisions" className="link" style={{ color: "#c9d3ff" }}>{list.length - 1} more draft{list.length - 1 === 1 ? "" : "s"} in Decisions →</Link>}
      </div>
      <div className="stat-row">
        {loop.nodes.map((n, i) => (
          <Link key={n.key} href={n.href} className="stat"><span>{i + 1} · {n.label}</span><b style={{ fontSize: 18 }}>{n.text}</b><span>{n.state === "ok" ? "● ok" : n.state === "needs" ? "◉ needs you" : n.state === "problem" ? "▲ problem" : "○ waiting"}</span></Link>
        ))}
        <div className="stat"><span>Hit rate</span><b>{loop.hitRate === null ? "Too early" : `${Math.round(loop.hitRate * 100)}%`}</b><span>trend calls that matched sales</span></div>
      </div>
      {next && <p className="muted" style={{ margin: 0 }}>Next step: <Link href={next.href} className="link">{next.label}: {next.text}</Link></p>}
      <div className="section-head"><h2>Trend radar {week ? `· week of ${week}` : ""}</h2><Link href="/trends" className="link">All trends →</Link></div>
      <div className="trend-list">
        {rows.map(({ category: c, latest, history }) => (
          <Link key={c.id} href={`/trends/${c.slug}`} className="trend-row">
            {latest ? <ScoreRing score={latest.score} /> : <span className="score" aria-hidden="true" />}
            <div><h3>{c.name}</h3><small>{latest ? `${latest.sources_used} source${latest.sources_used === 1 ? "" : "s"}` : "No score yet"}</small></div>
            <span>{latest ? <DirectionTag direction={latest.direction} /> : <span className="muted">—</span>}</span>
            <span>{latest ? <ConfidenceMeter level={latest.confidence} /> : <span className="muted">—</span>}</span>
            <Sparkline points={history.map((h) => h.score)} />
            <span className="go" aria-hidden="true">›</span>
          </Link>
        ))}
      </div>
    </>
  );
}
