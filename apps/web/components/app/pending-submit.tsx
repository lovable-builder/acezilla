"use client";

import { useFormStatus } from "react-dom";

/** A submit button that says what is happening while the form's server action runs, so a slow AI call never looks like a dead page. */
export function PendingSubmit({ label, pending, className = "btn", hint = "this takes 10–40 seconds, keep the page open" }: { label: string; pending: string; className?: string; hint?: string }) {
  const { pending: busy } = useFormStatus();
  return (
    <>
      <button className={className} type="submit" disabled={busy} aria-busy={busy}>{busy ? pending : label}</button>
      {busy && hint && <small className="muted" role="status"> · {hint}</small>}
    </>
  );
}
