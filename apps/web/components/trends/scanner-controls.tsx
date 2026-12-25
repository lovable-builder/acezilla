"use client";
import { useState, useTransition } from "react";
import { Button } from "@/components/ui/button";
import { makeScannerToken, requestScan, requestWebsiteScan, revokeScannerTokens, type AdLibrary, type ScanItem } from "@/app/(app)/connections/scanner/actions";

export interface PickerCategory { id: string; name: string; keywords: string[] }

export function ScannerControls({ hasToken, canWrite, categories, recent = [] }: { hasToken: boolean; canWrite: boolean; categories: PickerCategory[]; recent?: string[] }) {
  const [token, setToken] = useState<string | null>(null);
  const [note, setNote] = useState<{ kind: "ok" | "err"; text: string } | null>(null);
  const [pending, start] = useTransition();
  // Everything starts unticked: the person chooses what to look up.
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [markets, setMarkets] = useState<Set<ScanItem["marketplace"]>>(new Set(["allegro"]));
  const toggleMarket = (m: ScanItem["marketplace"]) => setMarkets((p) => { const n = new Set(p); n.has(m) ? n.delete(m) : n.add(m); return n; });
  const [custom, setCustom] = useState("");
  const [customCat, setCustomCat] = useState(categories[0]?.id ?? "");
  const [extra, setExtra] = useState<{ keyword: string; categoryId: string }[]>([]);
  // Which market each phrase was already read on in the last 7 days, so it is not scanned twice by accident.
  const recentSet = new Set(recent);
  const doneOn = (kw: string) => ([["allegro", "Allegro"], ["amazon", "Amazon"], ["aliexpress", "Ali"], ["meta_ads", "Meta"], ["tiktok_ads", "TikTok"], ["google_search", "Google"]] as const).filter(([m]) => recentSet.has(`${m}|${kw.toLowerCase()}`)).map(([, l]) => l);
  const [domains, setDomains] = useState("");
  const [domainCat, setDomainCat] = useState("");
  const [libs, setLibs] = useState<Set<AdLibrary>>(new Set(["google_ads", "meta_ads", "tiktok_ads"]));
  const toggleLib = (l: AdLibrary) => setLibs((p) => { const n = new Set(p); n.has(l) ? n.delete(l) : n.add(l); return n; });
  const queue = (list: ScanItem[], after?: () => void) => start(async () => { const r = await requestScan(list); setNote(r.ok ? { kind: "ok", text: `${r.queued} searches queued. They run while Chrome is open.` } : { kind: "err", text: r.error }); if (r.ok && after) after(); });
  const key = (cat: string, kw: string) => `${cat}\u0000${kw}`;
  const toggle = (k: string) => setPicked((p) => { const n = new Set(p); n.has(k) ? n.delete(k) : n.add(k); return n; });
  const items = (): ScanItem[] => {
    const base = [...picked].map((k) => { const [categoryId, keyword] = k.split("\u0000"); return { categoryId: categoryId!, keyword: keyword! }; });
    return base.flatMap((b) => [...markets].map((marketplace) => ({ ...b, marketplace })));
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
                    <input type="checkbox" checked={picked.has(key(c.id, k))} onChange={() => toggle(key(c.id, k))} style={{ marginRight: 6, accentColor: "var(--accent)" }} />{k}{doneOn(k).length ? <span className="muted" style={{ marginLeft: 6, fontSize: 12 }}>✓ {doneOn(k).join(", ")}</span> : null}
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
        <div style={{ display: "flex", gap: 16, flexWrap: "wrap", alignItems: "center", fontSize: 14 }}>
          <span className="muted">Search on:</span>
          {([["allegro", "Allegro"], ["amazon", "Amazon.pl"], ["aliexpress", "AliExpress (ships from Poland)"], ["meta_ads", "Meta ads running in Poland"], ["tiktok_ads", "TikTok ads in Poland"], ["google_search", "Google search ads (who bids on it)"]] as const).map(([m, label]) => (
            <label key={m} style={{ display: "flex", gap: 6, alignItems: "center" }}><input type="checkbox" checked={markets.has(m)} onChange={() => toggleMarket(m)} style={{ accentColor: "var(--accent)" }} />{label}</label>
          ))}
        </div>
        <div>
          <Button size="sm" disabled={pending || picked.size === 0 || markets.size === 0} onClick={() => start(async () => { const r = await requestScan(items()); setNote(r.ok ? { kind: "ok", text: `${r.queued} searches queued. They run while Chrome is open.` } : { kind: "err", text: r.error }); if (r.ok) setPicked(new Set()); })}>
            {picked.size === 0 ? "Scan selected" : `Scan ${items().length} search${items().length === 1 ? "" : "es"}`}
          </Button>
        </div>
      </div>
      <div className="panel">
        <h3>Look up a competitor&apos;s ads by website</h3>
        <p className="muted" style={{ fontSize: 14 }}>Type competitor websites, one per line or separated by commas. No keyword needed: the scanner looks the competitor up on every ad library you tick, for Poland.</p>
        <textarea className="field" rows={3} placeholder={"lampy.pl\nrofhaus.com"} value={domains} onChange={(e) => setDomains(e.target.value)} aria-label="Competitor websites" />
        <div style={{ display: "flex", gap: 16, flexWrap: "wrap", alignItems: "center", fontSize: 14 }}>
          <span className="muted">Search on:</span>
          {([["google_ads", "Google (Ads Transparency, by website)"], ["meta_ads", "Meta (ads that mention the website)"], ["tiktok_ads", "TikTok (advertiser name)"]] as const).map(([l, label]) => (
            <label key={l} style={{ display: "flex", gap: 6, alignItems: "center" }}><input type="checkbox" checked={libs.has(l)} onChange={() => toggleLib(l)} style={{ accentColor: "var(--accent)" }} />{label}</label>
          ))}
        </div>
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
          <select className="field" style={{ width: "auto" }} value={domainCat} onChange={(e) => setDomainCat(e.target.value)} aria-label="Niche for these competitors (optional)"><option value="">No niche (general)</option>{categories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select>
          <Button size="sm" variant="outline" disabled={pending || !domains.trim() || libs.size === 0} onClick={() => start(async () => { const r = await requestWebsiteScan(domains.split(/[\s,;]+/).filter(Boolean), [...libs], domainCat); setNote(r.ok ? { kind: "ok", text: `${r.queued} searches queued. They run while Chrome is open; results show under Trends → Competitor ads.` } : { kind: "err", text: r.error }); if (r.ok) setDomains(""); })}>Find their ads</Button>
        </div>
      </div>
      <div className="panel">
        <h3>TikTok trending in Poland</h3>
        <p className="muted" style={{ fontSize: 14 }}>Reads TikTok Creative Center&apos;s trending hashtags for Poland (posts and views, last 30 days). Stay logged in to TikTok Creative Center in Chrome to get the full list. The radar picks the hashtags that match each niche&apos;s keywords.</p>
        <div><Button size="sm" variant="outline" disabled={pending || !categories[0]} onClick={() => queue([{ keyword: "tiktok", categoryId: categories[0]!.id, marketplace: "tiktok" }])}>Read TikTok trends now</Button></div>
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
