import "server-only";
import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { SupabaseClient } from "@supabase/supabase-js";
import { forMarket, marketOf } from "@acezilla/models";
import { createAdminClient } from "@/lib/supabase/admin";
import { loadAbroad, readAbroad, sweepAbroad } from "@/lib/abroad";
import { loadBestSellers } from "@/lib/best-sellers";
import { loadCharts, SOURCE_NAME } from "@/lib/charts";
import { loadCompetitorAds } from "@/lib/competitor-ads";
import { fetchDemand, likeExact, loadKeywordMarket, normKeyword, settleDemand } from "@/lib/explorer";
import { MONTHLY_CREDITS, creditsUsed } from "@/lib/firecrawl";
import { canWrite, type McpUser, type McpWorkspace } from "./auth";

/**
 * acezilla's MCP tools. Read tools for every part of the app, discovery tools that combine them, a safe query tool over the
 * workspace's own tables, and a few actions that only start acezilla's own reads (scanner jobs, Firecrawl within the monthly
 * budget). Nothing here writes to Allegro, a shop or any ad platform: suggest-only, same as the site.
 */

// ---------- helpers ----------

/** Keeps answers small enough for Claude: long arrays are cut (series keep their newest points), Maps become objects. */
function slim(x: unknown, depth = 0): unknown {
  if (x instanceof Map) return slim(Object.fromEntries(x), depth);
  if (x instanceof Set) return slim([...x], depth);
  if (Array.isArray(x)) {
    const series = x.length > 0 && Array.isArray(x[0]) && x[0].length === 2 && typeof x[0][0] === "string";
    const cut = series ? x.slice(-60) : x.slice(0, 100);
    return cut.map((v) => slim(v, depth + 1));
  }
  if (x && typeof x === "object") {
    if (depth > 8) return "…";
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(x)) if (v !== undefined && !/^(image|images|image_url|thumb_url|raw)$/.test(k)) out[k] = slim(v, depth + 1);
    return out;
  }
  if (typeof x === "string" && x.length > 3000) return `${x.slice(0, 3000)}…`;
  return x;
}
const text = (data: unknown) => ({ content: [{ type: "text" as const, text: JSON.stringify(slim(data), null, 1) }] });
const fail = (message: string) => ({ content: [{ type: "text" as const, text: message }], isError: true });

const wsArg = { workspace: z.string().optional().describe("Workspace id or name (see list_workspaces). Defaults to the first one.") };
function pickWs(u: McpUser, w?: string): McpWorkspace {
  const ws = w ? u.workspaces.find((x) => x.id === w || x.name.toLowerCase() === w.toLowerCase()) : u.workspaces[0];
  if (!ws) throw new Error(w ? `No workspace "${w}" for this account. Call list_workspaces.` : "This account has no workspace.");
  return ws;
}

