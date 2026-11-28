import test from "node:test";
import assert from "node:assert/strict";
import { calibrate } from "../models/actuarial.js";

const m = { yes: 0.3, bid: 0.29, ask: 0.31, liquidity: 20000, volume24h: 5000, change1d: 0.06, daysLeft: 3 };
const ev = { markets: [m] };

test("earned weight scales the move away from the market price", () => {
  const full = calibrate(m, ev, 1);
  const half = calibrate(m, ev, 0.5);
  const none = calibrate(m, ev, 0);
  assert.equal(full.fair, full.raw);
  assert.ok(Math.abs(half.fair - (m.yes + (full.raw - m.yes) / 2)) < 1e-9);
  assert.equal(none.fair, m.yes);
  assert.equal(half.raw, full.raw);
});

test("weight defaults to full", () => {
  assert.equal(calibrate(m, ev).fair, calibrate(m, ev, 1).fair);
});
