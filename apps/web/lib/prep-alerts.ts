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
import { SITE } from "@/lib/legal";

const addDays = (d: string, n: number) => new Date(Date.parse(`${d}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10);

/** Holiday steps and radar steps for one market workspace, from a week ago to 8 weeks ahead. */
export async function upcomingEvents(db: SupabaseClient, wsId: string, country: string | null, today: string, days = 56): Promise<PrepEvent[]> {
  const m = marketOf(country);
  const from = addDays(today, -7), to = addDays(today, days);
  const { data } = await db.from("radar_term").select("term,en,product,level,status,shape,alerted_at,first_seen").eq("workspace_id", wsId).neq("status", "ignored");
  const finds: RadarFind[] = (data ?? [])
    .filter((r) => r.status === "watched" || (r.product === true && (ALERT_LEVELS as string[]).includes(r.level as string)))
    .map((r) => ({
      term: r.term as string, en: (r.en as string | null) ?? null, level: r.level as string, status: r.status as string,
      timing: radarTiming(r.shape as never, today), breakoutSince: ((r.alerted_at as string | null) ?? (r.first_seen as string | null) ?? null)?.slice(0, 10) ?? null,
    }));
  const holidays = holidayEvents(m.code, today, to);
  return [...holidays, ...radarEvents(m.code, finds, from, to)].sort((a, b) => a.date.localeCompare(b.date));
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

/** Daily: per linked market family, one email with each market's due moments (Monday digest, other days urgent only). */
export async function runPrepAlerts(admin: SupabaseClient, today = new Date().toISOString().slice(0, 10)) {
  const { data: all } = await admin.from("workspace").select("id,country,market_of,prep_alerts");
  const roots = new Map<string, { id: string; country: string | null; mode: "both" | "weekly" | "off" }[]>();
  for (const w of all ?? []) {
    const root = ((w.market_of as string | null) ?? w.id) as string;
    roots.set(root, [...(roots.get(root) ?? []), { id: w.id as string, country: (w.country as string | null) ?? null, mode: ((w.prep_alerts as string) ?? "both") as "both" }]);
  }
  const report: { root: string; kind: string | null; events: number; sent: number }[] = [];
  for (const [root, wss] of roots) {
    const picks: { ws: (typeof wss)[number]; kind: "digest" | "urgent"; key: string; events: PrepEvent[] }[] = [];
    for (const ws of wss.sort((a, b) => (marketOf(a.country).code === "PL" ? -1 : 1) - (marketOf(b.country).code === "PL" ? -1 : 1))) {
      const events = await upcomingEvents(admin, ws.id, ws.country, today);
      const { data: sentRows } = await admin.from("prep_alert").select("key").eq("workspace_id", ws.id);
      const pick = pickPrepAlerts(events, today, new Set((sentRows ?? []).map((r) => r.key as string)), ws.mode);
      if (pick) picks.push({ ws, ...pick });
    }
    if (!picks.length) { report.push({ root, kind: null, events: 0, sent: 0 }); continue; }
    const kind = picks.some((p) => p.kind === "digest") ? "digest" : "urgent";
    const sections: PrepEmailSection[] = [];
    for (const p of picks) {
      const m = marketOf(p.ws.country);
      const ideas = await ideasFor(admin, p.ws.id, p.ws.country, p.events);
      sections.push({
        flag: FLAG[m.code] ?? "", name: m.name,
        items: p.events.map((e) => {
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
    const sent = await notify(admin, root, mail.subject, mail.html, mail.text, `prep:${root}:${kind}:${today}`);
    if (sent > 0) {
      const rows = picks.flatMap((p) => [{ workspace_id: p.ws.id, key: p.key, kind: p.kind }, ...p.events.map((e) => ({ workspace_id: p.ws.id, key: e.key, kind: "event" }))]);
      await admin.from("prep_alert").upsert(rows, { onConflict: "workspace_id,key", ignoreDuplicates: true });
    }
    report.push({ root, kind, events: picks.reduce((n, p) => n + p.events.length, 0), sent });
  }
  return { today, families: report.length, report, markets: Object.keys(MARKETS) };
}
