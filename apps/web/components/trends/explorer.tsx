"use client";
import { useEffect, useState, useTransition } from "react";
import { wakeScanner } from "./scan-progress";
import { useRouter } from "next/navigation";
import { addBrand, checkCompetitorAds, checkKeyword, toPolishKeyword, checkWebsite, deleteCheck, deleteScans, removeBrand, scanBrands, scanNicheMissing, trackInNiche, writeVerdict } from "@/app/(app)/trends/explore/actions";
import { looksLikeWebsite } from "@/lib/domain";

const MARKETS = [
  { id: "allegro", label: "Allegro" },
  { id: "aliexpress", label: "AliExpress (ships from PL)" },
  { id: "amazon", label: "Amazon.pl" },
  { id: "ceneo", label: "Ceneo (prices, shops, reviews)" },
  { id: "meta_ads", label: "Meta ads" },
  { id: "tiktok_ads", label: "TikTok ads (by advertiser name; Meta advertisers are checked on TikTok anyway)" },
  { id: "google_search", label: "Google search ads" },
  { id: "forums", label: "Forums (Elektroda, Wykop, Reddit)" },
];
const LIBRARIES = [
  { id: "google_ads", label: "Google Ads Transparency" },
  { id: "meta_ads", label: "Meta Ad Library" },
  { id: "tiktok_ads", label: "TikTok Ad Library" },
];

/**
 * The one search box of Market research. A product keyword checks demand and scans the marketplaces and ad libraries; a
 * website (lampy.pl) looks that competitor up on the Google, Meta and TikTok ad libraries. It tells which one you typed.
 */
export function KeywordSearch({ initial = "" }: { initial?: string }) {
  const [q, setQ] = useState(initial);
  const [markets, setMarkets] = useState<string[]>(["allegro", "aliexpress", "ceneo", "meta_ads", "google_search", "forums"]);
  const [libs, setLibs] = useState<string[]>(LIBRARIES.map((l) => l.id));
  // Remember which sites you like to scan.
  useEffect(() => { try { const v = JSON.parse(localStorage.getItem("az-scan-markets") ?? "null"); if (Array.isArray(v)) setMarkets(v.filter((x) => MARKETS.some((m) => m.id === x))); } catch { /* ignore */ } }, []);
  const toggle = (id: string, on: boolean) => setMarkets((s) => { const next = on ? [...new Set([...s, id])] : s.filter((x) => x !== id); try { localStorage.setItem("az-scan-markets", JSON.stringify(next)); } catch { /* ignore */ } return next; });
  const toggleLib = (id: string, on: boolean) => setLibs((s) => (on ? [...new Set([...s, id])] : s.filter((x) => x !== id)));
  const [msg, setMsg] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const router = useRouter();
  const site = looksLikeWebsite(q);
  // An English keyword is checked as the Polish phrase shoppers type; the other Polish phrases are one click away.
  const [pl, setPl] = useState<{ from: string; to: string; alts: string[] } | null>(null);
  const [step, setStep] = useState<string | null>(null);
  const runCheck = async (keyword: string) => {
    setStep(null);
    const r = await checkKeyword(keyword, markets);
    if (!r.ok) { setMsg(r.message); return; }
    if (markets.length) wakeScanner();
    router.push(`/trends/explore?k=${r.id}`);
    router.refresh();
  };
  const checkAlt = (alt: string) => { setQ(alt); setMsg(null); start(() => runCheck(alt)); };
  const go = (e: React.FormEvent) => {
    e.preventDefault();
    setMsg(null);
    start(async () => {
      if (site) {
        const r = await checkWebsite(q, libs);
        if (!r.ok) { setMsg(r.message); return; }
        wakeScanner();
        router.push(`/trends/explore?tab=competitors&w=${encodeURIComponent(r.id ?? "")}`);
        router.refresh();
        return;
      }
      setStep("Finding the Polish search words…");
      const t = await toPolishKeyword(q);
      if (!t.ok) { setStep(null); setMsg(t.message); return; }
      if (t.translated) { setPl({ from: q.trim(), to: t.polish, alts: t.alternatives }); setQ(t.polish); }
      else setPl(null);
      await runCheck(t.polish);
    });
  };
  return (
    <form onSubmit={go} className="az-search">
      <div className="az-search-row">
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true"><path d="M11 19a8 8 0 1 0 0-16 8 8 0 0 0 0 16zM21 21l-4.3-4.3" /></svg>
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="A product keyword in Polish or English (ceiling fan) or a competitor website (lampy.pl)" aria-label="Keyword or website" maxLength={80} autoFocus />
        <span className={`mr-kind${q.trim().length >= 2 ? " on" : ""}`} aria-live="polite">{q.trim().length < 2 ? "" : site ? "Website" : "Keyword"}</span>
        <button className="btn" disabled={pending || q.trim().length < 2 || (site ? !libs.length : false)}>{pending ? (site ? "Queuing…" : step ? "Translating…" : "Reading 5 years of Google…") : site ? "Find their ads" : "Check potential"}</button>
      </div>
      <div className="az-search-opts">
        <span className="muted">{site ? "Look up on:" : "Also scan:"}</span>
        {site
          ? LIBRARIES.map((m) => <label key={m.id} className="az-check"><input type="checkbox" checked={libs.includes(m.id)} onChange={(e) => toggleLib(m.id, e.target.checked)} />{m.label}</label>)
          : MARKETS.map((m) => <label key={m.id} className="az-check"><input type="checkbox" checked={markets.includes(m.id)} onChange={(e) => toggle(m.id, e.target.checked)} />{m.label}</label>)}
      </div>
      {pl && (
        <div className="az-pl" role="status">
          <span>You typed <b>“{pl.from}”</b>. Poland searches <b>“{pl.to}”</b>, so that is what was checked.</span>
          {pl.alts.length > 0 && (
            <span className="az-pl-alts"><span className="muted">Other Polish searches:</span>
              {pl.alts.map((a) => <button key={a} type="button" className="btn btn-sm btn-ghost" disabled={pending} onClick={() => checkAlt(a)}>{a}</button>)}
            </span>
          )}
        </div>
      )}
      {msg && <p className="flash flash-err" role="alert">{msg}</p>}
    </form>
  );
}

