/**
 * The SEO / GEO hand-off: everything the site audit, Search Console, GA4 and the trend radar know about one website, plus an
 * AI-written plan, rendered as one Markdown file another AI agent (or a person) can work through. Reads only; nothing is applied.
 */
import { DATA_RULES, cleanLine, dataBlock } from "./ai";

export type Impact = "high" | "medium" | "low";
export interface SeoTask { title: string; impact: Impact; effort: Impact; why: string; steps: string[]; pages: string[] }
export interface SeoPlan {
  summary: string;
  tasks: SeoTask[];
  geo: string[];
  content: { title: string; targetQuery: string; why: string }[];
  keywords: { query: string; page: string; why: string }[];
}

export interface SeoEvidence {
  site: { host: string; url: string };
  audit: { finishedAt: string | null; pagesCrawled: number; scores: { seo: number; geo: number; aeo: number } | null; summary: string };
  findings: { dimension: string; group: string; signal: string; finding: string; status: string; page: string | null }[];
  fixes: { kind: string; page: string | null; current: string | null; proposed: string; rationale: string | null }[];
  pages: { path: string; title: string | null; words: number; issues: string[] }[];
  broken: { path: string; status: number | null; from: string[] }[];
  terms: { term: string; uses: number; pages: number; inTitle: boolean; inH1: boolean; inDescription: boolean }[];
  queries: { query: string; clicks: number; impressions: number; position: number | null }[];
  channels: { channel: string; sessions: number; revenue: number }[];
  niches: { name: string; score: number | null; direction: string | null }[];
}

export const SEO_MAX_TOKENS = 4000;

export const SEO_SYSTEM = `You are a senior SEO and GEO (generative engine optimisation: being understood and cited by ChatGPT, Gemini, Perplexity and Google AI Overviews) consultant for a small Polish e-commerce shop.
${DATA_RULES}
How to work:
- Use only the audit findings, drafted fixes, page issues, broken links, site terms, Search Console queries, traffic channels and niche trends given.
- Rank tasks by expected effect on organic traffic and sales divided by effort. Put technical blockers (broken links, missing titles, no structured data) before nice-to-haves.
- Search Console: queries with many impressions and a position between 5 and 20 are the quickest wins; say which page should target them.
- GEO: concrete actions so AI assistants can quote the shop: clear product facts, FAQ blocks, Product/Organization/FAQPage schema, about and contact pages, consistent brand name, definitions, comparison tables.
- Content ideas must serve a rising niche or a real query in the data. Write titles and queries in Polish.
- Steps must be specific enough for another AI coding agent to carry out on a WordPress/WooCommerce site. Name pages by path.
- Each list item at most about 25 words. If the data is thin, say so in the summary.
Return only JSON in the given shape.`;

const S = (max: number) => ({ type: "string" as const, description: `At most ${max} characters` });
const LEVEL = { type: "string" as const, enum: ["high", "medium", "low"] };
export const SEO_SCHEMA = {
  type: "object",
  properties: {
    summary: S(700),
    tasks: { type: "array", maxItems: 15, items: { type: "object", properties: { title: S(120), impact: LEVEL, effort: LEVEL, why: S(240), steps: { type: "array", maxItems: 6, items: S(240) }, pages: { type: "array", maxItems: 8, items: S(160) } }, required: ["title", "impact", "effort", "why", "steps", "pages"] } },
    geo: { type: "array", maxItems: 10, items: S(240) },
    content: { type: "array", maxItems: 10, items: { type: "object", properties: { title: S(120), targetQuery: S(80), why: S(200) }, required: ["title", "targetQuery", "why"] } },
    keywords: { type: "array", maxItems: 15, items: { type: "object", properties: { query: S(80), page: S(160), why: S(200) }, required: ["query", "page", "why"] } },
  },
  required: ["summary", "tasks", "geo", "content", "keywords"],
} as const;

const list = <T>(v: unknown, max: number, f: (x: unknown) => T | null): T[] => (Array.isArray(v) ? v.slice(0, max).map(f).filter((x): x is T => x !== null) : []);
const str = (max: number) => (x: unknown) => { const s = cleanLine(x, max); return s || null; };
const level = (v: unknown): Impact => (v === "high" || v === "low" ? v : "medium");
const RANK: Record<Impact, number> = { high: 0, medium: 1, low: 2 };

