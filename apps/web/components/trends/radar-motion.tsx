"use client";
import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { MotionPlayer } from "@/components/motion/player";
import { RADAR_NARROW, RADAR_WIDE, RadarDoneScene, RadarSweepScene, type RadarMode } from "@/components/motion/radar-scene";
import { radarProgress, type RadarProgress } from "@/app/(app)/trends/radar/actions";

type Run = { mode: RadarMode; since: string; terms: string[] | null; at: number };
const KEY = "az-radar-run";
const MAX_S = 320;

/** Starts the radar animation (called by Run the radar now and Forecast selected after the server accepted the job). */
export function startRadarMotion(mode: RadarMode, terms: string[] | null) {
  const run: Run = { mode, since: new Date(Date.now() - 30000).toISOString(), terms, at: Date.now() };
  try { sessionStorage.setItem(KEY, JSON.stringify(run)); } catch { /* storage blocked: the animation still plays on this page */ }
  window.dispatchEvent(new CustomEvent<Run>(KEY, { detail: run }));
}

/**
 * The radar at work, then its results: a sweep with the step it is on and live counts while the background job runs
 * (checked every 5 seconds), then the strongest new forecasts with their lift, peak and order-by date. It survives a reload.
 */
export function RadarRunMotion({ only }: { only: RadarMode }) {
  const router = useRouter();
  const [run, setRun] = useState<Run | null>(null);
  const [p, setP] = useState<RadarProgress | null>(null);
  const [stage, setStage] = useState(0);
  const [done, setDone] = useState(false);
  const last = useRef({ sig: "", at: 0 });

  useEffect(() => {
    const begin = (r: Run) => { if (r.mode !== only) return; last.current = { sig: "", at: r.at }; setP(null); setStage(0); setDone(false); setRun(r); };
    try {
      const saved = JSON.parse(sessionStorage.getItem(KEY) ?? "null") as Run | null;
      if (saved && Date.now() - saved.at < MAX_S * 1000) begin(saved); else sessionStorage.removeItem(KEY);
    } catch { /* nothing saved */ }
    const on = (e: Event) => begin((e as CustomEvent<Run>).detail);
    window.addEventListener(KEY, on);
    return () => window.removeEventListener(KEY, on);
  }, [only]);

  useEffect(() => {
    if (!run || done) return;
    let stop = false;
    const tick = async () => {
      const r = await radarProgress(run.since, run.terms);
      if (stop) return;
      if (r) setP(r);
      const now = Date.now();
      const elapsed = (now - run.at) / 1000;
      const sig = r ? `${r.found}/${r.forecasted}` : last.current.sig;
      if (sig !== last.current.sig) last.current = { sig, at: now };
      const quiet = (now - last.current.at) / 1000;
      const moved = !!r && (r.found > 0 || r.forecasted > 0);
      if (run.mode === "run") setStage(!r || r.found === 0 ? 0 : r.forecasted > 0 ? 3 : elapsed > 110 ? 2 : 1);
      const target = run.terms?.length ?? 0;
      const finished = (target > 0 && !!r && r.forecasted >= target) || elapsed > MAX_S || (moved && quiet > 75 && elapsed > (run.mode === "run" ? 150 : 60));
      if (finished) {
        setDone(true);
        try { sessionStorage.removeItem(KEY); } catch { /* ignore */ }
        router.refresh();
      }
    };
    void tick();
    const t = setInterval(() => { if (document.visibilityState === "visible") void tick(); }, 6000);
    return () => { stop = true; clearInterval(t); };
  }, [run, done, router]);

  if (!run) return null;
  const close = () => { setRun(null); try { sessionStorage.removeItem(KEY); } catch { /* ignore */ } };
  return (
    <section className="card rd-motion" aria-live="polite">
      <div className="az-card-head">
        <h3>{done ? (run.mode === "run" ? "Radar results" : "Your forecasts") : run.mode === "run" ? "The radar is running" : "Forecasting your picks"}</h3>
        <button type="button" className="btn btn-sm btn-ghost" onClick={close}>{done ? "Close" : "Hide"}</button>
      </div>
      {done
        ? <MotionPlayer key="done" dock component={RadarDoneScene} inputProps={{ mode: run.mode, found: p?.found ?? 0, forecasted: p?.forecasted ?? 0, top: p?.top ?? [] }} frames={150} wide={RADAR_WIDE} narrow={RADAR_NARROW} label={`${run.mode === "run" ? "Radar finished" : "Forecasts ready"}: ${p?.forecasted ?? 0} forecasts built`} />
        : <MotionPlayer key="sweep" dock component={RadarSweepScene} inputProps={{ mode: run.mode, found: p?.found ?? 0, forecasted: p?.forecasted ?? 0, target: run.terms?.length ?? null, terms: p?.terms ?? run.terms ?? [], stage }} frames={180} wide={RADAR_WIDE} narrow={RADAR_NARROW} loop label="The radar is working" />}
      {!done && <p className="muted rd-motion-foot">Runs in the background for up to about 5 minutes. You can leave this page; the list updates when it is done.</p>}
      {done && run.mode === "forecast" && <p className="muted rd-motion-foot">Each forecast now shows its own chart and dates in the list below.</p>}
    </section>
  );
}
