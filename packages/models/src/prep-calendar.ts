// Preparation alerts: shopping days per market and the radar's own forecasts turned into dated steps
// (order imported stock, start content, turn on ads, peak), then picked for a weekly digest or an instant email.
import { easter, blackFriday } from "./radar-forecast";
import type { RadarTiming } from "./radar-plan";
import type { MarketCode } from "./markets";

const DAY = 86_400_000;
const ms = (d: string) => Date.parse(`${d}T00:00:00Z`);
const iso = (t: number) => new Date(t).toISOString().slice(0, 10);
const add = (d: string, n: number) => iso(ms(d) + n * DAY);
const pad = (n: number) => String(n).padStart(2, "0");
const fixed = (md: string) => (y: number) => `${y}-${md}`;
/** The n-th given weekday (0 = Sunday) of a month. */
const nthWeekday = (month: number, weekday: number, n: number) => (y: number) => {
  const first = new Date(Date.UTC(y, month - 1, 1)).getUTCDay();
  return `${y}-${pad(month)}-${pad(1 + ((weekday - first + 7) % 7) + (n - 1) * 7)}`;
};
const fromEaster = (days: number) => (y: number) => add(easter(y), days);
/** First Sunday of Advent: the fourth Sunday before 25 December. */
const advent = (y: number) => { const xmas = ms(`${y}-12-25`); const back = new Date(xmas).getUTCDay() || 7; return iso(xmas - back * DAY - 21 * DAY); };

export interface PrepDay {
  key: string; name: string; emoji: string;
  date: (y: number) => string;
  /** Days before the date when buying for it starts. */
  buyDays: number;
  /** What people buy for it, in plain words (fed to the AI and shown in the email). */
  sells: string;
  note?: string;
}

/** The shopping days that move e-commerce demand, per market, with the real date each year. */
export const SHOPPING_DAYS: Record<MarketCode, PrepDay[]> = {
  PL: [
    { key: "babci", name: "Grandparents' Day (Dzień Babci i Dziadka)", emoji: "👵", date: fixed("01-21"), buyDays: 10, sells: "gifts for grandparents: home lighting, small electronics, comfort items" },
    { key: "walentynki", name: "Valentine's Day (Walentynki)", emoji: "💘", date: fixed("02-14"), buyDays: 14, sells: "gifts and mood lighting: LED, ambient and decorative lights" },
    { key: "kobiet", name: "Women's Day (Dzień Kobiet)", emoji: "🌷", date: fixed("03-08"), buyDays: 7, sells: "small gifts, decor, lamps" },
    { key: "easter", name: "Easter (Wielkanoc)", emoji: "🐣", date: easter, buyDays: 14, sells: "home decor, gifts, spring refresh of the home" },
    { key: "komunia", name: "First Communions (Komunie)", emoji: "🕊️", date: fixed("05-10"), buyDays: 20, sells: "gifts for children: gaming setups, RGB lighting, electronics", note: "Communions run through May; the date is the usual first weekend." },
    { key: "matki", name: "Mother's Day (Dzień Matki)", emoji: "💐", date: fixed("05-26"), buyDays: 10, sells: "gifts for mothers: home lighting, decor, comfort items" },
    { key: "dziecka", name: "Children's Day (Dzień Dziecka)", emoji: "🧸", date: fixed("06-01"), buyDays: 10, sells: "gifts for children: gaming lights, RGB, gadgets" },
    { key: "upaly", name: "Summer heat season", emoji: "☀️", date: fixed("06-20"), buyDays: 21, sells: "cooling: ceiling fans, fans with LED, anything for hot rooms", note: "Heat waves move this; the weather card tells the exact week." },
    { key: "ojca", name: "Father's Day (Dzień Ojca)", emoji: "👔", date: fixed("06-23"), buyDays: 10, sells: "gifts for fathers: gadgets, garage and desk lighting" },
    { key: "szkola", name: "Back to school", emoji: "🎒", date: fixed("09-01"), buyDays: 21, sells: "desk lamps, gaming and room lighting for students" },
    { key: "zaduszki", name: "All Saints' Day (Wszystkich Świętych)", emoji: "🕯️", date: fixed("11-01"), buyDays: 10, sells: "LED candles and outdoor lights" },
    { key: "bf", name: "Black Friday", emoji: "🛍️", date: blackFriday, buyDays: 7, sells: "everything on discount; electronics and lighting sell most" },
    { key: "mikolajki", name: "St Nicholas Day (Mikołajki)", emoji: "🎅", date: fixed("12-06"), buyDays: 10, sells: "small gifts, gadgets, RGB lights" },
    { key: "christmas", name: "Christmas (Boże Narodzenie)", emoji: "🎄", date: fixed("12-24"), buyDays: 24, sells: "gifts and Christmas lighting: LED strips, decorative and ambient lights" },
  ],
  DE: [
    { key: "valentinstag", name: "Valentine's Day (Valentinstag)", emoji: "💘", date: fixed("02-14"), buyDays: 14, sells: "gifts and mood lighting: LED, ambient and decorative lights" },
    { key: "karneval", name: "Carnival (Rosenmontag)", emoji: "🎭", date: fromEaster(-48), buyDays: 14, sells: "party and LED costume lighting, RGB" },
    { key: "ostern", name: "Easter (Ostern)", emoji: "🐣", date: easter, buyDays: 14, sells: "home decor, gifts, spring refresh of the home" },
    { key: "muttertag", name: "Mother's Day (Muttertag)", emoji: "💐", date: nthWeekday(5, 0, 2), buyDays: 10, sells: "gifts for mothers: home lighting, decor, comfort items" },
    { key: "vatertag", name: "Father's Day (Vatertag)", emoji: "👔", date: fromEaster(39), buyDays: 10, sells: "gifts for fathers: gadgets, garage and desk lighting" },
    { key: "hitze", name: "Summer heat season (Sommerhitze)", emoji: "☀️", date: fixed("06-20"), buyDays: 21, sells: "cooling: ceiling fans (Deckenventilatoren), fans with LED", note: "Heat waves move this; the weather card tells the exact week." },
    { key: "einschulung", name: "Back to school (Einschulung / Schulstart)", emoji: "🎒", date: fixed("09-01"), buyDays: 21, sells: "desk lamps, gaming and room lighting for students", note: "School starts on different dates per state (late July to mid September); this uses 1 September." },
    { key: "halloween", name: "Halloween", emoji: "🎃", date: fixed("10-31"), buyDays: 14, sells: "LED and party lighting, RGB, decor" },
    { key: "bf", name: "Black Friday", emoji: "🛍️", date: blackFriday, buyDays: 7, sells: "everything on discount; electronics and lighting sell most" },
    { key: "advent", name: "First Advent (1. Advent)", emoji: "🕯️", date: advent, buyDays: 14, sells: "Advent and Christmas lighting, LED candles, window lights" },
    { key: "nikolaus", name: "St Nicholas Day (Nikolaus)", emoji: "🎅", date: fixed("12-06"), buyDays: 10, sells: "small gifts, gadgets, RGB lights" },
    { key: "weihnachten", name: "Christmas (Weihnachten)", emoji: "🎄", date: fixed("12-24"), buyDays: 24, sells: "gifts and Christmas lighting: LED strips, decorative and ambient lights" },
    { key: "silvester", name: "New Year's Eve (Silvester)", emoji: "🎆", date: fixed("12-31"), buyDays: 10, sells: "party lighting, LED, RGB" },
  ],
};

