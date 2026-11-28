// Forecast ledger: every hour the current model forecasts are hashed into a
// Merkle tree (OpenZeppelin-compatible: double-hashed leaves, sorted pairs).
// When markets settle, forecasts are scored against the outcome (Brier score),
// side by side with the market price at the same moment.
import fs from "node:fs";
import path from "node:path";
import { AbiCoder, keccak256, concat, getBytes, Wallet, JsonRpcProvider, FetchRequest, Contract } from "ethers";
import { rawRequest } from "./net.js";
import { fetchMarketsById, settledOutcome } from "./polymarket.js";

const FILE = path.resolve(process.env.ODDITY_DATA || process.env.Vernier_DATA || "data", "ledger.json");
const coder = AbiCoder.defaultAbiCoder();
// Each hour's leaves live in their own file, so the in-memory ledger stays small.
const SEALS = path.join(path.dirname(FILE), "seals");
const sealFile = (hour) => path.join(SEALS, `${Number(hour)}.json`);
let db = load();

function load() {
  let d;
  try {
    d = JSON.parse(fs.readFileSync(FILE, "utf8"));
  } catch {
    return { epochs: [], forecasts: {} };
  }
  // One-time move of older ledgers: leaves out to seal files, settled forecasts down to the entry that counts.
  let moved = 0;
  for (const e of d.epochs) {
    if (!e.leaves) continue;
    fs.mkdirSync(SEALS, { recursive: true });
    if (!fs.existsSync(sealFile(e.hour))) fs.writeFileSync(sealFile(e.hour), JSON.stringify(e.leaves));
    delete e.leaves;
    moved++;
  }
  // Entries written before entries carried their model: an order-book move can't exceed ~26 points
  // (four capped signals), so anything further from the market price came from the AI panel.
  for (const f of Object.values(d.forecasts)) {
    if (f.model !== "actuarial") continue;
    for (const e of f.entries) if (!e.model && Math.abs(e.fair - e.crowd) > 0.27) e.model = "ai-read";
  }
  for (const f of Object.values(d.forecasts)) if (f.outcome != null) trimSettled(f);
  if (moved) {
    save(d);
    console.log(`[ledger] moved ${moved} seals to ${SEALS}`);
  }
  return d;
}
function trimSettled(f) {
  const e = scoredEntry(f);
  f.entries = e ? [e] : [];
}
function readLeaves(hour) {
  try {
    return JSON.parse(fs.readFileSync(sealFile(hour), "utf8"));
  } catch {
    return null;
  }
}
function save(d = db) {
  fs.mkdirSync(path.dirname(FILE), { recursive: true });
  const tmp = `${FILE}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(d));
  fs.renameSync(tmp, FILE);
}

export function leafHash(l) {
  const inner = keccak256(coder.encode(["uint64", "bytes32", "uint16", "uint16"], [l.hour, l.conditionId, l.fairBps, l.crowdBps]));
  return keccak256(inner);
}
const pairHash = (a, b) => (BigInt(a) < BigInt(b) ? keccak256(concat([a, b])) : keccak256(concat([b, a])));

export function buildTree(hashes) {
  if (!hashes.length) return { root: "0x" + "0".repeat(64), layers: [[]] };
  const layers = [hashes.slice()];
  while (layers.at(-1).length > 1) {
    const prev = layers.at(-1);
    const next = [];
    for (let i = 0; i < prev.length; i += 2) next.push(i + 1 < prev.length ? pairHash(prev[i], prev[i + 1]) : prev[i]);
    layers.push(next);
  }
  return { root: layers.at(-1)[0], layers };
}
export function proofFor(layers, index) {
  const proof = [];
  for (let l = 0; l < layers.length - 1; l++) {
    const sib = index ^ 1;
    if (sib < layers[l].length) proof.push(layers[l][sib]);
    index = Math.floor(index / 2);
  }
  return proof;
}
export function verifyProof(leaf, proof, root) {
  return proof.reduce((h, p) => pairHash(h, p), leaf).toLowerCase() === root.toLowerCase();
}

// Record one forecast snapshot for scoring (called every scan).
export function noteForecast(m, fair, model, raw) {
  const f = (db.forecasts[m.id] ||= { id: m.id, conditionId: m.conditionId, question: m.question, label: m.label, eventTitle: m.eventTitle, url: m.url, end: m.end, model, entries: [], outcome: null });
  const last = f.entries.at(-1);
  const now = Date.now();
  if (last && now - last.t < 50 * 60_000) return; // at most ~hourly
  const e = { t: now, fair: Number(fair.toFixed(4)), crowd: Number(m.yes.toFixed(4)) };
  if (model !== f.model) e.model = model; // the same market can be read by another model later (e.g. the AI panel)
  // The unweighted model output, kept so the weight can be re-learned from what the model itself said.
  if (raw != null && Math.abs(raw - fair) >= 0.0001) e.raw = Number(raw.toFixed(4));
  f.entries.push(e);
  if (f.entries.length > 400) f.entries.splice(0, f.entries.length - 400);
}

export async function sealHour(rows) {
  const hour = Math.floor(Date.now() / 3_600_000) * 3600;
  if (db.epochs.some((e) => e.hour === hour)) return null;
  const leaves = rows
    .filter((r) => /^0x[0-9a-f]{64}$/i.test(r.conditionId || ""))
    .map((r) => ({ hour, marketId: r.id, conditionId: r.conditionId, question: r.question, fairBps: Math.round(r.fair * 10000), crowdBps: Math.round(r.yes * 10000), model: r.model }));
  if (!leaves.length) return null;
  const hashes = leaves.map(leafHash);
  const { root } = buildTree(hashes);
  fs.mkdirSync(SEALS, { recursive: true });
  fs.writeFileSync(sealFile(hour), JSON.stringify(leaves));
  const epoch = { hour, root, count: leaves.length, tx: null, sealedAt: Date.now() };
  db.epochs.unshift(epoch);
  const cutoff = hour - 45 * 86400;
  for (const e of db.epochs) if (e.hour < cutoff) fs.rmSync(sealFile(e.hour), { force: true });
  db.epochs = db.epochs.filter((e) => e.hour >= cutoff);
  save();
  postOnchain(epoch).catch((e) => console.warn("[ledger] onchain post skipped:", e.message));
  return epoch;
}

async function postOnchain(epoch) {
  const key = process.env.SEALER_KEY;
  const addr = process.env.LEDGER_ADDRESS;
  if (!key || !addr) return;
  const req = new FetchRequest(process.env.RH_RPC_URL || "https://rpc.mainnet.chain.robinhood.com");
  req.getUrlFunc = (r) => rawRequest(r.url, { method: r.method, headers: r.headers, body: r.body ? Buffer.from(r.body) : null, timeout: 20000 });
  const provider = new JsonRpcProvider(req, Number(process.env.CHAIN_ID || 4663), { staticNetwork: true });
  const c = new Contract(addr, ["function sealEpoch(uint64 hour, bytes32 root, uint32 count)"], new Wallet(key, provider));
  const tx = await c.sealEpoch(epoch.hour, epoch.root, epoch.count);
  epoch.tx = tx.hash;
  save();
  await tx.wait();
}

export function epochs(limit = 48) {
  return db.epochs.slice(0, limit).map((e) => ({ ...e }));
}
export function epochDetail(hour) {
  const e = db.epochs.find((x) => x.hour === Number(hour));
  const leaves = e && readLeaves(e.hour);
  if (!leaves) return null;
  const hashes = leaves.map(leafHash);
  const { layers, root } = buildTree(hashes);
  return { ...e, root, leaves: leaves.map((l, i) => ({ ...l, hash: hashes[i], proof: proofFor(layers, i) })) };
}

export async function settle() {
  const open = Object.values(db.forecasts).filter((f) => f.outcome == null && f.end && Date.parse(f.end) < Date.now());
  if (!open.length) return 0;
  const raw = await fetchMarketsById(open.map((f) => f.id));
  let n = 0;
  for (const r of raw) {
    const o = settledOutcome(r);
    const f = db.forecasts[String(r.id)];
    if (o == null || !f) continue;
    f.outcome = o;
    f.settledAt = Date.now();
    trimSettled(f);
    n++;
  }
  if (n) save();
  return n;
}

// The forecast that counts is the last one made at least one hour before close.
function scoredEntry(f) {
  const cut = Date.parse(f.end) - 3_600_000;
  const e = f.entries.filter((x) => x.t <= cut);
  return e.at(-1) || null;
}

// Each model earns its weight from its own settled record: the share of its move away
// from the market price that would have scored best so far (0 = follow the market, 1 = full trust).
const MIN_WEIGHT_N = 40;
// Weight while a model has fewer than MIN_WEIGHT_N settled forecasts. The AI panel reads without
// live news, so it starts small and has to earn more.
const START_WEIGHT = { "ai-read": 0.25 };
let weightCache = { key: "", value: {} };
export function modelWeights() {
  const settled = Object.values(db.forecasts).filter((f) => f.outcome != null);
  const key = `${settled.length}`;
  if (weightCache.key === key) return weightCache.value;
  const by = {};
  for (const f of settled) {
    const e = scoredEntry(f);
    if (e) (by[e.model || f.model] ||= []).push({ x: e.raw ?? e.fair, c: e.crowd, o: f.outcome });
  }
  const brier = (rows, a) => rows.reduce((s, r) => s + (r.c + a * (r.x - r.c) - r.o) ** 2, 0) / rows.length;
  const value = {};
  for (const [model, rows] of Object.entries(by)) {
    let alpha = START_WEIGHT[model] ?? 1;
    if (rows.length >= MIN_WEIGHT_N) {
      let best = Infinity;
      for (let i = 0; i <= 20; i++) {
        const b = brier(rows, i / 20);
        if (b < best - 1e-9) (best = b), (alpha = i / 20);
      }
    }
    const model1 = brier(rows, 1), crowd = brier(rows, 0), weighted = brier(rows, alpha);
    value[model] = { n: rows.length, weight: alpha, learning: rows.length < MIN_WEIGHT_N, modelBrier: model1, weightedBrier: weighted, crowdBrier: crowd };
  }
  for (const [model, w] of Object.entries(START_WEIGHT)) value[model] ||= { n: 0, weight: w, learning: true, modelBrier: null, weightedBrier: null, crowdBrier: null };
  weightCache = { key, value };
  return value;
}

export function trackRecord() {
  const rows = [];
  for (const f of Object.values(db.forecasts)) {
    if (f.outcome == null) continue;
    const e = scoredEntry(f);
    if (!e) continue;
    rows.push({ id: f.id, question: f.question, label: f.label, url: f.url, end: f.end, model: e.model || f.model, outcome: f.outcome, fair: e.fair, crowd: e.crowd, t: e.t, modelErr: (e.fair - f.outcome) ** 2, crowdErr: (e.crowd - f.outcome) ** 2 });
  }
  rows.sort((a, b) => Date.parse(b.end) - Date.parse(a.end));
  const n = rows.length;
  const modelBrier = n ? rows.reduce((s, r) => s + r.modelErr, 0) / n : null;
  const crowdBrier = n ? rows.reduce((s, r) => s + r.crowdErr, 0) / n : null;
  const buckets = Array.from({ length: 10 }, (_, i) => ({ from: i / 10, to: (i + 1) / 10, n: 0, avgForecast: 0, hitRate: 0 }));
  for (const r of rows) {
    const b = buckets[Math.min(9, Math.floor(r.fair * 10))];
    b.n++;
    b.avgForecast += r.fair;
    b.hitRate += r.outcome;
  }
  for (const b of buckets) if (b.n) (b.avgForecast /= b.n), (b.hitRate /= b.n);
  const pending = Object.values(db.forecasts).filter((f) => f.outcome == null).length;
  const disagreements = rows.filter((r) => Math.abs(r.fair - r.crowd) >= 0.03);
  const won = disagreements.filter((r) => r.modelErr < r.crowdErr).length;
  return {
    settled: n,
    pending,
    modelBrier,
    crowdBrier,
    skill: n && crowdBrier ? 1 - modelBrier / crowdBrier : null,
    disagreements: disagreements.length,
    disagreementsWon: won,
    models: modelWeights(),
    calls: disagreements.slice(0, 80),
    buckets,
    recent: rows.slice(0, 60),
  };
}

// Forecasts that settled in the last `hours`, scored the same way as the track record.
export function settledSince(hours = 24) {
  const since = Date.now() - hours * 3_600_000;
  const rows = [];
  for (const f of Object.values(db.forecasts)) {
    if (f.outcome == null || !(f.settledAt >= since)) continue;
    const e = scoredEntry(f);
    if (!e) continue;
    rows.push({ id: f.id, question: f.question, url: f.url, end: f.end, model: e.model || f.model, outcome: f.outcome, fair: e.fair, crowd: e.crowd, modelErr: (e.fair - f.outcome) ** 2, crowdErr: (e.crowd - f.outcome) ** 2 });
  }
  return rows.sort((a, b) => Math.abs(b.fair - b.crowd) - Math.abs(a.fair - a.crowd));
}

export function stats() {
  return { epochs: db.epochs.length, forecasts: Object.keys(db.forecasts).length, lastSeal: db.epochs[0]?.sealedAt || null };
}

export function flush() {
  save();
}
