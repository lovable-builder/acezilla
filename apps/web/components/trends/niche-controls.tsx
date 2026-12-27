"use client";
import Link from "next/link";
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { createNiche, deleteNiche, renameNiche, setNicheKeyword, trackKeyword } from "@/app/(app)/trends/actions";

type Niche = { id: string; name: string; slug: string };

/**
 * Track a keyword and file it under a niche on the Trends board in one step.
 * The niche is pre-picked from the keyword's words; "New niche" makes one named after the keyword.
 */
export function TrackKeyword({ id, keyword, tracked, niches, suggested, inNiche }: {
  id: string; keyword: string; tracked: boolean; niches: Niche[]; suggested: string | null; inNiche: Niche | null;
}) {
  const router = useRouter();
  const [busy, start] = useTransition();
  const [pick, setPick] = useState<string>(inNiche?.id ?? suggested ?? "new");
  const [msg, setMsg] = useState<string | null>(null);
  const run = (on: boolean, niche?: string) => start(async () => {
    const r = await trackKeyword(id, on, niche);
    setMsg(r.ok ? r.message ?? null : r.message ?? "Failed");
    router.refresh();
  });
  if (tracked) {
    return (
      <span className="inline-actions">
        <button className="btn btn-sm btn-ghost kr-tracked" aria-pressed disabled={busy} onClick={() => run(false)} title="Stop tracking (the niche stays on the Trends board)">★ Tracked</button>
        {inNiche
          ? <Link className="link" href={`/trends/${inNiche.slug}`}>in {inNiche.name} →</Link>
          : <><select className="field nc-select" value={pick} onChange={(e) => setPick(e.target.value)} aria-label="Niche on the Trends board">
              {niches.map((n) => <option key={n.id} value={n.id}>{n.name}</option>)}
              <option value="new">New niche: {keyword}</option>
            </select>
            <button className="btn btn-sm btn-ghost" disabled={busy} onClick={() => run(true, pick)}>Add to Trends</button></>}
        {msg && <span className="muted" role="status">{msg}</span>}
      </span>
    );
  }
  return (
    <span className="inline-actions">
      <select className="field nc-select" value={pick} onChange={(e) => setPick(e.target.value)} aria-label="Niche on the Trends board">
        {niches.map((n) => <option key={n.id} value={n.id}>{n.name}</option>)}
        <option value="new">New niche: {keyword}</option>
      </select>
      <button className="btn btn-sm" disabled={busy} onClick={() => run(true, pick)}>{busy ? "Tracking…" : "☆ Track"}</button>
      {msg && <span className="muted" role="status">{msg}</span>}
    </span>
  );
}

/** "+ New niche" on the Trends board: a name and, optionally, its first words (comma-separated). */
export function NewNiche() {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const [words, setWords] = useState("");
  const [msg, setMsg] = useState<string | null>(null);
  const [busy, start] = useTransition();
  if (!open) return <button className="btn btn-sm btn-ghost" onClick={() => setOpen(true)}>+ New niche</button>;
  return (
    <form className="nc-form" onSubmit={(e) => { e.preventDefault(); start(async () => {
      const r = await createNiche(name, words.split(/[,\n]/));
      setMsg(r.ok ? null : r.message ?? "Failed");
      if (r.ok) { setOpen(false); setName(""); setWords(""); router.refresh(); }
    }); }}>
      <input className="field" placeholder="Niche name, e.g. Inflatable mattresses" value={name} onChange={(e) => setName(e.target.value)} aria-label="Niche name" autoFocus />
      <input className="field" placeholder="Words to track, comma-separated (optional)" value={words} onChange={(e) => setWords(e.target.value)} aria-label="Words to track" />
      <button className="btn btn-sm" disabled={busy}>{busy ? "Adding…" : "Add"}</button>
      <button type="button" className="btn btn-sm btn-ghost" onClick={() => setOpen(false)}>Cancel</button>
      {msg && <span className="muted" role="status">{msg}</span>}
    </form>
  );
}

/** Rename and delete for one niche (niche page header). */
export function NicheActions({ id, name }: { id: string; name: string }) {
  const router = useRouter();
  const [editing, setEditing] = useState(false);
  const [value, setValue] = useState(name);
  const [confirm, setConfirm] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [busy, start] = useTransition();
  if (editing) {
    return (
      <form className="inline-actions" onSubmit={(e) => { e.preventDefault(); start(async () => { const r = await renameNiche(id, value); setMsg(r.ok ? null : r.message ?? "Failed"); if (r.ok) { setEditing(false); router.refresh(); } }); }}>
        <input className="field" value={value} onChange={(e) => setValue(e.target.value)} aria-label="Niche name" autoFocus />
        <button className="btn btn-sm" disabled={busy}>Save</button>
        <button type="button" className="btn btn-sm btn-ghost" onClick={() => { setEditing(false); setValue(name); }}>Cancel</button>
        {msg && <span className="muted" role="status">{msg}</span>}
      </form>
    );
  }
  if (confirm) {
    return (
      <span className="inline-actions nc-confirm" role="alert">
        <span>Delete “{name}” with its scores, budget drafts and track record? Scan results stay. This cannot be undone.</span>
        <button className="btn btn-sm nc-danger" disabled={busy} onClick={() => start(async () => { const r = await deleteNiche(id); if (r.ok) router.push("/trends"); else setMsg(r.message ?? "Failed"); })}>{busy ? "Deleting…" : "Delete niche"}</button>
        <button className="btn btn-sm btn-ghost" onClick={() => setConfirm(false)}>Cancel</button>
        {msg && <span className="muted" role="status">{msg}</span>}
      </span>
    );
  }
  return (
    <>
      <button className="btn btn-sm btn-ghost" onClick={() => setEditing(true)}>Rename</button>
      <button className="btn btn-sm btn-ghost" onClick={() => setConfirm(true)}>Delete</button>
    </>
  );
}

/** The niche's tracked words: remove one with ×, add one with the box. */
export function NicheWords({ id, keywords }: { id: string; keywords: string[] }) {
  const router = useRouter();
  const [word, setWord] = useState("");
  const [msg, setMsg] = useState<string | null>(null);
  const [busy, start] = useTransition();
  const run = (k: string, on: boolean) => start(async () => { const r = await setNicheKeyword(id, k, on); setMsg(r.ok ? null : r.message ?? "Failed"); if (r.ok && on) setWord(""); router.refresh(); });
  return (
    <>
      <div className="tags">
        {keywords.map((k) => (
          <span key={k} className="tag nc-word">
            <Link href={`/trends/explore?q=${encodeURIComponent(k)}`}>{k}</Link>
            <button type="button" aria-label={`Remove ${k}`} disabled={busy} onClick={() => run(k, false)}>×</button>
          </span>
        ))}
        {keywords.length === 0 && <span className="muted">No words yet. Add the phrases buyers type.</span>}
      </div>
      <form className="nc-form" onSubmit={(e) => { e.preventDefault(); if (word.trim()) run(word, true); }}>
        <input className="field" placeholder="Add a word or phrase" value={word} onChange={(e) => setWord(e.target.value)} aria-label="Add a word" />
        <button className="btn btn-sm btn-ghost" disabled={busy || !word.trim()}>Add</button>
        {msg && <span className="muted" role="status">{msg}</span>}
      </form>
    </>
  );
}
