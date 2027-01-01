"use client";
import { useEffect, useRef, useState, useTransition } from "react";
import { checkCompetitor, readTrendsNow, rescanKeyword } from "@/app/(app)/trends/explore/actions";
import { navBusy } from "@/components/shell/nav-progress";
import { useRouter } from "next/navigation";
import { MotionPlayer } from "@/components/motion/player";
import { SCAN_NARROW, SCAN_WIDE, ScanDoneScene, ScanningScene } from "@/components/motion/scan-scene";

export interface ScanRow { marketplace: string; label: string; status: "pending" | "claimed" | "done" | "failed"; startedAt: string | null; error: string | null; read: number | null; total: number | null }
type Live = { status: { text: string; at: number } | null; current: { keyword: string; marketplace: string; at: number; waitUntil: number | null; waitingForYou?: boolean } | null; cooldownUntil: number | null; version: string };

const finished = (r: ScanRow) => r.status === "done" || r.status === "failed";

/** Ask the scanner extension (if it runs in this Chrome) to start now instead of at its next check. */
export function wakeScanner() { window.postMessage({ source: "acezilla", type: "scan-now" }, window.location.origin); }

/** Tell the scanner you solved the check in its open tab, so it reads the page and carries on. */
function handBack() { window.postMessage({ source: "acezilla", type: "hand-back" }, window.location.origin); }

/**
 * Live scan progress for one keyword: a completion bar, one line per site, and what the scanner extension in this Chrome is doing
 * this second. The page refreshes itself until every site has finished.
 */
const SITES: { id: string; label: string }[] = [{ id: "allegro", label: "Allegro" }, { id: "aliexpress", label: "AliExpress" }, { id: "amazon", label: "Amazon.pl" }, { id: "meta_ads", label: "Meta ads" }, { id: "tiktok_ads", label: "TikTok ads" }, { id: "google_search", label: "Google search ads" }, { id: "bing_ads", label: "Bing ads" }, { id: "ceneo", label: "Ceneo" }, { id: "forums", label: "Forums" }];

/** Competitor research: the ad libraries a company or website is looked up in (Google only by website). */
const LIBRARIES: { id: string; label: string }[] = [{ id: "google_ads", label: "Google ads" }, { id: "meta_ads", label: "Meta ads" }, { id: "tiktok_ads", label: "TikTok ads" }, { id: "bing_ads", label: "Bing ads" }];
const AD_SOURCES = new Set(["meta_ads", "tiktok_ads", "google_ads", "google_search", "bing_ads"]);
/** What one result of a source is: ads for ad libraries and Google search ads, threads for forums, weeks for Google Trends, products for shops. */
const unitOf = (m: string) => (AD_SOURCES.has(m) ? "ads" : m === "forums" ? "threads" : m === "google_trends" ? "weeks" : "products");

