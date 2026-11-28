// Scanner: pulls the market universe, prices what we can model, and builds the boards.
import { fetchUniverse, fetchEventBySlug, parseQuery, DOMAIN_LIST, takerFee } from "./polymarket.js";
import { modelCryptoMarket, parseCryptoQuestion } from "./models/crypto.js";
import { findLadderBreaks, bookSums, finePrint, edgeAgainstBook, kellyStake } from "./models/structure.js";
import { noteForecast, sealHour, modelWeights, settledSince } from "./ledger.js";
import { calibrate, primaryMarket, traps, trapScore, negRiskAudit, rankNegRisk, kellySlate } from "./models/actuarial.js";

const MIN_EDGE = 0.02; // 2¢ per share after paying the spread
const MIN_DEPTH = 500; // USD of resting orders before we call a gap tradeable
const state = { events: [], byMarket: new Map(), board: [], ladders: [], books: [], fine: [], traps: [], negrisk: [], scannedAt: 0, scanMs: 0, error: null };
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
  let e = fair != null ? edgeAgainstBook(fair, m) : null;
  const cal = priced?.cal || null;
  // Actuarial rows size the trade from the calibrated price: half the spread paid, quarter-Kelly.
  if (cal) e = cal.verdict === "buy_yes" || cal.verdict === "buy_no" ? { side: cal.kelly.side, price: cal.kelly.entry, edge: cal.kelly.netEdge, winProb: cal.kelly.winProb } : { side: null, price: null, edge: cal.kelly.netEdge, winProb: null };
  // Taker fees come out of the edge before anything is called a trade.
  const fee = e?.side ? takerFee(m, e.price) : 0;
  if (e?.side && fee) {
    e = { ...e, edge: e.edge - fee, price: e.price };
    if (cal && e.edge <= 0.01) e = { side: null, price: null, edge: e.edge, winProb: null };
  }
  const tl = traps(m);
  return {
    id: m.id,
    fee,
    feeRate: m.feeRate || 0,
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
    kelly: e?.side ? kellyStake({ winProb: e.winProb, price: Math.min(0.999, e.price + fee) }) : null,
    fine: finePrint(m),
    traps: tl,
    trap: trapScore(tl),
    verdict: cal ? (e?.side ? cal.verdict : cal.verdict === "buy_yes" || cal.verdict === "buy_no" ? "efficient" : cal.verdict) : (fair == null ? null : e?.side && e.edge >= MIN_EDGE ? (e.side === "YES" ? "buy_yes" : "buy_no") : "efficient"),
    confidence: cal?.confidence ?? null,
    factors: cal?.factors || null,
    weight: cal?.weight ?? null,
    sibling: cal?.sibling || null,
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
    // Every other event: one primary market, priced by the four-signal calibrator.
    const priceModeled = new Set(rows.map((r) => r.id));
    const trapRows = [];
    const w = calWeight();
    for (const ev of events) {
      const m = primaryMarket(ev);
      if (!m || priceModeled.has(m.id) || aiReads.has(m.id)) continue;
      if (m.liquidity < 500 && m.volume24h < 1000) continue;
      if (m.daysLeft != null && m.daysLeft < 0.25) continue; // effectively decided; the signals mean nothing here
      const cal = calibrate(m, ev, w);
      const row = priceRow(m, { fair: cal.fair, model: "actuarial", cal, reason: calReason(w) });
      rows.push(row);
      trapRows.push(row);
      noteForecast(m, cal.fair, "actuarial", cal.raw);
    }
    for (const [id, read] of aiReads) {
      const m = byMarket.get(id);
      if (m && Date.now() - read.at < 24 * 3_600_000) {
        // The panel's read counts only as much as its settled reads have earned, like every model.
        const w = modelWeights()["ai-read"]?.weight ?? 1;
        const fair = m.yes + w * (read.probability - m.yes);
        rows.push(priceRow(m, { fair, model: "ai-read", reason: w < 1 ? `${read.summary} (Applied at ${Math.round(w * 100)}%, the weight its settled reads support.)` : read.summary }));
        noteForecast(m, fair, "ai-read", read.probability);
      }
    }

    state.events = events;
    state.byMarket = byMarket;
    state.board = rows.sort((a, b) => Number(isGap(b)) - Number(isGap(a)) || (b.edge ?? -1) - (a.edge ?? -1));
    state.traps = trapRows.filter((r) => r.trap.count).sort((a, b) => b.trap.score - a.trap.score || b.volume24h - a.volume24h).slice(0, 80);
    state.negrisk = rankNegRisk(events.map(negRiskAudit).filter((x) => x && (x.volume24h >= 1000 || x.liquidity >= 1500))).slice(0, 80);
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

// The order-book model's weight, learned from its settled record.
const calWeight = () => modelWeights().actuarial?.weight ?? 1;
const calReason = (w) => (w >= 1 ? "Crowd price adjusted by four order-book signals." : `Crowd price adjusted by four order-book signals, applied at ${Math.round(w * 100)}% (the weight its settled record supports).`);

const isGap = (r) =>
  r.model === "actuarial" ? (r.verdict === "buy_yes" || r.verdict === "buy_no") && r.liquidity >= MIN_DEPTH : r.edge >= MIN_EDGE && r.liquidity >= MIN_DEPTH;

export function summary() {
  const gaps = state.board.filter(isGap);
  return {
    scannedAt: state.scannedAt,
    scanMs: state.scanMs,
    events: state.events.length,
    markets: state.byMarket.size,
    modeled: state.board.length,
    gaps: gaps.length,
    priceModeled: state.board.filter((r) => r.model === "price-path").length,
    calibrated: state.board.filter((r) => r.model === "actuarial").length,
    aiRead: state.board.filter((r) => r.model === "ai-read").length,
    traps: state.traps.filter((t) => t.trap.verdict === "high").length,
    lpRewards: [...state.byMarket.values()].filter((m) => m.acceptingOrders && m.rewardsDaily > 0).length,
    settling: settling().length,
    negriskArbs: state.negrisk.filter((x) => x.verdict === "buy_set" || x.verdict === "mint_set").length,
    ladderBreaks: state.ladders.length,
    bookArbs: state.books.filter((b) => b.verdict === "buy_all" || b.verdict === "sell_all").length,
    fineFlags: state.fine.filter((f) => f.level === "high").length,
    yields: yields({ minPrice: 0.95 }).filter((y) => y.daysLeft <= 31 && y.risk !== "high").length,
    domains: DOMAIN_LIST,
    minEdge: MIN_EDGE,
  };
}

// The day in one read: what settled and who was closer, what closes next where we disagree, the widest gaps.
export function today() {
  const settled = settledSince(24);
  const calls = settled.filter((r) => Math.abs(r.fair - r.crowd) >= 0.03);
  const closing = state.board
    .filter((r) => r.fair != null && r.daysLeft != null && r.daysLeft > 0.02 && r.daysLeft <= 1 && Math.abs(r.fair - r.yes) >= 0.03)
    .sort((a, b) => Math.abs(b.fair - b.yes) - Math.abs(a.fair - a.yes))
    .slice(0, 12);
  return {
    at: state.scannedAt,
    settled: { count: settled.length, closer: settled.filter((r) => r.modelErr < r.crowdErr).length, calls: calls.length, callsWon: calls.filter((r) => r.modelErr < r.crowdErr).length, rows: settled.slice(0, 20) },
    closing,
    gaps: state.board.filter(isGap).slice(0, 6),
  };
}

export function board({ domain = "all", onlyGaps = false, limit = 60, model = "all" } = {}) {
  let rows = state.board;
  if (model === "price") rows = rows.filter((r) => r.model !== "actuarial");
  else if (model === "actuarial") rows = rows.filter((r) => r.model === "actuarial");
  if (domain !== "all") rows = rows.filter((r) => r.domain?.id === domain);
  if (onlyGaps) rows = rows.filter(isGap);
  return rows.slice(0, limit);
}

// Look up a market by Polymarket URL, slug, market id, or free text.
// Lowercase, drop $ and thousands commas, expand 100k / 1.5m / 2b into plain numbers.
function normText(t) {
  return String(t || "")
    .toLowerCase()
    .replace(/(\d),(?=\d{3}\b)/g, "$1")
    .replace(/\$/g, "")
    .replace(/(\d+(?:\.\d+)?)\s*([kmb])\b/g, (_, n, u) => String(Math.round(Number(n) * { k: 1e3, m: 1e6, b: 1e9 }[u])))
    .replace(/[^a-z0-9.\s]/g, " ")
    .replace(/\.(?!\d)/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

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
    const words = normText(p.text).split(" ").filter((w) => w.length > 2 || /^\d+$/.test(w));
    if (!words.length) return null;
    let best = null;
    for (const m of state.byMarket.values()) {
      const hay = ` ${normText(`${m.eventTitle} ${m.question} ${m.label}`)} `;
      // Whole words and numbers count double, so "100k" finds $100,000 and not $1,000.
      const score = words.reduce((t, w) => t + (hay.includes(` ${w} `) ? 2 : /^\d+$/.test(w) ? 0 : hay.includes(w) ? 1 : 0), 0);
      if (!score) continue;
      const all = words.every((w) => hay.includes(` ${w} `) || (!/^\d+$/.test(w) && hay.includes(w)));
      const key = [all ? 1 : 0, score, m.volume24h];
      if (!best || key[0] > best.key[0] || (key[0] === best.key[0] && (key[1] > best.key[1] || (key[1] === best.key[1] && key[2] > best.key[2])))) best = { m, key };
    }
    if (best) return marketView(best.m);
  }
  return null;
}

export async function marketView(m, ev) {
  const existing = state.board.find((r) => r.id === m.id);
  let row = existing;
  if (!row) {
    let priced = parseCryptoQuestion(m.question) ? await modelCryptoMarket(m).catch(() => null) : null;
    if (!priced) {
      const cal = calibrate(m, ev || state.events.find((e) => e.id === m.eventId), calWeight());
      priced = { fair: cal.fair, model: "actuarial", cal, reason: calReason(cal.weight) };
    }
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

/* ---------- yield, movers, flow, watchlist ---------- */

const HOLD_APR = 0.04; // Polymarket's holding reward on eligible markets (variable, set by Polymarket)

// Near-certain outcomes bought to hold until resolution ("bonding").
export function yields({ minPrice = 0.9 } = {}) {
  const out = [];
  for (const m of state.byMarket.values()) {
    if (!m.acceptingOrders || m.daysLeft == null || m.daysLeft < 0.05 || m.daysLeft > 365 || m.bid == null || m.ask == null) continue;
    if (m.liquidity < 1000) continue;
    const opts = [
      { side: "YES", price: m.ask },
      { side: "NO", price: 1 - m.bid },
    ];
    for (const o of opts) {
      if (!(o.price >= minPrice && o.price <= 0.995)) continue;
      const ret = (1 - o.price) / o.price;
      const row = state.board.find((r) => r.id === m.id);
      const fair = row?.fair ?? null;
      const modelWin = fair == null ? null : o.side === "YES" ? fair : 1 - fair;
      const fp = finePrint(m);
      out.push({
        id: m.id,
        question: m.question,
        label: m.label,
        eventTitle: m.eventTitle,
        url: m.url,
        domain: m.domain,
        side: o.side,
        outcome: o.side === "YES" ? m.outcomes?.[0] || "Yes" : m.outcomes?.[1] || "No",
        price: o.price,
        ret,
        apr: ret * (365 / m.daysLeft) + (m.holdingRewards ? HOLD_APR : 0),
        holdingRewards: m.holdingRewards,
        daysLeft: m.daysLeft,
        end: m.end,
        liquidity: m.liquidity,
        volume24h: m.volume24h,
        fees: m.feesEnabled,
        modelWin,
        risk: fp.level,
        riskNotes: fp.flags.filter((f) => f.level !== "low").map((f) => f.title),
      });
    }
  }
  return out.sort((a, b) => b.apr - a.apr);
}

export function movers(limit = 24) {
  return [...state.byMarket.values()]
    .filter((m) => m.volume24h >= 5000 && m.yes > 0.02 && m.yes < 0.98 && Math.abs(m.change1d) >= 0.03)
    .sort((a, b) => Math.abs(b.change1d) - Math.abs(a.change1d))
    .slice(0, limit)
    .map((m) => ({ id: m.id, question: m.question, eventTitle: m.eventTitle, yes: m.yes, change1d: m.change1d, volume24h: m.volume24h, daysLeft: m.daysLeft, domain: m.domain }));
}

let byCondition = { at: 0, map: new Map() };
export function marketByCondition(cid) {
  if (byCondition.at !== state.scannedAt) {
    byCondition = { at: state.scannedAt, map: new Map([...state.byMarket.values()].map((m) => [m.conditionId, m])) };
  }
  return byCondition.map.get(cid) || null;
}

// Large trades joined to our own read of the same market.
export function annotateFlow(trades) {
  return trades.map((t) => {
    const m = marketByCondition(t.conditionId);
    const row = m && state.board.find((r) => r.id === m.id);
    // Which way does this trade lean? +1 toward the first outcome (YES), -1 toward the second.
    const lean = (t.side === "BUY" ? 1 : -1) * (t.outcomeIndex === 0 ? 1 : -1);
    let model = null;
    if (row?.fair != null && t.outcomeIndex != null) {
      const crowd = m.yes;
      const weSay = row.fair - crowd; // >0: we think YES is cheap
      if (Math.abs(weSay) >= 0.02) model = Math.sign(weSay) === lean ? "with" : "against";
    }
    return { ...t, id: m?.id || null, lean, model, url: t.eventSlug ? `https://polymarket.com/event/${t.eventSlug}` : null };
  });
}

export function flowSummary(trades) {
  const by = new Map();
  for (const t of trades) {
    const k = t.conditionId;
    if (!by.has(k)) by.set(k, { conditionId: k, id: t.id, title: t.title, url: t.url, toFirst: 0, toSecond: 0, n: 0, first: null, second: null });
    const g = by.get(k);
    g.n++;
    if (t.lean > 0) g.toFirst += t.usd;
    else g.toSecond += t.usd;
    if (t.outcomeIndex === 0) g.first = t.outcome;
    if (t.outcomeIndex === 1) g.second = t.outcome;
  }
  return [...by.values()].map((g) => ({ ...g, total: g.toFirst + g.toSecond, net: g.toFirst - g.toSecond })).sort((a, b) => b.total - a.total).slice(0, 12);
}

export async function watch(ids) {
  const out = [];
  for (const id of ids.slice(0, 60)) {
    const m = state.byMarket.get(String(id));
    if (m) out.push({ ...priceRow(m, state.board.find((r) => r.id === m.id) && { fair: state.board.find((r) => r.id === m.id).fair, model: state.board.find((r) => r.id === m.id).model }), live: true });
    else out.push({ id: String(id), live: false });
  }
  return out;
}

/* ---------- Risk and sizing: trap radar, NegRisk audit, Kelly slate ---------- */

export function trapRadar({ domain = "all", limit = 40 } = {}) {
  let r = state.traps;
  if (domain !== "all") r = r.filter((x) => x.domain?.id === domain);
  return r.slice(0, limit);
}

export function negRisk({ mode = "all", limit = 40 } = {}) {
  let r = state.negrisk;
  if (mode === "closed") r = r.filter((x) => !x.open);
  if (mode === "open") r = r.filter((x) => x.open);
  return r.slice(0, limit);
}

// Ids given: build from those. None given: take the best live gaps, one per event.
export function slate({ ids = [], bankroll = 1000, cap = 0.55 } = {}) {
  let picks;
  if (ids.length) picks = ids.map((id) => state.board.find((r) => r.id === id)).filter(Boolean);
  else {
    const seen = new Set();
    picks = [];
    for (const r of state.board.filter(isGap)) {
      if (seen.has(r.eventId)) continue;
      seen.add(r.eventId);
      picks.push(r);
      if (picks.length === 8) break;
    }
  }
  return kellySlate(picks, { bankroll, cap });
}

/* ---------- rewards and settling ---------- */

// Markets paying daily liquidity rewards to resting limit orders near the middle.
export function rewards() {
  const out = [];
  for (const m of state.byMarket.values()) {
    if (!m.acceptingOrders || !(m.rewardsDaily > 0)) continue;
    const mid = m.bid != null && m.ask != null ? (m.bid + m.ask) / 2 : m.yes;
    const halfSpread = m.spread != null ? (m.spread * 100) / 2 : null;
    out.push({
      id: m.id,
      question: m.question,
      eventTitle: m.eventTitle,
      url: m.url,
      domain: m.domain,
      daily: m.rewardsDaily,
      maxSpread: m.rewardsMaxSpread,
      minSize: m.rewardsMinSize,
      mid,
      bid: m.bid,
      ask: m.ask,
      spread: m.spread,
      liquidity: m.liquidity,
      volume24h: m.volume24h,
      daysLeft: m.daysLeft,
      // Pool per $1,000 of resting book: a rough sense of how crowded the rewards are.
      per1k: m.liquidity > 0 ? (m.rewardsDaily / m.liquidity) * 1000 : null,
      fitsNow: halfSpread != null && m.rewardsMaxSpread > 0 ? halfSpread <= m.rewardsMaxSpread : null,
      twoSided: mid >= 0.1 && mid <= 0.9, // outside this band only two-sided quotes score
      holdingRewards: m.holdingRewards,
    });
  }
  return out.sort((a, b) => b.daily - a.daily || (b.per1k ?? 0) - (a.per1k ?? 0));
}

export function holdingMarkets() {
  return [...state.byMarket.values()]
    .filter((m) => m.holdingRewards && m.acceptingOrders)
    .sort((a, b) => b.volume24h - a.volume24h)
    .slice(0, 120)
    .map((m) => ({ id: m.id, question: m.question, eventTitle: m.eventTitle, url: m.url, yes: m.yes, bid: m.bid, ask: m.ask, daysLeft: m.daysLeft, liquidity: m.liquidity, volume24h: m.volume24h }));
}

// Past their end date or with a result proposed on the oracle, but not paid out yet.
export function settling() {
  const out = [];
  for (const m of state.byMarket.values()) {
    const ended = m.daysLeft != null && m.daysLeft < 0;
    const uma = (m.umaStatus || (m.umaStatuses || []).at(-1) || "").toLowerCase();
    if (!ended && !uma) continue;
    const leader = m.yes >= 0.5 ? "YES" : "NO";
    const leaderPrice = leader === "YES" ? m.ask ?? m.yes : m.bid != null ? 1 - m.bid : 1 - m.yes;
    out.push({
      id: m.id,
      question: m.question,
      eventTitle: m.eventTitle,
      url: m.url,
      domain: m.domain,
      yes: m.yes,
      bid: m.bid,
      ask: m.ask,
      endedAgo: ended ? -m.daysLeft : null,
      oracle: uma || null,
      disputed: /disput/.test(uma) || (m.umaStatuses || []).some((x) => /disput/i.test(x)),
      challengeEnds: m.umaEndDate,
      acceptingOrders: m.acceptingOrders,
      leader,
      leaderPrice,
      leftOver: leaderPrice != null ? 1 - leaderPrice : null,
      liquidity: m.liquidity,
      volume24h: m.volume24h,
    });
  }
  return out.sort((a, b) => Number(b.disputed) - Number(a.disputed) || (b.volume24h || 0) - (a.volume24h || 0)).slice(0, 150);
}

// Oddity's YES probability for any live market: the board row if we have one, otherwise the calibrator.
const fairCache = new Map();
export function fairFor(m) {
  const row = state.board.find((r) => r.id === m.id);
  if (row?.fair != null) return { fair: row.fair, model: row.model };
  const key = `${m.id}:${state.scannedAt}`;
  if (!fairCache.has(key)) {
    if (fairCache.size > 5000) fairCache.clear();
    const ev = state.events.find((e) => e.id === m.eventId);
    fairCache.set(key, m.acceptingOrders && m.daysLeft > 0.25 ? { fair: calibrate(m, ev, calWeight()).fair, model: "actuarial" } : null);
  }
  return fairCache.get(key);
}
