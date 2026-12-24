"use client";
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { writeMediaPlan } from "@/app/(app)/plan/actions";

export function WritePlanButton({ scope, monthly, phase, label }: { scope: string; monthly: number; phase: string; label: string }) {
  const [pending, start] = useTransition();
  const [msg, setMsg] = useState<string | null>(null);
  const router = useRouter();
  return (
    <span className="inline-actions">
      <button className="btn" disabled={pending} onClick={() => start(async () => { const r = await writeMediaPlan(scope, monthly, phase); setMsg(r.ok ? null : r.message); router.refresh(); })}>
        {pending ? "Planning campaigns from the evidence…" : label}
      </button>
      {msg && <span className="muted" role="status">{msg}</span>}
    </span>
  );
}
