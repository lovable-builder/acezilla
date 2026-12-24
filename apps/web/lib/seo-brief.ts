import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { pageIssues, type AuditReport, type PageData } from "@acezilla/seo";
import { SEO_MAX_TOKENS, SEO_SCHEMA, SEO_SYSTEM, buildSeoPrompt, parseSeoPlan, type SeoEvidence, type SeoPlan } from "@acezilla/models";
import type { JsonSchema } from "@acezilla/llm";
import { getLlm } from "@/lib/llm";
import { loadBoard } from "@/lib/trends";

const path = (u: string | null) => { if (!u) return null; try { const x = new URL(u); return `${x.pathname}${x.search}`; } catch { return u; } };

/** Everything acezilla knows about one website's search visibility, from the latest finished audit plus Search Console, GA4 and the radar. */
export async function buildSeoEvidence(supabase: SupabaseClient, workspaceId: string, siteId: string): Promise<SeoEvidence | null> {
  const { data: site } = await supabase.from("seo_site").select("id,host,url").eq("id", siteId).eq("workspace_id", workspaceId).maybeSingle();
  if (!site) return null;
  const { data: audit } = await supabase.from("seo_audit").select("id,scores,summary,report,pages_crawled,finished_at").eq("site_id", siteId).eq("status", "done").order("created_at", { ascending: false }).limit(1).maybeSingle();
  const since = new Date(Date.now() - 90 * 86400e3).toISOString().slice(0, 10);
  const [findings, fixes, pages, queries, traffic, board] = await Promise.all([
    audit ? supabase.from("seo_finding").select("dimension,grp,signal,finding,status,page_url").eq("audit_id", audit.id).order("id") : Promise.resolve({ data: [] }),
    audit ? supabase.from("seo_fix").select("kind,page_url,current,proposed,rationale,status").eq("audit_id", audit.id).eq("status", "pending").order("created_at") : Promise.resolve({ data: [] }),
    audit ? supabase.from("seo_page").select("url,data").eq("audit_id", audit.id).order("id") : Promise.resolve({ data: [] }),
    supabase.from("search_query").select("query,clicks,impressions,position").eq("workspace_id", workspaceId).order("impressions", { ascending: false }).limit(100),
    supabase.from("analytics_daily").select("channel,sessions,revenue").eq("workspace_id", workspaceId).gte("date", since),
    loadBoard(supabase, workspaceId).catch(() => ({ rows: [] as Awaited<ReturnType<typeof loadBoard>>["rows"] })),
  ]);
  const report = (audit?.report ?? null) as AuditReport | null;
  const seen = new Set<string>();
  const pageList = (pages.data ?? []).filter((r) => (seen.has(r.url as string) ? false : (seen.add(r.url as string), true))).map((r) => {
    const p = { ...(r.data as PageData), url: r.url as string };
    return { path: path(p.url) ?? p.url, title: p.title ?? null, words: p.wordCount ?? 0, issues: pageIssues(p).map((i) => i.label) };
  });
  const byChannel = new Map<string, { sessions: number; revenue: number }>();
  for (const r of traffic.data ?? []) { const c = byChannel.get(r.channel as string) ?? { sessions: 0, revenue: 0 }; c.sessions += Number(r.sessions) || 0; c.revenue += Number(r.revenue) || 0; byChannel.set(r.channel as string, c); }
  return {
    site: { host: site.host as string, url: site.url as string },
    audit: { finishedAt: (audit?.finished_at as string | null) ?? null, pagesCrawled: Number(audit?.pages_crawled ?? 0), scores: (audit?.scores as SeoEvidence["audit"]["scores"]) ?? null, summary: (audit?.summary as string | null) ?? "" },
    findings: (findings.data ?? []).map((f) => ({ dimension: f.dimension as string, group: f.grp as string, signal: f.signal as string, finding: f.finding as string, status: f.status as string, page: path(f.page_url as string | null) })),
    fixes: (fixes.data ?? []).map((f) => ({ kind: f.kind as string, page: path(f.page_url as string | null), current: (f.current as string | null) ?? null, proposed: f.proposed as string, rationale: (f.rationale as string | null) ?? null })),
    pages: pageList,
    broken: (report?.broken ?? []).map((b) => ({ path: path(b.url) ?? b.url, status: b.status ?? null, from: b.from })),
    terms: (report?.keywords ?? []).map((k) => ({ term: k.term, uses: k.count, pages: k.pages, inTitle: k.inTitle, inH1: k.inH1, inDescription: k.inDescription })),
    queries: (queries.data ?? []).map((q) => ({ query: q.query as string, clicks: Number(q.clicks) || 0, impressions: Number(q.impressions) || 0, position: q.position === null ? null : Math.round(Number(q.position) * 10) / 10 })),
    channels: [...byChannel].map(([channel, v]) => ({ channel, sessions: v.sessions, revenue: Math.round(v.revenue) })).sort((a, b) => b.sessions - a.sessions),
    niches: board.rows.map((r) => ({ name: r.category.name, score: r.latest?.score ?? null, direction: r.latest?.direction ?? null })),
  };
}

export async function writeSeoPlan(e: SeoEvidence): Promise<SeoPlan> {
  return getLlm().generateJson({ system: SEO_SYSTEM, user: buildSeoPrompt(e), schema: SEO_SCHEMA as unknown as JsonSchema, maxOutputTokens: SEO_MAX_TOKENS, temperature: 0.3, validate: parseSeoPlan });
}

/** The newest AI plan for a site, if one was written. */
export async function loadSeoPlan(supabase: SupabaseClient, workspaceId: string, siteId: string): Promise<{ plan: SeoPlan; day: string } | null> {
  const { data } = await supabase.from("ai_summary").select("content,day").eq("workspace_id", workspaceId).eq("kind", `seo:${siteId}`).order("day", { ascending: false }).limit(1).maybeSingle();
  const plan = data ? parseSeoPlan((data.content as { plan?: unknown })?.plan) : null;
  return plan && data ? { plan, day: data.day as string } : null;
}
