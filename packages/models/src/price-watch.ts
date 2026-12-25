/**
 * Competitor price changes and stock-outs, from two scans of the same keyword on one marketplace. An offer that sold well
 * and is gone from the results has usually sold out or ended: that week its buyers look elsewhere, a good moment to push ads.
 * A competitor raising its price makes yours look cheaper; one cutting it makes your clicks convert less.
 */
export interface WatchOffer { id: string; name?: string | null; price?: number | null; sold?: number | null; url?: string | null }
export interface PriceMove { id: string; name: string; url: string | null; before: number; after: number; changePct: number }
export interface GoneOffer { id: string; name: string; url: string | null; price: number | null; sold: number | null }
export interface PriceWatch { since: string; raised: PriceMove[]; cut: PriceMove[]; gone: GoneOffer[]; newOffers: number }

/** A price change counts from 5%: smaller ones are rounding, coupons or delivery noise. */
export const PRICE_MOVE = 0.05;

export function priceWatch(prev: WatchOffer[], latest: WatchOffer[], since: string, scanDepth = 60): PriceWatch {
  const now = new Map(latest.map((o) => [o.id, o]));
  const before = new Map(prev.map((o) => [o.id, o]));
  const moves: PriceMove[] = [];
  for (const o of latest) {
    const p = before.get(o.id);
    if (!p || !p.price || !o.price) continue;
    const ch = (o.price - p.price) / p.price;
    if (Math.abs(ch) >= PRICE_MOVE) moves.push({ id: o.id, name: o.name || p.name || o.id, url: o.url ?? p.url ?? null, before: p.price, after: o.price, changePct: Math.round(ch * 1000) / 10 });
  }
  // Only offers that really sold count as "gone": a slow offer dropping off page one says nothing. Offers from the bottom of the
  // last scan may just have been pushed past what was read, so only the top half of the previous results is judged.
  const judged = prev.slice(0, Math.max(1, Math.floor(Math.min(prev.length, scanDepth) / 2)));
  const gone = judged.filter((o) => !now.has(o.id) && (o.sold ?? 0) > 0).map((o) => ({ id: o.id, name: o.name || o.id, url: o.url ?? null, price: o.price ?? null, sold: o.sold ?? null }))
    .sort((a, b) => (b.sold ?? 0) - (a.sold ?? 0));
  return {
    since,
    raised: moves.filter((m) => m.changePct > 0).sort((a, b) => b.changePct - a.changePct),
    cut: moves.filter((m) => m.changePct < 0).sort((a, b) => a.changePct - b.changePct),
    gone,
    newOffers: latest.filter((o) => !before.has(o.id)).length,
  };
}
