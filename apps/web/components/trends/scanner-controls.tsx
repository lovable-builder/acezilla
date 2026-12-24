"use client";
import { useState, useTransition } from "react";
import { Button } from "@/components/ui/button";
import { makeScannerToken, requestScan, revokeScannerTokens, type ScanItem } from "@/app/(app)/connections/scanner/actions";

export interface PickerCategory { id: string; name: string; keywords: string[] }

export function ScannerControls({ hasToken, canWrite, categories }: { hasToken: boolean; canWrite: boolean; categories: PickerCategory[] }) {
  const [token, setToken] = useState<string | null>(null);
  const [note, setNote] = useState<{ kind: "ok" | "err"; text: string } | null>(null);
  const [pending, start] = useTransition();
  // Everything starts unticked: the person chooses what to look up.
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [amazon, setAmazon] = useState(false);
  const [custom, setCustom] = useState("");
  const [customCat, setCustomCat] = useState(categories[0]?.id ?? "");
  const [extra, setExtra] = useState<{ keyword: string; categoryId: string }[]>([]);
  const key = (cat: string, kw: string) => `${cat}\u0000${kw}`;
  const toggle = (k: string) => setPicked((p) => { const n = new Set(p); n.has(k) ? n.delete(k) : n.add(k); return n; });
  const items = (): ScanItem[] => {
    const base = [...picked].map((k) => { const [categoryId, keyword] = k.split("\u0000"); return { categoryId: categoryId!, keyword: keyword! }; });
    return base.flatMap((b) => [{ ...b, marketplace: "allegro" as const }, ...(amazon ? [{ ...b, marketplace: "amazon" as const }] : [])]);
  };
  if (!canWrite) return <p className="muted">You have view-only access.</p>;
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
      <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
        <Button size="sm" disabled={pending} onClick={() => start(async () => { const r = await makeScannerToken(); if (r.ok) { setToken(r.token); setNote(null); } else setNote({ kind: "err", text: r.error }); })}>{hasToken ? "Make a new token" : "Make a token"}</Button>
        {hasToken && <Button size="sm" variant="outline" disabled={pending} onClick={() => start(async () => { await revokeScannerTokens(); setToken(null); setNote({ kind: "ok", text: "All tokens stopped working." }); })}>Stop all tokens</Button>}
      </div>
      <div className="panel">
        <h3>Choose what to scan</h3>
        {categories.map((c) => {
          const kws = [...c.keywords, ...extra.filter((e) => e.categoryId === c.id).map((e) => e.keyword)];
          return (
            <div key={c.id}>
              <b style={{ fontSize: 14 }}>{c.name}</b>
              <div className="chips" style={{ marginTop: 6 }}>
                {kws.map((k) => (
                  <label key={k} className="tag" style={{ cursor: "pointer", background: picked.has(key(c.id, k)) ? "var(--accent-soft)" : undefined, color: picked.has(key(c.id, k)) ? "var(--accent-ink)" : undefined }}>
                    <input type="checkbox" checked={picked.has(key(c.id, k))} onChange={() => toggle(key(c.id, k))} style={{ marginRight: 6, accentColor: "var(--accent)" }} />{k}
                  </label>
                ))}
              </div>
            </div>
          );
        })}
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
          <input className="field" style={{ maxWidth: 240 }} placeholder="Another search phrase" value={custom} maxLength={80} onChange={(e) => setCustom(e.target.value)} aria-label="Another search phrase" />
          <select className="field" style={{ width: "auto" }} value={customCat} onChange={(e) => setCustomCat(e.target.value)} aria-label="Niche for this phrase">{categories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select>
          <Button size="sm" variant="outline" onClick={() => { const k = custom.trim(); if (k.length < 2) return; setExtra((e) => [...e, { keyword: k, categoryId: customCat }]); setPicked((p) => new Set(p).add(key(customCat, k))); setCustom(""); }}>Add</Button>
        </div>
        <label style={{ display: "flex", gap: 8, alignItems: "center", fontSize: 14 }}><input type="checkbox" checked={amazon} onChange={(e) => setAmazon(e.target.checked)} style={{ accentColor: "var(--accent)" }} />Also search Amazon.pl for the same phrases</label>
        <div>
          <Button size="sm" disabled={pending || picked.size === 0} onClick={() => start(async () => { const r = await requestScan(items()); setNote(r.ok ? { kind: "ok", text: `${r.queued} searches queued. They run while Chrome is open.` } : { kind: "err", text: r.error }); if (r.ok) setPicked(new Set()); })}>
            {picked.size === 0 ? "Scan selected" : `Scan ${items().length} search${items().length === 1 ? "" : "es"}`}
          </Button>
        </div>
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
