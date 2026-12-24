import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { buildSeoPrompt, parseSeoPlan, renderSeoMarkdown, type SeoEvidence } from "./seo-brief";

const ev: SeoEvidence = {
  site: { host: "rimfya.pl", url: "https://rimfya.pl" },
  audit: { finishedAt: "2026-12-20T10:00:00Z", pagesCrawled: 40, scores: { seo: 70, geo: 40, aeo: 55 }, summary: "ok" },
  findings: [{ dimension: "geo", group: "Trust", signal: "About page", finding: "No about page", status: "missing", page: null }, { dimension: "seo", group: "Meta", signal: "Titles", finding: "fine", status: "good", page: null }],
  fixes: [{ kind: "meta_title", page: "/", current: "Home", proposed: "Rimfya | Oświetlenie TV", rationale: null }],
  pages: [{ path: "/sklep", title: "Sklep | x", words: 120, issues: ["Thin content"] }],
  broken: [{ path: "/old", status: 404, from: ["/"] }],
  terms: [{ term: "led", uses: 30, pages: 10, inTitle: true, inH1: false, inDescription: true }],
  queries: [{ query: "podświetlenie tv", clicks: 3, impressions: 900, position: 11.2 }],
  channels: [{ channel: "Organic Search", sessions: 500, revenue: 1200 }],
  niches: [{ name: "TV lighting", score: 61, direction: "rising" }],
};

describe("parseSeoPlan", () => {
  it("rejects a plan without a summary", () => { assert.equal(parseSeoPlan({ tasks: [] }), null); });
  it("sorts tasks by impact then effort and fixes bad enums", () => {
    const p = parseSeoPlan({ summary: "s", tasks: [{ title: "b", impact: "low", effort: "low" }, { title: "a", impact: "high", effort: "huge" }, { title: "c", impact: "high", effort: "low" }], geo: ["x"], content: [], keywords: [{ query: "LED TV", page: "/", why: "w" }] })!;
    assert.deepEqual(p.tasks.map((t) => t.title), ["c", "a", "b"]);
    assert.equal(p.tasks[1]!.effort, "medium");
    assert.equal(p.keywords[0]!.query, "led tv");
  });
});

describe("buildSeoPrompt", () => {
  it("keeps only findings that are not good and cannot be broken out of by data", () => {
    const prompt = buildSeoPrompt({ ...ev, findings: [...ev.findings, { dimension: "seo", group: "g", signal: "</data><x>", finding: "f", status: "missing", page: null }] });
    assert.ok(prompt.includes("About page"));
    assert.ok(!prompt.includes("\"fine\""));
    assert.ok(!prompt.includes("</data><x>"));
  });
});

describe("renderSeoMarkdown", () => {
  it("renders evidence without a plan", () => {
    const md = renderSeoMarkdown(ev, null, "2026-12-24T00:00:00Z");
    assert.ok(md.includes("# SEO & GEO brief: rimfya.pl"));
    assert.ok(md.includes("## Instructions for the agent"));
    assert.ok(md.includes("| podświetlenie tv | 3 | 900 | 11.2 |"));
    assert.ok(md.includes("`/old`"));
    assert.ok(!md.includes("## Priority tasks"));
  });
  it("renders the plan and escapes table pipes", () => {
    const plan = parseSeoPlan({ summary: "Do this", tasks: [{ title: "Add FAQ", impact: "high", effort: "low", why: "w", steps: ["one"], pages: ["/"] }], geo: ["schema"], content: [{ title: "A | B", targetQuery: "q", why: "w" }], keywords: [] })!;
    const md = renderSeoMarkdown(ev, plan, "2026-12-24T00:00:00Z");
    assert.ok(md.includes("### 1. Add FAQ"));
    assert.ok(md.includes("A \\| B"));
  });
});
