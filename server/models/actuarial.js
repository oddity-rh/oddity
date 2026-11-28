// Actuarial calibrator for every market the price-path model cannot reach.
// Four order-book signals move the crowd price toward a fair price; each one is
// clamped and reported on its own so the reader can see exactly where the number came from.
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));

const spreadOf = (m) => (m.spread != null ? Math.max(0, m.spread) : m.bid != null && m.ask != null && m.ask >= m.bid ? m.ask - m.bid : 0.01);
const crowdOf = (m) => clamp(m.yes ?? 0.5, 0.005, 0.995);
const midOf = (m) => {
  const tight = m.bid != null && m.ask != null && m.ask > 0 && m.ask >= m.bid && m.ask - m.bid <= 0.25;
  return clamp(tight ? (m.bid + m.ask) / 2 : m.yes ?? 0.5, 0.005, 0.995);
};
const daysOf = (m) => (m.daysLeft != null ? Math.max(0.25, m.daysLeft) : 45);

// How a set of sibling outcomes adds up (used by the fourth signal and the panel).
export function siblingCoherence(event) {
  const ms = (event?.markets || []).filter((x) => crowdOf(x) > 0.004 && x.liquidity >= 250);
  const sum = ms.reduce((s, x) => s + crowdOf(x), 0);
  const exclusive = Boolean(event?.negRisk) || (ms.length >= 3 && ms.length <= 40 && sum >= 0.86 && sum <= 1.24);
  return {
    count: ms.length,
    exclusive,
    sum: Number(sum.toFixed(4)),
    overround: exclusive ? sum - 1 : 0,
    top: ms
      .slice()
      .sort((a, b) => crowdOf(b) - crowdOf(a))
      .slice(0, 6)
      .map((x) => ({ id: x.id, label: x.label || x.question, yes: crowdOf(x), spread: spreadOf(x), volume24h: x.volume24h })),
  };
}

// One market per event: the most contested, liquid binary (or the one matching a hint).
export function primaryMarket(event, hint = "") {
  const ms = (event?.markets || []).filter((m) => m.acceptingOrders !== false);
  if (!ms.length) return null;
  const h = String(hint || "").toLowerCase().trim();
  let best = null;
  for (const m of ms) {
    const p = crowdOf(m);
    const contested = p >= 0.04 && p <= 0.96 ? 1 : 0.12;
    const liq = Math.log10(Math.max(100, m.liquidity + m.volume24h));
    const hit = h && (m.slug?.toLowerCase() === h || m.question.toLowerCase().includes(h) || (m.label || "").toLowerCase().includes(h)) ? 8 : 0;
    const binary = String(m.outcomes?.[0]).toLowerCase() === "yes" && String(m.outcomes?.[1]).toLowerCase() === "no" ? 0.6 : 0;
    const score = hit + contested * (4 * p * (1 - p) * 4.5 + liq) + binary;
    if (!best || score > best.score) best = { m, score };
  }
  return best.m;
}

