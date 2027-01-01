import "server-only";

/**
 * Exchange rates to the workspace currency from the Polish central bank (NBP table A, public, no key; nothing about you is
 * sent). Cached for a day. EUR workspaces convert through PLN. Returns null for a currency when NBP cannot be reached.
 */
const CODES = ["CNY", "USD", "EUR", "GBP"] as const;

async function plnRates(): Promise<Record<string, number> | null> {
  try {
    const res = await fetch("https://api.nbp.pl/api/exchangerates/tables/a/?format=json", { next: { revalidate: 86400 }, headers: { accept: "application/json" } });
    if (!res.ok) return null;
    const [table] = (await res.json()) as { rates: { code: string; mid: number }[] }[];
    const out: Record<string, number> = { PLN: 1 };
    for (const r of table?.rates ?? []) if ((CODES as readonly string[]).includes(r.code) && r.mid > 0) out[r.code] = r.mid;
    return out;
  } catch { return null; }
}

/** How many units of `to` one unit of each currency is worth, e.g. { CNY: 0.55, USD: 3.95, EUR: 4.25, PLN: 1 } for PLN. */
export async function ratesTo(to: string): Promise<Record<string, number>> {
  const pln = await plnRates();
  if (!pln) return { [to]: 1 };
  const base = pln[to];
  if (!base) return { [to]: 1 };
  return Object.fromEntries(Object.entries(pln).map(([c, v]) => [c, v / base]));
}
