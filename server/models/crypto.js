// Price-path model for Polymarket crypto price markets.
//   "reach $X"            -> probability the price touches X before the deadline (barrier)
//   "dip to $X"           -> probability the price touches X from above
//   "above $X on <date>"  -> probability the price ends above X at the deadline
//   "between $A and $B"   -> probability the price ends inside the range
// Log-price follows a driftless (martingale) diffusion; tails are fattened with a
// two-regime mix: 90% normal volatility, 10% stressed volatility (1.6x).
import { ASSETS, spot, volatility, extremesSince } from "../spot.js";

const MONTHS = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"];
const YEAR_MS = 365.25 * 86_400_000;
const ET_OFFSET_H = 5; // US Eastern (standard time); window starts are coarse anyway

function normCdf(x) {
  // Abramowitz-Stegun 7.1.26 on erf
  const t = 1 / (1 + 0.3275911 * Math.abs(x / Math.SQRT2));
  const y = 1 - ((((1.061405429 * t - 1.453152027) * t + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-(x * x) / 2);
  return x >= 0 ? (1 + y) / 2 : (1 - y) / 2;
}

function pTouchUp(S, H, sigma, T) {
  if (S >= H) return 1;
  const b = Math.log(H / S);
  const st = sigma * Math.sqrt(T);
  const nu = -0.5 * sigma * sigma;
  return Math.min(1, normCdf((-b + nu * T) / st) + Math.exp((2 * nu * b) / (sigma * sigma)) * normCdf((-b - nu * T) / st));
}
function pTouchDown(S, L, sigma, T) {
  if (S <= L) return 1;
  const b = Math.log(S / L);
  const st = sigma * Math.sqrt(T);
  const nu = 0.5 * sigma * sigma; // drift of -log(S)
  return Math.min(1, normCdf((-b + nu * T) / st) + Math.exp((2 * nu * b) / (sigma * sigma)) * normCdf((-b - nu * T) / st));
}
function pAbove(S, K, sigma, T) {
  const st = sigma * Math.sqrt(T);
  return normCdf((Math.log(S / K) - 0.5 * sigma * sigma * T) / st);
}
const mix = (f, sigma) => 0.9 * f(sigma) + 0.1 * f(sigma * 1.6);

function parseMoney(s) {
  const m = String(s).replace(/,/g, "").match(/\$?\s*([\d.]+)(?:\s?(k|m|bn|b)(?![a-z]))?/i);
  if (!m) return null;
  const mult = { k: 1e3, m: 1e6, b: 1e9, bn: 1e9 }[(m[2] || "").toLowerCase()] || 1;
  return Number(m[1]) * mult;
}

export function detectAsset(text) {
  for (const [sym, a] of Object.entries(ASSETS)) if (a.names.test(text)) return sym;
  return null;
}

export function parseCryptoQuestion(q) {
  const asset = detectAsset(q);
  if (!asset || /\bfirst\b|\bor\s+\$/i.test(q)) return null; // "X or Y first" races are a different payoff
  let m;
  if ((m = q.match(/between\s+\$([\d,.]+k?)\s+and\s+\$([\d,.]+k?)/i))) return { asset, kind: "range", lo: parseMoney(m[1]), hi: parseMoney(m[2]) };
  if ((m = q.match(/\b(?:reach|hit|touch)\s+\$([\d,.]+(?:\s?[kmb](?![a-z]))?)/i))) return { asset, kind: "up", level: parseMoney(m[1]) };
  if ((m = q.match(/\b(?:dip|drop|fall)\s+(?:to|below)\s+\$([\d,.]+(?:\s?[kmb](?![a-z]))?)/i))) return { asset, kind: "down", level: parseMoney(m[1]) };
  if ((m = q.match(/\babove\s+\$([\d,.]+(?:\s?[kmb](?![a-z]))?)/i))) return { asset, kind: "above", level: parseMoney(m[1]) };
  if ((m = q.match(/\b(?:below|less than|under)\s+\$([\d,.]+(?:\s?[kmb](?![a-z]))?)/i))) return { asset, kind: "below", level: parseMoney(m[1]) };
  return null;
}

// Start of the observation window for touch markets, from the event title.
export function windowStart(title, fallbackIso) {
  const t = String(title).toLowerCase();
  const year = new Date().getUTCFullYear();
  const et = (y, mo, d) => Date.UTC(y, mo, d, ET_OFFSET_H) / 1000;
  let m;
  if ((m = t.match(new RegExp(`(${MONTHS.join("|")})\\s+(\\d{1,2})\\s*[-–]\\s*\\d{1,2}`)))) return et(year, MONTHS.indexOf(m[1]), Number(m[2]));
  if ((m = t.match(new RegExp(`\\bon\\s+(${MONTHS.join("|")})\\s+(\\d{1,2})`)))) return et(year, MONTHS.indexOf(m[1]), Number(m[2]));
  if ((m = t.match(new RegExp(`\\bin\\s+(${MONTHS.join("|")})`)))) {
    const mo = MONTHS.indexOf(m[1]);
    const now = new Date();
    const y = mo > now.getUTCMonth() + 1 ? year - 1 : year;
    return et(y, mo, 1);
  }
  if ((m = t.match(/\b(?:in|before)\s+(20\d\d)/))) {
    const y = Number(m[1]);
    return et(t.includes("before") ? y - 1 : y, 0, 1);
  }
  return fallbackIso ? Math.floor(Date.parse(fallbackIso) / 1000) : null;
}

export async function modelCryptoMarket(market) {
  const spec = parseCryptoQuestion(market.question);
  if (!spec || !market.end) return null;
  const T = (Date.parse(market.end) - Date.now()) / YEAR_MS;
  if (!(T > 0)) return null;
  const [S, vol] = await Promise.all([spot(spec.asset), volatility(spec.asset)]);
  if (!S || !vol.sigma) return null;
  const sigma = vol.sigma;
  const inputs = { asset: spec.asset, spot: S, sigma, sigmaShort: vol.short, sigmaLong: vol.long, yearsLeft: T, hoursLeft: T * 365.25 * 24, kind: spec.kind };
  // Close to expiry and right at a strike, the gap between our price feed and the
  // settlement exchange outweighs the model. Leave those to the market.
  const strikes = [spec.level, spec.lo, spec.hi].filter(Boolean);
  if (inputs.hoursLeft < 6 && spec.kind !== "up" && spec.kind !== "down" && strikes.some((k) => Math.abs(k / S - 1) < 0.005)) return null;
  let p;
  let reason;
  const fmt = (x) => `$${x >= 100 ? Math.round(x).toLocaleString("en-US") : x.toPrecision(4)}`;

  if (spec.kind === "up" || spec.kind === "down") {
    // Relisted strikes only count from their own listing time.
    const titleStart = windowStart(market.eventTitle, market.start);
    const listed = market.start ? Math.floor(Date.parse(market.start) / 1000) : null;
    const startSec = Math.max(titleStart || 0, listed || 0) || null;
    const ext = startSec ? await extremesSince(spec.asset, startSec) : { high: null, low: null };
    inputs.level = spec.level;
    inputs.windowStart = startSec;
    inputs.highSoFar = ext.high;
    inputs.lowSoFar = ext.low;
    // Our candles are Coinbase; markets settle on Binance. Within 0.3% of the
    // level the two venues can disagree, so we do not call it either way.
    const extreme = spec.kind === "up" ? ext.high : ext.low;
    if (extreme != null && Math.abs(extreme / spec.level - 1) < 0.003) return null;
    const touched = spec.kind === "up" ? extreme != null && extreme >= spec.level : extreme != null && extreme <= spec.level;
    if (touched) {
      p = 0.995;
      reason = `${spec.asset} already traded ${spec.kind === "up" ? "at or above" : "at or below"} ${fmt(spec.level)} in this window (${spec.kind === "up" ? "high" : "low"} ${fmt(spec.kind === "up" ? ext.high : ext.low)}).`;
    } else {
      p = mix((s) => (spec.kind === "up" ? pTouchUp(S, spec.level, s, T) : pTouchDown(S, spec.level, s, T)), sigma);
      const dist = (spec.level / S - 1) * 100;
      reason = `${spec.asset} is ${fmt(S)}; it must move ${dist > 0 ? "+" : ""}${dist.toFixed(1)}% to touch ${fmt(spec.level)} in ${humanTime(T)}, with ${Math.round(sigma * 100)}% yearly volatility.`;
    }
  } else if (spec.kind === "above" || spec.kind === "below") {
    inputs.level = spec.level;
    const pa = mix((s) => pAbove(S, spec.level, s, T), sigma);
    p = spec.kind === "above" ? pa : 1 - pa;
    const dist = (spec.level / S - 1) * 100;
    reason = `${spec.asset} is ${fmt(S)}; it must finish ${spec.kind} ${fmt(spec.level)} (${dist > 0 ? "+" : ""}${dist.toFixed(1)}% away) at the deadline in ${humanTime(T)}.`;
  } else if (spec.kind === "range") {
    inputs.lo = spec.lo;
    inputs.hi = spec.hi;
    p = mix((s) => pAbove(S, spec.lo, s, T) - pAbove(S, spec.hi, s, T), sigma);
    reason = `${spec.asset} is ${fmt(S)}; it must finish between ${fmt(spec.lo)} and ${fmt(spec.hi)} in ${humanTime(T)}.`;
  }
  p = Math.min(0.995, Math.max(0.005, p));
  return { model: "price-path", fair: p, reason, inputs };
}

export function humanTime(T) {
  const h = T * 365.25 * 24;
  if (h < 1) return `${Math.max(1, Math.round(h * 60))} min`;
  if (h < 48) return `${h.toFixed(h < 10 ? 1 : 0)} h`;
  return `${(h / 24).toFixed(h < 24 * 10 ? 1 : 0)} days`;
}

export const _test = { normCdf, pTouchUp, pTouchDown, pAbove };