/** "Scan what's missing" for one niche. */
export function ScanNicheButton({ id, missing }: { id: string; missing: number }) {
  const [pending, start] = useTransition();
  const [msg, setMsg] = useState<string | null>(null);
  const router = useRouter();
  return (
    <span className="inline-actions">
      <button className="btn btn-sm" disabled={pending || missing === 0} onClick={() => start(async () => { const r = await scanNicheMissing(id); setMsg(r.ok ? r.message ?? null : r.message); wakeScanner(); router.refresh(); })}>
        {pending ? "Queuing…" : missing === 0 ? "All fresh" : `Scan what's missing (${missing})`}
      </button>
      {msg && <span className="muted" role="status">{msg}</span>}
    </span>
  );
}

export function VerdictButton({ id, label }: { id: string; label: string }) {
  const [pending, start] = useTransition();
  const [msg, setMsg] = useState<string | null>(null);
  const router = useRouter();
  return (
    <span className="inline-actions">
      <button className="btn btn-sm" disabled={pending} onClick={() => start(async () => { const r = await writeVerdict(id); setMsg(r.ok ? null : r.message); router.refresh(); })}>{pending ? "Thinking…" : label}</button>
      {msg && <span className="muted" role="status">{msg}</span>}
    </span>
  );
}

export function TrackInNiche({ keyword, niches }: { keyword: string; niches: { id: string; name: string }[] }) {
  const [cat, setCat] = useState(niches[0]?.id ?? "");
  const [msg, setMsg] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const router = useRouter();
  if (!niches.length) return null;
  return (
    <span className="inline-actions">
      <select className="field" value={cat} onChange={(e) => setCat(e.target.value)} style={{ padding: "6px 10px", fontSize: 13 }}>{niches.map((n) => <option key={n.id} value={n.id}>{n.name}</option>)}</select>
      <button className="btn btn-sm btn-ghost" disabled={pending} onClick={() => start(async () => { const r = await trackInNiche(keyword, cat); setMsg(r.ok ? r.message ?? "Added" : r.message); router.refresh(); })}>Track in this niche</button>
      {msg && <span className="muted" role="status">{msg}</span>}
    </span>
  );
}

