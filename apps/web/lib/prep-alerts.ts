import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import {
  ALERT_LEVELS, MARKETS, PREP_IDEAS_SCHEMA, STEP_LABEL, STEP_TODO, daysUntil, holidayEvents, marketOf, parsePrepIdeas,
  pickPrepAlerts, prepIdeasSystem, radarEvents, radarTiming, type PrepEvent, type PrepIdea, type RadarFind,
} from "@acezilla/models";
import { renderPrepEmail, type PrepEmailSection } from "@acezilla/notify";
import type { JsonSchema } from "@acezilla/llm";
import { getLlm } from "@/lib/llm";
import { takeAiQuota } from "@/lib/ai-guard";
import { notify } from "@/lib/alerts";
import { watchedTerms } from "@/lib/radar";
import { abroadEvents } from "@/lib/abroad";
import { SITE } from "@/lib/legal";

/** Live radar alerts that make it into the prep list (strongest first). */
const TOP_ALERTS = 8;
/** Most moments per country in one email. */
const MAX_PER_MARKET = 12;
/** Most radar moments per country in one email. */
const RADAR_PER_MARKET = 4;

const addDays = (d: string, n: number) => new Date(Date.parse(`${d}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10);

/** Holiday steps and radar steps for one market workspace, from a week ago to 8 weeks ahead. */
export async function upcomingEvents(db: SupabaseClient, wsId: string, country: string | null, today: string, days = 56): Promise<PrepEvent[]> {
  const m = marketOf(country);
  const from = addDays(today, -7), to = addDays(today, days);
  const { data } = await db.from("radar_term").select("term,en,product,level,status,shape,alerted_at,first_seen,last_seen,rank")
    .eq("workspace_id", wsId).neq("status", "ignored").order("rank", { ascending: false }).limit(400);
  // Only what matters: finds you watch, plus the strongest live alerts seen this week (not hundreds of rising searches).
  const rows = data ?? [];
  const watched = rows.filter((r) => r.status === "watched");
  const live = rows.filter((r) => r.status !== "watched" && r.product === true && (ALERT_LEVELS as string[]).includes(r.level as string) && ((r.last_seen as string | null) ?? "") >= from).slice(0, TOP_ALERTS);
  const finds: RadarFind[] = [...watched, ...live]
    .map((r) => ({
      term: r.term as string, en: (r.en as string | null) ?? null, level: r.level as string, status: r.status as string,
      timing: radarTiming(r.shape as never, today), breakoutSince: ((r.alerted_at as string | null) ?? (r.first_seen as string | null) ?? null)?.slice(0, 10) ?? null,
    }));
  const holidays = holidayEvents(m.code, today, to);
  // Coming from abroad (Polish shop workspaces only): the top arrivals from the US and Germany, as order/content/ads steps.
  const abroad = m.code === "PL" ? await abroadEvents(db, wsId, from, to, today) : [];
  return [...holidays, ...radarEvents(m.code, finds, from, to), ...abroad].sort((a, b) => a.date.localeCompare(b.date));
}

async function ideasFor(admin: SupabaseClient, wsId: string, country: string | null, events: PrepEvent[]): Promise<Map<string, PrepIdea>> {
  const out = new Map<string, PrepIdea>();
  const list = events.slice(0, 12);
  if (!list.length || !(await takeAiQuota(wsId, "market"))) return out;
  try {
    const m = marketOf(country);
    const { niches } = await watchedTerms(admin, wsId);
    const user = `Niches:\n${niches.join("\n") || "(none set)"}\n\nUpcoming moments:\n${list.map((e) => `- key=${e.key} | ${e.subject} | ${STEP_LABEL[e.step]} by ${e.date}${e.target ? ` (for ${e.target})` : ""}${e.sells ? ` | sells: ${e.sells}` : ""}`).join("\n")}`;
    const raw = await getLlm(m).generateJson({
      system: prepIdeasSystem(m.name, m.code === "DE" ? "German" : "Polish", m.mainShop), user,
      schema: PREP_IDEAS_SCHEMA as unknown as JsonSchema, maxOutputTokens: 3000, temperature: 0.6,
      validate: (x: unknown) => parsePrepIdeas(x, list.map((e) => e.key)),
    });
    for (const i of raw as PrepIdea[]) out.set(i.key, i);
  } catch (e) {
    console.warn(`[prep] ideas skipped for ${wsId}: ${e instanceof Error ? e.message : String(e)}`);
  }
  return out;
}

const FLAG: Record<string, string> = { PL: "🇵🇱", DE: "🇩🇪" };

/**
 * Daily: one email per account (organisation) with a section per country. Each market workspace picks its own due
 * moments (its setting, its sent keys); moments shared by several shops in the same country (a holiday) appear once.
 */
export async function runPrepAlerts(admin: SupabaseClient, today = new Date().toISOString().slice(0, 10)) {
  const { data: all } = await admin.from("workspace").select("id,org_id,country,prep_alerts,prep_emails").order("created_at");
  const extras = new Map<string, Set<string>>();
  for (const w of all ?? []) for (const e of ((w.prep_emails as string[] | null) ?? [])) extras.set(w.org_id as string, (extras.get(w.org_id as string) ?? new Set<string>()).add(e));
  const orgs = new Map<string, { id: string; country: string | null; mode: "both" | "weekly" | "off" }[]>();
  for (const w of all ?? []) {
    const o = w.org_id as string;
    orgs.set(o, [...(orgs.get(o) ?? []), { id: w.id as string, country: (w.country as string | null) ?? null, mode: ((w.prep_alerts as string) ?? "both") as "both" }]);
  }
  const report: { org: string; kind: string | null; events: number; sent: number }[] = [];
  for (const [org, wss] of orgs) {
    // Per country: the moments due, merged across that country's workspaces (deduped by key).
    const byMarket = new Map<string, { ws: string; kinds: Set<string>; keys: Set<string>; events: Map<string, PrepEvent> }>();
    for (const ws of wss) {
      const code = marketOf(ws.country).code;
      const events = await upcomingEvents(admin, ws.id, ws.country, today);
      const { data: sentRows } = await admin.from("prep_alert").select("key").eq("workspace_id", ws.id);
      const pick = pickPrepAlerts(events, today, new Set((sentRows ?? []).map((r) => r.key as string)), ws.mode);
      if (!pick) continue;
      const m = byMarket.get(code) ?? { ws: ws.id, kinds: new Set<string>(), keys: new Set<string>(), events: new Map<string, PrepEvent>() };
      m.kinds.add(pick.kind); m.keys.add(pick.key);
      for (const e of pick.events) if (!m.events.has(e.key)) m.events.set(e.key, e);
      byMarket.set(code, m);
    }
    if (!byMarket.size) { report.push({ org, kind: null, events: 0, sent: 0 }); continue; }
    const kind = [...byMarket.values()].some((m) => m.kinds.has("digest")) ? "digest" : "urgent";
    const sections: PrepEmailSection[] = [];
    const codes = [...byMarket.keys()].sort((a, b) => (a === "PL" ? -1 : b === "PL" ? 1 : a.localeCompare(b)));
    for (const code of codes) {
      const g = byMarket.get(code)!;
      const m = MARKETS[code as keyof typeof MARKETS];
      const all = [...g.events.values()].sort((a, b) => a.date.localeCompare(b.date));
      // Radar finds never crowd out the shopping days: at most RADAR_PER_MARKET of them.
      const list = [...all.filter((e) => e.source === "radar").slice(0, RADAR_PER_MARKET), ...all.filter((e) => e.source === "holiday")]
        .sort((a, b) => a.date.localeCompare(b.date)).slice(0, MAX_PER_MARKET);
      const ideas = await ideasFor(admin, g.ws, m.code, list);
      sections.push({
        flag: FLAG[m.code] ?? "", name: m.name,
        items: list.map((e) => {
          const idea = ideas.get(e.key);
          const q = e.source === "radar" ? e.subject.split(" (")[0]! : (e.sells?.split(",")[0] ?? e.subject);
          return {
            emoji: e.emoji, subject: e.subject, stepLabel: STEP_LABEL[e.step], step: e.step, date: e.date, daysLeft: daysUntil(e.date, today),
            target: e.target, todo: STEP_TODO[e.step], sells: e.sells, note: e.note, ideas: idea?.ideas ?? [], adLine: idea?.adLine || undefined,
            openUrl: `${SITE}/${e.source === "radar" ? "trends/radar" : "dashboard"}`,
            googleUrl: `https://${m.googleHost}/search?q=${encodeURIComponent(q)}&hl=${m.lang}`, source: e.source,
          };
        }),
      });
    }
    const mail = renderPrepEmail({ kind, today, sections, appUrl: SITE, logoUrl: `${SITE}/icon.png`, settingsUrl: `${SITE}/workspace` });
    const sent = await notify(admin, wss[0]!.id, mail.subject, mail.html, mail.text, `prep:${org}:${kind}:${today}`, [...(extras.get(org) ?? [])]);
    if (sent > 0) {
      // Record what was sent on every workspace of that country, so no shop repeats it tomorrow.
      const rows = wss.flatMap((ws) => {
        const g = byMarket.get(marketOf(ws.country).code);
        if (!g) return [];
        return [...[...g.keys].map((key) => ({ workspace_id: ws.id, key, kind: key.startsWith("digest") ? "digest" : "urgent" })), ...[...g.events.keys()].map((key) => ({ workspace_id: ws.id, key, kind: "event" }))];
      });
      await admin.from("prep_alert").upsert(rows, { onConflict: "workspace_id,key", ignoreDuplicates: true });
    }
    report.push({ org, kind, events: sections.reduce((n, x) => n + x.items.length, 0), sent });
  }
  return { today, accounts: report.length, report };
}
