// $ODDS holder tiers: read-only balance lookup, no wallet connection.
import fs from "node:fs";
import path from "node:path";
import { JsonRpcProvider, FetchRequest, Contract, isAddress, formatUnits, id as topicId, getAddress } from "ethers";
import { rawRequest } from "./net.js";

const TOKEN_FILE = path.resolve(process.env.ODDITY_DATA || process.env.Vernier_DATA || "data", "token.json");
export const TIERS = [
  { id: "visitor", name: "Visitor", min: 0, aiPerDay: 3 },
  { id: "reader", name: "Reader", min: 1_000_000, aiPerDay: 15 },
  { id: "augur", name: "Augur", min: 5_000_000, aiPerDay: 60 },
];

export function token() {
  try {
    const t = JSON.parse(fs.readFileSync(TOKEN_FILE, "utf8"));
    return isAddress(t.ca || "") ? { ca: t.ca, symbol: t.symbol || "ODDS", decimals: t.decimals ?? 18 } : null;
  } catch {
    return null;
  }
}

let provider = null;
const balCache = new Map();
// The chain RPC goes through our DoH transport, so a rewritten ISP DNS answer cannot break it.
const rpc = () => {
  if (provider) return provider;
  const req = new FetchRequest(process.env.RH_RPC_URL || "https://rpc.mainnet.chain.robinhood.com");
  req.timeout = 15000;
  req.getUrlFunc = (r) => rawRequest(r.url, { method: r.method, headers: r.headers, body: r.body ? Buffer.from(r.body) : null, timeout: 15000 });
  return (provider = new JsonRpcProvider(req, Number(process.env.CHAIN_ID || 4663), { staticNetwork: true }));
};

/* Burn pass: burn BURN_MIN $ODDS to the dead address, paste the tx, get the top tier for 7 days. */
export const BURN_MIN = Number(process.env.BURN_MIN || 100_000);
export const BURN_DAYS = Number(process.env.BURN_DAYS || 7);
const BURN_FILE = path.resolve(process.env.ODDITY_DATA || process.env.Vernier_DATA || "data", "burns.json");
const DEAD = ["0x000000000000000000000000000000000000dead", "0x0000000000000000000000000000000000000000"];
const TRANSFER = topicId("Transfer(address,address,uint256)");
function loadBurns() {
  try {
    return JSON.parse(fs.readFileSync(BURN_FILE, "utf8"));
  } catch {
    return [];
  }
}
function saveBurns(b) {
  fs.mkdirSync(path.dirname(BURN_FILE), { recursive: true });
  fs.writeFileSync(BURN_FILE, JSON.stringify(b, null, 1));
}
export function activePass(wallet) {
  if (!isAddress(wallet || "")) return null;
  const w = wallet.toLowerCase();
  return loadBurns().filter((b) => b.burner === w && b.expires > Date.now()).sort((a, b) => b.expires - a.expires)[0] || null;
}
export function recentBurns(limit = 20) {
  return loadBurns().sort((a, b) => b.at - a.at).slice(0, limit);
}
const claiming = new Set();
export async function claimBurn(txHash) {
  const key = String(txHash || "").toLowerCase();
  if (claiming.has(key)) throw Object.assign(new Error("This burn is already being checked."), { status: 409 });
  claiming.add(key);
  try {
    return await claimBurnOnce(txHash);
  } finally {
    claiming.delete(key);
  }
}

async function claimBurnOnce(txHash) {
  const t = token();
  if (!t) throw Object.assign(new Error("$ODDS is not live yet, so there is nothing to burn."), { status: 409 });
  if (!/^0x[0-9a-fA-F]{64}$/.test(txHash || "")) throw Object.assign(new Error("Paste a full transaction hash (0x + 64 characters)."), { status: 400 });
  const burns = loadBurns();
  const tx = txHash.toLowerCase();
  if (burns.some((b) => b.tx === tx)) throw Object.assign(new Error("This burn was already used for a pass."), { status: 409 });
  const r = await rpc().getTransactionReceipt(tx);
  if (!r || r.status !== 1) throw Object.assign(new Error("Transaction not found or it failed on Robinhood Chain."), { status: 404 });
  let burner = null;
  let amount = 0;
  for (const log of r.logs) {
    if (log.address.toLowerCase() !== t.ca.toLowerCase() || log.topics[0] !== TRANSFER || log.topics.length < 3) continue;
    const to = "0x" + log.topics[2].slice(26);
    if (!DEAD.includes(to.toLowerCase())) continue;
    burner = getAddress("0x" + log.topics[1].slice(26)).toLowerCase();
    amount += Number(formatUnits(BigInt(log.data), t.decimals));
  }
  if (!burner) throw Object.assign(new Error("No $ODDS transfer to the dead address in this transaction."), { status: 422 });
  if (amount < BURN_MIN) throw Object.assign(new Error(`Burned ${Math.round(amount).toLocaleString("en-US")}; a pass needs ${BURN_MIN.toLocaleString("en-US")}.`), { status: 422 });
  const block = await rpc().getBlock(r.blockNumber);
  // A burn buys BURN_DAYS from the moment it happened, stacked after any pass still running.
  const at = (block?.timestamp || Date.now() / 1000) * 1000;
  const start = Math.max(at, activePass(burner)?.expires || 0);
  const expires = start + BURN_DAYS * 86_400_000;
  if (expires <= Date.now()) throw Object.assign(new Error(`This burn is older than ${BURN_DAYS} days, so its pass has already run out. Burn again for a new pass.`), { status: 422 });
  const rec = { tx, burner, amount, at, expires };
  burns.push(rec);
  saveBurns(burns);
  balCache.clear();
  return rec;
}

export async function tierOf(wallet) {
  const t = token();
  if (wallet && DEAD.includes(String(wallet).toLowerCase())) wallet = "";
  if (!t || !isAddress(wallet || "")) return { ...TIERS[0], balance: 0, wallet: isAddress(wallet || "") ? wallet : null };
  const key = `${t.ca}:${wallet.toLowerCase()}`;
  const hit = balCache.get(key);
  let balance;
  if (hit && hit.until > Date.now()) balance = hit.balance;
  else {
    const c = new Contract(t.ca, ["function balanceOf(address) view returns (uint256)"], rpc());
    balance = Number(formatUnits(await c.balanceOf(wallet), t.decimals));
    balCache.set(key, { balance, until: Date.now() + 5 * 60_000 });
  }
  let tier = [...TIERS].reverse().find((x) => balance >= x.min) || TIERS[0];
  const pass = activePass(wallet);
  if (pass) tier = TIERS[TIERS.length - 1];
  return { ...tier, balance, wallet, pass };
}

// Per-day quota keyed by wallet or IP.
const usage = new Map();
export function takeQuota(key, limit) {
  const day = new Date().toISOString().slice(0, 10);
  const k = `${day}:${key}`;
  const used = usage.get(k) || 0;
  if (used >= limit) return { ok: false, used, limit };
  usage.set(k, used + 1);
  if (usage.size > 20000) for (const kk of usage.keys()) if (!kk.startsWith(day)) usage.delete(kk);
  return { ok: true, used: used + 1, limit };
}

export function refundQuota(key) {
  const k = `${new Date().toISOString().slice(0, 10)}:${key}`;
  const used = usage.get(k) || 0;
  if (used > 0) usage.set(k, used - 1);
}
