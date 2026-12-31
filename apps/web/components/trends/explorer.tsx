"use client";
import { useEffect, useState, useTransition } from "react";
import { wakeScanner } from "./scan-progress";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { addBrand, checkCompetitor, checkKeyword, deleteCompetitor, toPolishKeyword, deleteCheck, deleteScans, readTrendsNow, removeBrand, scanBrands, scanNicheMissing, trackInNiche, writeVerdict } from "@/app/(app)/trends/explore/actions";
import { competitorQuery, looksLikeWebsite } from "@/lib/domain";

const MARKETS = [
  { id: "google_trends", label: "Google Trends (5-year demand)" },
  { id: "allegro", label: "Allegro" },
  { id: "aliexpress", label: "AliExpress (ships from PL)" },
  { id: "amazon", label: "Amazon.pl" },
  { id: "ceneo", label: "Ceneo (prices, shops, reviews)" },
  { id: "meta_ads", label: "Meta ads" },
  { id: "tiktok_ads", label: "TikTok ads" },
  { id: "google_search", label: "Google search ads" },
  { id: "bing_ads", label: "Bing & Copilot ads (free, no Chrome needed)" },
  { id: "forums", label: "Forums (Elektroda, Wykop, Reddit)" },
];
const LIBRARIES = [
  { id: "google_ads", label: "Google Ads Transparency" },
  { id: "meta_ads", label: "Meta Ad Library" },
  { id: "tiktok_ads", label: "TikTok Ad Library" },
  { id: "bing_ads", label: "Microsoft Ad Library (Bing & Copilot)" },
];

/**
 * The Market research search box: product keywords only. Every source (Allegro, AliExpress, Amazon, Ceneo, Meta, TikTok,
 * Google search ads, forums) is searched by the keyword. Competitors are looked up on their own page, Competitor research.
 */
/** The country the search runs in (the sidebar flag): which shops exist there and what its people are called. */
export interface SearchMarket { code: string; name: string; adjective: string; shops: string[]; defaults: string[]; forums: string }
const PL_MARKET: SearchMarket = { code: "PL", name: "Poland", adjective: "Polish", shops: ["allegro", "amazon", "aliexpress", "ceneo"], defaults: ["allegro", "aliexpress", "ceneo"], forums: "Elektroda, Wykop, Reddit" };
const SHOP_IDS = new Set(["allegro", "amazon", "aliexpress", "ceneo"]);

