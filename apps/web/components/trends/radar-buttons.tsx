"use client";
import { useEffect, useState, useTransition } from "react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { Button } from "@/components/ui/button";
import { analyseRadarTerm, forecastSelected, runRadarNow, setRadarStatus, watchRadarTerm, writeRadarBrief } from "@/app/(app)/trends/radar/actions";
import { startRadarMotion } from "@/components/trends/radar-motion";

/** Watch it / Ignore / Bring back for one radar find. */
export function RadarActions({ term, status }: { term: string; status: string }) {
  const [pending, start] = useTransition();
  const [note, setNote] = useState<{ ok: boolean; text: string; href?: string } | null>(null);
  const router = useRouter();
  if (note?.ok && note.href) return <span className="rd-note">{note.text} <Link className="link" href={note.href}>Open it</Link></span>;
  return (
    <div className="rd-actions">
      {status === "ignored" ? (
        <Button size="sm" variant="outline" disabled={pending} onClick={() => start(async () => { await setRadarStatus(term, "new"); router.refresh(); })}>Bring back</Button>
      ) : status === "watched" ? (
        <span className="tag">Watching</span>
      ) : (
        <>
          <Button size="sm" disabled={pending} onClick={() => start(async () => { const r = await watchRadarTerm(term); setNote(r.ok ? { ok: true, text: r.message ?? "Watching", href: r.href } : { ok: false, text: r.message }); router.refresh(); })}>{pending ? "Working…" : "Watch it"}</Button>
          <Button size="sm" variant="outline" disabled={pending} onClick={() => start(async () => { await setRadarStatus(term, "ignored"); router.refresh(); })}>Ignore</Button>
        </>
      )}
      {note && !note.ok && <span className="rd-note neg" role="status">{note.text}</span>}
    </div>
  );
}

/** Runs the daily sweep now. */
export function RunRadarButton() {
  const [pending, start] = useTransition();
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null);
  return (
    <div className="rd-run">
      <Button size="sm" variant="outline" disabled={pending} onClick={() => start(async () => { const r = await runRadarNow(); setNote({ ok: r.ok, text: r.message ?? "" }); if (r.ok) startRadarMotion("run", null); })}>{pending ? "Starting…" : "Run the radar now"}</Button>
      {note && <small className={note.ok ? "muted" : "neg"} role="status">{note.text}</small>}
    </div>
  );
}

/**
 * Pick finds to forecast: each row has a checkbox (class rd-pick); this bar counts the ticked ones and sends them.
 * Forecasting reads 5 years of Google history per find, so only what you tick is read (at most 40 a press).
 */
export function ForecastPicker() {
  const [pending, start] = useTransition();
  const [count, setCount] = useState(0);
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null);
  const boxes = () => [...document.querySelectorAll<HTMLInputElement>("input.rd-pick")];
  useEffect(() => {
    const on = (e: Event) => { if ((e.target as HTMLElement).classList?.contains("rd-pick")) setCount(boxes().filter((b) => b.checked).length); };
    document.addEventListener("change", on);
    return () => document.removeEventListener("change", on);
  }, []);
  const setAll = (v: boolean) => { boxes().forEach((b) => { b.checked = v; }); setCount(v ? boxes().length : 0); };
  const send = () => start(async () => {
    const terms = boxes().filter((b) => b.checked).map((b) => b.value);
    const r = await forecastSelected(terms);
    setNote({ ok: r.ok, text: r.message ?? "" });
    if (r.ok) { setAll(false); startRadarMotion("forecast", [...new Set(terms)].slice(0, 40)); }
  });
  return (
    <div className={`rd-picker${count ? " on" : ""}`} role="region" aria-label="Forecast selected finds">
      <span className="tabnum">{count ? `${count} selected${count > 40 ? " (40 a time)" : ""}` : "Tick finds to forecast them"}</span>
      <div className="inline-actions">
        <Button size="sm" variant="outline" onClick={() => setAll(true)} disabled={pending}>Select all shown</Button>
        {count > 0 && <Button size="sm" variant="outline" onClick={() => setAll(false)} disabled={pending}>Clear</Button>}
        <Button size="sm" onClick={send} disabled={pending || !count}>{pending ? "Starting…" : "Forecast selected"}</Button>
      </div>
      {note && <small className={note.ok ? "muted" : "neg"} role="status">{note.text}</small>}
    </div>
  );
}

/** Category, sort and "fits my shop" filters; they live in the address so the view can be shared and reloaded. */
export function RadarFilters({ categories }: { categories: string[] }) {
  const router = useRouter(), path = usePathname(), sp = useSearchParams();
  const set = (k: string, v: string) => { const q = new URLSearchParams(sp.toString()); if (v) q.set(k, v); else q.delete(k); router.push(`${path}?${q.toString()}`, { scroll: false }); };
  return (
    <div className="rd-filters">
      <label><span>Category</span>
        <select value={sp.get("cat") ?? ""} onChange={(e) => set("cat", e.target.value)}>
          <option value="">All categories</option>
          {categories.map((c) => <option key={c} value={c}>{c}</option>)}
        </select>
      </label>
      <label><span>Sort by</span>
        <select value={sp.get("sort") ?? ""} onChange={(e) => set("sort", e.target.value)}>
          <option value="">Strongest signal</option>
          <option value="growth">Biggest growth %</option>
          <option value="spikes">Spikes first</option>
          <option value="soon">Prepare soonest</option>
          <option value="new">Newest finds</option>
        </select>
      </label>
      <label className="rd-check"><input type="checkbox" checked={sp.get("fit") === "1"} onChange={(e) => set("fit", e.target.checked ? "1" : "")} /> Fits my shop only</label>
    </div>
  );
}

/** Ask the AI for the selling and content analysis of one find. */
export function AnalyseButton({ term, again }: { term: string; again?: boolean }) {
  const [pending, start] = useTransition();
  const [err, setErr] = useState<string | null>(null);
  const router = useRouter();
  return (
    <>
      <Button size="sm" variant={again ? "ghost" : "outline"} disabled={pending} onClick={() => start(async () => { const r = await analyseRadarTerm(term); if (r.ok) { setErr(null); router.refresh(); } else setErr(r.message); })}>{pending ? "Analysing…" : again ? "Refresh analysis" : "AI analysis"}</Button>
      {err && <span className="rd-note neg" role="status">{err}</span>}
    </>
  );
}

/** Ask the AI for a new market summary over the whole radar. */
export function BriefButton({ has }: { has: boolean }) {
  const [pending, start] = useTransition();
  const [err, setErr] = useState<string | null>(null);
  const router = useRouter();
  return (
    <div className="rd-run">
      <Button size="sm" variant={has ? "outline" : "solid"} disabled={pending} onClick={() => start(async () => { const r = await writeRadarBrief(); if (r.ok) { setErr(null); router.refresh(); } else setErr(r.message); })}>{pending ? "Writing… (about 20 seconds)" : has ? "Write a new summary" : "Write the market summary"}</Button>
      {err && <small className="neg" role="status">{err}</small>}
    </div>
  );
}