/** Tables Claude may read with query_table. Secrets (connection tokens, scanner and MCP keys) are not on the list. */
const SHARED = new Set(["abroad_rising", "market_chart", "firecrawl_usage"]);
const TABLES: Record<string, string> = {
  keyword_check: "Market research: one row per keyword checked; demand (Google Trends 5y weekly, suggestions, YouTube), verdict (AI), tracked.",
  market_snapshot: "Scanner readings per keyword and marketplace (allegro, amazon, aliexpress, ceneo, meta_ads, tiktok_ads, google_search, bing_ads, forums): offer_total, median_price, sponsored_share, offers (top products).",
  scan_request: "Scanner and server jobs: keyword, marketplace, status pending/claimed/done/failed, geo for abroad reads.",
  radar_term: "Trend radar: searches rising in the home market; product, product_category, level, best_growth, breakout, shape, analysis.",
  radar_hit: "Trend radar raw daily hits per term and Google category.",
  abroad_trend: "Coming from abroad: five-year Google Trends series per keyword in US/GB (and home), with the phrase used.",
  abroad_rising: "Shared: Google's rising searches per product category in the US and UK, AI-marked product true/false (no workspace).",
  keyword_twin: "The phrase shoppers in the US/UK use for each home keyword; source niche/ai/user/rising/skip.",
  market_chart: "Shared: Best sellers → Everything lists (AliExpress/Amazon per category), items = ranked products (no workspace).",
  categories: "Your niches: name, keywords.",
  trend_scores: "Weekly niche trend score, direction, confidence.",
  trend_signals: "Weekly raw signals per niche and source.",
  prediction_accuracy: "Hit rate of past trend predictions.",
  sales_actuals: "Weekly revenue and units per niche and channel.",
  competitor: "Competitors you watch.",
  competitor_ad: "Competitor ads found (platform, headline, angle, dates, still_running).",
  brand_watch: "Brands watched in ad libraries.",
  order: "Shop orders (revenue, utm, click ids).",
  order_line: "Order lines per offer/product (qty, unit_price, platform).",
  offer_stats_snapshots: "Daily Allegro offer stats: price, visits, watchers, stock.",
  offer_cost: "Unit cost per offer.",
  offer_ad_report: "Allegro ads report per offer (cost, clicks, units, sales).",
  marketplace_fee: "Allegro fees per offer.",
  store_product: "WooCommerce products (price, stock, total_sales).",
  campaign: "Ad campaigns (all platforms).",
  campaign_daily: "Daily spend, clicks, conversions, revenue per campaign and platform.",
  ad_group: "Ad groups.", ad: "Ads.", insight_daily: "Daily ad-level insights.",
  analytics_daily: "GA4 daily sessions, conversions, revenue per channel.",
  merchant_product: "Google Merchant Center products and issues.", merchant_price: "Merchant price vs benchmark.", merchant_daily: "Merchant clicks and conversions.",
  search_query: "Search Console queries (clicks, impressions, position).",
  seo_site: "SEO sites watched.", seo_audit: "SEO audits with scores (seo/geo/aeo) and summary.", seo_finding: "SEO findings per audit.", seo_fix: "Proposed SEO fixes.",
  customer_voice: "Reviews and questions (rating, body, product).",
  copy_brief: "Copy briefs (listing or ad) with AI output.",
  strategy_plan: "Strategy plan inputs (goal, margin, budget).", plan: "Media plans.", flight: "Media plan flights.", budget_allocation: "Budget per platform per plan.",
  budget_recommendations: "Suggested budget shifts (suggest-only).", suggestion: "Suggestions waiting for approval.", approval: "Approvals (nothing reaches a platform without one).",
  campaign_draft: "Campaign drafts from the builder.", rule: "Rules.", rule_run: "Rule runs.",
  ai_summary: "AI summaries per day.", firecrawl_usage: "Shared: Firecrawl credits spent per run (no workspace).",
};
const IDENT = /^[a-z_][a-z0-9_]*(->>?[a-z0-9_]+)*$/;
const FilterOp = z.enum(["eq", "neq", "gt", "gte", "lt", "lte", "like", "ilike", "in", "is"]);

async function log(admin: SupabaseClient, u: McpUser, tool: string, args: unknown, ok: boolean) {
  try { await admin.from("mcp_call").insert({ user_id: u.userId, tool, args: slim(args) as object, ok }); } catch { /* logging never breaks a call */ }
}

// ---------- tools ----------