export type PrepStep = "order" | "content" | "ads" | "peak" | "breakout";
export const STEP_LABEL: Record<PrepStep, string> = {
  order: "Order imported stock", content: "Start content", ads: "Turn on ads", peak: "Peak demand", breakout: "New trend taking off",
};
export const STEP_TODO: Record<PrepStep, string> = {
  order: "Order imported stock now so it lands about a week before buying starts (sea freight takes about 6 weeks).",
  content: "Shoot and post the short videos now, so they have time to gather views before people buy.",
  ads: "Turn on or raise ads now: buying starts within a week.",
  peak: "Demand is at its highest: keep stock, ads and prices ready; no new imports will arrive in time.",
  breakout: "Searches are taking off. Check it on Google and test a small batch from local stock.",
};

export interface PrepEvent {
  /** Never sent twice: market, source, subject, year and step. */
  key: string;
  market: MarketCode;
  source: "holiday" | "radar";
  subject: string;
  emoji: string;
  step: PrepStep;
  /** When this step must happen. */
  date: string;
  /** The holiday date or the forecast peak the step leads to. */
  target: string | null;
  sells?: string;
  note?: string;
}

/**
 * The dated steps for a shopping day: buying starts `buyDays` before it; stock must be in a week before that,
 * imported stock ordered 6 weeks earlier, content 3 weeks ahead of buying, ads a week ahead. Same rule as the radar.
 */
export function holidaySteps(market: MarketCode, d: PrepDay, year: number): PrepEvent[] {
  const date = d.date(year);
  const buyStart = add(date, -d.buyDays);
  const stockBy = add(buyStart, -7);
  const steps: [PrepStep, string][] = [["order", add(stockBy, -42)], ["content", add(buyStart, -21)], ["ads", add(buyStart, -7)], ["peak", date]];
  return steps.map(([step, at]) => ({
    key: `${market}:h:${d.key}:${year}:${step}`, market, source: "holiday", subject: d.name, emoji: d.emoji, step, date: at, target: date, sells: d.sells, note: d.note,
  }));
}

/** Holiday steps due between `from` and `to` (both inclusive), across the years that touch the range. */
export function holidayEvents(market: MarketCode, from: string, to: string): PrepEvent[] {
  const y = Number(from.slice(0, 4));
  return [y, y + 1].flatMap((yr) => SHOPPING_DAYS[market].flatMap((d) => holidaySteps(market, d, yr)))
    .filter((e) => e.date >= from && e.date <= to)
    .sort((a, b) => a.date.localeCompare(b.date) || a.subject.localeCompare(b.subject));
}

