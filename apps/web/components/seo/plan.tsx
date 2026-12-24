"use client";
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import type { SeoPlan } from "@acezilla/models";
import { writeSeoRecommendations } from "@/app/(app)/seo/actions";

export function SeoPlanButton({ siteId, label }: { siteId: string; label: string }) {
  const [pending, start] = useTransition();
  const [msg, setMsg] = useState<string | null>(null);
  const router = useRouter();
  return (
    <span className="inline-actions">
      <button className="btn btn-sm" disabled={pending} onClick={() => start(async () => { const r = await writeSeoRecommendations(siteId); setMsg(r.ok ? null : r.message); router.refresh(); })}>{pending ? "Reading audit, Search Console and GA4…" : label}</button>
      {msg && <span className="muted" role="status">{msg}</span>}
    </span>
  );
}

const LV: Record<string, string> = { high: "High", medium: "Medium", low: "Low" };

export function SeoPlanView({ plan, day }: { plan: SeoPlan; day: string }) {
  return (
    <div className="brief">
      <p className="brief-summary">{plan.summary}</p>
      <small className="muted">Written {day}. Download the .md file to hand it to an AI agent.</small>
      <ol className="az-tasks">
        {plan.tasks.map((t) => (
          <li key={t.title}>
            <div className="az-task-head"><b>{t.title}</b><span className={`prio prio-${t.impact}`}>{LV[t.impact]} impact</span><span className="tag">{LV[t.effort]} effort</span></div>
            <p className="muted">{t.why}</p>
            {t.steps.length ? <ol className="brief-steps">{t.steps.map((s) => <li key={s}>{s}</li>)}</ol> : null}
            {t.pages.length ? <div className="tags">{t.pages.map((p) => <code key={p}>{p}</code>)}</div> : null}
          </li>
        ))}
      </ol>
      <div className="grid2">
        {plan.geo.length ? <div><h4>Get cited by AI assistants</h4><ul>{plan.geo.map((g) => <li key={g}>{g}</li>)}</ul></div> : null}
        {plan.keywords.length ? <div><h4>Queries to target</h4><ul className="brief-kw">{plan.keywords.map((k) => <li key={k.query}><code>{k.query}</code><small className="muted">{k.page} · {k.why}</small></li>)}</ul></div> : null}
      </div>
      {plan.content.length ? <><h4>Content to write</h4><ul className="brief-kw">{plan.content.map((c) => <li key={c.title}><b>{c.title}</b><small className="muted">for “{c.targetQuery}” · {c.why}</small></li>)}</ul></> : null}
    </div>
  );
}
