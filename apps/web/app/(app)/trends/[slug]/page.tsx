import Link from "next/link";
import { notFound } from "next/navigation";
import { getWorkspaceContext } from "@/lib/workspace";
import { loadBoard } from "@/lib/trends";
import { ConfidenceMeter, DirectionTag, ScoreRing, Sparkline } from "@/components/trends/marks";
import { SOURCE_LABEL } from "@/lib/trend-labels";

export const dynamic = "force-dynamic";
const ALL_SOURCES = ["google_trends", "wikipedia_views", "news_pl", "allegro_market", "amazon_pl", "aliexpress", "youtube", "google_keywords", "meta_ad_library", "tiktok_trends", "tiktok_own_ads"] as const;

export default async function Category({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const { supabase, current } = await getWorkspaceContext();
  if (!current) notFound();
  const { rows } = await loadBoard(supabase, current.id);
  const row = rows.find((r) => r.category.slug === slug);
  if (!row) notFound();
  const { category: c, latest, history } = row;
  const [{ data: drafts }, { data: acc }] = await Promise.all([
    supabase.from("budget_recommendations").select("id,platform,suggested_shift_pct,status").eq("category_id", c.id).order("week", { ascending: false }).limit(5),
    supabase.from("prediction_accuracy").select("hit").eq("category_id", c.id),
  ]);
  const { data: sig } = await supabase.from("trend_signals").select("detail").eq("category_id", c.id).eq("source", "google_trends").order("week", { ascending: false }).limit(1);
  const suggestions = ((sig?.[0]?.detail as { suggestions?: string[] } | undefined)?.suggestions ?? []).slice(0, 8);
  const used = new Map((latest?.rationale.sources ?? []).map((s) => [s.source as string, s]));
  const hits = acc ?? [];
  return (
    <>
      <div><Link href="/trends" className="link">← All trends</Link></div>
      <div className="hero">
        <h1>{c.name}</h1>
        <p>{latest ? `Trend score ${latest.score} out of 100, based on ${latest.sources_used} source${latest.sources_used === 1 ? "" : "s"}.` : "No score yet for this niche."}{c.launch_date ? ` Launching ${c.launch_date}.` : ""}</p>
      </div>
      <div className="stat-row">
        <div className="stat"><span>Trend score</span>{latest ? <ScoreRing score={latest.score} /> : <b>—</b>}</div>
        <div className="stat"><span>Direction</span><b>{latest ? <DirectionTag direction={latest.direction} /> : "—"}</b></div>
        <div className="stat"><span>Confidence</span><b style={{ fontSize: 18 }}>{latest ? <ConfidenceMeter level={latest.confidence} /> : "—"}</b></div>
        <div className="stat"><span>Track record</span><b>{hits.length >= 4 ? `${Math.round((hits.filter((h) => h.hit).length / hits.length) * 100)}%` : "Too early"}</b></div>
      </div>
      <section className="panel">
        <h3>Last {history.length || 26} weeks</h3>
        <Sparkline points={history.map((h) => h.score)} width={640} height={90} />
      </section>
      <section className="panel">
        <h3>Where the score comes from</h3>
        {ALL_SOURCES.map((s) => {
          const u = used.get(s); const meta = SOURCE_LABEL[s]!;
          return (
            <div key={s} className="rowline">
              <span><b>{meta.name}</b> <span className={`tag${meta.own ? " own" : ""}`}>{meta.own ? "Your ads, not the market" : "Market"}</span></span>
              <span className="tabnum">{u ? `score ${u.score} · ${u.weeks} weeks of data` : <span className="muted">{s === "google_trends" ? "Waiting for the next weekly run, or Google blocked it" : s === "aliexpress" ? "Needs the scanner with AliExpress ticked, about 6 weekly scans" : s === "amazon_pl" ? "Needs the scanner with Amazon.pl ticked, about 6 weekly scans" : s === "allegro_market" ? "Needs the Allegro scanner and about 6 weekly scans" : s === "news_pl" ? "Too little Polish news about this niche" : s === "youtube" ? "Needs a YouTube API key (free)" : s === "google_keywords" ? "Waiting for the weekly run (Google Ads Keyword Planner)" : s === "meta_ad_library" ? "Scan this niche with \"Meta ads running in Poland\" ticked, about 6 weekly scans" : s === "tiktok_trends" ? "Press \"Read TikTok trends now\" on the scanner page each week" : s === "tiktok_own_ads" ? "No campaign names match this niche's keywords" : "No data"}</span>}</span>
            </div>
          );
        })}
      </section>
      {suggestions.length > 0 && (
        <section className="panel"><h3>What people type into Google in Poland</h3><div className="tags">{suggestions.map((k) => <span key={k} className="tag">{k}</span>)}</div></section>
      )}
      <div className="grid2">
        <section className="panel"><h3>Tracked words</h3><div className="tags">{c.keywords.map((k) => <span key={k} className="tag">{k}</span>)}</div><Link href="/setup" className="link">Edit in Setup</Link></section>
        <section className="panel"><h3>Budget drafts</h3>
          {(drafts ?? []).length === 0 ? <span className="muted">None yet. Drafts appear when confidence is medium or high.</span> : (drafts ?? []).map((d) => <div key={d.id as string} className="rowline"><span>{String(d.platform)} {Number(d.suggested_shift_pct) > 0 ? "+" : ""}{Number(d.suggested_shift_pct)}%</span><span className={`status ${d.status}`}>{String(d.status)}</span></div>)}
          <Link href="/decisions" className="link">Open Decisions</Link>
        </section>
      </div>
    </>
  );
}
