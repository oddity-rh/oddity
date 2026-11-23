// $VERNIER holder tiers: read-only balance lookup, no wallet connection.
import fs from "node:fs";
import path from "node:path";
import { JsonRpcProvider, Contract, isAddress, formatUnits } from "ethers";

const TOKEN_FILE = path.resolve(process.env.Vernier_DATA || "data", "token.json");
export const TIERS = [
  { id: "visitor", name: "Visitor", min: 0, aiPerDay: 3 },
  { id: "reader", name: "Reader", min: 1_000_000, aiPerDay: 15 },
  { id: "augur", name: "Augur", min: 5_000_000, aiPerDay: 60 },
];

export function token() {
  try {
    const t = JSON.parse(fs.readFileSync(TOKEN_FILE, "utf8"));
    return isAddress(t.ca || "") ? { ca: t.ca, symbol: t.symbol || "Vernier", decimals: t.decimals ?? 18 } : null;
  } catch {
    return null;
  }
}

let provider = null;
const balCache = new Map();

export async function tierOf(wallet) {
  const t = token();
  if (!t || !isAddress(wallet || "")) return { ...TIERS[0], balance: 0, wallet: isAddress(wallet || "") ? wallet : null };
  const key = `${t.ca}:${wallet.toLowerCase()}`;
  const hit = balCache.get(key);
  let balance;
  if (hit && hit.until > Date.now()) balance = hit.balance;
  else {
    provider ||= new JsonRpcProvider(process.env.RH_RPC_URL || "https://rpc.mainnet.chain.robinhood.com", Number(process.env.CHAIN_ID || 4663), { staticNetwork: true });
    const c = new Contract(t.ca, ["function balanceOf(address) view returns (uint256)"], provider);
    balance = Number(formatUnits(await c.balanceOf(wallet), t.decimals));
    balCache.set(key, { balance, until: Date.now() + 5 * 60_000 });
  }
  const tier = [...TIERS].reverse().find((x) => balance >= x.min) || TIERS[0];
  return { ...tier, balance, wallet };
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