// Fine-print and order-book traps, each with a severity.
export function traps(m) {
  const out = [];
  const text = String(m.description || "");
  const spread = spreadOf(m);
  const days = daysOf(m);
  const snip = (re) => {
    const x = text.match(re);
    if (!x) return null;
    return text.slice(Math.max(0, x.index - 36), Math.min(text.length, x.index + x[0].length + 68)).replace(/\s+/g, " ").trim();
  };
  const add = (code, severity, title, plain, quote = null) => out.push({ code, severity, title, plain, quote });

  if (spread >= 0.035) add("wide_spread", spread >= 0.07 ? "high" : "medium", `Wide buy/sell gap (${(spread * 100).toFixed(1)}¢)`, `Buying and selling right away costs ${(spread * 100).toFixed(1)}¢ a share. Use limit orders near the middle.`);
  if (m.liquidity > 0 && m.liquidity < 12_000) add("thin_book", "high", `Thin order book ($${Math.round(m.liquidity).toLocaleString("en-US")})`, "Under $12K of resting orders: one mid-sized wallet can move the headline price.");
  const ann = /\b(official(?:ly)?\s+announce\w*|publicly\s+release\w*|general\s+availability|rumors?\s+or\s+leaks?|beta\s+or\s+preview)\b/i;
  if (ann.test(text)) add("announce_vs_ship", "medium", "Announcement is not the same as release", "The rules separate an announcement, a preview or beta, and a public release. Check which one pays.", snip(ann));
  const cons = /\b(consensus\s+of\s+credible\s+reporting|sole\s+discretion|uma\b|ambiguous)\b/i;
  if (cons.test(text)) add("subjective_oracle", "medium", "Settled by judgement, not a number", "It resolves on credible reporting or oracle judgement rather than one fixed data feed.", snip(cons));
  const tz = /\b(11:59\s*PM\s*(?:ET|EST|EDT|UTC)|23:59\s*UTC|Eastern\s+Time)\b/i;
  if (tz.test(text) && days <= 14) add("clock_cutoff", "medium", "Exact clock cutoff, closing soon", "It hinges on a precise ET/UTC time. Anything after the cutoff resolves NO.", snip(tz));
  const feed = /\b(binance\s+spot|coinbase\s+spot|coingecko|coinmarketcap|1-minute\s+candle|1m\s+candle|high\s+price|closing\s+price\s+on)\b/i;
  if (feed.test(text)) add("single_venue", "medium", "One exchange and candle decide it", "Wicks on other exchanges or futures do not count. Only the named venue and candle settle it.", snip(feed));
  const rev = /\b(first\s+official\s+release|initial\s+estimate|subsequent\s+revisions?\s+will\s+not|seasonally\s+adjusted)\b/i;
  if (rev.test(text)) add("first_print", "low", "First print only", "It settles on the first published number even if it is revised later.", snip(rev));
  if (Math.abs(m.change1d || 0) >= 0.08 && m.liquidity > 0 && m.volume24h / m.liquidity > 1.5) add("headline_churn", "medium", `Headline churn (${m.change1d > 0 ? "+" : ""}${(m.change1d * 100).toFixed(1)} pts in 24h)`, "Heavy trading against a small book after news. Moves like this often partly reverse.");
  if (days >= 180) add("lockup", "low", `Money locked for ${Math.round(days)} days`, `Holding ${Math.round(days)} days costs about 5.5% a year in lost interest, which drags on favourites.`, m.end ? `Scheduled end: ${m.end}` : null);
  return out;
}

export function trapScore(list) {
  const score = clamp(list.reduce((s, t) => s + (t.severity === "high" ? 38 : t.severity === "medium" ? 22 : 10), 0), 0, 98);
  const verdict = score >= 44 || list.some((t) => t.severity === "high") ? "high" : score >= 20 ? "caution" : "clean";
  return { score, verdict, count: list.length };
}

// Kelly sizing with half the spread paid on entry.
export function kellySizing({ fair, crowd, spread = 0.01, bankroll = 1000 }) {
  const p = clamp(fair, 0.005, 0.995);
  const c = clamp(crowd, 0.005, 0.995);
  const half = Math.min(0.12, Math.max(0, spread || 0) / 2);
  const side = p - c >= 0 ? "YES" : "NO";
  const entry = side === "YES" ? clamp(c + half, 0.01, 0.99) : clamp(1 - c + half, 0.01, 0.99);
  const win = side === "YES" ? p : 1 - p;
  const net = win - entry;
  const full = net > 0 ? clamp(net / (1 - entry), 0, 1) : 0;
  return {
    side,
    entry,
    winProb: win,
    netEdge: net,
    fullKelly: full,
    quarterKelly: full * 0.25,
    halfKelly: full * 0.5,
    stakeUsd: Math.round(bankroll * full * 0.25 * 100) / 100,
    evPer100: (net / entry) * 100,
  };
}

