"use client";
import { useEffect, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { checkSuppliers, findOn1688 } from "@/app/(app)/trends/opportunities/actions";
import { wakeScanner } from "./scan-progress";

/** Starts (or repeats) the 1688 search for one product and wakes the Chrome scanner. */
export function FindOn1688({ itemKey, name, examples, label = "Find on 1688", ghost = false }: { itemKey: string; name: string; examples: string[]; label?: string; ghost?: boolean }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  return (
    <span className="op-1688-btn">
      <button className={`btn btn-sm ${ghost ? "btn-ghost" : ""}`} type="button" disabled={pending} onClick={() => start(async () => {
        const r = await findOn1688(itemKey, name, examples);
        setMsg({ ok: r.ok, text: r.message });
        if (r.ok) { wakeScanner(); router.refresh(); }
      })}>{pending ? "Writing the Chinese search…" : label}</button>
      {msg && !msg.ok && <small className="neg">{msg.text}</small>}
    </span>
  );
}

/** While a 1688 search runs: checks every 15 s whether the scanner's result arrived and was matched, then refreshes. */
export function WaitFor1688() {
  const router = useRouter();
  useEffect(() => {
    wakeScanner();
    const t = setInterval(async () => { try { await checkSuppliers(); } catch { /* try again */ } router.refresh(); }, 15000);
    return () => clearInterval(t);
  }, [router]);
  return null;
}
