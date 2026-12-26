/**
 * Radar forecaster: predicts the next 52 weeks of Google interest for one search term in Poland, and learns from its own
 * misses.
 *
 * Model (fitted per term on up to 5 years of weekly data, log scale, recent years weighted more):
 *   log(1 + interest) = level + trend + yearly season (3 harmonics) + Polish shopping days (Christmas, Black Friday, Easter,
 *                       Mother's Day, Communions, back to school, All Saints ...) + weather (temperature above/below normal)
 * fitted by weighted ridge regression, plus a "lately" correction (the last 6 weeks' miss, fading out).
 * Moving holidays (Easter, Black Friday) are dated per year, so the forecast follows them, not a fixed month.
 * A 26-week holdout compares the model with "same weeks last year"; if the model loses, the two are blended.
 * Calibration: every time a term's history is read again, the earlier forecast is scored against what happened. The
 * workspace keeps the running score per horizon (1-4, 5-12, 13-26, 27-52 weeks) and new forecasts are shifted by the
 * typical bias and their bands widened or narrowed until 8 in 10 real weeks fall inside the 80% band.
 * Pure: no I/O. Week keys are Monday dates (YYYY-MM-DD).
 */

export interface DayTemp { date: string; max: number }

export interface RadarForecast {
  /** Last real week the forecast starts after, and the average of the 12 real weeks up to it (Trends rescales each read). */
  origin: string; ref: number;
  weeks: string[]; p10: number[]; p50: number[]; p90: number[];
  /** Highest forecast week, the week demand starts climbing towards it, and how far above now it goes (%). */
  peakWeek: string | null; riseWeek: string | null; liftPct: number | null;
  /** Average of the last 4 real weeks. */
  now: number;
  drivers: string[];
  /** Holdout check: 1 − model error ÷ "same weeks last year" error (above 0 = the model beats last year), and the typical miss. */
  skill: number | null; missPct: number | null;
  confidence: "high" | "medium" | "low";
  /** Change in interest for a week 5 °C warmer than normal (%), when the history shows one. */
  weatherPer5C: number | null;
  calibrated: boolean;
}

// ---------------- dates ----------------
const DAY = 86400e3;
const ms = (d: string) => Date.parse(`${d}T00:00:00Z`);
const iso = (t: number) => new Date(t).toISOString().slice(0, 10);
export const addDays = (d: string, n: number) => iso(ms(d) + n * DAY);
const doy = (d: string) => (ms(d) - Date.UTC(Number(d.slice(0, 4)), 0, 1)) / DAY + 1;