// The calibrator: crowd price plus four clamped signals.
// `weight` (0–1) scales the four signals by the model's own track record (ledger.modelWeights).
export function calibrate(m, event, weight = 1) {
  const p = crowdOf(m);
  const spread = spreadOf(m);
  const days = daysOf(m);
  const sib = siblingCoherence(event);

  // 1. Live book middle vs the last printed price, trusted less when the spread is wide.
  const trust = clamp(1 - spread / 0.12, 0.15, 0.95);
  const midAdj = clamp((midOf(m) - p) * trust, -0.045, 0.045);

  // 2. Favourite-longshot bias and the cost of locking money up.
  const years = clamp(days / 365, 0.01, 2);
  const lockup = p > 0.62 ? p * (1 - p) * 0.11 * Math.min(1.3, years + 0.35) : 0;
  const longshot = p >= 0.025 && p <= 0.22 ? -0.028 * Math.sin(((p - 0.02) / 0.2) * Math.PI) * (m.liquidity < 150_000 ? 1.25 : 0.85) : 0;
  const flbAdj = clamp(lockup + longshot, -0.065, 0.075);

  // 3. Partial reversal of a sharp 24h move on a busy book.
  const turnover = m.liquidity > 0 ? m.volume24h / m.liquidity : 1;
  const churn = clamp(turnover / 1.4, 0.4, 1.75);
  const revertAdj = Math.abs(m.change1d || 0) >= 0.035 ? clamp(-(m.change1d || 0) * 0.24 * churn, -0.085, 0.085) : 0;

  // 4. Sibling outcomes that should add to 100% but don't.
  const bracketAdj = sib.exclusive && sib.sum > 0.5 ? clamp((p / sib.sum - p) * 0.75, -0.055, 0.055) : 0;

  const move = midAdj + flbAdj + revertAdj + bracketAdj;
  const raw = clamp(p + move, 0.008, 0.992);
  const fair = clamp(p + move * weight, 0.008, 0.992);
  const edgeBps = Math.round((fair - p) * 10_000);
  const k = kellySizing({ fair, crowd: p, spread });
  let verdict = "efficient";
  if (spread >= 0.06 && Math.abs(edgeBps) < Math.round(spread * 10_000)) verdict = "spread_trap";
  else if (edgeBps >= 220 && k.netEdge > 0.01) verdict = "buy_yes";
  else if (edgeBps <= -220 && k.netEdge > 0.01) verdict = "buy_no";
  const depthConf = clamp(Math.log10(Math.max(1000, m.liquidity)) / 6.5, 0.35, 0.88);
  const confidence = clamp(depthConf - clamp(spread * 1.8, 0, 0.25) + (sib.exclusive ? 0.06 : 0), 0.42, 0.93);

  return {
    fair,
    raw,
    weight,
    crowd: p,
    edgeBps,
    verdict,
    confidence: Number(confidence.toFixed(2)),
    kelly: k,
    sibling: sib,
    factors: [
      { id: "book_mid", label: "Live book middle", plain: "Where the bid and ask sit versus the last printed price.", value: midAdj },
      { id: "longshot_lockup", label: "Longshot & lock-up bias", plain: "Crowds overpay for 2–20% long shots and underpay for favourites that tie money up.", value: flbAdj },
      { id: "move_reversal", label: "24h move reversal", plain: "Part of a sharp one-day move on a busy, thin book tends to give back.", value: revertAdj },
      { id: "sibling_sum", label: "Sibling outcomes sum", plain: "Outcomes that cannot both happen should add up to 100%.", value: bracketAdj },
    ],
  };
}

// Multi-outcome event audit: complete-set arbs, overround, and the implied unlisted field.
export function negRiskAudit(event) {
  if (!event?.negRisk) return null;
  const ms = (event.markets || []).filter((m) => m.acceptingOrders !== false);
  if (ms.length < 3) return null;
  const open = Boolean(event.negRiskAugmented);
  let sumMid = 0;
  let sumAsk = 0;
  let sumBid = 0;
  let asksOk = true;
  for (const m of ms) {
    sumMid += crowdOf(m);
    if (m.ask == null || m.ask <= 0 || m.ask >= 0.999) asksOk = false;
    sumAsk += m.ask != null && m.ask > 0 ? m.ask : crowdOf(m);
    sumBid += m.bid != null && m.bid > 0 ? m.bid : 0;
  }
  const field = open ? clamp(1 - sumMid, 0, 0.99) : 0;
  let verdict = "coherent";
  let plain = "Outcome prices add up to about 100%. Nothing to take here.";
  if (!open && asksOk && sumAsk <= 0.998) {
    verdict = "buy_set";
    plain = `Buying one YES of every outcome costs ${(sumAsk * 100).toFixed(2)}¢ and pays $1 for sure (+${((1 - sumAsk) * 100).toFixed(2)}¢).`;
  } else if (sumBid >= 1.002) {
    verdict = "mint_set";
    plain = `The best bids add up to ${(sumBid * 100).toFixed(2)}¢. Mint a $1 full set and sell each outcome into those bids (+${((sumBid - 1) * 100).toFixed(2)}¢).`;
  } else if (!open && sumMid >= 1.018) {
    verdict = "overround";
    plain = `A closed set of outcomes adds to ${(sumMid * 100).toFixed(1)}%, ${((sumMid - 1) * 100).toFixed(1)} points too much. The long shots are overpriced: their NO is the cheap side.`;
  } else if (!open && sumMid <= 0.982) {
    verdict = "underround";
    plain = `A closed set of outcomes adds to only ${(sumMid * 100).toFixed(1)}%. Patient YES bids tend to drift up toward 100%.`;
  } else if (open && sumMid >= 1.01) {
    verdict = "open_overround";
    plain = `The named outcomes already add to ${(sumMid * 100).toFixed(1)}%, leaving nothing for a new or unlisted outcome.`;
  } else if (open && field >= 0.04) {
    verdict = "field_implied";
    plain = `Named outcomes add to ${(sumMid * 100).toFixed(1)}%, so the market gives ${(field * 100).toFixed(1)}% to someone not on the list yet.`;
  }
  return {
    eventId: event.id,
    eventTitle: event.title,
    url: event.url,
    domain: event.domain,
    open,
    outcomes: ms.length,
    sumMid,
    sumAsk,
    sumBid,
    overround: sumMid - 1,
    buySetEdge: !open && asksOk ? 1 - sumAsk : 0,
    mintSetEdge: sumBid - 1,
    field,
    verdict,
    plain,
    volume24h: event.volume24h || ms.reduce((s, m) => s + m.volume24h, 0),
    liquidity: event.liquidity || ms.reduce((s, m) => s + m.liquidity, 0),
    legs: ms
      .slice()
      .sort((a, b) => crowdOf(b) - crowdOf(a))
      .slice(0, 12)
      .map((m) => {
        const share = !open && sumMid > 0.25 ? crowdOf(m) / sumMid : crowdOf(m);
        return { id: m.id, label: m.label || m.question, yes: crowdOf(m), fairShare: share, skew: share - crowdOf(m), bid: m.bid, ask: m.ask, liquidity: m.liquidity };
      }),
  };
}

