"use client";
import { useState, useTransition } from "react";
import { Button } from "@/components/ui/button";
import { makeScannerToken, requestScan, revokeScannerTokens } from "@/app/(app)/connections/scanner/actions";

export function ScannerControls({ hasToken, canWrite }: { hasToken: boolean; canWrite: boolean }) {
  const [token, setToken] = useState<string | null>(null);
  const [note, setNote] = useState<{ kind: "ok" | "err"; text: string } | null>(null);
  const [pending, start] = useTransition();
  if (!canWrite) return <p className="muted">You have view-only access.</p>;
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
      <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
        <Button size="sm" disabled={pending} onClick={() => start(async () => { const r = await makeScannerToken(); if (r.ok) { setToken(r.token); setNote(null); } else setNote({ kind: "err", text: r.error }); })}>{hasToken ? "Make a new token" : "Make a token"}</Button>
        {hasToken && <Button size="sm" variant="outline" disabled={pending} onClick={() => start(async () => { await revokeScannerTokens(); setToken(null); setNote({ kind: "ok", text: "All tokens stopped working." }); })}>Stop all tokens</Button>}
        <Button size="sm" variant="accent" disabled={pending} onClick={() => start(async () => { const r = await requestScan(); setNote(r.ok ? { kind: "ok", text: `${r.queued} searches queued. They run while Chrome is open.` } : { kind: "err", text: r.error }); })}>Scan Allegro now</Button>
      </div>
      {token && (
        <div className="panel" style={{ background: "var(--accent-soft)" }}>
          <b>Copy this token now. It is shown only once.</b>
          <code className="tabnum" style={{ wordBreak: "break-all", fontSize: 13 }}>{token}</code>
          <small>Paste it into the scanner extension's options page. Do not share it: anyone with it can send data to this workspace.</small>
        </div>
      )}
      {note && <div className={`flash ${note.kind === "ok" ? "flash-ok" : "flash-err"}`} role="status">{note.text}</div>}
    </div>
  );
}
