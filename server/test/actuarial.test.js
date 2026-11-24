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
