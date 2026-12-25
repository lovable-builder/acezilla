import { renderMediaMarkdown } from "@acezilla/models";
import { getWorkspaceContext } from "@/lib/workspace";
import { buildPlanContext, loadAnalysis, loadMediaPlan, parseScope, planFor, readEconomics } from "@/lib/media-plan";

export const dynamic = "force-dynamic";

/** The media plan as Markdown (ranking, split and, when written, the AI campaigns), for a media buyer or any AI agent. */
export async function GET(req: Request) {
  const q = new URL(req.url).searchParams;
  const { supabase, current } = await getWorkspaceContext();
  if (!current) return new Response("Not signed in", { status: 401 });
  const scope = parseScope(q.get("s") ?? undefined);
  if (!scope) return new Response("Not found", { status: 404 });
  const ctx = await buildPlanContext(supabase, current, scope);
  if (!ctx) return new Response("Not found", { status: 404 });
  const qs = Object.fromEntries(q);
  const input = readEconomics(qs, ctx);
  const ai = await loadAnalysis(supabase, current.id, scope);
  const { scores, budget, forecast, signals } = planFor(ctx, qs, input, ai?.analysis ?? null);
  const saved = await loadMediaPlan(supabase, current.id, scope);
  const now = new Date().toISOString();
  const md = renderMediaMarkdown(signals, scores, budget, saved?.plan ?? null, now, forecast ? { econ: input.econ, f: forecast } : undefined);
  const name = `media-plan-${ctx.label.toLowerCase().replace(/[^a-z0-9]+/g, "-").slice(0, 40)}-${now.slice(0, 10)}.md`;
  return new Response(md, { headers: { "content-type": "text/markdown; charset=utf-8", "content-disposition": `attachment; filename="${name}"`, "cache-control": "no-store" } });
}
