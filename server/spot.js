// Spot prices, realised volatility and running highs/lows from Coinbase Exchange candles.
import { getJson } from "./net.js";

const CB = "https://api.exchange.coinbase.com";
export const ASSETS = {
  BTC: { product: "BTC-USD", names: /bitcoin|\bbtc\b/i },
  ETH: { product: "ETH-USD", names: /ethereum|\beth\b/i },
  SOL: { product: "SOL-USD", names: /solana|\bsol\b/i },
  XRP: { product: "XRP-USD", names: /\bxrp\b|ripple/i },
  DOGE: { product: "DOGE-USD", names: /dogecoin|\bdoge\b/i },
};

const cache = new Map();
async function cached(key, ttlMs, fn) {
  const hit = cache.get(key);
  if (hit && hit.until > Date.now()) return hit.value;
  if (hit?.pending) return hit.pending;
  const pending = fn().then(
    (value) => (cache.set(key, { value, until: Date.now() + ttlMs }), value),
    (err) => (cache.delete(key), Promise.reject(err))
  );
  cache.set(key, { ...(hit || {}), pending, until: 0 });
  return pending;
}

// Coinbase row: [time, low, high, open, close, volume]
async function candles(product, granularity, startSec, endSec) {
  const q = new URLSearchParams({ granularity: String(granularity), start: new Date(startSec * 1000).toISOString(), end: new Date(endSec * 1000).toISOString() });
  const rows = await getJson(`${CB}/products/${product}/candles?${q}`);
  return (rows || []).sort((a, b) => a[0] - b[0]);
}

export function spot(sym) {
  const a = ASSETS[sym];
  return cached(`spot:${sym}`, 20_000, async () => {
    const t = await getJson(`${CB}/products/${a.product}/ticker`);
    return Number(t.price);
  });
}

function stdevLogReturns(closes) {
  const r = [];
  for (let i = 1; i < closes.length; i++) if (closes[i] > 0 && closes[i - 1] > 0) r.push(Math.log(closes[i] / closes[i - 1]));
  if (r.length < 10) return null;
  const mean = r.reduce((s, x) => s + x, 0) / r.length;
  return Math.sqrt(r.reduce((s, x) => s + (x - mean) ** 2, 0) / (r.length - 1));
}

// Annualised vol: blend of the last ~12 days hourly and ~300 days daily.
export function volatility(sym) {
  const a = ASSETS[sym];
  return cached(`vol:${sym}`, 15 * 60_000, async () => {
    const now = Math.floor(Date.now() / 1000);
    const [h, d] = await Promise.all([candles(a.product, 3600, now - 299 * 3600, now), candles(a.product, 86400, now - 299 * 86400, now)]);
    const sh = stdevLogReturns(h.map((c) => c[4]));
    const sd = stdevLogReturns(d.map((c) => c[4]));
    const short = sh != null ? sh * Math.sqrt(24 * 365) : null;
    const long = sd != null ? sd * Math.sqrt(365) : null;
    const blended = short && long ? Math.sqrt(0.6 * short ** 2 + 0.4 * long ** 2) : short || long;
    return { short, long, sigma: blended };
  });
}

// Highest high and lowest low since startSec (inclusive of the live price).
export function extremesSince(sym, startSec) {
  const a = ASSETS[sym];
  const bucket = Math.floor(startSec / 3600);
  return cached(`ext:${sym}:${bucket}`, 5 * 60_000, async () => {
    const now = Math.floor(Date.now() / 1000);
    if (startSec >= now) return { high: null, low: null };
    const span = now - startSec;
    const gran = span <= 299 * 3600 ? 3600 : span <= 299 * 21600 ? 21600 : 86400;
    const rows = [];
    for (let s = startSec; s < now && rows.length < 2000; s += 299 * gran) {
      rows.push(...(await candles(a.product, gran, s, Math.min(now, s + 299 * gran))));
    }
    if (!rows.length) return { high: null, low: null };
    return { high: Math.max(...rows.map((r) => r[2])), low: Math.min(...rows.map((r) => r[1])) };
  });
}
