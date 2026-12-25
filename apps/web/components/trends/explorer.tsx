"use client";
import { useEffect, useState, useTransition } from "react";
import { wakeScanner } from "./scan-progress";
import { useRouter } from "next/navigation";
import { checkKeyword, deleteCheck, deleteScans, trackInNiche, writeVerdict } from "@/app/(app)/trends/explore/actions";

const MARKETS = [
  { id: "allegro", label: "Allegro" },
  { id: "aliexpress", label: "AliExpress (ships from PL)" },
  { id: "amazon", label: "Amazon.pl" },
  { id: "meta_ads", label: "Meta ads in Poland" },
  { id: "tiktok_ads", label: "TikTok ads in Poland" },
  { id: "google_search", label: "Google search ads (who bids on it)" },
];

export function KeywordSearch({ initial = "" }: { initial?: string }) {
  const [q, setQ] = useState(initial);
  const [markets, setMarkets] = useState<string[]>(["allegro", "aliexpress", "meta_ads"]);
  // Remember which sites you like to scan.
  useEffect(() => { try { const v = JSON.parse(localStorage.getItem("az-scan-markets") ?? "null"); if (Array.isArray(v)) setMarkets(v.filter((x) => MARKETS.some((m) => m.id === x))); } catch { /* ignore */ } }, []);
  const toggle = (id: string, on: boolean) => setMarkets((s) => { const next = on ? [...new Set([...s, id])] : s.filter((x) => x !== id); try { localStorage.setItem("az-scan-markets", JSON.stringify(next)); } catch { /* ignore */ } return next; });
  const [msg, setMsg] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const router = useRouter();
  const go = (e: React.FormEvent) => {
    e.preventDefault();
    setMsg(null);
    start(async () => {
      const r = await checkKeyword(q, markets);
      if (!r.ok) { setMsg(r.message); return; }
      if (markets.length) wakeScanner();
      router.push(`/trends/explore?k=${r.id}`);
      router.refresh();
    });
  };
  return (
    <form onSubmit={go} className="az-search">
      <div className="az-search-row">
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true"><path d="M11 19a8 8 0 1 0 0-16 8 8 0 0 0 0 16zM21 21l-4.3-4.3" /></svg>
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Type any product keyword, e.g. wentylator sufitowy z pilotem" aria-label="Keyword" maxLength={80} autoFocus />
        <button className="btn" disabled={pending || q.trim().length < 2}>{pending ? "Reading 5 years of Google…" : "Check potential"}</button>
      </div>
      <div className="az-search-opts">
        <span className="muted">Also scan:</span>
        {MARKETS.map((m) => (
          <label key={m.id} className="az-check"><input type="checkbox" checked={markets.includes(m.id)} onChange={(e) => toggle(m.id, e.target.checked)} />{m.label}</label>
        ))}
      </div>
      {msg && <p className="flash flash-err" role="alert">{msg}</p>}
    </form>
  );
}

export function VerdictButton({ id, label }: { id: string; label: string }) {
  const [pending, start] = useTransition();
  const [msg, setMsg] = useState<string | null>(null);
  const router = useRouter();
  return (
    <span className="inline-actions">
      <button className="btn btn-sm" disabled={pending} onClick={() => start(async () => { const r = await writeVerdict(id); setMsg(r.ok ? null : r.message); router.refresh(); })}>{pending ? "Thinking…" : label}</button>
      {msg && <span className="muted" role="status">{msg}</span>}
    </span>
  );
}

export function TrackInNiche({ keyword, niches }: { keyword: string; niches: { id: string; name: string }[] }) {
  const [cat, setCat] = useState(niches[0]?.id ?? "");
  const [msg, setMsg] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const router = useRouter();
  if (!niches.length) return null;
  return (
    <span className="inline-actions">
      <select className="field" value={cat} onChange={(e) => setCat(e.target.value)} style={{ padding: "6px 10px", fontSize: 13 }}>{niches.map((n) => <option key={n.id} value={n.id}>{n.name}</option>)}</select>
      <button className="btn btn-sm btn-ghost" disabled={pending} onClick={() => start(async () => { const r = await trackInNiche(keyword, cat); setMsg(r.ok ? r.message ?? "Added" : r.message); router.refresh(); })}>Track in this niche</button>
      {msg && <span className="muted" role="status">{msg}</span>}
    </span>
  );
}

export function DeleteCheckButton({ id, keyword, compact }: { id: string; keyword: string; compact?: boolean }) {
  const [pending, start] = useTransition();
  const router = useRouter();
  const run = () => {
    if (!window.confirm(`Delete “${keyword}” and wipe everything found for it: products, prices and ads on every site, plus scans still waiting or running.\n\nYou can check the keyword again afterwards and it starts fresh. This cannot be undone.`)) return;
    start(async () => { await deleteCheck(id, true); router.push("/trends/explore"); router.refresh(); });
  };
  return <button type="button" className={compact ? "az-x" : "btn btn-sm btn-ghost az-danger"} disabled={pending} onClick={run} aria-label={`Delete ${keyword}`} title="Delete and wipe its data">{compact ? "×" : pending ? "Wiping…" : "Delete and wipe data"}</button>;
}

/** Deletes one past scanner search (a keyword on one market). */
export function DeleteScanButton({ keyword, marketplace, label }: { keyword: string; marketplace: string; label: string }) {
  const [pending, start] = useTransition();
  const router = useRouter();
  return (
    <button type="button" className="az-x" disabled={pending} aria-label={`Delete ${label} search for ${keyword}`} title="Delete this search and its results"
      onClick={() => { if (window.confirm(`Delete every ${label} result for “${keyword}”? This cannot be undone.`)) start(async () => { await deleteScans({ keyword, marketplace }); router.refresh(); }); }}>×</button>
  );
}

export function DeleteOlderButton() {
  const [days, setDays] = useState("30");
  const [msg, setMsg] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const router = useRouter();
  return (
    <span className="inline-actions">
      <select className="field" value={days} onChange={(e) => setDays(e.target.value)} style={{ padding: "6px 10px", fontSize: 13 }}>
        <option value="7">older than 7 days</option><option value="30">older than 30 days</option><option value="90">older than 90 days</option>
      </select>
      <button type="button" className="btn btn-sm btn-ghost az-danger" disabled={pending}
        onClick={() => { if (window.confirm(`Delete all scanner results older than ${days} days? This cannot be undone.`)) start(async () => { const r = await deleteScans({ olderThanDays: Number(days) }); setMsg(r.ok ? "Deleted." : r.message); router.refresh(); }); }}>
        {pending ? "Deleting…" : "Delete old searches"}
      </button>
      {msg && <span className="muted" role="status">{msg}</span>}
    </span>
  );
}
