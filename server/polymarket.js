// Polymarket Gamma ingestion and normalisation.
import { getJson } from "./net.js";

const GAMMA = "https://gamma-api.polymarket.com";
const SPORT_TAGS = new Set(["sports", "esports", "games", "soccer", "nba", "nfl", "mlb", "nhl", "tennis", "cricket", "ufc", "golf", "f1", "boxing", "mma", "basketball", "football", "hockey", "baseball", "counter-strike", "league-of-legends", "dota-2", "valorant"]);

const DOMAINS = [
  { id: "crypto", label: "Crypto", tags: ["crypto", "crypto-prices", "bitcoin", "ethereum", "solana", "xrp"], words: /bitcoin|ethereum|\bbtc\b|\beth\b|solana|\bxrp\b|crypto|stablecoin|doge/i },
  { id: "macro", label: "Economy", tags: ["economy", "fed", "fed-rates", "inflation", "finance", "business"], words: /\bfed\b|rate cut|rate hike|inflation|cpi|gdp|recession|unemployment|treasury|tariff|jobs report|s&p|nasdaq/i },
  { id: "ai", label: "AI & Tech", tags: ["ai", "tech", "openai", "science"], words: /openai|gpt|\bai\b|anthropic|claude|gemini|nvidia|apple|google|tesla|spacex|launch|model/i },
  { id: "world", label: "World", tags: ["geopolitics", "world", "middle-east", "ukraine", "china", "israel"], words: /war|ceasefire|iran|israel|ukraine|russia|china|taiwan|nato|strike|invade|blockade|treaty/i },
  { id: "politics", label: "Politics", tags: ["politics", "elections", "us-politics", "trump", "world-elections"], words: /election|president|senate|congress|trump|vote|prime minister|governor|party|nominee/i },
];

export function domainOf(event) {
  const slugs = (event.tags || []).map((t) => t.slug);
  for (const d of DOMAINS) if (slugs.some((s) => d.tags.includes(s))) return { id: d.id, label: d.label };
  for (const d of DOMAINS) if (d.words.test(event.title || "")) return { id: d.id, label: d.label };
  return { id: "other", label: "Culture & Other" };
}
export const DOMAIN_LIST = [...DOMAINS.map((d) => ({ id: d.id, label: d.label })), { id: "other", label: "Culture & Other" }];

function isSports(event) {
  return (event.tags || []).some((t) => SPORT_TAGS.has(t.slug)) || Boolean(event.gameId) || Boolean(event.sport);
}

function arr(v) {
  if (Array.isArray(v)) return v;
  try {
    const p = JSON.parse(v || "[]");
    return Array.isArray(p) ? p : [];
  } catch {
    return [];
  }
}
const num = (v, d = 0) => (Number.isFinite(Number(v)) ? Number(v) : d);

export function normalizeMarket(m, event) {
  const prices = arr(m.outcomePrices).map(Number);
  const yes = Number.isFinite(prices[0]) ? prices[0] : null;
  const bid = m.bestBid == null ? null : num(m.bestBid, null);
  const ask = m.bestAsk == null ? null : num(m.bestAsk, null);
  const mid = bid != null && ask != null && ask > 0 ? (bid + ask) / 2 : yes;
  const end = m.endDate || event?.endDate || null;
  return {
    id: String(m.id),
    conditionId: m.conditionId,
    slug: m.slug,
    question: m.question,
    label: m.groupItemTitle || "",
    eventId: event ? String(event.id) : null,
    eventSlug: event?.slug || m.slug,
    eventTitle: event?.title || m.question,
    url: `https://polymarket.com/event/${event?.slug || m.slug}`,
    description: m.description || event?.description || "",
    resolutionSource: m.resolutionSource || event?.resolutionSource || "",
    outcomes: arr(m.outcomes),
    tokens: arr(m.clobTokenIds).map(String),
    yes,
    bid,
    ask,
    mid,
    spread: bid != null && ask != null ? Math.max(0, ask - bid) : null,
    last: num(m.lastTradePrice, null),
    change1d: num(m.oneDayPriceChange, 0),
    volume24h: num(m.volume24hr, 0),
    volume: num(m.volumeNum ?? m.volume, 0),
    liquidity: num(m.liquidityNum ?? m.liquidity, 0),
    start: m.startDate || event?.startDate || null,
    end,
    daysLeft: end ? (Date.parse(end) - Date.now()) / 86_400_000 : null,
    closed: Boolean(m.closed),
    active: Boolean(m.active) && !m.closed,
    acceptingOrders: m.acceptingOrders !== false,
    negRisk: Boolean(m.negRisk),
    umaStatuses: arr(m.umaResolutionStatuses),
    feesEnabled: Boolean(m.feesEnabled),
    ...feeTerms(m),
    rewardsDaily: arr(m.clobRewards).reduce((t, r) => t + num(r.rewardsDailyRate, 0), 0),
    rewardsMinSize: num(m.rewardsMinSize, 0),
    rewardsMaxSpread: num(m.rewardsMaxSpread, 0), // in cents from the midpoint
    holdingRewards: Boolean(m.holdingRewardsEnabled),
    umaStatus: m.umaResolutionStatus || null,
    umaEndDate: m.umaEndDate || null,
  };
}

