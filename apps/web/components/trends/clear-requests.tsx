"use client";
import { useState, useTransition } from "react";
import { Button } from "@/components/ui/button";
import { clearScanRequests } from "@/app/(app)/connections/scanner/actions";

/** Buttons that empty the request list. Stored scan results are never touched. */
export function ClearRequests({ waiting, finished }: { waiting: number; finished: number }) {
  const [pending, start] = useTransition();
  const [note, setNote] = useState<string | null>(null);
  const run = (which: "waiting" | "finished" | "all") => start(async () => { const r = await clearScanRequests(which); setNote(r.ok ? `${r.removed} request${r.removed === 1 ? "" : "s"} cleared.` : r.error); });
  if (waiting + finished === 0) return null;
  return (
    <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
      {waiting > 0 && <Button size="sm" variant="outline" disabled={pending} onClick={() => run("waiting")}>Cancel waiting ({waiting})</Button>}
      {finished > 0 && <Button size="sm" variant="outline" disabled={pending} onClick={() => run("finished")}>Clear finished ({finished})</Button>}
      {waiting > 0 && finished > 0 && <Button size="sm" variant="ghost" disabled={pending} onClick={() => run("all")}>Clear all</Button>}
      {note && <small className="muted" role="status">{note}</small>}
    </div>
  );
}
