// Traders and wallets from Polymarket's public Data API (v2): leaderboard, biggest wins,
// and a full portfolio check for any wallet, scored against Vernier's own prices.
import { getJson } from "./net.js";
import * as engine from "./engine.js";

const DATA = "https://data-api.polymarket.com/v2";
const cache = new Map();
const isWallet = (w) => /^0x[0-9a-fA-F]{40}$/.test(w || "");

async function fetchRetry(url, tries = 3) {
  let err;
  for (let i = 0; i < tries; i++) {
    try {
      return await getJson(url, { timeout: 15000 });
    } catch (e) {
      err = e;
      await new Promise((r) => setTimeout(r, 300 * (i + 1)));
    }
  }
  throw err;
}
async function cached(key, ttl, fn) {
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < ttl) return hit.value;
  const value = await fn();
  cache.set(key, { at: Date.now(), value });
  if (cache.size > 800) for (const [k, v] of cache) if (Date.now() - v.at > 900_000) cache.delete(k);
  return value;
}
const num = (v) => (Number.isFinite(Number(v)) ? Number(v) : 0);
const short = (w) => `${w.slice(0, 6)}…${w.slice(-4)}`;
const nameOf = (n, w) => (n && !/^0x[0-9a-f]{20,}/i.test(n) ? n : short(w));

export const PERIODS = ["day", "week", "month", "all"];
export const CATEGORIES = ["overall", "politics", "crypto", "sports", "economics", "tech", "culture", "finance", "weather"];

export function leaderboard({ period = "week", category = "overall", sort = "pnl", limit = 50 } = {}) {
  const p = PERIODS.includes(period) ? period : "week";
  const c = CATEGORIES.includes(category) ? category : "overall";
  const s = sort === "volume" ? "vol" : "pnl";
  return cached(`lb:${p}:${c}:${s}:${limit}`, 300_000, async () => {
    const j = await fetchRetry(`${DATA}/leaderboard?time_period=${p}&category=${c}&sort_by=${s}&limit=${limit}`);
    return (j.data || []).map((x) => ({ rank: x.rank, wallet: x.user_id, name: nameOf(x.user_name, x.user_id), x: x.x_username || null, verified: Boolean(x.verified), pnl: num(x.pnl), volume: num(x.volume), roi: num(x.volume) > 0 ? num(x.pnl) / num(x.volume) : null }));
  });
}

export function biggestWins({ period = "week", category = "overall", limit = 20 } = {}) {
  const p = PERIODS.includes(period) ? period : "week";
  const c = CATEGORIES.includes(category) ? category : "overall";
  return cached(`bw:${p}:${c}`, 300_000, async () => {
    const j = await fetchRetry(`${DATA}/biggest-winners?time_period=${p}&category=${c}&limit=${limit}`);
    return (j.data || []).map((x) => ({ wallet: x.user_id, name: nameOf(x.user_name?.replace(/-\d+$/, ""), x.user_id), pnl: num(x.pnl), staked: num(x.initial_value), paid: num(x.final_value), multiple: num(x.initial_value) > 0 ? num(x.final_value) / num(x.initial_value) : null, at: x.resolved_at, title: x.event_title, url: `https://polymarket.com/event/${x.event_slug}`, conditionId: x.condition_id }));
  });
}

// The set of wallets in this month's top 200 by profit, used to badge holders and trades.
export async function smartSet() {
  return cached("smart", 900_000, async () => {
    const rows = await leaderboard({ period: "month", sort: "pnl", limit: 200 }).catch(() => []);
    return new Map(rows.map((r) => [r.wallet.toLowerCase(), r.rank]));
  });
}

function mapPosition(x) {
  const m = engine.marketByCondition(x.condition_id);
  const row = m ? engine.fairFor(m) : null;
  const idx = num(x.outcome_index);
  // Vernier's chance that this position pays, and whether we would hold it.
  const winP = row?.fair == null ? null : idx === 0 ? row.fair : 1 - row.fair;
  const price = num(x.current_price);
  return {
    marketId: m?.id || null,
    title: x.title,
    url: `https://polymarket.com/event/${x.event_slug}`,
    outcome: x.outcome,
    outcomeIndex: idx,
    shares: num(x.current_size),
    avgPrice: num(x.avg_price),
    price,
    cost: num(x.total_cost_usdc),
    value: num(x.current_value),
    pnl: num(x.total_pnl),
    unrealized: num(x.unrealized_pnl),
    realized: num(x.realized_pnl),
    end: x.end_date || null,
    status: x.status,
    redeemable: Boolean(x.redeemable),
    mergeable: Boolean(x.mergeable),
    model: row?.model || null,
    vernierWin: winP,
    // Worth per share to keep holding, by our number: our chance minus today's price.
    holdEdge: winP == null ? null : winP - price,
  };
}

