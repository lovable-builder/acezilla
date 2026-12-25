import { LEVEL_LABEL, RADAR_CATEGORIES, WINDOW_LABEL, type RadarLevel, type RadarWindow, type RiseShape } from "@acezilla/models";
import { int } from "@/lib/format";

const MONTH = ["", "January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
export const CAT = new Map(RADAR_CATEGORIES.map((c) => [c.id, c.name]));

export interface RadarRow {
  term: string; en: string | null; product: boolean | null; product_category: string | null; fits: boolean | null; level: RadarLevel; status: string;
  best_growth: number; breakout: boolean; windows: RadarWindow[]; category_ids: number[]; days_seen: number; first_seen: string; last_seen: string; shape: RiseShape | null;
}

export const growthText = (r: Pick<RadarRow, "breakout" | "best_growth">) => (r.breakout ? "Breakout (over +5,000%)" : `+${int(r.best_growth)}%`);

/** One plain sentence on why the radar flagged it. */
export function radarWhy(r: RadarRow): string {
  const parts: string[] = [`Google searches ${growthText(r)} in the ${r.windows.map((w) => WINDOW_LABEL[w]).join(" and ")}`];
  if (r.days_seen > 1) parts.push(`on the rising list ${r.days_seen} days`);
  if (r.category_ids.length > 1) parts.push(`in ${r.category_ids.length} categories`);
  const s = r.shape;
  if (s?.kind === "new" && s.vsNormal !== null) parts.push(s.vsNormal >= 10 ? "barely searched before this year" : `${s.vsNormal}× its usual level for this time of year`);
  if (s?.kind === "seasonal") parts.push(`its normal yearly rise${s.peakMonth ? `, usually peaks in ${MONTH[s.peakMonth]}` : ""}`);
  if (s?.kind === "cooling") parts.push("already falling back from its peak (a fad fading)");
  if (s?.yoyPct !== null && s?.yoyPct !== undefined && s.kind !== "cooling") parts.push(s.yoyPct >= 999 ? "new compared with a year ago" : `${s.yoyPct >= 0 ? "+" : ""}${s.yoyPct}% against the same weeks last year`);
  return `${parts.join("; ")}.`;
}

const LEVEL_CLS: Record<RadarLevel, string> = { breaking_out: "rd-hot", spike: "rd-spike", rising: "rd-rise", seasonal: "rd-season", cooling: "rd-cool", quiet: "rd-quiet" };
export function LevelTag({ level }: { level: RadarLevel }) { return <span className={`rd-level ${LEVEL_CLS[level]}`}>{LEVEL_LABEL[level]}</span>; }