export function registerTools(server: McpServer, u: McpUser) {
  const admin = createAdminClient();
  const tool = <S extends z.ZodRawShape>(name: string, title: string, description: string, shape: S, run: (a: z.objectOutputType<S, z.ZodTypeAny>) => Promise<unknown>, readOnly = true) =>
    server.registerTool(name, { title, description, inputSchema: shape, annotations: { readOnlyHint: readOnly, openWorldHint: false } }, (async (a: z.objectOutputType<S, z.ZodTypeAny>) => {
      try { const out = await run(a); await log(admin, u, name, a, true); return text(out); }
      catch (e) { await log(admin, u, name, a, false); return fail(e instanceof Error ? e.message : "Failed"); }
    }) as never);

  tool("list_workspaces", "List workspaces", "The workspaces this account can see (shop and market workspaces, Poland 🇵🇱 or Germany 🇩🇪), with your role. Pass a workspace's id or name to the other tools.", {},
    async () => u.workspaces.map((w) => ({ id: w.id, name: w.name, market: w.country ?? "PL", currency: w.currency, role: w.role })));

  tool("describe_data", "Describe the data", "Every table query_table can read, what it holds and its columns. Call this before query_table.", {},
    async () => {
      const { data } = await admin.rpc("mcp_columns").select();
      const cols = new Map<string, string[]>();
      for (const r of (data ?? []) as { table_name: string; column_name: string }[]) cols.set(r.table_name, [...(cols.get(r.table_name) ?? []), r.column_name]);
      return Object.entries(TABLES).map(([t, about]) => ({ table: t, about, shared: SHARED.has(t), columns: (cols.get(t) ?? []).filter((c) => !/token|secret/.test(c)) }));
    });

  tool("query_table", "Query a table", "Read rows from one acezilla table (see describe_data), always limited to your workspace (shared tables are global). Filters are ANDed. JSON fields: use col->key or col->>key.", {
    ...wsArg,
    table: z.string(),
    select: z.string().optional().describe("Comma-separated columns, e.g. 'keyword,offer_total,median_price'. Default: all columns."),
    filters: z.array(z.object({ column: z.string(), op: FilterOp, value: z.union([z.string(), z.number(), z.boolean(), z.null(), z.array(z.union([z.string(), z.number()]))]) })).optional(),
    order: z.object({ column: z.string(), ascending: z.boolean().optional() }).optional(),
    limit: z.number().int().min(1).max(500).optional(),
  }, async (a) => {
    if (!TABLES[a.table]) throw new Error(`Table "${a.table}" is not readable. Call describe_data.`);
    const cols = (a.select ?? "*").split(",").map((c) => c.trim()).filter(Boolean);
    if (!cols.every((c) => c === "*" || IDENT.test(c))) throw new Error("select: plain column names only (no joins).");
    let q = admin.from(a.table).select(cols.join(","));
    if (!SHARED.has(a.table)) q = q.eq("workspace_id", pickWs(u, a.workspace).id);
    for (const f of a.filters ?? []) {
      if (!IDENT.test(f.column)) throw new Error(`Bad column "${f.column}"`);
      const v = f.op === "in" ? `(${(Array.isArray(f.value) ? f.value : [f.value]).map((x) => `"${String(x).replace(/"/g, '\\"')}"`).join(",")})` : f.value === null ? "null" : String(f.value);
      q = q.filter(f.column, f.op, v);
    }
    if (a.order) { if (!IDENT.test(a.order.column)) throw new Error("Bad order column"); q = q.order(a.order.column, { ascending: a.order.ascending ?? false }); }
    const { data, error } = await q.limit(a.limit ?? 100);
    if (error) throw new Error(error.message);
    return { rows: data, count: data?.length ?? 0 };
  });

  tool("market_research", "Market research", "Without a keyword: every keyword you researched (tracked or not), with its last check. With a keyword: the full picture: Google Trends demand, each marketplace's latest scan (offers, median price, sponsored share, top products), ads found on Meta/TikTok/Bing, forum posts, and the AI verdict.", {
    ...wsArg, keyword: z.string().optional(),
  }, async (a) => {
    const ws = pickWs(u, a.workspace);
    if (!a.keyword) {
      const { data } = await admin.from("keyword_check").select("keyword,tracked,checked_at,verdict").eq("workspace_id", ws.id).order("checked_at", { ascending: false }).limit(200);
      return (data ?? []).map((r) => ({ keyword: r.keyword, tracked: r.tracked, checked_at: r.checked_at, verdict: (r.verdict as { summary?: string } | null)?.summary ?? null }));
    }
    const k = normKeyword(a.keyword);
    const [{ data: check }, m] = await Promise.all([
      admin.from("keyword_check").select("keyword,demand,verdict,checked_at,tracked").eq("workspace_id", ws.id).ilike("keyword", likeExact(k)).maybeSingle(),
      loadKeywordMarket(admin, ws.id, k),
    ]);
    if (!check && !m.scanned.length) return { keyword: k, note: "Not researched yet. Call research_keyword to check it." };
    return { keyword: k, check, market: m.market, scanned: m.scanned, top_products: m.products.slice(0, 25), ads: m.ads.slice(0, 30), forums: m.forums.slice(0, 10), price_watch: m.watch };
  });

  tool("best_sellers", "Best sellers (your keywords)", "What sells for the keywords you research and track: products from the latest scans with price, units sold, units gained since the last scan, rating and reviews, per marketplace.", {
    ...wsArg, days: z.number().int().min(7).max(90).optional(), limit: z.number().int().min(1).max(200).optional(),
  }, async (a) => {
    const ws = pickWs(u, a.workspace);
    const rows = await loadBestSellers(admin, ws.id, a.days ?? 30);
    return rows.sort((x, y) => (y.gain ?? y.units ?? 0) - (x.gain ?? x.units ?? 0)).slice(0, a.limit ?? 60);
  });

  tool("everything_charts", "Best sellers → Everything", "Whole-category best-seller lists read weekly through Firecrawl (not tied to your keywords): AliExpress and Amazon per category, with moves since the previous read.", {
    source: z.enum(Object.keys(SOURCE_NAME) as [string, ...string[]]).optional().describe(`Leave out for every list. ${Object.entries(SOURCE_NAME).map(([k, v]) => `${k} = ${v}`).join("; ")}`),
  }, async (a) => {
    if (a.source) return loadCharts(admin, a.source as keyof typeof SOURCE_NAME);
    const keys = Object.keys(SOURCE_NAME) as (keyof typeof SOURCE_NAME)[];
    return Object.fromEntries(await Promise.all(keys.map(async (k) => [k, await loadCharts(admin, k)] as const)));
  });

  tool("trend_radar", "Trend radar (here now)", "Searches rising now in the home market's Google (all categories), AI-checked for being a product, with level (hot/rising/…), growth, shape over time and analysis.", {
    ...wsArg, products_only: z.boolean().optional(), limit: z.number().int().min(1).max(300).optional(),
  }, async (a) => {
    const ws = pickWs(u, a.workspace);
    let q = admin.from("radar_term").select("term,en,product,product_category,fits,level,status,best_growth,breakout,days_seen,first_seen,last_seen,shape,analysis").eq("workspace_id", ws.id).neq("status", "ignored");
    if (a.products_only !== false) q = q.eq("product", true);
    const { data } = await q.order("rank", { ascending: false }).limit(a.limit ?? 80);
    return data;
  });

  tool("coming_from_abroad", "Coming from abroad", "What is rising in the US and the UK while the home market is still quiet: per keyword the reading in each country (growth, onset, delay), expected arrival week, room on Allegro, plus new products rising abroad that you don't track.", {
    ...wsArg,
  }, async (a) => {
    const v = await loadAbroad(admin, pickWs(u, a.workspace).id);
    return { items: v.items.map((i) => ({ keyword: i.keyword, best: i.best, readings: i.readings, allegro: i.allegro, score: i.score, found: i.found })), usual_delay: v.usual, keywords_watched: v.keywords.length, last_read: v.lastRead, new_from_abroad: v.ideas.slice(0, 60) };
  });

  tool("competitors", "Competitors and their ads", "Competitors you watch and the ads found for them and for your keywords (Meta, TikTok, Bing, Google), with how long each has run.", {
    ...wsArg, days: z.number().int().min(7).max(365).optional(),
  }, async (a) => {
    const ws = pickWs(u, a.workspace);
    const [{ data: list }, ads] = await Promise.all([admin.from("competitor").select("name,website,category,notes").eq("workspace_id", ws.id), loadCompetitorAds(admin, ws.id, a.days ?? 90)]);
    return { competitors: list, ...ads };
  });

  tool("seo", "SEO", "Your sites' latest SEO/GEO/AEO scores, summary and open findings.", { ...wsArg }, async (a) => {
    const ws = pickWs(u, a.workspace);
    const { data: sites } = await admin.from("seo_site").select("id,host,name,last_audit_at").eq("workspace_id", ws.id);
    return Promise.all((sites ?? []).map(async (s) => {
      const { data: audit } = await admin.from("seo_audit").select("id,scores,summary,finished_at").eq("site_id", s.id).eq("status", "done").order("finished_at", { ascending: false }).limit(1).maybeSingle();
      const { data: findings } = audit ? await admin.from("seo_finding").select("dimension,signal,finding,status,page_url").eq("audit_id", audit.id).neq("status", "pass").limit(40) : { data: [] };
      return { site: s.host, audited: audit?.finished_at ?? null, scores: audit?.scores ?? null, summary: audit?.summary ?? null, findings };
    }));
  });

  tool("sales_summary", "Sales and ads summary", "Revenue and units from your shops and Allegro (top products), and ad spend, clicks, conversions and platform revenue per platform, for the last N days. Platform ROAS is what the platform claims.", {
    ...wsArg, days: z.number().int().min(1).max(365).optional(),
  }, async (a) => {
    const ws = pickWs(u, a.workspace);
    const since = new Date(Date.now() - (a.days ?? 30) * 86400000).toISOString().slice(0, 10);
    const [{ data: lines }, { data: camp }] = await Promise.all([
      admin.from("order_line").select("platform,name,offer_id,qty,unit_price").eq("workspace_id", ws.id).gte("bought_at", since).limit(20000),
      admin.from("campaign_daily").select("platform,spend,clicks,conversions,revenue").eq("workspace_id", ws.id).gte("date", since).limit(20000),
    ]);
    const byProduct = new Map<string, { platform: string; name: string; units: number; revenue: number }>();
    const byChannel = new Map<string, { units: number; revenue: number }>();
    for (const l of lines ?? []) {
      const rev = Number(l.qty ?? 0) * Number(l.unit_price ?? 0);
      const key = `${l.platform}|${l.offer_id ?? l.name}`;
      const p = byProduct.get(key) ?? { platform: String(l.platform), name: String(l.name ?? l.offer_id), units: 0, revenue: 0 };
      p.units += Number(l.qty ?? 0); p.revenue += rev; byProduct.set(key, p);
      const c = byChannel.get(String(l.platform)) ?? { units: 0, revenue: 0 };
      c.units += Number(l.qty ?? 0); c.revenue += rev; byChannel.set(String(l.platform), c);
    }
    const ads = new Map<string, { spend: number; clicks: number; conversions: number; platform_revenue: number }>();
    for (const r of camp ?? []) {
      const x = ads.get(String(r.platform)) ?? { spend: 0, clicks: 0, conversions: 0, platform_revenue: 0 };
      x.spend += Number(r.spend ?? 0); x.clicks += Number(r.clicks ?? 0); x.conversions += Number(r.conversions ?? 0); x.platform_revenue += Number(r.revenue ?? 0); ads.set(String(r.platform), x);
    }
    const r2 = (n: number) => Math.round(n * 100) / 100;
    return {
      since, currency: ws.currency,
      sales_by_channel: [...byChannel].map(([channel, v]) => ({ channel, units: v.units, revenue: r2(v.revenue) })),
      top_products: [...byProduct.values()].sort((x, y) => y.revenue - x.revenue).slice(0, 30).map((p) => ({ ...p, revenue: r2(p.revenue) })),
      ads_by_platform: [...ads].map(([platform, v]) => ({ platform, spend: r2(v.spend), clicks: v.clicks, conversions: r2(v.conversions), platform_revenue: r2(v.platform_revenue), platform_roas: v.spend ? r2(v.platform_revenue / v.spend) : null })),
      note: "Modeled ROAS (acezilla's attribution) is on the Ads vs real sales page; platform ROAS here is the platform's own claim.",
    };
  });

  tool("firecrawl_budget", "Firecrawl credits", "Firecrawl credits used and left this month (Coming from abroad reads and Best sellers → Everything share one monthly budget).", {}, async () => {
    const used = await creditsUsed(admin);
    return { monthly: MONTHLY_CREDITS, used, left: Math.max(0, MONTHLY_CREDITS - used), per_trends_read: 5 };
  });

  // ---------- discovery ----------

  tool("find_opportunities", "Find opportunities", "Products worth stocking now, combining everything: rising in the US/UK while quiet at home (with expected arrival and Allegro room), hot rising searches at home that you don't research yet, and products gaining sales fastest in your scans. Ranked, with the reason for each.", {
    ...wsArg, limit: z.number().int().min(5).max(60).optional(),
  }, async (a) => {
    const ws = pickWs(u, a.workspace);
    const [abroad, { data: radar }, { data: checks }, sellers] = await Promise.all([
      loadAbroad(admin, ws.id),
      admin.from("radar_term").select("term,en,product_category,level,best_growth,breakout,days_seen,shape,analysis").eq("workspace_id", ws.id).eq("product", true).eq("status", "new").in("level", ["hot", "rising"]).order("rank", { ascending: false }).limit(40),
      admin.from("keyword_check").select("keyword").eq("workspace_id", ws.id),
      loadBestSellers(admin, ws.id, 30),
    ]);
    const known = new Set((checks ?? []).map((c) => String(c.keyword).toLowerCase()));
    const out: { kind: string; what: string; score: number; why: string; data: unknown }[] = [];
    for (const i of abroad.items) {
      if (i.best.cls !== "rising_there_quiet_here" && i.best.cls !== "on_its_way") continue;
      out.push({ kind: "coming_from_abroad", what: i.keyword, score: i.score, why: `Rising in ${i.best.geo} as "${i.best.phrase}"; home ${i.best.cls === "on_its_way" ? "just starting" : "still quiet"}${i.allegro.offers != null ? `; ${i.allegro.offers} offers on Allegro` : ""}.`, data: { best: i.best, allegro: i.allegro } });
    }
    for (const r of radar ?? []) {
      if (known.has(String(r.term).toLowerCase())) continue;
      out.push({ kind: "rising_at_home", what: String(r.term), score: (r.level === "hot" ? 80 : 60) + (r.breakout ? 10 : 0), why: `${r.level} on Google at home (${r.breakout ? "breakout" : `+${r.best_growth}%`}, ${r.days_seen} days), not researched yet.`, data: r });
    }
    for (const s of sellers.filter((x) => (x.gain ?? 0) > 0).sort((x, y) => (y.gain ?? 0) - (x.gain ?? 0)).slice(0, 15)) {
      out.push({ kind: "selling_fast", what: s.name, score: Math.min(90, 40 + Math.log10((s.gain ?? 0) + 1) * 20), why: `+${s.gain} sold since the previous scan on ${s.market} (keyword "${s.keyword}"), ${s.price ?? "?"} ${ws.currency}.`, data: { market: s.market, keyword: s.keyword, price: s.price, units: s.units, gain: s.gain, url: s.url } });
    }
    return out.sort((x, y) => y.score - x.score).slice(0, a.limit ?? 30);
  });

  tool("compare_keywords", "Compare keywords", "Side by side for 2-10 keywords: Google Trends level and year-on-year change, Allegro offers, median price, sponsored share, and how many ads run for each. Only uses what was already scanned.", {
    ...wsArg, keywords: z.array(z.string()).min(2).max(10),
  }, async (a) => {
    const ws = pickWs(u, a.workspace);
    return Promise.all(a.keywords.map(async (raw) => {
      const k = normKeyword(raw);
      const [{ data: check }, m] = await Promise.all([admin.from("keyword_check").select("demand").eq("workspace_id", ws.id).ilike("keyword", likeExact(k)).maybeSingle(), loadKeywordMarket(admin, ws.id, k)]);
      const t = ((check?.demand as { trend?: [string, number][] } | null)?.trend ?? []).map(([, v]) => v);
      const avg = (l: number[]) => (l.length ? l.reduce((s, v) => s + v, 0) / l.length : null);
      const now = avg(t.slice(-12)), lastYear = avg(t.slice(-64, -52));
      return { keyword: k, researched: !!check, trends_now: now && Math.round(now), trends_yoy_pct: now != null && lastYear ? Math.round((now / lastYear - 1) * 100) : null, market: m.market, ads_found: m.ads.length };
    }));
  });

  // ---------- actions (acezilla's own reads only; never an ad platform) ----------

  const writable = (w?: string) => { const ws = pickWs(u, w); if (!canWrite(ws)) throw new Error("Your role in this workspace can only read."); return ws; };

  tool("research_keyword", "Research a keyword", "Starts a Market research check, the same as typing it on the page: Google Trends demand now, and scans on the chosen marketplaces queued for the Chrome scanner (results arrive within minutes while Chrome is open; read them with market_research). Max 60 checks a day.", {
    ...wsArg, keyword: z.string().min(2), markets: z.array(z.enum(["allegro", "amazon", "aliexpress", "ceneo", "meta_ads", "tiktok_ads", "google_search", "bing_ads", "forums"])).optional().describe("Default: allegro, amazon, aliexpress, meta_ads, tiktok_ads, google_search."),
  }, async (a) => {
    const ws = writable(a.workspace);
    const keyword = normKeyword(a.keyword);
    const { count } = await admin.from("keyword_check").select("*", { count: "exact", head: true }).eq("workspace_id", ws.id).gte("checked_at", new Date(Date.now() - 86400e3).toISOString());
    if ((count ?? 0) >= 60) throw new Error("60 checks today is the limit.");
    const m = marketOf(ws.country);
    const demand = await settleDemand(admin, ws.id, keyword, await fetchDemand(keyword, m));
    await admin.from("keyword_check").upsert({ workspace_id: ws.id, keyword, demand, verdict: null, checked_at: new Date().toISOString() }, { onConflict: "workspace_id,keyword" });
    const wanted = a.markets ?? ["allegro", "amazon", "aliexpress", "meta_ads", "tiktok_ads", "google_search"];
    const pick = forMarket(wanted as never[], m) as string[];
    const { data: waiting } = await admin.from("scan_request").select("keyword,marketplace,competitor").eq("workspace_id", ws.id).in("status", ["pending", "claimed"]);
    const busy = new Set((waiting ?? []).filter((w) => !w.competitor).map((w) => `${w.marketplace}|${String(w.keyword).toLowerCase()}`));
    const rows = pick.filter((x) => !busy.has(`${x}|${keyword}`)).map((marketplace) => ({ workspace_id: ws.id, category_id: null, keyword, marketplace }));
    if (rows.length && (waiting ?? []).length < 40) await admin.from("scan_request").insert(rows);
    return { keyword, trends_points: demand.trend.length, scans_queued: rows.length, note: "Scans run in the Chrome scanner; call market_research in a few minutes." };
  }, false);

  tool("read_abroad_now", "Read Coming from abroad now", "Refreshes Coming from abroad: Google's rising searches per category in the US/UK (free) and five-year Google Trends for each watched keyword through Firecrawl (5 credits a read, only reads older than 7 days, stops at the monthly budget). Takes up to 3 minutes.", {
    ...wsArg,
  }, async (a) => {
    const ws = writable(a.workspace);
    const s = await sweepAbroad(admin, Date.now() + 60_000);
    const r = await readAbroad(admin, ws.id, Date.now() + 200_000);
    return { categories_read: s.read, ...r };
  }, false);

  tool("scan_queue", "Scanner queue", "What the Chrome scanner is doing for this workspace: jobs waiting, running, and finished or failed in the last 24 hours.", { ...wsArg }, async (a) => {
    const ws = pickWs(u, a.workspace);
    const { data } = await admin.from("scan_request").select("keyword,marketplace,status,error,created_at,completed_at,geo").eq("workspace_id", ws.id).or(`status.in.(pending,claimed),completed_at.gte.${new Date(Date.now() - 86400e3).toISOString()}`).order("created_at", { ascending: false }).limit(150);
    const count = (s: string) => (data ?? []).filter((r) => r.status === s).length;
    return { waiting: count("pending"), running: count("claimed"), done_24h: count("done"), failed_24h: count("failed"), jobs: data };
  });
}