export function KeywordSearch({ initial = "", market = PL_MARKET }: { initial?: string; market?: SearchMarket }) {
  const [q, setQ] = useState(initial);
  const de = market.code === "DE";
  const SOURCES = MARKETS.filter((m) => !SHOP_IDS.has(m.id) || market.shops.includes(m.id)).map((m) =>
    m.id === "amazon" && de ? { ...m, label: "Amazon.de" } : m.id === "aliexpress" ? { ...m, label: `AliExpress (ships from ${market.code})` } : m.id === "forums" ? { ...m, label: `Forums (${market.forums})` } : m);
  const storeKey = market.code === "PL" ? "az-scan-markets" : `az-scan-markets-${market.code}`;
  const [markets, setMarkets] = useState<string[]>(["google_trends", ...market.defaults, "meta_ads", "google_search", "bing_ads", "forums"]);
  // Remember which sites you like to scan. Bing (free, runs on the server) is ticked once for lists saved before it existed.
  useEffect(() => { try {
    const v = JSON.parse(localStorage.getItem(storeKey) ?? "null");
    if (!Array.isArray(v)) return;
    const known = v.filter((x) => SOURCES.some((m) => m.id === x));
    // Google Trends became a box of its own: ticked once for lists saved before, so nothing changes until you untick it.
    if (!localStorage.getItem("az-scan-gt")) { localStorage.setItem("az-scan-gt", "1"); if (!known.includes("google_trends")) { known.unshift("google_trends"); localStorage.setItem(storeKey, JSON.stringify(known)); } }
    if (market.code === "PL" && !localStorage.getItem("az-scan-bing")) { localStorage.setItem("az-scan-bing", "1"); if (!known.includes("bing_ads")) { known.push("bing_ads"); localStorage.setItem(storeKey, JSON.stringify(known)); } }
    setMarkets(known);
  } catch { /* ignore */ } }, [storeKey]); // eslint-disable-line react-hooks/exhaustive-deps
  const toggle = (id: string, on: boolean) => setMarkets((s) => { const next = on ? [...new Set([...s, id])] : s.filter((x) => x !== id); try { localStorage.setItem(storeKey, JSON.stringify(next)); } catch { /* ignore */ } return next; });
  const [msg, setMsg] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const router = useRouter();
  const site = looksLikeWebsite(q);
  // Translate (default): a keyword in another language is turned into the phrase local shoppers type, and you confirm or
  // edit it before anything runs. As typed: the keyword is searched exactly as written (English stays English).
  const langKey = "az-kw-lang";
  const [lang, setLangState] = useState<"auto" | "typed">("auto");
  useEffect(() => { try { if (localStorage.getItem(langKey) === "typed") setLangState("typed"); } catch { /* ignore */ } }, []);
  const setLang = (v: "auto" | "typed") => { setLangState(v); setConfirm(null); try { localStorage.setItem(langKey, v); } catch { /* ignore */ } };
  const [confirm, setConfirm] = useState<{ from: string; to: string; alts: string[] } | null>(null);
  const [step, setStep] = useState<string | null>(null);
  const runCheck = async (keyword: string) => {
    setStep(null);
    const r = await checkKeyword(keyword, markets);
    if (!r.ok) { setMsg(r.message); return; }
    if (markets.length) wakeScanner();
    router.push(`/trends/explore?k=${r.id}`);
    router.refresh();
  };
  const checkThis = (keyword: string) => {
    const k = keyword.trim();
    if (k.length < 2) { setMsg("Type a keyword first."); return; }
    setConfirm(null); setMsg(null); setQ(k);
    start(() => runCheck(k));
  };
  const go = (e: React.FormEvent) => {
    e.preventDefault();
    setMsg(null);
    if (site) return;
    if (lang === "typed") { checkThis(q); return; }
    start(async () => {
      setStep(`Finding the ${market.adjective} search words…`);
      const t = await toPolishKeyword(q);
      setStep(null);
      if (!t.ok) { setMsg(t.message); return; }
      // A translation waits for you: check it, change it, pick another phrase or keep your own words.
      if (t.translated) { setConfirm({ from: q.trim(), to: t.polish, alts: t.alternatives }); return; }
      await runCheck(t.polish);
    });
  };
  return (
    <form onSubmit={go} className="az-search">
      <div className="az-search-row">
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true"><path d="M11 19a8 8 0 1 0 0-16 8 8 0 0 0 0 16zM21 21l-4.3-4.3" /></svg>
        <input value={q} onChange={(e) => { setQ(e.target.value); setConfirm(null); }} placeholder={lang === "typed" ? "Searched exactly as you type it, no translation" : de ? "A product keyword in German or English (ceiling fan, Deckenventilator)" : "A product keyword in Polish or English (ceiling fan, wentylator sufitowy)"} aria-label="Product keyword" maxLength={80} autoFocus />
        <button className="btn" disabled={pending || q.trim().length < 2 || site || !!confirm}>{pending ? (step ? "Translating…" : markets.includes("google_trends") ? "Reading 5 years of Google…" : "Queuing…") : lang === "auto" ? "Translate & check" : "Check potential"}</button>
      </div>
      <div className="az-search-opts">
        <span className="muted">Keyword language:</span>
        <div className="az-seg" role="group" aria-label="Keyword language">
          <button type="button" className={lang === "auto" ? "on" : ""} aria-pressed={lang === "auto"} onClick={() => setLang("auto")}>Translate to {market.adjective} (you confirm first)</button>
          <button type="button" className={lang === "typed" ? "on" : ""} aria-pressed={lang === "typed"} onClick={() => setLang("typed")}>Search as typed (keep English)</button>
        </div>
      </div>
      <div className="az-search-opts">
        <span className="muted">Search this keyword on:</span>
        {SOURCES.map((m) => <label key={m.id} className="az-check"><input type="checkbox" checked={markets.includes(m.id)} onChange={(e) => toggle(m.id, e.target.checked)} />{m.label}</label>)}
      </div>
      {site && <p className="flash" role="status">That looks like a website. Market research searches product keywords; to see a company&apos;s ads, <Link className="link" href={`/competitors?q=${encodeURIComponent(q.trim())}`}>search it in Competitor research</Link>.</p>}
      {confirm && (
        <div className="az-pl" role="status">
          <span>You typed <b>“{confirm.from}”</b>. {market.name} would search this. Check the translation before anything runs:</span>
          <div className="az-search-row az-pl-edit">
            <input value={confirm.to} onChange={(e) => setConfirm({ ...confirm, to: e.target.value })} aria-label={`${market.adjective} keyword to check`} maxLength={80} autoFocus onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); checkThis(confirm.to); } }} />
            <button type="button" className="btn" disabled={pending || confirm.to.trim().length < 2} onClick={() => checkThis(confirm.to)}>Check “{confirm.to.trim()}”</button>
          </div>
          {confirm.alts.length > 0 && (
            <span className="az-pl-alts"><span className="muted">Other {market.adjective} phrases (click to use):</span>
              {confirm.alts.map((a) => <button key={a} type="button" className="btn btn-sm btn-ghost" disabled={pending} onClick={() => setConfirm({ ...confirm, to: a })}>{a}</button>)}
            </span>
          )}
          <span className="az-pl-alts">
            <button type="button" className="btn btn-sm btn-ghost" disabled={pending} onClick={() => checkThis(confirm.from)}>Wrong translation: search “{confirm.from}” as typed</button>
            <button type="button" className="btn btn-sm btn-ghost" disabled={pending} onClick={() => setConfirm(null)}>Cancel</button>
          </span>
        </div>
      )}
      {msg && <p className="flash flash-err" role="alert">{msg}</p>}
    </form>
  );
}