/** Easter Sunday (Gregorian, anonymous algorithm). */
export function easter(y: number): string {
  const a = y % 19, b = Math.floor(y / 100), c = y % 100, d = Math.floor(b / 4), e = b % 4, f = Math.floor((b + 8) / 25);
  const g = Math.floor((b - f + 1) / 3), h = (19 * a + b - d - g + 15) % 30, i = Math.floor(c / 4), k = c % 4;
  const l = (32 + 2 * e + 2 * i - h - k) % 7, m = Math.floor((a + 11 * h + 22 * l) / 451);
  const month = Math.floor((h + l - 7 * m + 114) / 31), day = ((h + l - 7 * m + 114) % 31) + 1;
  return `${y}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}
/** Black Friday: the day after the 4th Thursday of November. */
export function blackFriday(y: number): string {
  const first = new Date(Date.UTC(y, 10, 1)).getUTCDay(); // 0 = Sunday
  const firstThu = 1 + ((4 - first + 7) % 7);
  return `${y}-11-${String(firstThu + 21 + 1).padStart(2, "0")}`;
}

export interface Holiday { key: string; label: string; date: (y: number) => string; before: number; after: number }
const fixed = (md: string) => (y: number) => `${y}-${md}`;
/** Polish shopping days: the window is the days before (and after) when buying for it happens. */
export const HOLIDAYS: Holiday[] = [
  { key: "babci", label: "Grandparents' Day", date: fixed("01-21"), before: 10, after: 1 },
  { key: "walentynki", label: "Valentine's Day", date: fixed("02-14"), before: 14, after: 0 },
  { key: "kobiet", label: "Women's Day", date: fixed("03-08"), before: 7, after: 0 },
  { key: "easter", label: "Easter", date: easter, before: 14, after: 1 },
  { key: "komunia", label: "First Communions", date: fixed("05-10"), before: 20, after: 14 },
  { key: "matki", label: "Mother's Day", date: fixed("05-26"), before: 10, after: 0 },
  { key: "dziecka", label: "Children's Day", date: fixed("06-01"), before: 10, after: 0 },
  { key: "ojca", label: "Father's Day", date: fixed("06-23"), before: 10, after: 0 },
  { key: "szkola", label: "back to school", date: fixed("09-01"), before: 21, after: 7 },
  { key: "zaduszki", label: "All Saints' Day", date: fixed("11-01"), before: 10, after: 1 },
  { key: "bf", label: "Black Friday", date: blackFriday, before: 7, after: 4 },
  { key: "mikolajki", label: "St Nicholas Day", date: fixed("12-06"), before: 10, after: 0 },
  { key: "christmas", label: "Christmas shopping", date: fixed("12-24"), before: 24, after: 0 },
];

/** Share (0-1) of the 7 days from weekStart that fall inside the holiday's buying window. */
export function holidayShare(h: Holiday, weekStart: string): number {
  const ws = ms(weekStart), we = ws + 7 * DAY;
  let days = 0;
  for (const y of [new Date(ws).getUTCFullYear() - 1, new Date(ws).getUTCFullYear(), new Date(ws).getUTCFullYear() + 1]) {
    const d = ms(h.date(y)), from = d - h.before * DAY, to = d + (h.after + 1) * DAY;
    days += Math.max(0, Math.min(we, to) - Math.max(ws, from)) / DAY;
  }
  return Math.min(1, days / 7);
}

// ---------------- weather ----------------
/** Weekly temperature anomaly (°C above the normal for that week of the year), from daily highs. */
export function tempAnomalies(days: DayTemp[], weekKeys: string[]): Map<string, number> {
  const byDay = new Map(days.map((d) => [d.date, d.max]));
  const weekly = new Map<string, number>();
  const allWeeks = new Set(weekKeys);
  // Every Monday covered by the temperature data, so the normal uses all years we have.
  if (days.length) { const first = days.reduce((a, d) => (d.date < a ? d.date : a), days[0]!.date); const last = days.reduce((a, d) => (d.date > a ? d.date : a), first); for (let t = ms(first) - ((new Date(ms(first)).getUTCDay() + 6) % 7) * DAY; t <= ms(last); t += 7 * DAY) allWeeks.add(iso(t)); }
  for (const w of allWeeks) {
    const xs: number[] = [];
    for (let i = 0; i < 7; i++) { const v = byDay.get(addDays(w, i)); if (typeof v === "number") xs.push(v); }
    if (xs.length >= 4) weekly.set(w, xs.reduce((a, b) => a + b, 0) / xs.length);
  }
  const bucket = (w: string) => Math.min(51, Math.floor((doy(w) - 1) / 7));
  const clim = new Map<number, number[]>();
  for (const [w, t] of weekly) { const b = bucket(w); clim.set(b, [...(clim.get(b) ?? []), t]); }
  const out = new Map<string, number>();
  for (const [w, t] of weekly) { const c = clim.get(bucket(w)) ?? []; if (c.length >= 2) out.set(w, t - c.reduce((a, b) => a + b, 0) / c.length); }
  return out;
}

// ---------------- calibration (learning from past forecasts) ----------------
export const HORIZON_BUCKETS = [4, 12, 26, 52] as const;
export interface BucketStats { n: number; absErr: number; err: number; inside: number }
export type ForecastStats = BucketStats[];
export const emptyStats = (): ForecastStats => HORIZON_BUCKETS.map(() => ({ n: 0, absErr: 0, err: 0, inside: 0 }));
const bucketOf = (h: number) => Math.max(0, HORIZON_BUCKETS.findIndex((b) => h <= b));

/** Scores an earlier forecast against a fresh read of the same term. Values are compared as ratios to each read's own scale. */
export function scoreForecast(old: RadarForecast, series: Map<string, number>): ForecastStats {
  const out = emptyStats();
  const keys = [...series.keys()].sort();
  const refWeeks = keys.filter((k) => k <= old.origin).slice(-12);
  if (refWeeks.length < 8 || old.ref <= 0) return out;
  const newRef = refWeeks.reduce((t, k) => t + (series.get(k) ?? 0), 0) / refWeeks.length;
  if (newRef <= 0) return out;
  old.weeks.forEach((w, i) => {
    const y = series.get(w);
    if (y === undefined) return;
    const a = y / newRef, p = (old.p50[i] ?? 0) / old.ref, lo = (old.p10[i] ?? 0) / old.ref, hi = (old.p90[i] ?? 0) / old.ref;
    const e = Math.log((a + 0.05) / (p + 0.05));
    const b = out[bucketOf(i + 1)]!;
    b.n++; b.absErr += Math.abs(e); b.err += e; if (a >= lo - 1e-9 && a <= hi + 1e-9) b.inside++;
  });
  return out;
}
export function mergeStats(a: ForecastStats | null | undefined, b: ForecastStats): ForecastStats {
  const base = a && a.length === HORIZON_BUCKETS.length ? a : emptyStats();
  return base.map((x, i) => { const y = b[i]!; return { n: x.n + y.n, absErr: x.absErr + y.absErr, err: x.err + y.err, inside: x.inside + y.inside }; });
}
export interface Calibration { bias: number[]; widen: number[] }
/** Bias (log scale) and band width per horizon, shrunk towards "no change" while few weeks have been checked. */
export function calibrationFrom(stats: ForecastStats | null | undefined): Calibration | null {
  if (!stats || !stats.some((s) => s.n >= 10)) return null;
  const K = 40;
  return {
    bias: stats.map((s) => (s.n ? (s.err / s.n) * (s.n / (s.n + K)) : 0)),
    widen: stats.map((s) => {
      if (!s.n) return 1;
      const raw = Math.min(2.5, Math.max(0.7, 1 + (0.8 - s.inside / s.n) * 2.5));
      return 1 + (raw - 1) * (s.n / (s.n + K));
    }),
  };
}
/** Plain summary of the track record: weeks checked, typical miss, and how often the 80% band held. */
export function trackRecord(stats: ForecastStats | null | undefined): { weeks: number; missPct: number; inside: number } | null {
  if (!stats) return null;
  const n = stats.reduce((t, s) => t + s.n, 0);
  if (!n) return null;
  const abs = stats.reduce((t, s) => t + s.absErr, 0) / n;
  return { weeks: n, missPct: Math.round(Math.expm1(abs) * 100), inside: Math.round((stats.reduce((t, s) => t + s.inside, 0) / n) * 100) / 100 };
}

// ---------------- the regression ----------------
const K_HARM = 3;
const RIDGE = 2;
const HALF_LIFE = 104;

/** Solves (A) x = b for a small symmetric system (Gaussian elimination with partial pivoting). */
function solve(A: number[][], b: number[]): number[] {
  const n = b.length, M = A.map((r, i) => [...r, b[i]!]);
  for (let c = 0; c < n; c++) {
    let p = c;
    for (let r = c + 1; r < n; r++) if (Math.abs(M[r]![c]!) > Math.abs(M[p]![c]!)) p = r;
    [M[c], M[p]] = [M[p]!, M[c]!];
    const piv = M[c]![c]!;
    if (Math.abs(piv) < 1e-12) continue;
    for (let r = 0; r < n; r++) {
      if (r === c) continue;
      const f = M[r]![c]! / piv;
      if (f) for (let k = c; k <= n; k++) M[r]![k]! -= f * M[c]![k]!;
    }
  }
  return M.map((r, i) => (Math.abs(r[i]!) < 1e-12 ? 0 : r[n]! / r[i]!));
}

interface Design { season: boolean; holidays: boolean; weather: boolean }
function features(w: string, tYears: number, anom: number, d: Design): number[] {
  const f = [1, tYears];
  if (d.season) { const a = (2 * Math.PI * (doy(addDays(w, 3)) - 1)) / 365.25; for (let k = 1; k <= K_HARM; k++) f.push(Math.sin(k * a), Math.cos(k * a)); }
  if (d.holidays) for (const h of HOLIDAYS) f.push(holidayShare(h, w));
  if (d.weather) f.push(anom / 5);
  return f;
}
const featIdx = (d: Design) => {
  const season = d.season ? 2 : -1;
  const hol = 2 + (d.season ? 2 * K_HARM : 0);
  const weather = d.weather ? hol + (d.holidays ? HOLIDAYS.length : 0) : -1;
  return { season, hol: d.holidays ? hol : -1, weather };
};

interface Fit { beta: number[]; sigma: number; lately: number; design: Design; origin: string }
function fit(weeks: string[], y: number[], anom: Map<string, number>, design: Design): Fit {
  const n = weeks.length, origin = weeks[n - 1]!;
  const X = weeks.map((w) => features(w, (ms(w) - ms(origin)) / (365.25 * DAY), anom.get(w) ?? 0, design));
  const p = X[0]!.length;
  const wts = weeks.map((_, i) => 0.5 ** ((n - 1 - i) / HALF_LIFE));
  const A = Array.from({ length: p }, () => new Array<number>(p).fill(0));
  const b = new Array<number>(p).fill(0);
  for (let i = 0; i < n; i++) {
    const x = X[i]!, wi = wts[i]!, yi = Math.log1p(Math.max(0, y[i]!));
    for (let r = 0; r < p; r++) { b[r]! += wi * x[r]! * yi; for (let c = r; c < p; c++) A[r]![c]! += wi * x[r]! * x[c]!; }
  }
  for (let r = 0; r < p; r++) for (let c = 0; c < r; c++) A[r]![c] = A[c]![r]!;
  for (let r = 1; r < p; r++) A[r]![r]! += RIDGE;
  const beta = solve(A, b);
  // Trend is capped at ×3 or ÷3 a year: five years of Trends rarely support more, and it is extrapolated.
  beta[1] = Math.max(-Math.log(3), Math.min(Math.log(3), beta[1]!));
  const res = X.map((x, i) => Math.log1p(Math.max(0, y[i]!)) - x.reduce((t, v, k) => t + v * beta[k]!, 0));
  const sw = wts.reduce((a, c) => a + c, 0);
  const sigma = Math.sqrt(res.reduce((t, e, i) => t + wts[i]! * e * e, 0) / sw) || 0.3;
  const tail = res.slice(-6);
  const lately = tail.reduce((a, c) => a + c, 0) / Math.max(1, tail.length);
  return { beta, sigma, lately, design, origin };
}
function predictMu(f: Fit, w: string, h: number, anom: number): number {
  const x = features(w, (ms(w) - ms(f.origin)) / (365.25 * DAY), anom, f.design);
  return x.reduce((t, v, k) => t + v * f.beta[k]!, 0) + f.lately * 0.85 ** h;
}

const mean = (a: number[]) => (a.length ? a.reduce((s, v) => s + v, 0) / a.length : 0);
const MONTH = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const pctTxt = (x: number) => `${x >= 0 ? "+" : "−"}${Math.abs(Math.round(x * 100))}%`;

/**
 * Forecast for one term. series: weekly interest (Monday keys); temps: daily highs for Poland (past and the 14-day
 * forecast), optional; calib: the workspace's learned correction, optional. Null below 30 weeks of history.
 */
export function forecastTerm(series: Map<string, number>, opts: { temps?: DayTemp[]; calib?: Calibration | null; horizon?: number } = {}): RadarForecast | null {
  const weeks = [...series.keys()].sort();
  if (weeks.length < 30) return null;
  const y = weeks.map((w) => series.get(w) ?? 0);
  const H = opts.horizon ?? 52;
  const origin = weeks[weeks.length - 1]!;
  const future = Array.from({ length: H }, (_, i) => addDays(origin, 7 * (i + 1)));
  const anom = opts.temps?.length ? tempAnomalies(opts.temps, [...weeks, ...future]) : new Map<string, number>();
  const anomVals = weeks.map((w) => anom.get(w)).filter((v): v is number => v !== undefined);
  const design: Design = {
    season: weeks.length >= 60,
    holidays: weeks.length >= 104,
    weather: weeks.length >= 104 && anomVals.length >= weeks.length * 0.6,
  };

  // Holdout: last 26 weeks, model vs "same weeks last year" scaled to the recent level.
  let skill: number | null = null, missPct: number | null = null, blend = 0;
  if (weeks.length >= 130) {
    const cut = weeks.length - 26;
    const f0 = fit(weeks.slice(0, cut), y.slice(0, cut), anom, design);
    const scale = (mean(y.slice(cut - 8, cut)) + 0.5) / (mean(y.slice(cut - 60, cut - 52)) + 0.5);
    let em = 0, en = 0, lvl = 0;
    for (let i = cut; i < weeks.length; i++) {
      const pm = Math.expm1(predictMu(f0, weeks[i]!, i - cut + 1, anom.get(weeks[i]!) ?? 0));
      const pn = (y[i - 52] ?? 0) * scale;
      em += Math.abs(y[i]! - pm); en += Math.abs(y[i]! - pn); lvl += y[i]!;
    }
    skill = en > 0 ? Math.round((1 - em / en) * 100) / 100 : null;
    missPct = lvl > 0 ? Math.round((em / lvl) * 100) : null;
    if (skill !== null && skill < 0) blend = 0.5;
  }

  const f = fit(weeks, y, anom, design);
  const lastYearScale = weeks.length >= 60 ? Math.min(1.5, Math.max(0.6, (mean(y.slice(-8)) + 0.5) / (mean(y.slice(-60, -52)) + 0.5))) : 1;
  // A season that changed lately (a peak that only showed up last year or the year before) is averaged away by a fit over
  // five years. When the fit misses the last 52 weeks badly, lean on the same weeks of the last two years instead.
  let seasonBlend = 0;
  if (weeks.length >= 60) {
    let miss = 0, lvl = 0;
    for (let i = weeks.length - 52; i < weeks.length; i++) {
      const w = weeks[i]!;
      const fitted = Math.expm1(features(w, (ms(w) - ms(f.origin)) / (365.25 * DAY), anom.get(w) ?? 0, f.design).reduce((t, v, k) => t + v * f.beta[k]!, 0));
      miss += Math.abs(y[i]! - fitted); lvl += y[i]!;
    }
    const missShare = lvl > 0 ? miss / lvl : 0;
    seasonBlend = Math.min(0.8, Math.max(0, (missShare - 0.15) / 0.4));
  }
  /** The same week one and two years back (each smoothed over 3 weeks), last year counting double. */
  const sameWeeks = (w: string): number | null => {
    const at = (back: number) => { const v = [-7, 0, 7].map((o) => series.get(addDays(w, -back + o))).filter((x): x is number => x !== undefined); return v.length ? mean(v) : null; };
    const a = at(364), b = at(728);
    return a === null ? null : b === null ? a : (2 * a + b) / 3;
  };
  const calib = opts.calib ?? null;
  const p10: number[] = [], p50: number[] = [], p90: number[] = [];
  future.forEach((w, i) => {
    const h = i + 1, b = bucketOf(h);
    let mu = predictMu(f, w, h, anom.get(w) ?? 0);
    const wN = Math.max(blend, seasonBlend);
    if (wN > 0) {
      const naive = (sameWeeks(w) ?? Math.expm1(mu)) * lastYearScale;
      mu = Math.log1p((1 - wN) * Math.expm1(mu) + wN * Math.max(0, naive));
    }
    mu += calib?.bias[b] ?? 0;
    const sd = f.sigma * Math.sqrt(1 + 0.02 * h) * (calib?.widen[b] ?? 1) * (1 + 0.5 * seasonBlend);
    const clip = (v: number) => Math.round(Math.min(150, Math.max(0, Math.expm1(v))) * 10) / 10;
    p50.push(clip(mu)); p10.push(clip(mu - 1.2816 * sd)); p90.push(clip(mu + 1.2816 * sd));
  });

  // Peak and the start of the climb towards it.
  const now = Math.round(mean(y.slice(-4)) * 10) / 10;
  let peakIdx = 0;
  p50.forEach((v, i) => { if (v > p50[peakIdx]!) peakIdx = i; });
  const peak = p50[peakIdx] ?? 0;
  const liftPct = now > 0 ? Math.round((peak / now - 1) * 100) : peak > 0 ? 999 : 0;
  let peakWeek: string | null = null, riseWeek: string | null = null;
  if (liftPct >= 15 && peak >= 3) {
    let trough = 0;
    for (let i = 0; i <= peakIdx; i++) if (p50[i]! < p50[trough]!) trough = i;
    const floor = Math.min(p50[trough]!, now);
    const thr = floor + 0.3 * (peak - floor);
    let rise = trough;
    for (let i = trough; i <= peakIdx; i++) if (p50[i]! >= thr) { rise = i; break; }
    peakWeek = future[peakIdx]!; riseWeek = future[rise]!;
  }

  // Why: the biggest pieces of the forecast at the peak (or the next 8 weeks when nothing peaks).
  const idx = featIdx(design);
  const at = peakWeek ?? future[Math.min(7, future.length - 1)]!;
  const drivers: { v: number; t: string }[] = [];
  if (idx.season >= 0) {
    const s = (w: string) => { const x = features(w, 0, 0, design); let t = 0; for (let k = 0; k < 2 * K_HARM; k++) t += x[2 + k]! * f.beta[2 + k]!; return t; };
    const yr = Array.from({ length: 52 }, (_, i) => s(addDays(at, 7 * (i - 26))));
    const lift = s(at) - mean(yr);
    if (Math.abs(lift) >= 0.14) drivers.push({ v: Math.abs(lift), t: `Season: ${MONTH[Number(at.slice(5, 7)) - 1]} is usually ${pctTxt(Math.expm1(lift))} on its yearly average` });
  }
  if (idx.hol >= 0) {
    HOLIDAYS.forEach((h, k) => {
      const share = holidayShare(h, at), bh = f.beta[idx.hol + k]!;
      // Also the weeks just before the peak: buying for a holiday ramps up.
      const near = Math.max(share, holidayShare(h, addDays(at, 7)));
      if (near > 0 && Math.abs(bh) >= 0.1) drivers.push({ v: Math.abs(bh) * near, t: `${h.label}: ${pctTxt(Math.expm1(bh))} in its buying weeks` });
    });
  }
  if (seasonBlend >= 0.2 && peakWeek) {
    const was = sameWeeks(peakWeek);
    if (was !== null && was >= 3) drivers.push({ v: 0.5 + seasonBlend, t: `Repeats last year's ${MONTH[Number(peakWeek.slice(5, 7)) - 1]} peak (about ${Math.round(was)} then); the season changed lately, so recent years count most` });
  }
  const tr = Math.expm1(f.beta[1]!);
  if (Math.abs(tr) >= 0.15) drivers.push({ v: Math.abs(f.beta[1]!) * 0.6, t: `${tr > 0 ? "Growing" : "Shrinking"} about ${Math.abs(Math.round(tr * 100))}% a year` });
  if (Math.abs(f.lately) >= 0.15) drivers.push({ v: Math.abs(f.lately) * 0.8, t: `Lately ${pctTxt(Math.expm1(f.lately))} on what its pattern predicts (fades over the next weeks)` });
  let weatherPer5C: number | null = null;
  if (idx.weather >= 0) {
    const bw = f.beta[idx.weather]!;
    if (Math.abs(bw) >= 0.07) {
      weatherPer5C = Math.round(Math.expm1(bw) * 100);
      const soon = future.slice(0, 2).map((w) => anom.get(w) ?? 0);
      const s = mean(soon);
      drivers.push({ v: Math.abs(bw) * 0.7, t: `Weather: ${pctTxt(Math.expm1(bw))} in a week 5 °C warmer than normal${Math.abs(s) >= 2 ? `; the next 2 weeks look ${Math.abs(Math.round(s))} °C ${s > 0 ? "warmer" : "colder"} than normal` : ""}` });
    }
  }

  const ref = Math.round(mean(y.slice(-12)) * 100) / 100;
  const confidence: RadarForecast["confidence"] = weeks.length >= 156 && (skill ?? 0) >= 0.15 && f.sigma < 0.45 ? "high" : weeks.length >= 104 && (skill === null || skill >= -0.1) && f.sigma < 0.8 ? "medium" : "low";
  return {
    origin, ref, weeks: future, p10, p50, p90, peakWeek, riseWeek, liftPct: peakWeek ? liftPct : null, now,
    drivers: drivers.sort((a, b) => b.v - a.v).slice(0, 4).map((d) => d.t),
    skill, missPct, confidence, weatherPer5C, calibrated: !!calib,
  };
}
