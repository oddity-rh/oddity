import test from "node:test";
import assert from "node:assert/strict";
import { leafHash, buildTree, proofFor, verifyProof } from "../ledger.js";
import { parseCryptoQuestion, windowStart, _test } from "../models/crypto.js";
import { findLadderBreaks, edgeAgainstBook, kellyStake } from "../models/structure.js";

test("merkle proofs verify for every leaf and fail on tamper", () => {
  const leaves = Array.from({ length: 7 }, (_, i) => ({ hour: 1795356000, conditionId: "0x" + String(i + 1).padStart(64, "0"), fairBps: 1000 + i, crowdBps: 2000 + i }));
  const hashes = leaves.map(leafHash);
  const { root, layers } = buildTree(hashes);
  hashes.forEach((h, i) => assert.ok(verifyProof(h, proofFor(layers, i), root)));
  const bad = leafHash({ ...leaves[3], fairBps: leaves[3].fairBps + 100 });
  assert.equal(verifyProof(bad, proofFor(layers, 3), root), false);
});

test("question parser reads amounts without eating words", () => {
  assert.deepEqual(parseCryptoQuestion("Will Ethereum dip to $500 by December 31, 2026?"), { asset: "ETH", kind: "down", level: 500 });
  assert.equal(parseCryptoQuestion("Will Bitcoin hit $100k by 2027?").level, 100000);
  assert.equal(parseCryptoQuestion("Will Ethereum hit $1,000 or $3,000 first?"), null);
});

test("window start for week titles lands on an hour boundary", () => {
  assert.equal(windowStart("What price will Bitcoin hit November 16-22?", null) % 3600, 0);
});

test("barrier probabilities behave", () => {
  const { pTouchUp, pAbove } = _test;
  assert.ok(pTouchUp(100, 110, 0.6, 0.1) > pAbove(100, 110, 0.6, 0.1));
  assert.ok(Math.abs(pTouchUp(100, 110, 0.6, 0.1) - 2 * pAbove(100, 110, 0.6, 0.1)) < 0.05); // reflection principle
});

test("ladder break: harder rung priced above easier rung", () => {
  const mk = (id, label, bid, ask) => ({ id, label, question: `Will Bitcoin reach $${label}?`, bid, ask, yes: (bid + ask) / 2, acceptingOrders: true, liquidity: 1000, volume24h: 1 });
  const ev = { id: "e", title: "t", url: "u", domain: {}, markets: [mk("a", "↑ 95,000", 0.2, 0.22), mk("b", "↑ 100,000", 0.3, 0.31)] };
  const b = findLadderBreaks(ev);
  assert.equal(b.length, 1);
  assert.equal(b[0].easier.id, "a");
  assert.ok(Math.abs(b[0].lockedProfit - 0.08) < 1e-9);
});

test("edge uses the executable side of the book; kelly is capped", () => {
  const e = edgeAgainstBook(0.6, { bid: 0.48, ask: 0.5 });
  assert.equal(e.side, "YES");
  assert.ok(Math.abs(e.edge - 0.1) < 1e-9);
  assert.ok(kellyStake({ winProb: 0.99, price: 0.1 }).pct <= 0.1);
});