export function wallet(address) {
  if (!isWallet(address)) return Promise.reject(Object.assign(new Error("Paste a Polymarket wallet address (0x + 40 characters). Find it on the profile page."), { status: 400 }));
  const w = address.toLowerCase();
  return cached(`w:${w}`, 60_000, async () => {
    const [stats, value, open, redeem, pnl, rank] = await Promise.all([
      fetchRetry(`${DATA}/user-stats?user=${w}`).catch(() => null),
      fetchRetry(`${DATA}/value?user=${w}`).catch(() => null),
      fetchRetry(`${DATA}/positions?user=${w}&status=OPEN&limit=200&sort_by=current_value&sort_direction=desc`).catch(() => ({ data: [] })),
      fetchRetry(`${DATA}/positions?user=${w}&status=REDEEMABLE&limit=100`).catch(() => ({ data: [] })),
      fetchRetry(`${DATA}/user-pnl?user=${w}&interval=1m&fidelity=1d`).catch(() => null),
      smartSet(),
    ]);
    const s = stats?.data || {};
    const a = s.all_time_pnl || {};
    if (!s.proxy_wallet && !(open.data || []).length) throw Object.assign(new Error("No Polymarket activity found for this address. Use the wallet shown on your Polymarket profile, not your login wallet."), { status: 404 });
    const positions = (open.data || []).map(mapPosition);
    const redeemable = (redeem.data || []).map(mapPosition).filter((p) => p.value > 0.01);
    const scored = positions.filter((p) => p.holdEdge != null);
    return {
      wallet: w,
      name: nameOf(open.data?.[0]?.name || redeem.data?.[0]?.name, w),
      joined: s.join_date || null,
      trades: num(s.trades),
      biggestWin: num(s.biggest_win),
      value: num(value?.data?.value),
      pnl: {
        total: num(a.economic_pnl),
        trading: num(a.trade_pnl),
        realized: num(a.realized_pnl),
        unrealized: num(a.unrealized_pnl),
        rewards: num(a.reward_income),
        rebates: num(a.maker_rebate) + num(a.taker_rebate),
        holdingYield: num(a.yield_income),
        fees: num(a.fees_paid),
        volume: num(a.volume_usdc),
      },
      monthRank: rank.get(w) || null,
      series: (pnl?.data?.points || []).map((p) => ({ t: p.timestamp, pnl: num(p.economic_pnl ?? num(p.realized_pnl) + num(p.unrealized_pnl)) })),
      positions,
      redeemable,
      openValue: positions.reduce((t, p) => t + p.value, 0),
      redeemValue: redeemable.reduce((t, p) => t + p.value, 0),
      scored: scored.length,
      agree: scored.filter((p) => p.holdEdge >= 0.02).length,
      disagree: scored.filter((p) => p.holdEdge <= -0.02).length,
      endingSoon: positions.filter((p) => p.end && Date.parse(p.end) - Date.now() < 3 * 86_400_000).length,
    };
  });
}

// Holders of one market with their profit on it, badged when they rank in this month's top 200.
export function smartHolders(m) {
  return cached(`sh:${m.conditionId}`, 120_000, async () => {
    const [j, smart] = await Promise.all([fetchRetry(`${DATA}/holders?condition=${m.conditionId}&limit=12&include_pnl=true`), smartSet()]);
    const sides = (j.data || []).map((g) => {
      const idx = g.holders?.[0]?.outcome_index ?? (g.token_id === m.tokens?.[0] ? 0 : 1);
      return {
        outcome: m.outcomes?.[idx] || (idx === 0 ? "Yes" : "No"),
        outcomeIndex: idx,
        holders: (g.holders || []).map((h) => ({ wallet: h.proxy_wallet, name: nameOf(h.name || h.pseudonym, h.proxy_wallet), shares: num(h.amount), avgPrice: num(h.avg_price), pnl: num(h.total_pnl), smartRank: smart.get(String(h.proxy_wallet).toLowerCase()) || null })),
      };
    });
    sides.sort((a, b) => a.outcomeIndex - b.outcomeIndex);
    // Money from top-ranked wallets on each side, in shares at the current price.
    const smartMoney = sides.map((sd) => ({ outcome: sd.outcome, wallets: sd.holders.filter((h) => h.smartRank).length, shares: sd.holders.filter((h) => h.smartRank).reduce((t, h) => t + h.shares, 0) }));
    return { sides, smartMoney };
  });
}