/**
 * The Competitor research search box: a company name (Rimfya) or a website (lampy.pl). A website is looked up on Google, Meta and
 * TikTok; a name on Meta and TikTok (Google's ad library only searches by website).
 */
export function CompetitorSearch({ initial = "" }: { initial?: string }) {
  const [q, setQ] = useState(initial);
  const [libs, setLibs] = useState<string[]>(LIBRARIES.map((l) => l.id));
  const toggleLib = (id: string, on: boolean) => setLibs((s) => (on ? [...new Set([...s, id])] : s.filter((x) => x !== id)));
  const [msg, setMsg] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const router = useRouter();
  const typed = q.trim().length >= 2;
  const site = looksLikeWebsite(q);
  const usable = libs.filter((l) => site || l !== "google_ads");
  const go = (e: React.FormEvent) => {
    e.preventDefault();
    setMsg(null);
    start(async () => {
      const r = await checkCompetitor(q, usable);
      if (!r.ok) { setMsg(r.message); return; }
      wakeScanner();
      router.push(`/competitors?w=${encodeURIComponent(r.id ?? "")}`);
      router.refresh();
    });
  };
  return (
    <form onSubmit={go} className="az-search">
      <div className="az-search-row">
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true"><path d="M11 19a8 8 0 1 0 0-16 8 8 0 0 0 0 16zM21 21l-4.3-4.3" /></svg>
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="A competitor's company name (Rofhaus) or website (lampy.pl)" aria-label="Company name or website" maxLength={60} autoFocus />
        <span className={`mr-kind${typed ? " on" : ""}`} aria-live="polite">{!typed ? "" : site ? "Website" : "Company name"}</span>
        <button className="btn" disabled={pending || !typed || !usable.length}>{pending ? "Queuing…" : "Find their ads"}</button>
      </div>
      <div className="az-search-opts">
        <span className="muted">Look up on:</span>
        {LIBRARIES.map((m) => {
          const off = typed && !site && m.id === "google_ads";
          return <label key={m.id} className="az-check" title={off ? "Google's ad library only searches by website" : undefined}><input type="checkbox" checked={libs.includes(m.id) && !off} disabled={off} onChange={(e) => toggleLib(m.id, e.target.checked)} />{m.label}{off ? " (needs the website)" : ""}</label>;
        })}
      </div>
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

/** "Read Google Trends" for a keyword checked without it, or when Google refused. */
export function ReadTrendsButton({ id, label = "Read Google Trends now" }: { id: string; label?: string }) {
  const [pending, start] = useTransition();
  const [msg, setMsg] = useState<string | null>(null);
  const router = useRouter();
  return (
    <span className="inline-actions">
      <button className="btn btn-sm" disabled={pending} onClick={() => start(async () => { const r = await readTrendsNow(id); setMsg(r.message ?? null); if (r.ok) { wakeScanner(); router.refresh(); } })}>{pending ? "Reading…" : label}</button>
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
    start(async () => { const r = await deleteCheck(id, true); if (!r.ok) { window.alert(r.message); return; } router.push("/trends/explore"); router.refresh(); });
  };
  return <button type="button" className={compact ? "az-x" : "btn btn-sm btn-ghost az-danger"} disabled={pending} onClick={run} aria-label={`Delete ${keyword}`} title="Delete and wipe its data">{compact ? "×" : pending ? "Wiping…" : "Delete and wipe data"}</button>;
}

/** Deletes one competitor from Competitor research, with every ad read for it. */
export function DeleteCompetitorButton({ competitor }: { competitor: string }) {
  const [pending, start] = useTransition();
  const router = useRouter();
  return (
    <button type="button" className="az-x" disabled={pending} aria-label={`Delete ${competitor}`} title="Delete this competitor and its ads"
      onClick={() => { if (window.confirm(`Delete “${competitor}” and every ad read for it? This cannot be undone.`)) start(async () => { const r = await deleteCompetitor(competitor); if (!r.ok) { window.alert(r.message); return; } router.push("/competitors"); router.refresh(); }); }}>×</button>
  );
}

/** Deletes one past scanner search (a keyword on one market). */
export function DeleteScanButton({ keyword, marketplace, label }: { keyword: string; marketplace: string; label: string }) {
  const [pending, start] = useTransition();
  const router = useRouter();
  return (
    <button type="button" className="az-x" disabled={pending} aria-label={`Delete ${label} search for ${keyword}`} title="Delete this search and its results"
      onClick={() => { if (window.confirm(`Delete every ${label} result for “${keyword}”? This cannot be undone.`)) start(async () => { const r = await deleteScans({ keyword, marketplace }); if (!r.ok) window.alert(r.message); router.refresh(); }); }}>×</button>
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

/**
 * Next to an advertiser found by a keyword scan: look this company up in Competitor research. Nothing is looked up until you
 * press it, so only advertisers you judged relevant cost scans. One already looked up just opens.
 */
export function RunCompetitorButton({ advertiser, site, known }: { advertiser: string; site?: string | null; known: boolean }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [err, setErr] = useState<string | null>(null);
  const q = competitorQuery(advertiser, site);
  const id = q.toLowerCase();
  if (known) return <Link className="link" href={`/competitors?w=${encodeURIComponent(id)}`} title={`Open the competitor research for ${q}`}>Open research</Link>;
  return (
    <>
      <button type="button" className="btn btn-sm btn-ghost" disabled={pending} title={`Look up ${q} in the Google, Meta, TikTok and Bing ad libraries`}
        onClick={() => start(async () => {
          const r = await checkCompetitor(q, LIBRARIES.map((l) => l.id));
          if (!r.ok) { setErr(r.message); return; }
          wakeScanner();
          router.push(`/competitors?w=${encodeURIComponent(r.id ?? id)}`);
        })}>{pending ? "Starting…" : "Research ↗"}</button>
      {err && <small className="neg"> {err}</small>}
    </>
  );
}
