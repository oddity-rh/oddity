// Scanner: pulls the market universe, prices what we can model, and builds the boards.
import { fetchUniverse, fetchEventBySlug, parseQuery, DOMAIN_LIST } from "./polymarket.js";
import { modelCryptoMarket, parseCryptoQuestion } from "./models/crypto.js";
import { findLadderBreaks, bookSums, finePrint, edgeAgainstBook, kellyStake } from "./models/structure.js";
import { noteForecast, sealHour } from "./ledger.js";

const MIN_EDGE = 0.02; // 2¢ per share after paying the spread
const MIN_DEPTH = 500; // USD of resting orders before we call a gap tradeable
const state = { events: [], byMarket: new Map(), board: [], ladders: [], books: [], fine: [], scannedAt: 0, scanMs: 0, error: null };
const aiReads = new Map(); // marketId -> read

export function getState() {
  return state;
}
export function setAiRead(id, read) {
  aiReads.set(id, read);
}
export function getAiRead(id) {
  return aiReads.get(id) || null;
}

async function pool(items, n, fn) {
  const out = new Array(items.length);
  let i = 0;
  await Promise.all(
    Array.from({ length: n }, async () => {
      while (i < items.length) {
        const k = i++;
        try {
          out[k] = await fn(items[k]);
        } catch {
          out[k] = null;
        }
      }
    })
  );
  return out;
}

export function priceRow(m, priced) {
  const fair = priced?.fair ?? null;
  const e = fair != null ? edgeAgainstBook(fair, m) : null;
  return {
    id: m.id,
    conditionId: m.conditionId,
    question: m.question,
    label: m.label,
    eventId: m.eventId,
    eventTitle: m.eventTitle,
    url: m.url,
    domain: m.domain,
    yes: m.yes,
    bid: m.bid,
    ask: m.ask,
    spread: m.spread,
    change1d: m.change1d,
    volume24h: m.volume24h,
    liquidity: m.liquidity,
    end: m.end,
    daysLeft: m.daysLeft,
    fair,
    model: priced?.model || null,
    reason: priced?.reason || null,
    inputs: priced?.inputs || null,
    side: e?.side || null,
    entry: e?.price ?? null,
    edge: e?.edge ?? null,
    winProb: e?.winProb ?? null,
    kelly: e?.side ? kellyStake({ winProb: e.winProb, price: e.price }) : null,
    fine: finePrint(m),
  };
}

export async function scan() {
  const t0 = Date.now();
  try {
    const events = await fetchUniverse();
    const byMarket = new Map();
    for (const ev of events) for (const m of ev.markets) byMarket.set(m.id, Object.assign(m, { domain: ev.domain }));

    // Model every live crypto price market that is still uncertain.
    const cryptoMarkets = [...byMarket.values()].filter((m) => parseCryptoQuestion(m.question) && m.yes > 0.01 && m.yes < 0.99 && m.acceptingOrders && m.daysLeft > 0.02);
    const priced = await pool(cryptoMarkets, 4, (m) => modelCryptoMarket(m));
    const rows = [];
    cryptoMarkets.forEach((m, i) => {
      if (!priced[i]) return;
      const row = priceRow(m, priced[i]);
      rows.push(row);
      noteForecast(m, priced[i].fair, "price-path");
    });
    for (const [id, read] of aiReads) {
      const m = byMarket.get(id);
      if (m && Date.now() - read.at < 24 * 3_600_000) {
        rows.push(priceRow(m, { fair: read.probability, model: "ai-read", reason: read.summary }));
        noteForecast(m, read.probability, "ai-read");
      }
    }

    state.events = events;
    state.byMarket = byMarket;
    state.board = rows.sort((a, b) => (b.edge ?? -1) - (a.edge ?? -1));
    state.ladders = events.flatMap(findLadderBreaks);
    state.books = events.map(bookSums).filter(Boolean).sort((a, b) => Math.abs(b.sumMid - 1) - Math.abs(a.sumMid - 1));
    state.fine = [...byMarket.values()]
      .filter((m) => m.volume24h > 2000)
      .map((m) => ({ m, fp: finePrint(m) }))
      .filter((x) => x.fp.level !== "clear")
      .sort((a, b) => b.fp.score - a.fp.score || b.m.volume24h - a.m.volume24h)
      .slice(0, 80)
      .map(({ m, fp }) => ({ id: m.id, question: m.question, label: m.label, eventTitle: m.eventTitle, url: m.url, domain: m.domain, yes: m.yes, volume24h: m.volume24h, end: m.end, daysLeft: m.daysLeft, ...fp }));
    state.scannedAt = Date.now();
    state.scanMs = Date.now() - t0;
    state.error = null;
    await sealHour(rows.filter((r) => r.fair != null));
  } catch (e) {
    state.error = e.message;
    console.error("[scan]", e);
  }
  return state;
}

