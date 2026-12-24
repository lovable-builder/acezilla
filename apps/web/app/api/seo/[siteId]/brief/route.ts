import { renderSeoMarkdown } from "@acezilla/models";
import { getWorkspaceContext } from "@/lib/workspace";
import { buildSeoEvidence, loadSeoPlan } from "@/lib/seo-brief";

export const dynamic = "force-dynamic";

/** The SEO/GEO hand-off as a Markdown file: the AI plan (when written) plus all the evidence, for any AI agent. Signed-in members only. */
export async function GET(_req: Request, { params }: { params: Promise<{ siteId: string }> }) {
  const { siteId } = await params;
  const { supabase, current } = await getWorkspaceContext();
  if (!current) return new Response("Not signed in", { status: 401 });
  const evidence = await buildSeoEvidence(supabase, current.id, siteId);
  if (!evidence) return new Response("Not found", { status: 404 });
  const saved = await loadSeoPlan(supabase, current.id, siteId);
  const now = new Date().toISOString();
  const md = renderSeoMarkdown(evidence, saved?.plan ?? null, now);
  const name = `seo-geo-${evidence.site.host.replace(/[^a-z0-9.-]/gi, "")}-${now.slice(0, 10)}.md`;
  return new Response(md, { headers: { "content-type": "text/markdown; charset=utf-8", "content-disposition": `attachment; filename="${name}"`, "cache-control": "no-store" } });
}