/** Strict check of the model's answer. A plan without a summary fails closed; tasks come back sorted high impact, low effort first. */
export function parseSeoPlan(raw: unknown): SeoPlan | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  const summary = cleanLine(r.summary, 700);
  if (!summary) return null;
  const tasks = list(r.tasks, 15, (x) => {
    const o = (x ?? {}) as Record<string, unknown>;
    const title = cleanLine(o.title, 120);
    if (!title) return null;
    return { title, impact: level(o.impact), effort: level(o.effort), why: cleanLine(o.why, 240), steps: list(o.steps, 6, str(240)), pages: list(o.pages, 8, str(160)) } satisfies SeoTask;
  }).sort((a, b) => RANK[a.impact] - RANK[b.impact] || RANK[b.effort] - RANK[a.effort]);
  return {
    summary, tasks,
    geo: list(r.geo, 10, str(240)),
    content: list(r.content, 10, (x) => { const o = (x ?? {}) as Record<string, unknown>; const title = cleanLine(o.title, 120); return title ? { title, targetQuery: cleanLine(o.targetQuery, 80), why: cleanLine(o.why, 200) } : null; }),
    keywords: list(r.keywords, 15, (x) => { const o = (x ?? {}) as Record<string, unknown>; const query = cleanLine(o.query, 80).toLowerCase(); return query ? { query, page: cleanLine(o.page, 160), why: cleanLine(o.why, 200) } : null; }),
  };
}

/** The prompt: the evidence trimmed to what matters, inside data tags the text cannot close. */
export function buildSeoPrompt(e: SeoEvidence): string {
  const weak = e.findings.filter((f) => f.status !== "good").slice(0, 80);
  return [
    `Website: ${cleanLine(e.site.host, 120)}`,
    dataBlock("audit", e.audit),
    dataBlock("findings_not_good", weak),
    dataBlock("drafted_fixes", e.fixes.slice(0, 40).map((f) => ({ ...f, current: f.current?.slice(0, 200) ?? null, proposed: f.proposed.slice(0, 300) }))),
    dataBlock("pages_with_issues", e.pages.filter((p) => p.issues.length).slice(0, 60)),
    dataBlock("broken_links", e.broken.slice(0, 30)),
    dataBlock("site_terms", e.terms.slice(0, 30)),
    dataBlock("search_console_queries", e.queries.slice(0, 50)),
    dataBlock("traffic_channels_90d", e.channels),
    dataBlock("niche_trends", e.niches),
    "Write the plan.",
  ].join("\n\n");
}

const esc = (s: string) => s.replace(/\|/g, "\\|").replace(/\r?\n/g, " ");
const yes = (b: boolean) => (b ? "yes" : "no");
const STATUS: Record<string, string> = { good: "good", attention: "needs attention", missing: "missing", not_measured: "not measured" };