export function normalizeEvent(e) {
  const markets = (e.markets || [])
    .filter((m) => m.active && !m.closed && m.enableOrderBook !== false)
    .map((m) => normalizeMarket(m, e))
    .filter((m) => m.yes != null);
  return {
    id: String(e.id),
    slug: e.slug,
    title: e.title,
    url: `https://polymarket.com/event/${e.slug}`,
    description: e.description || "",
    domain: domainOf(e),
    negRisk: Boolean(e.negRisk || e.enableNegRisk),
    negRiskAugmented: Boolean(e.negRiskAugmented),
    start: e.startDate,
    end: e.endDate,
    volume24h: num(e.volume24hr, 0),
    liquidity: num(e.liquidity, 0),
    markets,
  };
}

async function page(params) {
  const q = new URLSearchParams({ closed: "false", active: "true", archived: "false", order: "volume24hr", ascending: "false", ...params });
  for (let i = 0; ; i++) {
    try {
      return await getJson(`${GAMMA}/events?${q}`);
    } catch (e) {
      if (i >= 2) throw e;
      await new Promise((r) => setTimeout(r, 1500 * (i + 1)));
    }
  }
}

// Live non-sports events ranked by 24h volume, plus every live crypto-price event.
export async function fetchUniverse() {
  // Pages are fetched one at a time and shrunk to our own shape straight away: a raw Gamma
  // page of 100 events is ~60 MB once parsed, and holding several at once overflows the
  // server's memory limit.
  const plan = [
    ...[0, 50, 100, 150, 200, 250].map((offset) => ({ params: { limit: "50", offset: String(offset) }, optional: offset >= 200 })),
    { params: { limit: "40", tag_slug: "crypto-prices" }, optional: true },
    { params: { limit: "40", offset: "40", tag_slug: "crypto-prices" }, optional: true },
  ];
  const seen = new Set();
  const out = [];
  for (const { params, optional } of plan) {
    let raw;
    try {
      raw = await page(params);
    } catch (e) {
      if (!optional) throw e;
      continue;
    }
    for (const e of raw) {
      if (!e || seen.has(e.id) || isSports(e)) continue;
      seen.add(e.id);
      const ev = normalizeEvent(e);
      if (ev.markets.length) out.push(ev);
    }
    raw = null;
  }
  return out;
}

export async function fetchEventBySlug(slug) {
  const res = await getJson(`${GAMMA}/events?slug=${encodeURIComponent(slug)}`);
  return res && res[0] ? normalizeEvent(res[0]) : null;
}

// Fetch closed markets by id, used to settle the track record. Gamma hides closed markets
// unless asked with closed=true. One slow batch must not sink the rest, so each is retried alone.
export async function fetchMarketsById(ids) {
  const out = [];
  for (let i = 0; i < ids.length; i += 20) {
    const q = ids.slice(i, i + 20).map((id) => `id=${encodeURIComponent(id)}`).join("&");
    for (let t = 0; t < 3; t++) {
      try {
        out.push(...(await getJson(`${GAMMA}/markets?${q}&closed=true&limit=20`, { timeout: 20000 })));
        break;
      } catch (e) {
        if (t === 2) console.warn("[ledger] batch skipped:", e.message.slice(0, 80));
        else await new Promise((r) => setTimeout(r, 1000 * (t + 1)));
      }
    }
  }
  return out;
}

// Taker fee per share is rate × (p × (1 − p))^exponent, read from the market's own schedule.
function feeTerms(m) {
  let f = m.feeSchedule;
  if (typeof f === "string") try { f = JSON.parse(f); } catch { f = null; }
  if (!m.feesEnabled || !f) return { feeRate: 0, feeExp: 1 };
  return { feeRate: num(f.rate, 0), feeExp: num(f.exponent, 1) || 1 };
}
export const takerFee = (m, p) => (m.feeRate && p > 0 && p < 1 ? m.feeRate * (p * (1 - p)) ** (m.feeExp || 1) : 0);

// Returns 1 (YES), 0 (NO) or null if not settled cleanly.
export function settledOutcome(rawMarket) {
  if (!rawMarket.closed) return null;
  const p = arr(rawMarket.outcomePrices).map(Number);
  if (p[0] >= 0.99) return 1;
  if (p[0] <= 0.01) return 0;
  return null;
}

export function parseQuery(raw) {
  const s = String(raw || "").trim();
  const m = s.match(/polymarket\.com\/(?:[a-z-]+\/)?event\/([a-z0-9-]+)/i);
  if (m) return { slug: m[1] };
  if (/^[a-z0-9-]{6,}$/i.test(s) && s.includes("-")) return { slug: s };
  return { text: s };
}
