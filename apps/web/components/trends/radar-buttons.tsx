"use client";
import { useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { runRadarNow, setRadarStatus, watchRadarTerm } from "@/app/(app)/trends/radar/actions";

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
      <Button size="sm" variant="outline" disabled={pending} onClick={() => start(async () => { const r = await runRadarNow(); setNote({ ok: r.ok, text: r.message ?? "" }); })}>{pending ? "Starting…" : "Run the radar now"}</Button>
      {note && <small className={note.ok ? "muted" : "neg"} role="status">{note.text}</small>}
    </div>
  );
}