/** The Markdown file. Works without a plan too: then it is the raw evidence plus instructions, still useful to any agent. */
export function renderSeoMarkdown(e: SeoEvidence, plan: SeoPlan | null, generatedAt: string): string {
  const out: string[] = [];
  const h = (s: string) => out.push("", s, "");
  out.push(`# SEO & GEO brief: ${e.site.host}`, "");
  out.push(`Generated by acezilla on ${generatedAt.slice(0, 10)}. Site: ${e.site.url}`);
  if (e.audit.scores) out.push(`Scores: SEO ${e.audit.scores.seo}/100 · GEO ${e.audit.scores.geo}/100 · AEO ${e.audit.scores.aeo}/100 (audit of ${e.audit.pagesCrawled} pages${e.audit.finishedAt ? `, ${e.audit.finishedAt.slice(0, 10)}` : ""})`);
  h("## Instructions for the agent");
  out.push(
    "You are improving this WooCommerce/WordPress shop's search visibility (Google) and its visibility in AI assistants (GEO).",
    "1. Work through **Priority tasks** in order. Each has the pages to touch and concrete steps.",
    "2. Apply the **Ready-to-paste fixes** where they still match the live page; skip any that no longer apply.",
    "3. Do not change prices, stock or checkout. Keep URLs stable; if a URL must change, add a 301 redirect.",
    "4. Write all customer-facing text in Polish. Keep the brand name consistent everywhere.",
    "5. When done, list what you changed per page so the next audit can confirm it.",
  );
  if (plan) {
    h("## Summary");
    out.push(plan.summary);
    if (plan.tasks.length) {
      h("## Priority tasks");
      plan.tasks.forEach((t, i) => {
        out.push(`### ${i + 1}. ${t.title}`, "", `Impact: **${t.impact}** · Effort: ${t.effort}`, "", t.why);
        if (t.pages.length) out.push("", `Pages: ${t.pages.map((p) => `\`${p}\``).join(", ")}`);
        if (t.steps.length) out.push("", ...t.steps.map((s, j) => `${j + 1}. ${s}`));
        out.push("");
      });
    }
    if (plan.keywords.length) { h("## Queries to target"); out.push("| Query | Page | Why |", "|---|---|---|", ...plan.keywords.map((k) => `| ${esc(k.query)} | \`${esc(k.page)}\` | ${esc(k.why)} |`)); }
    if (plan.geo.length) { h("## GEO: get cited by AI assistants"); out.push(...plan.geo.map((g) => `- ${g}`)); }
    if (plan.content.length) { h("## Content to write"); out.push("| Title | Target query | Why |", "|---|---|---|", ...plan.content.map((c) => `| ${esc(c.title)} | ${esc(c.targetQuery)} | ${esc(c.why)} |`)); }
  } else {
    h("## Summary");
    out.push(e.audit.summary || "No AI plan was written yet. The evidence below is complete; prioritise broken links, missing titles and descriptions, and structured data first.");
  }
  if (e.fixes.length) {
    h("## Ready-to-paste fixes");
    for (const f of e.fixes) {
      out.push(`### ${f.kind}${f.page ? ` · \`${f.page}\`` : ""}`, "");
      if (f.current) out.push("Now:", "```", f.current, "```");
      out.push("Replace with:", "```", f.proposed, "```");
      if (f.rationale) out.push(f.rationale);
      out.push("");
    }
  }
  const weak = e.findings.filter((f) => f.status !== "good");
  if (weak.length) {
    h("## Audit findings that are not good");
    out.push("| Area | Check | Status | Finding | Page |", "|---|---|---|---|---|", ...weak.map((f) => `| ${f.dimension.toUpperCase()} · ${esc(f.group)} | ${esc(f.signal)} | ${STATUS[f.status] ?? f.status} | ${esc(f.finding)} | ${f.page ? `\`${esc(f.page)}\`` : ""} |`));
  }
  const bad = e.pages.filter((p) => p.issues.length);
  if (bad.length) { h("## Pages with issues"); out.push("| Page | Title | Words | Issues |", "|---|---|---|---|", ...bad.map((p) => `| \`${esc(p.path)}\` | ${esc(p.title ?? "")} | ${p.words} | ${esc(p.issues.join(", "))} |`)); }
  if (e.broken.length) { h("## Broken internal links"); out.push("| Link | Answer | Linked from |", "|---|---|---|", ...e.broken.map((b) => `| \`${esc(b.path)}\` | ${b.status ?? "no response"} | ${esc(b.from.join(", "))} |`)); }
  if (e.queries.length) { h("## Google Search Console queries"); out.push("| Query | Clicks | Impressions | Avg position |", "|---|---:|---:|---:|", ...e.queries.map((q) => `| ${esc(q.query)} | ${q.clicks} | ${q.impressions} | ${q.position ?? ""} |`)); }
  if (e.terms.length) { h("## What the site talks about"); out.push("| Term | Uses | Pages | In title | In H1 | In description |", "|---|---:|---:|---|---|---|", ...e.terms.map((t) => `| ${esc(t.term)} | ${t.uses} | ${t.pages} | ${yes(t.inTitle)} | ${yes(t.inH1)} | ${yes(t.inDescription)} |`)); }
  if (e.channels.length) { h("## Traffic by channel (GA4, last 90 days)"); out.push("| Channel | Sessions | Revenue |", "|---|---:|---:|", ...e.channels.map((c) => `| ${esc(c.channel)} | ${c.sessions} | ${c.revenue} |`)); }
  if (e.niches.length) { h("## Niche trends (acezilla radar)"); out.push(...e.niches.map((n) => `- ${n.name}: ${n.score ?? "no score"}${n.direction ? ` (${n.direction})` : ""}`)); }
  out.push("");
  return out.join("\n");
}
