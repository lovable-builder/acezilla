"use client";
import { useEffect, useMemo, useRef, useState } from "react";
import { targets } from "@acezilla/models";
import { money, x } from "@/lib/format";
import { savePlan } from "@/app/(app)/strategy/actions";

export interface MoneyPlan {
  margin: number | null; cushion: number; aov: number | null; budget: number;
  /** Carried through untouched so saving the money numbers never wipes the older plan fields. */
  goal: string; stage: string; nodes: string[]; shares: Record<string, number>;
}
interface Suggested { margin: number | null; aov: number; budget: number; orders: number }

const pct = (n: number) => `${Math.round(n * 100)}%`;

/** The four numbers every break-even decision uses. Saves a moment after the last change. */
export function MoneyForm({ currency, initial, suggested }: { currency: string; initial: MoneyPlan; suggested: Suggested }) {
  const [margin, setMargin] = useState<number | null>(initial.margin);
  const [cushion, setCushion] = useState(initial.cushion);
  const [aov, setAov] = useState(initial.aov ? String(initial.aov) : "");
  const [budget, setBudget] = useState(initial.budget ? String(initial.budget) : "");
  const [note, setNote] = useState<{ kind: "ok" | "err"; text: string } | null>(null);
  const first = useRef(true);

  const aovN = Number(aov) || 0, budgetN = Number(budget) || 0;
  const T = useMemo(() => targets(margin ?? 0, cushion, aovN), [margin, cushion, aovN]);
  const fmt = (n: number) => money(n, currency);

  useEffect(() => {
    if (first.current) { first.current = false; return; }
    const t = setTimeout(async () => {
      setNote(null);
      const r = await savePlan({ goal: initial.goal, stage: initial.stage, margin, cushion, aov: aovN > 0 ? aovN : null, budget: budgetN, nodes: initial.nodes, shares: initial.shares });
      setNote(r.ok ? { kind: "ok", text: "Saved" } : { kind: "err", text: r.error });
    }, 700);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [margin, cushion, aov, budget]);

  return (
    <div className="money-grid">
      <div className="panel">
        <h3>Your numbers</h3>
        <div className="mf">
          <div className="mf-top"><label htmlFor="m-margin">Profit margin before ads</label><b className="tabnum">{margin === null ? "Not set" : pct(margin)}</b></div>
          <input id="m-margin" type="range" min={5} max={90} step={1} value={Math.round((margin ?? 0.35) * 100)} onChange={(e) => setMargin(Number(e.target.value) / 100)} />
          <small>What is left of each sale after goods and fees, before you pay for ads.
            {suggested.margin !== null && <> Your own figures say <b className="tabnum">{pct(suggested.margin)}</b>. <button type="button" className="link-btn" onClick={() => setMargin(Math.max(0.05, Math.min(0.9, suggested.margin!)))}>Use it</button></>}
          </small>
        </div>
        <div className="mf">
          <div className="mf-top"><label htmlFor="m-cushion">Safety cushion</label><b className="tabnum">{pct(cushion)} above break-even</b></div>
          <input id="m-cushion" type="range" min={0} max={100} step={5} value={Math.round(cushion * 100)} onChange={(e) => setCushion(Number(e.target.value) / 100)} />
          <small>The extra return you want before calling a campaign good, so a small dip does not wipe out the profit.</small>
        </div>
        <div className="mf-row">
          <div className="mf">
            <label htmlFor="m-aov">Average order ({currency})</label>
            <input id="m-aov" className="field tabnum" inputMode="decimal" value={aov} onChange={(e) => setAov(e.target.value.replace(/[^0-9.]/g, ""))} placeholder={suggested.aov ? String(suggested.aov) : "0"} />
            {suggested.aov > 0 && Number(aov) !== suggested.aov && <small>Last 90 days: <button type="button" className="link-btn tabnum" onClick={() => setAov(String(suggested.aov))}>{fmt(suggested.aov)}</button></small>}
          </div>
          <div className="mf">
            <label htmlFor="m-budget">Monthly ad budget ({currency})</label>
            <input id="m-budget" className="field tabnum" inputMode="decimal" value={budget} onChange={(e) => setBudget(e.target.value.replace(/[^0-9.]/g, ""))} placeholder={suggested.budget ? String(suggested.budget) : "0"} />
            {suggested.budget > 0 && Number(budget) !== suggested.budget && <small>Spent over the last 28 days: <button type="button" className="link-btn tabnum" onClick={() => setBudget(String(suggested.budget))}>{fmt(suggested.budget)}</button></small>}
          </div>
        </div>
        <div className="save-note" role="status" aria-live="polite" data-kind={note?.kind}>{note ? note.text : "Changes save by themselves."}</div>
      </div>

      <div className="panel result">
        <h3>What it means</h3>
        {margin === null ? (
          <div className="empty"><b>Set your margin first</b>Everything on this page follows from it.</div>
        ) : (
          <>
            <div className="big">
              <span>Break-even ROAS</span>
              <b className="tabnum">{x(T.breakEvenRoas)}</b>
              <small>Below this, each ad pound loses money.</small>
            </div>
            <div className="mini-row">
              <div><span>Target ROAS</span><b className="tabnum">{x(T.targetRoas)}</b></div>
              <div><span>Most to pay per order</span><b className="tabnum">{T.maxCpa === null ? "—" : fmt(T.maxCpa)}</b></div>
              <div><span>Target cost per order</span><b className="tabnum">{T.targetCpa === null ? "—" : fmt(T.targetCpa)}</b></div>
            </div>
            {budgetN > 0 && T.targetRoas !== null && (
              <p className="note">At <b className="tabnum">{fmt(budgetN)}</b> a month and the target return, ads should bring about <b className="tabnum">{fmt(budgetN * T.targetRoas)}</b> in sales.</p>
            )}
          </>
        )}
        <p className="note muted">Decisions and the trend drafts use this break-even to avoid adding spend where ads lose money. Nothing here changes an ad platform.</p>
      </div>
    </div>
  );
}
