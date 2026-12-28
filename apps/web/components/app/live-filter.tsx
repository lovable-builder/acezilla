"use client";

import { useEffect, useState } from "react";

const fold = (s: string) => s.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/ł/g, "l");

export interface LiveFilterChoice { attr: string; label: string; values: { value: string; label: string }[] }

/**
 * Filters the server-rendered rows inside `#scope` as you type, without reloading the page.
 * Each row carries `data-search` (the text to match) and, for `choice`, `data-<attr>`.
 */
export function LiveFilter({ scope, placeholder, choices = [] }: { scope: string; placeholder: string; choices?: LiveFilterChoice[] }) {
  const [q, setQ] = useState("");
  const [picks, setPicks] = useState<Record<string, string>>({});
  const [shown, setShown] = useState<[number, number] | null>(null);

  useEffect(() => {
    const root = document.getElementById(scope);
    if (!root) return;
    const words = fold(q).split(/\s+/).filter(Boolean);
    const rows = Array.from(root.querySelectorAll<HTMLElement>("[data-search]"));
    let n = 0;
    for (const r of rows) {
      const text = fold(r.dataset.search ?? "");
      const ok = words.every((w) => text.includes(w)) && choices.every((c) => !picks[c.attr] || r.getAttribute(`data-${c.attr}`) === picks[c.attr]);
      r.hidden = !ok;
      if (ok) n++;
    }
    setShown([n, rows.length]);
  }, [q, picks, scope]);

  return (
    <div className="cp-filter">
      {choices.filter((c) => c.values.length > 1).map((c) => (
        <select key={c.attr} className="field" aria-label={c.label} value={picks[c.attr] ?? ""} onChange={(e) => setPicks((p) => ({ ...p, [c.attr]: e.target.value }))}>
          <option value="">{c.label}</option>
          {c.values.map((v) => <option key={v.value} value={v.value}>{v.label}</option>)}
        </select>
      ))}
      <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder={placeholder} aria-label={placeholder} maxLength={80} />
      {shown && <small className="muted tabnum">{shown[0] === shown[1] ? `${shown[1]} shown` : `${shown[0]} of ${shown[1]}`}</small>}
      {shown && shown[0] === 0 && shown[1] > 0 && <p className="muted">Nothing matches “{q}”.</p>}
    </div>
  );
}
