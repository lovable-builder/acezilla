"use client";
import Link from "next/link";
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { deleteChecks, setTracked } from "@/app/(app)/trends/explore/actions";

export interface RailItem { id: string; keyword: string; score: number | null; tracked: boolean; ago: string }

const tone = (s: number | null) => (s === null ? "" : s >= 65 ? "good" : s >= 45 ? "mid" : "low");

/** Your keywords: tracked ones first, then recent checks. "Manage" lets you select and delete many at once. */
export function KeywordRail({ items, selected }: { items: RailItem[]; selected: string | null }) {
  const router = useRouter();
  const [manage, setManage] = useState(false);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [scans, setScans] = useState(true);
  const [confirm, setConfirm] = useState<null | "picked" | "untracked">(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [busy, start] = useTransition();
  const tracked = items.filter((i) => i.tracked);
  const recent = items.filter((i) => !i.tracked);
  const untrackedCount = recent.length;

  const run = (what: "picked" | "untracked") => start(async () => {
    const r = await deleteChecks(what === "picked" ? { ids: [...picked] } : { untracked: true }, scans);
    setMsg(r.ok ? r.message ?? null : r.message);
    setPicked(new Set()); setConfirm(null); setManage(false);
    router.push("/trends/explore"); router.refresh();
  });

  const chip = (i: RailItem) => (
    <li key={i.id} className={`kr-item${selected === i.id ? " on" : ""}${manage && picked.has(i.id) ? " picked" : ""}`}>
      {manage ? (
        <label className="kr-link">
          <input type="checkbox" checked={picked.has(i.id)} onChange={(e) => setPicked((p) => { const n = new Set(p); if (e.target.checked) n.add(i.id); else n.delete(i.id); return n; })} />
          <span className="kr-kw">{i.keyword}</span>
        </label>
      ) : (
        <Link href={`/trends/explore?k=${i.id}`} className="kr-link" scroll={false}>
          <span className="kr-kw">{i.keyword}</span>
          <small className="muted">{i.ago}</small>
        </Link>
      )}
      {i.score !== null && <b className={`kr-score tabnum kr-${tone(i.score)}`}>{i.score}</b>}
    </li>
  );

  if (!items.length) return null;
  return (
    <section className="card kr">
      <div className="kr-head">
        <h3>Your keywords</h3>
        <div className="inline-actions">
          {manage ? (
            <>
              <label className="az-check"><input type="checkbox" checked={scans} onChange={(e) => setScans(e.target.checked)} />also wipe their data (products, prices, ads), so they can be scanned fresh</label>
              {confirm ? (
                <>
                  <span className="kr-warn">{confirm === "picked" ? `Delete ${picked.size} keyword${picked.size === 1 ? "" : "s"}` : `Delete all ${untrackedCount} not tracked`}{scans ? " and their scans" : ""}? This can&apos;t be undone.</span>
                  <button className="btn btn-sm az-danger-solid" disabled={busy} onClick={() => run(confirm)}>{busy ? "Deleting…" : "Yes, delete"}</button>
                  <button className="btn btn-sm btn-ghost" disabled={busy} onClick={() => setConfirm(null)}>Cancel</button>
                </>
              ) : (
                <>
                  <button className="btn btn-sm btn-ghost az-danger" disabled={!picked.size} onClick={() => setConfirm("picked")}>Delete selected{picked.size ? ` (${picked.size})` : ""}</button>
                  {untrackedCount > 0 && <button className="btn btn-sm btn-ghost az-danger" onClick={() => setConfirm("untracked")}>Delete all not tracked</button>}
                  <button className="btn btn-sm btn-ghost" onClick={() => { setManage(false); setPicked(new Set()); }}>Done</button>
                </>
              )}
            </>
          ) : <button className="btn btn-sm btn-ghost" onClick={() => setManage(true)}>Manage</button>}
        </div>
      </div>
      {tracked.length > 0 && (
        <div className="kr-group">
          <div className="kr-label">★ Tracked · rescanned every Monday</div>
          <ul className="kr-list">{tracked.map(chip)}</ul>
        </div>
      )}
      {recent.length > 0 && (
        <div className="kr-group">
          <div className="kr-label">Recent searches</div>
          <ul className="kr-list">{recent.map(chip)}</ul>
        </div>
      )}
      {msg && <p className="muted" role="status">{msg}</p>}
    </section>
  );
}

export function TrackButton({ id, tracked }: { id: string; tracked: boolean }) {
  const router = useRouter();
  const [busy, start] = useTransition();
  const [msg, setMsg] = useState<string | null>(null);
  return (
    <span className="inline-actions">
      <button className={`btn btn-sm ${tracked ? "btn-ghost kr-tracked" : ""}`} disabled={busy} aria-pressed={tracked}
        onClick={() => start(async () => { const r = await setTracked(id, !tracked); setMsg(r.ok ? null : r.message); router.refresh(); })}>
        {tracked ? "★ Tracked" : "☆ Track this keyword"}
      </button>
      {msg && <span className="muted" role="status">{msg}</span>}
    </span>
  );
}