export interface RadarFind { term: string; en?: string | null; level: string; status: string; timing: RadarTiming; breakoutSince?: string | null }

/** The radar's own dated steps for watched finds and live alerts (only finds with a forecast get dates). */
export function radarEvents(market: MarketCode, finds: RadarFind[], from: string, to: string): PrepEvent[] {
  const out: PrepEvent[] = [];
  for (const f of finds) {
    const t = f.timing;
    const name = f.en && f.en.toLowerCase() !== f.term.toLowerCase() ? `${f.term} (${f.en})` : f.term;
    const base = { market, source: "radar" as const, subject: name, emoji: "📡", target: t.peak ?? null };
    const year = (t.peak ?? from).slice(0, 4);
    const steps: [PrepStep, string | null | undefined][] = [["order", t.orderBy], ["content", t.contentFrom], ["ads", t.adsFrom], ["peak", t.peak]];
    for (const [step, at] of steps) if (at && at >= from && at <= to) out.push({ ...base, key: `${market}:r:${f.term}:${year}:${step}`, step, date: at });
    if (f.level === "breaking_out" && f.breakoutSince && f.breakoutSince >= add(from, -7)) {
      out.push({ ...base, key: `${market}:r:${f.term}:breakout`, step: "breakout", date: f.breakoutSince > from ? f.breakoutSince : from });
    }
  }
  return out.sort((a, b) => a.date.localeCompare(b.date));
}

/** Days from today to a date (negative = past). */
export const daysUntil = (date: string, today: string) => Math.round((ms(date) - ms(today)) / DAY);

/** Monday of the week a day falls in. */
export const weekMonday = (d: string) => add(d, -((new Date(ms(d)).getUTCDay() + 6) % 7));

/**
 * What to send today. Monday: the weekly digest with everything due in the next 8 weeks. Other days: only urgent
 * steps (order, ads or a breakout due within 7 days) that were never sent. Mode "weekly" skips the instant emails.
 */
export function pickPrepAlerts(events: PrepEvent[], today: string, sent: Set<string>, mode: "both" | "weekly" | "off"):
  { kind: "digest" | "urgent"; events: PrepEvent[]; key: string } | null {
  if (mode === "off") return null;
  const isMonday = new Date(ms(today)).getUTCDay() === 1;
  const live = events.filter((e) => daysUntil(e.date, today) >= 0 || (e.step === "breakout" && daysUntil(e.date, today) >= -7));
  if (isMonday) {
    const key = `digest:${today}`;
    if (sent.has(key)) return null;
    const list = live.filter((e) => daysUntil(e.date, today) <= 56);
    return list.length ? { kind: "digest", events: list, key } : null;
  }
  if (mode !== "both") return null;
  const urgent = live.filter((e) => (e.step === "order" || e.step === "ads" || e.step === "breakout") && daysUntil(e.date, today) <= 7 && !sent.has(e.key));
  return urgent.length ? { kind: "urgent", events: urgent, key: `urgent:${today}` } : null;
}

// ---------------- AI: ideas per upcoming moment ----------------

export interface PrepIdea { key: string; ideas: string[]; adLine: string }

export const prepIdeasSystem = (marketName: string, language: string, mainShop: string) =>
  `You advise a small e-commerce seller who sells in ${marketName} (own shop plus ${mainShop}) and makes short videos for TikTok and Instagram Reels. Their niches are listed with their keywords.
For each upcoming moment (a shopping day or a rising product from Google Trends), give:
- ideas: 2-3 short, concrete preparation ideas tied to the seller's niches: which product to push, a bundle, a video hook. Plain English, one line each.
- adLine: one short ad headline in ${language} the seller could use.
Use only what is given. Do not invent prices, numbers or supplier names. If a moment does not fit the niches, say what small thing still fits, or "Skip: does not fit your niches".`;

export const PREP_IDEAS_SCHEMA = {
  type: "object",
  properties: { moments: { type: "array", items: { type: "object", properties: { key: { type: "string" }, ideas: { type: "array", items: { type: "string" } }, adLine: { type: "string" } }, required: ["key", "ideas", "adLine"] } } },
  required: ["moments"],
} as const;

export function parsePrepIdeas(raw: unknown, keys: string[]): PrepIdea[] {
  const known = new Set(keys);
  const list = (raw as { moments?: unknown })?.moments;
  if (!Array.isArray(list)) throw new Error("No moments in the answer");
  const out: PrepIdea[] = [];
  for (const m of list) {
    const key = typeof m?.key === "string" ? m.key : "";
    if (!known.has(key)) continue;
    const ideas = Array.isArray(m.ideas) ? m.ideas.filter((x: unknown): x is string => typeof x === "string" && x.trim().length > 0).map((x: string) => x.trim().slice(0, 220)).slice(0, 3) : [];
    const adLine = typeof m.adLine === "string" ? m.adLine.trim().slice(0, 120) : "";
    if (ideas.length || adLine) out.push({ key, ideas, adLine });
  }
  return out;
}
