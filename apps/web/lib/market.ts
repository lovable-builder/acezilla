import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { marketOf, nicheKeywordsSystem, NICHE_KW_SCHEMA, parseNicheKeywords, type Market } from "@acezilla/models";
import type { JsonSchema } from "@acezilla/llm";
import { getLlm } from "@/lib/llm";
import { seedNiches } from "@/lib/trends";

/** A workspace's country rarely changes: remembered per server instance for 5 minutes so background jobs do not ask every time. */
const known = new Map<string, { m: Market; at: number }>();

/** The market a workspace researches (its country), Poland when unknown. */
export async function marketFor(db: SupabaseClient, workspaceId: string): Promise<Market> {
  const hit = known.get(workspaceId);
  if (hit && Date.now() - hit.at < 5 * 60_000) return hit.m;
  const { data } = await db.from("workspace").select("country").eq("id", workspaceId).maybeSingle();
  const m = marketOf(data?.country as string | undefined);
  known.set(workspaceId, { m, at: Date.now() });
  return m;
}

/**
 * A new market workspace starts with the shop's niches (same names), their keywords rewritten by the AI into what that
 * market types, and the shop's own brands. Without the AI, the four starter niches get their built-in keywords and any
 * other niche keeps its words. Competitors, keyword checks and scans are not copied: they belong to the market.
 */
export async function seedMarketWorkspace(admin: SupabaseClient, fromWs: string, toWs: string, m: Market): Promise<void> {
  const { data: cats } = await admin.from("categories").select("slug,name,keywords,wiki_articles,launch_date").eq("workspace_id", fromWs).order("created_at");
  const list = (cats ?? []) as { slug: string; name: string; keywords: string[] | null; wiki_articles: string[] | null; launch_date: string | null }[];
  if (list.length) {
    const seed = new Map<string, string[]>(seedNiches(m.code).map((s) => [s.slug, [...s.keywords]]));
    let words = new Map<string, string[]>();
    try {
      const out = await getLlm().generateJson({
        system: nicheKeywordsSystem(m.adjective, m.mainShop),
        user: JSON.stringify({ niches: list.map((c) => ({ slug: c.slug, name: c.name, keywords: (c.keywords ?? []).slice(0, 8) })) }),
        schema: NICHE_KW_SCHEMA as unknown as JsonSchema, maxOutputTokens: 1500, temperature: 0, validate: (raw) => parseNicheKeywords(raw, list.map((c) => c.slug)),
      });
      words = new Map(out.map((n) => [n.slug, n.keywords]));
    } catch (e) { console.warn("[market] niche keywords not translated:", e instanceof Error ? e.message : e); }
    await admin.from("categories").upsert(list.map((c) => ({
      workspace_id: toWs, slug: c.slug, name: c.name, keywords: words.get(c.slug) ?? seed.get(c.slug) ?? c.keywords ?? [], wiki_articles: c.wiki_articles ?? [], launch_date: c.launch_date,
    })), { onConflict: "workspace_id,slug", ignoreDuplicates: true });
  }
  const { data: brands } = await admin.from("brand_watch").select("brand").eq("workspace_id", fromWs);
  if (brands?.length) await admin.from("brand_watch").upsert(brands.map((b) => ({ workspace_id: toWs, brand: b.brand })), { onConflict: "workspace_id,brand", ignoreDuplicates: true });
}