/** `competitor` switches the card to Competitor research: it follows the lookups of one company or website instead of a keyword. */
/** trends: this check's id and whether a 5-year Google Trends line is already saved (the chip reads it when it is not). */
export function ScanProgress({ rows, keyword, competitor, country, trends }: { rows: ScanRow[]; keyword: string; competitor?: { site: boolean; terms: string[]; }; country?: string; trends?: { id: string; has: boolean } }) {
  const router = useRouter();
  const [busy, start] = useTransition();
  const [note, setNote] = useState<string | null>(null);
  const queue = (markets: string[]) => start(async () => {
    const r = competitor ? await checkCompetitor(keyword, markets) : await rescanKeyword(keyword, markets);
    setNote(r.ok ? null : r.message);
    wakeScanner();
    router.refresh();
  });
  const [live, setLive] = useState<Live | null>(null);
  const [missing, setMissing] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  const seen = useRef(false);
  const open = rows.filter((r) => !finished(r)).length;

  useEffect(() => {
    const on = (e: MessageEvent) => {
      if (e.source !== window || !e.data || e.data.source !== "acezilla-scanner") return;
      seen.current = true; setMissing(false);
      if (e.data.type === "status") setLive({ status: e.data.status, current: e.data.current, cooldownUntil: e.data.cooldownUntil, version: e.data.version });
      else setLive((l) => l ?? { status: null, current: null, cooldownUntil: null, version: e.data.version });
    };
    window.addEventListener("message", on);
    window.postMessage({ source: "acezilla", type: "hello" }, window.location.origin);
    const t = setTimeout(() => { if (!seen.current) setMissing(true); }, 2500);
    return () => { window.removeEventListener("message", on); clearTimeout(t); };
  }, []);

  useEffect(() => { if (open > 0) wakeScanner(); }, [open]);
  // The finish animation plays once when a scan you watched (or left running and came back to) completes.
  const [justDone, setJustDone] = useState(false);
  useEffect(() => {
    const k = `az-scan-open:${competitor ? "c:" : ""}${keyword.toLowerCase()}`;
    try {
      if (open > 0) sessionStorage.setItem(k, "1");
      else if (rows.length && sessionStorage.getItem(k)) { sessionStorage.removeItem(k); setJustDone(true); }
    } catch { /* storage blocked: no finish animation */ }
  }, [open, rows.length, keyword, competitor]);
  const sites = rows.map((r) => ({ label: r.label, status: r.status, read: r.read }));
  useEffect(() => {
    if (!open) return;
    // Every page refresh costs database requests (Supabase free-plan logs): refresh every 6 s, only while the tab is visible,
    // and once straight away when you come back to it.
    const r = setInterval(() => { if (document.visibilityState === "visible" && !navBusy()) router.refresh(); }, 6000);
    const c = setInterval(() => setNow(Date.now()), 1000);
    const back = () => { if (document.visibilityState === "visible" && !navBusy()) router.refresh(); };
    document.addEventListener("visibilitychange", back);
    return () => { clearInterval(r); clearInterval(c); document.removeEventListener("visibilitychange", back); };
  }, [open, router]);

  const all = competitor ? LIBRARIES.filter((x) => competitor.site || x.id !== "google_ads") : SITES.map((x) => (x.id === "amazon" && country === "DE" ? { ...x, label: "Amazon.de" } : x));
  const missing2 = all.filter((x) => !rows.some((r) => r.marketplace === x.id));
  // Google Trends is a checkbox, not a site, so it was never offered here: offer it when no 5-year line is saved and none is being read.
  const trendsOpen = rows.some((r) => r.marketplace === "google_trends" && (r.status === "pending" || r.status === "claimed"));
  const offerTrends = !!trends && !trends.has && !trendsOpen;
  const readTrends = () => start(async () => {
    const r = await readTrendsNow(trends!.id);
    setNote(r.ok ? null : r.message ?? "Google Trends could not be read.");
    if (r.ok) { wakeScanner(); router.refresh(); }
  });
  const mine = new Set([keyword, ...(competitor?.terms ?? [])].map((t) => t.toLowerCase()));
  const what = competitor ? "ad libraries" : "sites";
  if (!rows.length) return (
    <section className="card sp">
      <div className="sp-head"><div><h3>{competitor ? "Ad library lookups" : "Marketplace scans"}</h3><p className="muted">{competitor ? "Not looked up yet. Pick a library to see their ads." : "Not scanned for this check. Pick a site to see real sales and ads."}</p></div></div>
      <div className="inline-actions">{all.map((x) => <button key={x.id} className="btn btn-sm btn-ghost" disabled={busy} onClick={() => queue([x.id])}>Scan {x.label}</button>)}<button className="btn btn-sm" disabled={busy} onClick={() => queue(all.map((x) => x.id))}>Scan all</button></div>
      {note && <p className="muted">{note}</p>}
    </section>
  );
  const failedSites = rows.filter((r) => r.status === "failed").map((r) => r.marketplace);
  const done = rows.length - open;
  const ok = rows.filter((r) => r.status === "done").length;
  const pct = Math.round((done / rows.length) * 100);
  const cur = live?.current && mine.has(live.current.keyword.toLowerCase()) ? live.current : null;
  const other = live?.current && !cur ? live.current : null;
  const paused = live?.cooldownUntil && live.cooldownUntil > now ? live.cooldownUntil : null;

  return (
    <section className="card sp">
      <div className="sp-head">
        <div>
          <h3>{open ? (competitor ? "Looking up their ads" : "Scanning marketplaces") : competitor ? "Lookup finished" : "Scan finished"}</h3>
          <p className="muted tabnum">{done} of {rows.length} {what} finished{ok < done ? ` · ${done - ok} failed` : ""}</p>
        </div>
        <div className="inline-actions">
          {failedSites.length > 0 && <button className="btn btn-sm" disabled={busy} onClick={() => queue(failedSites)}>{busy ? "Queuing…" : `Retry ${failedSites.length === 1 ? "failed site" : `${failedSites.length} failed`}`}</button>}
          {!open && !failedSites.length && <button className="btn btn-sm btn-ghost" disabled={busy} onClick={() => queue(rows.map((r) => r.marketplace))}>Scan again</button>}
          <b className="sp-pct tabnum">{pct}%</b>
        </div>
      </div>
      <div className="sp-bar" role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100}>
        <s className="sp-seg sp-seg-ok" style={{ width: `${(ok / rows.length) * 100}%` }} />
        <s className="sp-seg sp-seg-fail" style={{ width: `${((done - ok) / rows.length) * 100}%` }} />
        {open > 0 && <s className="sp-seg sp-seg-run" style={{ width: `${(1 / rows.length) * 100}%` }} />}
      </div>
      {open > 0
        ? <MotionPlayer key="scanning" dock component={ScanningScene} inputProps={{ keyword, sites }} frames={120} wide={SCAN_WIDE} narrow={SCAN_NARROW} loop label={`Scanning ${done} of ${rows.length} ${what} for ${keyword}`} />
        : justDone && <MotionPlayer key="done" dock component={ScanDoneScene} inputProps={{ keyword, sites }} frames={90} wide={SCAN_WIDE} narrow={SCAN_NARROW} label={`Scan finished: ${ok} of ${rows.length} ${what} read`} />}
      <ul className="sp-list">
        {rows.map((r) => {
          const scanning = r.status === "claimed" && (r.startedAt || cur?.marketplace === r.marketplace);
          const waitingGap = cur?.marketplace === r.marketplace && cur.waitUntil && cur.waitUntil > now ? Math.ceil((cur.waitUntil - now) / 1000) : null;
          const state = r.status === "done" ? "ok" : r.status === "failed" ? "fail" : scanning ? "run" : "wait";
          return (
            <li key={r.marketplace} className={`sp-row is-${state}`}>
              <span className="sp-dot" aria-hidden="true">{state === "ok" ? "✓" : state === "fail" ? "!" : ""}</span>
              <b>{r.label}</b>
              <span className="sp-msg">
                {r.status === "done" ? `${r.read ?? 0} ${unitOf(r.marketplace)} read${r.total !== null ? ` · ${r.total.toLocaleString("en-US")} ${unitOf(r.marketplace) === "products" ? "offers" : unitOf(r.marketplace)} on the site` : ""}`
                  : r.status === "failed" ? <>{r.error ?? "Failed"}{r.marketplace === "tiktok_ads" && /puzzle/i.test(r.error ?? "") && <> · <a className="link" href="/connections/scanner#tiktok-api">Use TikTok's official API: no puzzles</a></>}</>
                  : cur?.marketplace === r.marketplace && cur.waitingForYou ? <>Needs you: the site wants a check. Solve it in the tab the scanner opened (it waits up to 10 minutes), then <button className="btn btn-sm" onClick={handBack}>Continue</button></>
                  : waitingGap ? `Next, after a polite ${waitingGap}s pause on this site`
                  : scanning ? "Reading the page now…"
                  : r.status === "claimed" ? "Picked up by the scanner, in line"
                  : "Waiting for the scanner"}
              </span>
              <span className="sp-act">{r.status === "failed" && <button className="btn btn-sm btn-ghost" disabled={busy} onClick={() => queue([r.marketplace])}>Retry</button>}</span>
            </li>
          );
        })}
      </ul>
      {(missing2.length > 0 || offerTrends) && <div className="sp-add"><span className="muted">Also scan:</span>{offerTrends && <button className="btn btn-sm btn-ghost" disabled={busy} onClick={readTrends}>+ Google Trends (5 years)</button>}{missing2.map((x) => <button key={x.id} className="btn btn-sm btn-ghost" disabled={busy} onClick={() => queue([x.id])}>+ {x.label}</button>)}</div>}
      {note && <p className="muted">{note}</p>}
      {open > 0 && (
        <p className="sp-foot muted">
          {missing && rows.some((r) => r.status === "claimed") ? <>The scanner picked these up and is working through its queue, one scan at a time (scans you queued earlier go first). This tab can&apos;t show its live detail: update the <a href="/connections/scanner">acezilla scanner</a> to 0.9.3 for that.</>
            : missing ? <>The scanner extension isn&apos;t answering in this browser. Open this page in the Chrome where the <a href="/connections/scanner">acezilla scanner</a> (v0.6 or newer) is installed; scans resume there.</>
            : paused ? `The scanner is paused after a block signal until ${new Date(paused).toLocaleTimeString()}.`
            : other ? `The scanner is finishing "${other.keyword}" first.`
            : live?.status ? `Scanner: ${live.status.text}`
            : "Waking the scanner…"}
        </p>
      )}
    </section>
  );
}
