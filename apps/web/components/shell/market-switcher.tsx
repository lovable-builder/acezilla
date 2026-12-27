"use client";
import { useFormStatus } from "react-dom";
import { switchMarket } from "@/app/actions";

export interface MarketChoice { code: string; flag: string; name: string }

function Flag({ m, on }: { m: MarketChoice; on: boolean }) {
  const { pending, data } = useFormStatus();
  const busy = pending && data?.get("market") === m.code;
  return (
    <button type="submit" name="market" value={m.code} className={`mk-flag${on ? " on" : ""}`} aria-pressed={on} title={`Research ${m.name}`} disabled={pending}>
      <span className="mk-emoji" aria-hidden="true">{m.flag}</span><span>{busy ? "Opening…" : m.name}</span>
    </button>
  );
}

/** The market flags: every research page (market research, competitors, ads, radar, trends, weather) follows the chosen country. */
export function MarketSwitcher({ markets, active }: { markets: MarketChoice[]; active: string }) {
  return (
    <form action={switchMarket} className="mk-switch" aria-label="Market">
      {markets.map((m) => <Flag key={m.code} m={m} on={m.code === active} />)}
    </form>
  );
}
