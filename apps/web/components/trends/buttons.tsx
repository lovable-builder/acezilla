"use client";
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { approveDraft, markApplied, rejectDraft } from "@/app/(app)/decisions/actions";
import { generateMarketBrief, refreshTrends } from "@/app/(app)/trends/actions";

export function RefreshButton({ label = "Refresh now" }: { label?: string }) {
  const [pending, start] = useTransition();
  const [msg, setMsg] = useState<string | null>(null);
  const router = useRouter();
  return (
    <span className="inline-actions">
      <button className="btn btn-sm" disabled={pending} onClick={() => start(async () => { const r = await refreshTrends(); setMsg(r.message); router.refresh(); })}>{pending ? "Working…" : label}</button>
      {msg && <span className="muted" role="status">{msg}</span>}
    </span>
  );
}

export function DraftButtons({ id, status }: { id: string; status: "draft" | "approved" | "applied" | "rejected" }) {
  const [pending, start] = useTransition();
  const [err, setErr] = useState<string | null>(null);
  const [rejecting, setRejecting] = useState(false);
  const [reason, setReason] = useState("");
  const router = useRouter();
  const run = (fn: () => Promise<{ ok: boolean; message?: string }>) => start(async () => { const r = await fn(); if (!r.ok) setErr(r.message ?? "Failed"); else { setErr(null); router.refresh(); } });
  if (status === "applied" || status === "rejected") return null;
  return (
    <div className="draft-actions">
      {status === "draft" && !rejecting && (
        <>
          <button className="btn btn-sm" disabled={pending} onClick={() => run(() => approveDraft(id))}>Approve</button>
          <button className="btn btn-sm btn-ghost" disabled={pending} onClick={() => setRejecting(true)}>Reject…</button>
          <span className="muted">Approving does not change your ad account.</span>
        </>
      )}
      {status === "draft" && rejecting && (
        <>
          <input className="field" placeholder="Why? (optional)" value={reason} onChange={(e) => setReason(e.target.value)} aria-label="Reason for rejecting" />
          <button className="btn btn-sm" disabled={pending} onClick={() => run(() => rejectDraft(id, reason))}>Reject draft</button>
          <button className="btn btn-sm btn-ghost" onClick={() => setRejecting(false)}>Cancel</button>
        </>
      )}
      {status === "approved" && (
        <>
          <button className="btn btn-sm" disabled={pending} onClick={() => run(() => markApplied(id))}>I changed it in the platform</button>
          <span className="muted">Tick this once you have made the change yourself.</span>
        </>
      )}
      {err && <span className="neg" role="alert">{err}</span>}
    </div>
  );
}

export function BriefButton({ categoryId, label }: { categoryId: string; label: string }) {
  const [pending, start] = useTransition();
  const [msg, setMsg] = useState<string | null>(null);
  const router = useRouter();
  return (
    <span className="inline-actions">
      <button className="btn btn-sm" disabled={pending} onClick={() => start(async () => { const r = await generateMarketBrief(categoryId); setMsg(r.ok ? null : r.message); router.refresh(); })}>{pending ? "Reading the market…" : label}</button>
      {msg && <span className="muted" role="status">{msg}</span>}
    </span>
  );
}
