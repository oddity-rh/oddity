import test from "node:test";
import assert from "node:assert/strict";
import { calibrate, negRiskAudit, kellySlate, traps, trapScore, kellySizing } from "../models/actuarial.js";

const mk = (o = {}) => ({ id: "1", question: "Q?", yes: 0.5, bid: 0.49, ask: 0.51, spread: 0.02, liquidity: 50_000, volume24h: 10_000, change1d: 0, daysLeft: 30, description: "", outcomes: ["Yes", "No"], acceptingOrders: true, ...o });

test("calibrator: flat market stays put and is efficient", () => {
  const c = calibrate(mk(), { markets: [mk()] });
  assert.ok(Math.abs(c.fair - 0.5) < 0.005);
  assert.equal(c.verdict, "efficient");
  assert.equal(c.factors.length, 4);
});

test("calibrator: sharp 24h jump on a busy book partly reverses and caps at 8.5 pts", () => {
  const m = mk({ yes: 0.7, bid: 0.69, ask: 0.71, change1d: 0.5, volume24h: 200_000, liquidity: 20_000 });
  const c = calibrate(m, { markets: [m] });
  const rev = c.factors.find((f) => f.id === "move_reversal").value;
  assert.equal(Number(rev.toFixed(4)), -0.085);
  assert.ok(c.fair < 0.7);
});

test("calibrator: wide spread with a small edge is a spread trap", () => {
  const m = mk({ yes: 0.5, bid: 0.44, ask: 0.56, spread: 0.12 });
  assert.equal(calibrate(m, { markets: [m] }).verdict, "spread_trap");
});

test("outcome sums: closed set under $1 is a buy-set arb", () => {
  const legs = [0.3, 0.3, 0.3].map((p, i) => mk({ id: String(i), yes: p, bid: p - 0.01, ask: p }));
  const a = negRiskAudit({ id: "e", title: "E", negRisk: true, negRiskAugmented: false, markets: legs });
  assert.equal(a.verdict, "buy_set");
  assert.ok(Math.abs(a.buySetEdge - 0.1) < 1e-9);
});

test("outcome sums: open list prices an unlisted outcome", () => {
  const legs = [0.4, 0.3, 0.2].map((p, i) => mk({ id: String(i), yes: p, bid: p - 0.02, ask: p + 0.02 }));
  const a = negRiskAudit({ id: "e", title: "E", negRisk: true, negRiskAugmented: true, markets: legs });
  assert.equal(a.verdict, "field_implied");
  assert.ok(Math.abs(a.field - 0.1) < 1e-9);
});

test("slate: same-topic picks are shrunk and the total respects the cap", () => {
  const legs = Array.from({ length: 4 }, (_, i) => ({ id: String(i), question: "q", domain: { id: "crypto" }, side: "YES", entry: 0.3, winProb: 0.6, yes: 0.3, fair: 0.6 }));
  const s = kellySlate(legs, { bankroll: 1000, cap: 0.2 });
  assert.equal(s.legs[0].haircut, 0.5);
  assert.ok(s.totalPct <= 0.2 + 1e-9);
  assert.ok(s.capped);
});

test("traps: thin book and wide spread score high", () => {
  const t = traps(mk({ liquidity: 3000, spread: 0.08, bid: 0.46, ask: 0.54 }));
  assert.deepEqual(t.map((x) => x.code).sort(), ["thin_book", "wide_spread"]);
  assert.equal(trapScore(t).verdict, "high");
});

test("kelly sizing pays half the spread", () => {
  const k = kellySizing({ fair: 0.6, crowd: 0.5, spread: 0.02 });
  assert.equal(k.side, "YES");
  assert.ok(Math.abs(k.entry - 0.51) < 1e-9);
});

import { findLadderBreaks } from "../models/structure.js";
test("date ladders use the deadline in the question, not a shared endDate", () => {
  const mk = (id, q, label, bid, ask) => ({ id, question: q, label, bid, ask, yes: (bid + ask) / 2, acceptingOrders: true, end: "2027-07-01T03:59:00Z", liquidity: 1000, volume24h: 100 });
  const ev = { id: "e", title: "Next government formed by...?", markets: [mk("a", "Next government formed by November 30, 2026?", "November 30, 2026", 0.028, 0.029), mk("b", "Next government formed by June 30, 2027?", "June 30, 2027", 0.8, 0.83)] };
  assert.equal(findLadderBreaks(ev).length, 0);
  // A real break: the later deadline priced below the earlier one.
  ev.markets[1].bid = 0.01; ev.markets[1].ask = 0.015;
  ev.markets[0].bid = 0.2; ev.markets[0].ask = 0.21;
  const b = findLadderBreaks(ev);
  assert.equal(b.length, 1);
  assert.equal(b[0].easier.id, "b");
});