const NEG_RANK = { buy_set: 4, mint_set: 4, overround: 3, underround: 3, open_overround: 3, field_implied: 2, coherent: 1 };
export function rankNegRisk(rows) {
  return rows.sort((a, b) => NEG_RANK[b.verdict] - NEG_RANK[a.verdict] || Math.abs(b.overround) * Math.log10(Math.max(100, b.volume24h)) - Math.abs(a.overround) * Math.log10(Math.max(100, a.volume24h)));
}

// A slate of up to 8 positions: quarter-Kelly each, shrunk by 1/sqrt(k) when k picks share a
// topic, then scaled down so the total never passes the cap.
export function kellySlate(legs, { bankroll = 1000, cap = 0.55 } = {}) {
  const bank = Math.max(50, Number(bankroll) || 1000);
  const capPct = clamp(Number(cap) || 0.55, 0.1, 0.9);
  const list = (legs || []).filter(Boolean).slice(0, 8);
  const perTopic = new Map();
  for (const l of list) perTopic.set(l.domain?.id || "other", (perTopic.get(l.domain?.id || "other") || 0) + 1);
  const raw = list.map((l) => {
    const k = l.side && l.entry != null && l.winProb != null
      ? (() => {
          const net = l.winProb - l.entry;
          const full = net > 0 ? clamp(net / (1 - l.entry), 0, 1) : 0;
          return { side: l.side, entry: l.entry, winProb: l.winProb, netEdge: net, quarterKelly: full * 0.25, evPer100: (net / l.entry) * 100 };
        })()
      : kellySizing({ fair: l.fair, crowd: l.yes, spread: l.spread });
    const same = perTopic.get(l.domain?.id || "other") || 1;
    const haircut = 1 / Math.sqrt(same);
    return { id: l.id, question: l.question, label: l.label, url: l.url, domain: l.domain, model: l.model, yes: l.yes, fair: l.fair, ...k, sameTopic: same, haircut, rawPct: k.quarterKelly, adj: k.quarterKelly * haircut };
  });
  const sum = raw.reduce((s, l) => s + l.adj, 0);
  const scale = sum > capPct && sum > 0 ? capPct / sum : 1;
  let total = 0;
  let ev = 0;
  const legsOut = raw.map((l) => {
    const pct = l.adj * scale;
    const usd = Math.round(bank * pct * 100) / 100;
    const exp = (usd * l.evPer100) / 100;
    total += usd;
    ev += exp;
    return { ...l, pct, usd, expectedUsd: exp };
  });
  return { bankroll: bank, cap: capPct, legs: legsOut, total, totalPct: total / bank, reserve: Math.max(0, bank - total), expectedUsd: ev, capped: scale < 0.999 };
}
