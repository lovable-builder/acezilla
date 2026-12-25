"use client";
import { useState, useTransition } from "react";
import { Button } from "@/components/ui/button";
import { changeScanRequest, makeScannerToken, requestScan, revokeScannerTokens } from "@/app/(app)/connections/scanner/actions";
import { useRouter } from "next/navigation";

export interface PickerCategory { id: string; name: string; keywords: string[] }

/** Scanner engine room: the extension token and the TikTok trends read. Searching lives in Market research. */
export function ScannerControls({ hasToken, canWrite, categories }: { hasToken: boolean; canWrite: boolean; categories: PickerCategory[] }) {
  const [token, setToken] = useState<string | null>(null);
  const [note, setNote] = useState<{ kind: "ok" | "err"; text: string } | null>(null);
  const [pending, start] = useTransition();
  if (!canWrite) return <p className="muted">You have view-only access.</p>;
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
      <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
        <Button size="sm" disabled={pending} onClick={() => start(async () => { const r = await makeScannerToken(); if (r.ok) { setToken(r.token); setNote(null); } else setNote({ kind: "err", text: r.error }); })}>{hasToken ? "Make a new token" : "Make a token"}</Button>
        {hasToken && <Button size="sm" variant="outline" disabled={pending} onClick={() => start(async () => { await revokeScannerTokens(); setToken(null); setNote({ kind: "ok", text: "All tokens stopped working." }); })}>Stop all tokens</Button>}
        <Button size="sm" variant="outline" disabled={pending || !categories[0]} onClick={() => start(async () => { const r = await requestScan([{ keyword: "tiktok", categoryId: categories[0]!.id, marketplace: "tiktok" }]); setNote(r.ok ? { kind: "ok", text: "TikTok trending hashtags for Poland queued." } : { kind: "err", text: r.error }); })}>Read TikTok trends now</Button>
      </div>
      {token && (
        <div className="panel" style={{ background: "var(--accent-soft)" }}>
          <b>Copy this token now. It is shown only once.</b>
          <code className="tabnum" style={{ wordBreak: "break-all", fontSize: 13 }}>{token}</code>
          <small>Paste it into the scanner extension&apos;s options page. Do not share it: anyone with it can send data to this workspace.</small>
        </div>
      )}
      {note && <div className={`flash ${note.kind === "ok" ? "flash-ok" : "flash-err"}`} role="status">{note.text}</div>}
    </div>
  );
}

/** Retry or cancel one queued search. */
export function RequestActions({ id, status }: { id: string; status: string }) {
  const [pending, start] = useTransition();
  const router = useRouter();
  const run = (a: "retry" | "cancel") => start(async () => { await changeScanRequest(id, a); router.refresh(); });
  const canRetry = status === "failed";
  const canCancel = status === "pending" || status === "claimed";
  if (!canRetry && !canCancel) return null;
  return (
    <span className="inline-actions">
      {canRetry && <button className="btn btn-sm" disabled={pending} onClick={() => run("retry")}>Retry</button>}
      {canCancel && <button className="btn btn-sm btn-ghost" disabled={pending} onClick={() => run("cancel")}>Cancel</button>}
    </span>
  );
}
