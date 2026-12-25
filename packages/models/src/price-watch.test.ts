import { test } from "node:test";
import assert from "node:assert/strict";
import { priceWatch } from "./price-watch";

test("price moves from 5%, gone = offers that sold in the top half and vanished", () => {
  const prev = [
    { id: "a", name: "A", price: 100, sold: 50 },
    { id: "b", name: "B", price: 200, sold: 30 },
    { id: "c", name: "C", price: 300, sold: 0 },
    { id: "d", name: "D", price: 50, sold: 10 },
    { id: "e", name: "E", price: 80, sold: 5 },
    { id: "f", name: "F", price: 90, sold: 5 },
  ];
  const latest = [
    { id: "a", name: "A", price: 120, sold: 55 },  // +20%
    { id: "c", name: "C", price: 285, sold: 0 },   // −5%
    { id: "d", name: "D", price: 51, sold: 12 },   // +2%: noise
    { id: "x", name: "X", price: 70, sold: 0 },
  ];
  const w = priceWatch(prev, latest, "2027-05-01");
  assert.deepEqual(w.raised.map((m) => [m.id, m.changePct]), [["a", 20]]);
  assert.deepEqual(w.cut.map((m) => [m.id, m.changePct]), [["c", -5]]);
  assert.deepEqual(w.gone.map((g) => g.id), ["b"]); // e and f were in the bottom half; c never sold
  assert.equal(w.newOffers, 1);
});
