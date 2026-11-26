// Structural checks that need no forecast at all:
//  - Ladder breaks: a harder outcome priced above an easier one in the same event.
//  - Book sums: mutually exclusive outcomes whose prices don't add up to $1.
//  - Fine print: rule wording and oracle states that change how a market resolves.

const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];

function labelNumber(label) {
  const m = String(label).replace(/,/g, "").match(/(-?[\d.]+)\s*(k|m|b|t|%)?(?![a-z])/i);
  if (!m) return null;
  return Number(m[1]) * ({ k: 1e3, m: 1e6, b: 1e9, t: 1e12 }[(m[2] || "").toLowerCase()] || 1);
}
function labelDate(label) {
  const m = String(label).toLowerCase().match(/(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?\s+(\d{1,2})(?:,?\s*(20\d\d))?/);
  if (!m) return null;
  const y = m[3] ? Number(m[3]) : new Date().getUTCFullYear();
  return Date.UTC(y, MONTHS.indexOf(m[1]), Number(m[2]));
}

// Which direction makes an outcome harder? Returns comparator info or null.
function ladderKind(market) {
  const q = market.question.toLowerCase();
  const lbl = market.label || "";
  // Date ladders: each market's own deadline is its endDate (labels often omit the year).
  // Polymarket sometimes gives every market in the event the same final endDate, so a date
  // written with its year in the question wins; otherwise fall back to the market's own endDate.
  if (/\bby\b|\bbefore\b/.test(q) && labelDate(lbl) != null) {
    const dated = /(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?\s+\d{1,2},?\s*20\d\d/i.test(market.question) ? labelDate(market.question) : null;
    const key = dated ?? (market.end ? Date.parse(market.end) : null);
    return key == null ? null : { axis: "date", key, harder: "lower" };
  }
  const n = labelNumber(lbl.replace(/[↑↓]/g, ""));
  if (n == null) return null;
  if (/↓|\bdip\b|\bbelow\b|\bless than\b|\bunder\b|\bfall\b|\bdrop\b/.test(q + lbl)) return { axis: "value", key: n, harder: "lower" };
  if (/↑|\breach\b|\babove\b|\bmore than\b|\bat least\b|\bor more\b|\bexceed|\bover\b|\bhit\b/.test(q + lbl)) return { axis: "value", key: n, harder: "higher" };
  return null;
}

export function findLadderBreaks(event) {
  const groups = new Map();
  for (const m of event.markets) {
    if (m.bid == null || m.ask == null || !m.acceptingOrders) continue;
    const k = ladderKind(m);
    if (!k) continue;
    const g = `${k.axis}:${k.harder}:${/↓|dip/i.test(m.question + m.label) ? "dn" : "up"}`;
    if (!groups.has(g)) groups.set(g, []);
    groups.get(g).push({ m, k });
  }
  const breaks = [];
  for (const list of groups.values()) {
    if (list.length < 2) continue;
    // order from easiest to hardest
    list.sort((a, b) => (a.k.harder === "higher" ? a.k.key - b.k.key : b.k.key - a.k.key));
    for (let i = 0; i < list.length; i++) {
      for (let j = i + 1; j < list.length; j++) {
        // Same deadline or same level: we cannot tell which is harder, so it is never a lock.
        if (list[i].k.key === list[j].k.key) continue;
        const easy = list[i].m;
        const hard = list[j].m;
        // The harder YES pays only if the easier YES also pays.
        // Buy easier YES at ask, buy harder NO at (1 - bid): pays >= $1 always.
        const cost = easy.ask + (1 - hard.bid);
        const lockedProfit = 1 - cost;
        if (lockedProfit >= 0.003) {
          breaks.push({
            eventId: event.id,
            eventTitle: event.title,
            url: event.url,
            domain: event.domain,
            easier: { id: easy.id, label: easy.label || easy.question, ask: easy.ask, bid: easy.bid, yes: easy.yes },
            harder: { id: hard.id, label: hard.label || hard.question, ask: hard.ask, bid: hard.bid, yes: hard.yes },
            cost,
            lockedProfit,
            size: Math.min(easy.liquidity, hard.liquidity),
            volume24h: easy.volume24h + hard.volume24h,
          });
        }
      }
    }
  }
  return breaks.sort((a, b) => b.lockedProfit - a.lockedProfit);
}

export function bookSums(event) {
  if (!event.negRisk || event.markets.length < 3) return null;
  const ms = event.markets.filter((m) => m.acceptingOrders);
  if (ms.length !== event.markets.length) return null;
  const withBook = ms.filter((m) => m.ask != null && m.bid != null);
  if (withBook.length !== ms.length) return null;
  const sumAsk = withBook.reduce((s, m) => s + m.ask, 0);
  const sumBid = withBook.reduce((s, m) => s + m.bid, 0);
  const sumMid = withBook.reduce((s, m) => s + (m.mid ?? m.yes), 0);
  const complete = !event.negRiskAugmented; // augmented events can add new outcomes later
  const catchAll = withBook.some((m) => /^(other|none|no one|nobody|neither|no winner|none of (the|these)|another)/i.test((m.label || m.question).trim()) || /\b(other|none of)\b/i.test(m.label || ""));
  let verdict = "fair";
  if (complete && sumAsk < 0.999) verdict = "buy_all";
  else if (complete && sumBid > 1.001) verdict = "sell_all";
  else if (sumMid > 1.04) verdict = "overpriced";
  else if (sumMid < 0.96) verdict = "underpriced";
  return {
    eventId: event.id,
    eventTitle: event.title,
    url: event.url,
    domain: event.domain,
    outcomes: withBook.length,
    complete,
    catchAll,
    sumAsk,
    sumBid,
    sumMid,
    buyAllProfit: complete ? 1 - sumAsk : null,
    sellAllProfit: complete ? sumBid - 1 : null,
    verdict,
    volume24h: event.volume24h,
    liquidity: event.liquidity,
    legs: withBook
      .map((m) => ({ id: m.id, label: m.label || m.question, bid: m.bid, ask: m.ask, mid: m.mid, fairShare: (m.mid ?? m.yes) / sumMid }))
      .sort((a, b) => b.mid - a.mid),
  };
}

const RULES = [
  { id: "announce", level: "high", re: /\b(officially announce|announce[sd]?|confirm(?:s|ed)?)\b/i, title: "An announcement may be enough", plain: "The rules talk about an announcement or confirmation. Check whether a statement counts, or whether the thing has to actually happen." },
  { id: "consensus", level: "medium", re: /consensus of credible reporting|credible report/i, title: "Settled by news reports", plain: "No single official source decides this. It settles on what credible media report, which leaves room for argument." },
  { id: "first-release", level: "medium", re: /\b(advance|initial|first|preliminary) (estimate|print|reading|figure|data release)|subsequent revisions?|revisions? (?:will|shall) not|regardless of (?:any )?revision/i, title: "First number counts, revisions don't", plain: "The first published figure decides it. Later revisions are ignored." },
  { id: "cancel-no", level: "medium", re: /(cancel+ed|postponed|delayed|does not (?:occur|happen|take place))[^.]{0,80}resolve to "?no/i, title: "Delay or cancel means NO", plain: "If the event slips or is cancelled, the market pays NO, even if it happens a bit later." },
  { id: "timezone", level: "low", re: /\b(ET|EST|EDT|UTC|GMT)\b/, title: "Deadline has a time zone", plain: "The deadline is tied to a specific clock. Check the exact hour, not only the date." },
  { id: "source-specific", level: "low", re: /\b(binance|coinbase|bls\.gov|federal reserve|official website|according to)\b/i, title: "One named data source", plain: "A specific source decides the result. Other exchanges or sites showing different numbers do not count." },
  { id: "clarified", level: "high", re: /\b(clarification|update:|additional context|edited)\b/i, title: "Rules were clarified after launch", plain: "The market added a clarification after it opened. Early traders may have priced the old wording." },
  { id: "intraday", level: "low", re: /\b(1[- ]minute candle|intraday|at any point|any time)\b/i, title: "A brief touch counts", plain: "A single moment at the price is enough. It does not need to close there." },
];

export function finePrint(market) {
  const text = `${market.question}\n${market.description}`;
  const flags = [];
  for (const r of RULES) {
    const m = text.match(r.re);
    if (!m) continue;
    // Quote around the match, trimmed to whole words.
    let a = Math.max(0, m.index - 60);
    let b = Math.min(text.length, m.index + m[0].length + 90);
    if (a > 0) a = text.indexOf(" ", a) + 1 || a;
    if (b < text.length) b = text.lastIndexOf(" ", b) > m.index ? text.lastIndexOf(" ", b) : b;
    const quote = `${a > 0 ? "…" : ""}${text.slice(a, b).replace(/\s+/g, " ").trim()}${b < text.length ? "…" : ""}`;
    flags.push({ id: r.id, level: r.level, title: r.title, plain: r.plain, quote });
  }
  const uma = (market.umaStatuses || []).map(String);
  if (uma.length) {
    const last = uma[uma.length - 1];
    const disputed = uma.some((s) => /disput/i.test(s));
    flags.unshift({
      id: "oracle",
      level: disputed ? "high" : "medium",
      title: disputed ? "Result was disputed on the oracle" : `Oracle status: ${last}`,
      plain: disputed ? "Someone challenged the proposed result on UMA. Settlement can take longer and may flip." : "A result has been proposed on the UMA oracle and is waiting to settle.",
      quote: `UMA statuses: ${uma.join(" → ")}`,
    });
  }
  if (market.spread != null && market.spread >= 0.05) {
    flags.push({ id: "wide-spread", level: "medium", title: "Wide gap between buy and sell", plain: `Buying and selling right away loses ${(market.spread * 100).toFixed(1)}¢ per share. The displayed price is softer than it looks.`, quote: `bid ${(market.bid * 100).toFixed(1)}¢ · ask ${(market.ask * 100).toFixed(1)}¢` });
  }
  const score = flags.reduce((s, f) => s + ({ high: 3, medium: 2, low: 1 }[f.level] || 0), 0);
  return { flags, score, level: score >= 6 ? "high" : score >= 4 ? "medium" : flags.length ? "low" : "clear" };
}

// Executable edge vs a fair probability, using the actual book.
export function edgeAgainstBook(fair, market) {
  const ask = market.ask ?? market.yes;
  const bid = market.bid ?? market.yes;
  const yesEdge = fair - ask; // buy YES at ask
  const noEdge = bid - fair; // buy NO at (1 - bid)
  if (yesEdge >= noEdge && yesEdge > 0) return { side: "YES", price: ask, edge: yesEdge, winProb: fair };
  if (noEdge > 0) return { side: "NO", price: 1 - bid, edge: noEdge, winProb: 1 - fair };
  return { side: null, price: null, edge: Math.max(yesEdge, noEdge), winProb: null };
}

// Quarter-Kelly stake for a binary share bought at `price` that pays $1.
export function kellyStake({ winProb, price, bankroll = 1000, fraction = 0.25, cap = 0.1 }) {
  if (!winProb || !price || price <= 0 || price >= 1) return { pct: 0, usd: 0, shares: 0, evPer100: 0 };
  const f = Math.max(0, (winProb - price) / (1 - price));
  const pct = Math.min(cap, f * fraction);
  const usd = bankroll * pct;
  return { pct, usd, shares: usd / price, evPer100: ((winProb - price) / price) * 100, fullKelly: f };
}
