import "server-only";
import { MONTHLY_CREDITS, creditsUsed, logCredits } from "@/lib/firecrawl";
import type { SupabaseClient } from "@supabase/supabase-js";
import { chartMoves, readChart, type ChartItem, type ChartMove, type ChartRequest, type ChartSource } from "@acezilla/connectors";

/**
 * Best sellers → Everything: what sells most in whole categories, whatever you track. Read weekly on the server through Firecrawl
 * (FIRECRAWL_API_KEY) into `market_chart`, shared by every workspace. About 5 Firecrawl credits per list, 62 lists a week.
 */
export const CATEGORY_NAME: Record<string, string> = {
  electronics: "Electronics", computers: "Computers & accessories", lighting: "Lighting & LED", home: "Home & kitchen", diy: "DIY & tools",
  garden: "Garden", toys: "Toys & games", beauty: "Beauty & drugstore", sports: "Sports & outdoors", car: "Car & motorbike", pets: "Pets",
  gaming: "Gaming", gadgets: "Gadgets",
};
export const SOURCE_NAME: Record<ChartSource, string> = {
  aliexpress_pl: "AliExpress 🇵🇱", amazon_pl: "Amazon.pl", aliexpress_de: "AliExpress 🇩🇪", amazon_de: "Amazon.de", amazon_us_best: "Amazon US best sellers", amazon_us_new: "Amazon US new releases",
};
/** What each list is ranked by, in plain words. */
export const SOURCE_NOTE: Record<ChartSource, string> = {
  aliexpress_pl: "AliExpress Poland, sorted by pieces sold. Sold counts are AliExpress's own rounded figures.",
  aliexpress_de: "AliExpress Germany, sorted by pieces sold. Sold counts are AliExpress's own rounded figures.",
  amazon_pl: "Amazon.pl searches for broad category words sorted by best sellers, with Amazon's own \"bought in the past month\" figure.",
  amazon_de: "Amazon.de categories sorted by popularity (Amazon's own order); sponsored places left out.",
  amazon_us_best: "Amazon US Best Sellers, top 30 per category, updated hourly by Amazon.",
  amazon_us_new: "Amazon US Hot New Releases: new products selling best right now, the earliest sign of what comes next.",
};

const US: [string, string][] = [["electronics", "electronics"], ["computers", "pc"], ["home", "home-garden"], ["diy", "hi"], ["toys", "toys-and-games"], ["beauty", "beauty"], ["sports", "sporting-goods"], ["car", "automotive"], ["pets", "pet-supplies"]];
const DE_NODES: [string, string][] = [["electronics", "562066"], ["computers", "340843031"], ["lighting", "213083031"], ["home", "3167641"], ["diy", "80084031"], ["garden", "10925031"], ["toys", "12950651"], ["beauty", "64187031"], ["sports", "16435051"], ["car", "78191031"], ["pets", "427727031"]];
const ALI_PL: [string, string][] = [["electronics", "elektronika"], ["lighting", "oświetlenie led"], ["home", "akcesoria do domu"], ["diy", "narzędzia"], ["garden", "ogród"], ["toys", "zabawki"], ["beauty", "uroda"], ["car", "akcesoria samochodowe"], ["pets", "zwierzęta"], ["gaming", "gaming"], ["gadgets", "gadżety"]];
const ALI_DE: [string, string][] = [["electronics", "elektronik"], ["lighting", "led beleuchtung"], ["home", "haushalt"], ["diy", "werkzeug"], ["garden", "garten"], ["toys", "spielzeug"], ["beauty", "beauty"], ["car", "auto zubehör"], ["pets", "haustier"], ["gaming", "gaming"], ["gadgets", "gadgets"]];

export const CHART_LISTS: ChartRequest[] = [
  ...ALI_PL.map(([category, arg]) => ({ source: "aliexpress_pl" as const, category, arg })),
  ...ALI_PL.map(([category, arg]) => ({ source: "amazon_pl" as const, category, arg })),
  ...ALI_DE.map(([category, arg]) => ({ source: "aliexpress_de" as const, category, arg })),
  ...DE_NODES.map(([category, arg]) => ({ source: "amazon_de" as const, category, arg })),
  ...US.map(([category, arg]) => ({ source: "amazon_us_best" as const, category, arg })),
  ...US.map(([category, arg]) => ({ source: "amazon_us_new" as const, category, arg })),
];
export const CREDITS_PER_RUN = CHART_LISTS.length * 5;
/** Firecrawl credits for one full read of one shop's lists. */
export const creditsFor = (s: ChartSource) => CHART_LISTS.filter((r) => r.source === s).length * 5;

export const chartsConfigured = () => !!process.env.FIRECRAWL_API_KEY;

/** Firecrawl allows about 30 requests a minute on the smaller plans: start one read every 2.5 seconds at most. */
const GAP_MS = 2500;

/**
 * Reads every list that has no good read in the last `minHours` (so "Read now" again only redoes the ones that failed), three
 * at a time and paced under Firecrawl's per-minute limit. Stops early on a bad key or no credits.
 * `only` limits the read to the shops ticked on the page (Monday's read does them all).
 */