const isGap = (r) => r.edge >= MIN_EDGE && r.liquidity >= MIN_DEPTH;

export function summary() {
  const gaps = state.board.filter(isGap);
  return {
    scannedAt: state.scannedAt,
    scanMs: state.scanMs,
    events: state.events.length,
    markets: state.byMarket.size,
    modeled: state.board.length,
    gaps: gaps.length,
    ladderBreaks: state.ladders.length,
    bookArbs: state.books.filter((b) => b.verdict === "buy_all" || b.verdict === "sell_all").length,
    fineFlags: state.fine.filter((f) => f.level === "high").length,
    domains: DOMAIN_LIST,
    minEdge: MIN_EDGE,
  };
}

export function board({ domain = "all", onlyGaps = false, limit = 60 } = {}) {
  let rows = state.board;
  if (domain !== "all") rows = rows.filter((r) => r.domain?.id === domain);
  if (onlyGaps) rows = rows.filter(isGap);
  return rows.slice(0, limit);
}

// Look up a market by Polymarket URL, slug, market id, or free text.
export async function lookup(query) {
  const q = String(query || "").trim();
  if (state.byMarket.has(q)) return marketView(state.byMarket.get(q));
  const p = parseQuery(q);
  let ev = null;
  if (p.slug) ev = state.events.find((e) => e.slug === p.slug) || (await fetchEventBySlug(p.slug).catch(() => null));
  if (ev) {
    const best = ev.markets.slice().sort((a, b) => b.volume24h - a.volume24h)[0];
    if (best) {
      for (const m of ev.markets) if (!state.byMarket.has(m.id)) state.byMarket.set(m.id, Object.assign(m, { domain: ev.domain }));
      return marketView(state.byMarket.get(best.id), ev);
    }
  }
  if (p.text) {
    const words = p.text.toLowerCase().split(/\s+/).filter((w) => w.length > 2);
    let best = null;
    for (const m of state.byMarket.values()) {
      const hay = `${m.eventTitle} ${m.question} ${m.label}`.toLowerCase();
      const score = words.filter((w) => hay.includes(w)).length;
      if (score && (!best || score > best.score || (score === best.score && m.volume24h > best.m.volume24h))) best = { m, score };
    }
    if (best) return marketView(best.m);
  }
  return null;
}

export async function marketView(m, ev) {
  const existing = state.board.find((r) => r.id === m.id);
  let row = existing;
  if (!row) {
    const priced = parseCryptoQuestion(m.question) ? await modelCryptoMarket(m).catch(() => null) : null;
    row = priceRow(m, priced);
  }
  const event = ev || state.events.find((e) => e.id === m.eventId);
  const siblings = event
    ? event.markets
        .filter((x) => x.id !== m.id)
        .sort((a, b) => b.yes - a.yes)
        .slice(0, 30)
        .map((x) => ({ id: x.id, label: x.label || x.question, yes: x.yes, bid: x.bid, ask: x.ask }))
    : [];
  return { ...row, description: m.description, resolutionSource: m.resolutionSource, ai: getAiRead(m.id), siblings, ladder: state.ladders.filter((l) => l.eventId === m.eventId), book: event ? bookSums(event) : null };
}
