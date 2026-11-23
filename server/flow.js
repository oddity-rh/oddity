// Order book, price history, trades and holders from Polymarket's CLOB and Data API (v2).
import { getJson } from "./net.js";

const CLOB = "https://clob.polymarket.com";
const DATA = "https://data-api.polymarket.com/v2";
const cache = new Map();

async function fetchRetry(url, tries = 3) {
  let err;
  for (let i = 0; i < tries; i++) {
    try {
      return await getJson(url, { timeout: 15000 });
    } catch (e) {
      err = e;
      await new Promise((r) => setTimeout(r, 250 * (i + 1)));
    }
  }
  throw err;
}
async function cached(key, ttl, fn) {
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < ttl) return hit.value;
  const value = await fn();
  cache.set(key, { at: Date.now(), value });
  if (cache.size > 2000) for (const [k, v] of cache) if (Date.now() - v.at > 600_000) cache.delete(k);
  return value;
}

const RANGES = { "1d": { interval: "1d", fidelity: 5 }, "1w": { interval: "1w", fidelity: 30 }, "1m": { interval: "1m", fidelity: 180 }, all: { interval: "max", fidelity: 720 } };

export function history(m, range = "1w") {
  const r = RANGES[range] || RANGES["1w"];
  const token = m.tokens?.[0];
  if (!token) return Promise.resolve([]);
  return cached(`h:${token}:${range}`, 120_000, async () => {
    const j = await fetchRetry(`${CLOB}/prices-history?market=${token}&interval=${r.interval}&fidelity=${r.fidelity}`);
    return (j.history || []).map((x) => ({ t: x.t, p: Number(x.p) })).filter((x) => Number.isFinite(x.p));
  });
}

// YES-token book. Buying NO walks the YES bids (NO price = 1 - bid).
export function book(m) {
  const token = m.tokens?.[0];
  if (!token) return Promise.resolve(null);
  return cached(`b:${token}`, 15_000, async () => {
    const j = await fetchRetry(`${CLOB}/book?token_id=${token}`);
    const lv = (a) => (a || []).map((x) => ({ price: Number(x.price), size: Number(x.size) })).filter((x) => x.size > 0 && x.price > 0 && x.price < 1);
    const asks = lv(j.asks).sort((a, b) => a.price - b.price);
    const bids = lv(j.bids).sort((a, b) => b.price - a.price);
    return { asks: asks.slice(0, 60), bids: bids.slice(0, 60), tick: Number(j.tick_size) || 0.01, minOrder: Number(j.min_order_size) || 0, at: Number(j.timestamp) || Date.now() };
  });
}

const who = (x) => ({ wallet: x.proxy_wallet, name: x.name && !/^0x/i.test(x.name) ? x.name : x.pseudonym || `${x.proxy_wallet.slice(0, 6)}…${x.proxy_wallet.slice(-4)}` });

function mapTrade(x) {
  return { ...who(x), side: x.side, outcome: x.outcome, outcomeIndex: x.outcome_index, size: Number(x.size), price: Number(x.price), usd: Number(x.size) * Number(x.price), t: x.timestamp, conditionId: x.condition_id, title: x.title, eventSlug: x.event_slug, slug: x.slug, tx: x.transaction_hash };
}

export function trades(m, limit = 40) {
  return cached(`t:${m.conditionId}`, 30_000, async () => {
    const j = await fetchRetry(`${DATA}/trades?condition=${m.conditionId}&limit=${limit}`);
    return (j.data || []).map(mapTrade);
  });
}

export function holders(m) {
  return cached(`ho:${m.conditionId}`, 120_000, async () => {
    const j = await fetchRetry(`${DATA}/holders?condition=${m.conditionId}&limit=10`);
    return (j.data || []).map((g) => {
      const idx = g.holders?.[0]?.outcome_index ?? (g.token_id === m.tokens?.[0] ? 0 : 1);
      return { outcome: m.outcomes?.[idx] || (idx === 0 ? "Yes" : "No"), outcomeIndex: idx, holders: (g.holders || []).map((h) => ({ ...who(h), shares: Number(h.amount) })) };
    }).sort((a, b) => a.outcomeIndex - b.outcomeIndex);
  });
}

// Large trades across all of Polymarket.
export function bigTrades(min = 1000) {
  return cached(`flow:${min}`, 45_000, async () => {
    const j = await fetchRetry(`${DATA}/trades?limit=300&filterType=CASH&filterAmount=${min}`);
    return (j.data || []).map(mapTrade);
  });
}