export async function runCharts(admin: SupabaseClient, minHours = 6 * 24, only?: ChartSource[]): Promise<{ read: number; failed: number; skipped?: string }> {
  const key = process.env.FIRECRAWL_API_KEY;
  if (!key) return { read: 0, failed: 0, skipped: "FIRECRAWL_API_KEY is not set" };
  const since = new Date(Date.now() - minHours * 3600000).toISOString();
  const { data: done } = await admin.from("market_chart").select("source,category").is("error", null).gte("read_at", since).limit(2000);
  const fresh = new Set((done ?? []).map((d) => `${d.source as string}|${d.category as string}`));
  const left = MONTHLY_CREDITS - (await creditsUsed(admin));
  const todo = CHART_LISTS.filter((r) => (!only || only.includes(r.source)) && !fresh.has(`${r.source}|${r.category}`)).slice(0, Math.max(0, Math.floor(left / 5)));
  if (!todo.length && left < 5) return { read: 0, failed: 0, skipped: "this month's Firecrawl budget is used up" };
  if (!todo.length) return { read: 0, failed: 0, skipped: `every list was read in the last ${minHours}h` };
  let read = 0, failed = 0, next = 0, slot = Date.now();
  let stop: string | null = null;
  const worker = async () => {
    while (next < todo.length && !stop) {
      const r = todo[next++]!;
      const wait = slot - Date.now();
      slot = Math.max(slot, Date.now()) + GAP_MS;
      if (wait > 0) await new Promise((res) => setTimeout(res, wait));
      if (stop) break;
      try {
        const items = await readChart(key, r);
        await admin.from("market_chart").insert({ source: r.source, category: r.category, items, error: items.length ? null : "The list came back empty" });
        if (items.length) read++; else failed++;
      } catch (e) {
        failed++;
        const msg = e instanceof Error ? e.message.slice(0, 300) : "failed";
        const status = (e as { status?: number }).status;
        await admin.from("market_chart").insert({ source: r.source, category: r.category, items: [], error: msg });
        // Out of credits or a bad key: every other read would fail the same way.
        if (status === 401 || status === 402 || status === 403) stop = msg;
      }
    }
  };
  await Promise.all(Array.from({ length: 3 }, worker));
  await logCredits(admin, "charts", (read + failed) * 5);
  await admin.from("market_chart").delete().lt("read_at", new Date(Date.now() - 180 * 86400000).toISOString());
  return { read, failed, ...(stop ? { skipped: stop } : {}) };
}

export interface ChartRow extends ChartItem { source: ChartSource; category: string; categories: string[]; readAt: string; move: ChartMove }
export interface ChartView { rows: ChartRow[]; lastRead: string | null; previousRead: string | null; errors: { category: string; error: string }[]; lists: number }

/** The newest read of each list of one source, compared with the reads before it (up to four weeks back). */
export async function loadCharts(supabase: SupabaseClient, source: ChartSource): Promise<ChartView> {
  const since = new Date(Date.now() - 45 * 86400000).toISOString();
  const { data: meta } = await supabase.from("market_chart").select("id,category,read_at,error").eq("source", source).gte("read_at", since).order("read_at", { ascending: false }).limit(400);
  const byCat = new Map<string, { id: string; read_at: string; error: string | null }[]>();
  for (const m of meta ?? []) {
    const list = byCat.get(m.category as string) ?? [];
    list.push({ id: m.id as string, read_at: m.read_at as string, error: (m.error as string | null) ?? null });
    byCat.set(m.category as string, list);
  }
  const errors: ChartView["errors"] = [];
  const want: string[] = [];
  for (const [category, list] of byCat) {
    const ok = list.filter((l) => !l.error);
    if (list[0]?.error && (!ok[0] || ok[0].read_at < list[0].read_at)) errors.push({ category, error: list[0].error });
    want.push(...ok.slice(0, 5).map((l) => l.id));
  }
  if (!want.length) return { rows: [], lastRead: null, previousRead: null, errors, lists: 0 };
  const { data: reads } = await supabase.from("market_chart").select("id,category,read_at,items").in("id", want);
  const readsBy = new Map<string, { read_at: string; items: ChartItem[] }[]>();
  for (const r of reads ?? []) {
    const list = readsBy.get(r.category as string) ?? [];
    list.push({ read_at: r.read_at as string, items: (r.items as ChartItem[]) ?? [] });
    readsBy.set(r.category as string, list);
  }
  const best = new Map<string, ChartRow>();
  let lastRead: string | null = null, previousRead: string | null = null;
  for (const [category, list] of readsBy) {
    list.sort((a, b) => b.read_at.localeCompare(a.read_at));
    const [cur, prev, ...older] = list;
    if (!cur) continue;
    if (!lastRead || cur.read_at > lastRead) lastRead = cur.read_at;
    if (prev && (!previousRead || prev.read_at > previousRead)) previousRead = prev.read_at;
    const moves = chartMoves(cur.items, prev?.items ?? null, [prev, ...older].filter(Boolean).map((r) => r!.items));
    for (const it of cur.items) {
      const move = moves.get(it.id)!;
      const had = best.get(it.id);
      // The same product in two categories (Electronics and Computers) is shown once, at its best place.
      if (had) { had.categories.push(category); if (it.rank < had.rank) Object.assign(had, { ...it, category, move }); continue; }
      best.set(it.id, { ...it, source, category, categories: [category], readAt: cur.read_at, move });
    }
  }
  return { rows: [...best.values()], lastRead, previousRead, errors, lists: readsBy.size };
}