export function DeleteCheckButton({ id, keyword, compact }: { id: string; keyword: string; compact?: boolean }) {
  const [pending, start] = useTransition();
  const router = useRouter();
  const run = () => {
    if (!window.confirm(`Delete “${keyword}” and wipe everything found for it: products, prices and ads on every site, plus scans still waiting or running.\n\nYou can check the keyword again afterwards and it starts fresh. This cannot be undone.`)) return;
    start(async () => { await deleteCheck(id, true); router.push("/trends/explore"); router.refresh(); });
  };
  return <button type="button" className={compact ? "az-x" : "btn btn-sm btn-ghost az-danger"} disabled={pending} onClick={run} aria-label={`Delete ${keyword}`} title="Delete and wipe its data">{compact ? "×" : pending ? "Wiping…" : "Delete and wipe data"}</button>;
}

/** Deletes one past scanner search (a keyword on one market). */
export function DeleteScanButton({ keyword, marketplace, label }: { keyword: string; marketplace: string; label: string }) {
  const [pending, start] = useTransition();
  const router = useRouter();
  return (
    <button type="button" className="az-x" disabled={pending} aria-label={`Delete ${label} search for ${keyword}`} title="Delete this search and its results"
      onClick={() => { if (window.confirm(`Delete every ${label} result for “${keyword}”? This cannot be undone.`)) start(async () => { await deleteScans({ keyword, marketplace }); router.refresh(); }); }}>×</button>
  );
}

export function DeleteOlderButton() {
  const [days, setDays] = useState("30");
  const [msg, setMsg] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const router = useRouter();
  return (
    <span className="inline-actions">
      <select className="field" value={days} onChange={(e) => setDays(e.target.value)} style={{ padding: "6px 10px", fontSize: 13 }}>
        <option value="7">older than 7 days</option><option value="30">older than 30 days</option><option value="90">older than 90 days</option>
      </select>
      <button type="button" className="btn btn-sm btn-ghost az-danger" disabled={pending}
        onClick={() => { if (window.confirm(`Delete all scanner results older than ${days} days? This cannot be undone.`)) start(async () => { const r = await deleteScans({ olderThanDays: Number(days) }); setMsg(r.ok ? "Deleted." : r.message); router.refresh(); }); }}>
        {pending ? "Deleting…" : "Delete old searches"}
      </button>
      {msg && <span className="muted" role="status">{msg}</span>}
    </span>
  );
}

/** Add a brand to watch, and check all brands now. */
export function BrandForm({ count }: { count: number }) {
  const [v, setV] = useState("");
  const [msg, setMsg] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const router = useRouter();
  return (
    <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
      <form onSubmit={(e) => { e.preventDefault(); start(async () => { const r = await addBrand(v); setMsg(r.ok ? r.message ?? null : r.message); if (r.ok) { setV(""); wakeScanner(); router.refresh(); } }); }} style={{ display: "flex", gap: 8 }}>
        <input className="field" style={{ maxWidth: 220 }} value={v} onChange={(e) => setV(e.target.value)} placeholder="Your brand, e.g. 2ACE" aria-label="Brand to watch" maxLength={40} />
        <button className="btn btn-sm" disabled={pending || v.trim().length < 2}>Watch</button>
      </form>
      {count > 0 && <button className="btn btn-sm btn-ghost" disabled={pending} onClick={() => start(async () => { const r = await scanBrands(); setMsg(r.ok ? r.message ?? null : r.message); wakeScanner(); router.refresh(); })}>Check all now</button>}
      {msg && <span className="muted" role="status">{msg}</span>}
    </div>
  );
}

export function RemoveBrand({ brand }: { brand: string }) {
  const [pending, start] = useTransition();
  const router = useRouter();
  return <button type="button" className="az-x" aria-label={`Stop watching ${brand}`} disabled={pending} onClick={() => start(async () => { await removeBrand(brand); router.refresh(); })}>×</button>;
}

/** Queues the follow-up competitor check for a keyword (it opens scanner tabs, so it only runs when pressed). */
export function CheckAdsButton({ keyword, kind, label }: { keyword: string; kind: "google" | "tiktok"; label: string }) {
  const [pending, start] = useTransition();
  const [note, setNote] = useState<string | null>(null);
  const router = useRouter();
  return (
    <span className="inline-actions">
      <button type="button" className="btn btn-sm btn-ghost" disabled={pending} onClick={() => start(async () => { const r = await checkCompetitorAds(keyword, kind); setNote(r.message ?? null); if (r.ok) { wakeScanner(); router.refresh(); } })}>{pending ? "Queuing…" : label}</button>
      {note && <small className="muted" role="status">{note}</small>}
    </span>
  );
}
