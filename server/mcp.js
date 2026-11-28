// Minimal Streamable-HTTP MCP server (JSON responses, stateless).
import * as engine from "./engine.js";
import * as ledger from "./ledger.js";
import * as flow from "./flow.js";
import * as traders from "./traders.js";

const TOOLS = [
  {
    name: "read_market",
    description: "Price one Polymarket market: crowd price, Oddity fair probability (price-path model for crypto prices, four order-book signals with a per-signal breakdown for everything else), executable edge after the spread, quarter-Kelly stake, and fine-print flags. Accepts a polymarket.com/event URL, a slug, a market id, or words from the question.",
    inputSchema: { type: "object", properties: { query: { type: "string" } }, required: ["query"] },
  },
  {
    name: "list_price_gaps",
    description: "Live markets where the Oddity model disagrees with the order book by more than the cost of trading. Sorted by edge per share.",
    inputSchema: { type: "object", properties: { domain: { type: "string", enum: ["all", "crypto", "macro", "ai", "world", "politics", "other"] }, limit: { type: "number" } } },
  },
  {
    name: "list_ladder_breaks",
    description: "Events where a harder outcome is priced above an easier one (e.g. 'reach $100k' bid above 'reach $95k' ask). Buying the easier YES and the harder NO locks a profit at current prices.",
    inputSchema: { type: "object", properties: { limit: { type: "number" } } },
  },
  {
    name: "list_book_sums",
    description: "Multi-outcome events where the outcome prices do not add up to $1: buy-all baskets under $1, sell-all baskets over $1, and overpriced fields.",
    inputSchema: { type: "object", properties: { limit: { type: "number" } } },
  },
  {
    name: "list_fine_print",
    description: "High-volume markets whose rules or oracle state can surprise traders (announcement wording, first-release data, disputes, clarifications).",
    inputSchema: { type: "object", properties: { limit: { type: "number" } } },
  },
  {
    name: "ai_read",
    description: "Run the three-role AI panel (base-rate analyst with web search, trap devil on the fine print, chief forecaster) on a live market id. Quoted figures are checked against live data. Rate limited per caller.",
    inputSchema: { type: "object", properties: { marketId: { type: "string" }, wallet: { type: "string", description: "Optional Robinhood Chain address holding $ODDS for a higher daily limit" } }, required: ["marketId"] },
  },
  {
    name: "track_record",
    description: "Settled forecasts scored against outcomes: Oddity Brier score vs the market price at the same moment, calibration buckets, and recent results.",
    inputSchema: { type: "object", properties: {} },
  },
  {
    name: "get_seal",
    description: "Hourly Merkle seal of Oddity forecasts, with every leaf and its proof. Omit hour for the list of recent seals.",
    inputSchema: { type: "object", properties: { hour: { type: "number", description: "Unix seconds at the top of the hour" } } },
  },
  {
    name: "list_yield",
    description: "Near-certain outcomes (price 90–99.5¢) bought to hold to resolution: return, annualised return, days left, depth, rule alerts, and the Oddity model's probability where modeled. Sorted by annualised return.",
    inputSchema: { type: "object", properties: { minPrice: { type: "number", description: "0.9–0.995, default 0.95" }, maxDays: { type: "number", description: "Only outcomes paying out within this many days" }, limit: { type: "number" } } },
  },
  {
    name: "list_flow",
    description: "Large trades across all of Polymarket (newest first), the markets drawing the most large-trade money with its direction, and the biggest 24h price moves. Trades in modeled markets say whether they agree with Oddity.",
    inputSchema: { type: "object", properties: { minUsd: { type: "number", enum: [1000, 5000, 25000] }, limit: { type: "number" } } },
  },
  {
    name: "fill_cost",
    description: "Walk the live order book for one market: average price, shares and price impact for buying a USD amount of YES or NO, and the edge left against Oddity's probability.",
    inputSchema: { type: "object", properties: { marketId: { type: "string" }, side: { type: "string", enum: ["YES", "NO"] }, usd: { type: "number" } }, required: ["marketId", "side", "usd"] },
  },
  {
    name: "list_outcome_sums",
    description: "Multi-outcome (NegRisk) events checked against $1: full sets under $1, best bids over $1 (mint and sell), closed lists adding to more or less than 100%, and the probability an open list leaves for unlisted outcomes. Each row has a plain-English action.",
    inputSchema: { type: "object", properties: { mode: { type: "string", enum: ["all", "closed", "open"] }, limit: { type: "number" } } },
  },
  {
    name: "list_traps",
    description: "Trap radar: busy markets ranked by a 0–98 trap score (rule wording, clock cutoffs, single-venue candles, first print only, wide spread, thin book, headline churn, long lock-up), with quotes from the rules.",
    inputSchema: { type: "object", properties: { domain: { type: "string" }, limit: { type: "number" } } },
  },
  {
    name: "kelly_slate",
    description: "Size up to 8 positions together: quarter-Kelly each, shrunk by 1/sqrt(k) for k picks on the same topic, then scaled to a total cap (default 55%). Omit marketIds to use the strongest live gaps, one per event.",
    inputSchema: { type: "object", properties: { marketIds: { type: "array", items: { type: "string" } }, bankroll: { type: "number" }, cap: { type: "number", description: "0.1–0.9" } } },
  },
  {
    name: "check_wallet",
    description: "Full check of any Polymarket wallet: open value, profit split (trading, unrealised, liquidity rewards, rebates, holding yield, fees), 30-day profit series, winnings waiting to be claimed, and every open position scored against Oddity's price (holdEdge > 0 means Oddity would keep holding).",
    inputSchema: { type: "object", properties: { address: { type: "string", description: "Polymarket proxy wallet, 0x…" } }, required: ["address"] },
  },
  {
    name: "list_traders",
    description: "Polymarket profit or volume leaderboard for a period and category, plus the biggest single resolved wins.",
    inputSchema: { type: "object", properties: { period: { type: "string", enum: ["day", "week", "month", "all"] }, category: { type: "string", enum: ["overall", "politics", "crypto", "economics", "tech", "culture", "finance", "weather", "sports"] }, sort: { type: "string", enum: ["pnl", "volume"] } } },
  },
  {
    name: "market_holders",
    description: "Largest holders on each side of one market with their average price and profit there, badging wallets in this month's top 200 by profit, plus how many top traders sit on each side.",
    inputSchema: { type: "object", properties: { marketId: { type: "string" } }, required: ["marketId"] },
  },
  {
    name: "list_rewards",
    description: "Markets paying daily liquidity rewards to resting limit orders (daily pool, max distance from the middle in cents, minimum size, pool per $1K of resting book, whether the current spread already fits), plus markets paying Polymarket's yearly holding reward.",
    inputSchema: { type: "object", properties: { limit: { type: "number" } } },
  },
  {
    name: "today",
    description: "The day in one read: markets settled in the last 24 hours with Oddity's sealed forecast vs the market price and who was closer, live markets closing within 24 hours where Oddity and the market disagree by 3+ points, and the widest price gaps now.",
    inputSchema: { type: "object", properties: {} },
  },
  {
    name: "list_settling",
    description: "Markets past their end date or with a result proposed or disputed on the UMA oracle, with the leading side, what it still costs, and the cents left before $1.",
    inputSchema: { type: "object", properties: { limit: { type: "number" } } },
  },
];

const lim = (n, d, max = 50) => Math.max(1, Math.min(max, Number(n) || d));

async function callTool(name, a, ctx) {
  switch (name) {
    case "read_market":
      return (await engine.lookup(a.query)) || { error: "No live market matched" };
    case "list_price_gaps":
      return engine.board({ domain: a.domain || "all", onlyGaps: true, limit: lim(a.limit, 15) });
    case "list_ladder_breaks":
      return engine.getState().ladders.slice(0, lim(a.limit, 15));
    case "list_book_sums":
      return engine.getState().books.slice(0, lim(a.limit, 15));
    case "list_fine_print":
      return engine.getState().fine.slice(0, lim(a.limit, 15));
    case "ai_read":
      return (await ctx.runAiRead(a.marketId, a.wallet, `mcp:${ctx.ip}`)).read;
    case "track_record":
      return ledger.trackRecord();
    case "get_seal":
      return a.hour ? ledger.epochDetail(a.hour) || { error: "No seal for that hour" } : ledger.epochs(24);
    case "list_yield": {
      const min = Math.min(0.995, Math.max(0.9, Number(a.minPrice) || 0.95));
      return engine.yields({ minPrice: min }).filter((y) => !a.maxDays || y.daysLeft <= a.maxDays).slice(0, lim(a.limit, 20));
    }
    case "list_flow": {
      const min = [1000, 5000, 25000].includes(Number(a.minUsd)) ? Number(a.minUsd) : 5000;
      const t = engine.annotateFlow(await flow.bigTrades(min));
      return { trades: t.slice(0, lim(a.limit, 25, 100)), markets: engine.flowSummary(t), movers: engine.movers(12) };
    }
    case "fill_cost": {
      const m = engine.getState().byMarket.get(String(a.marketId));
      if (!m) return { error: "Market not found in the live scan" };
      const bk = await flow.book(m);
      const side = a.side === "NO" ? "NO" : "YES";
      const levels = side === "YES" ? bk.asks : bk.bids.map((x) => ({ price: 1 - x.price, size: x.size }));
      const want = Math.max(1, Number(a.usd) || 100);
      let spent = 0, shares = 0;
      for (const l of levels) {
        if (spent >= want) break;
        const take = Math.min(want - spent, l.price * l.size);
        spent += take;
        shares += take / l.price;
      }
      const avg = shares ? spent / shares : null;
      const row = engine.getState().board.find((r) => r.id === m.id);
      const win = row?.fair == null ? null : side === "YES" ? row.fair : 1 - row.fair;
      return { marketId: m.id, question: m.question, side, requestedUsd: want, filledUsd: spent, shares, avgPrice: avg, bestPrice: levels[0]?.price ?? null, priceImpact: avg != null && levels[0] ? avg - levels[0].price : null, oddityProbability: win, edgeAfterImpact: win != null && avg != null ? win - avg : null };
    }
    case "list_outcome_sums":
      return engine.negRisk({ mode: a.mode || "all", limit: lim(a.limit, 15) });
    case "list_traps":
      return engine.trapRadar({ domain: a.domain || "all", limit: lim(a.limit, 15) });
    case "kelly_slate":
      return engine.slate({ ids: (a.marketIds || []).map(String).slice(0, 8), bankroll: Number(a.bankroll) || 1000, cap: Number(a.cap) || 0.55 });
    case "check_wallet":
      return traders.wallet(String(a.address || "").trim());
    case "list_traders": {
      const [board, wins] = await Promise.all([traders.leaderboard({ period: a.period, category: a.category, sort: a.sort, limit: 25 }), traders.biggestWins({ period: a.period === "day" ? "week" : a.period, category: a.category, limit: 10 })]);
      return { leaderboard: board, biggestWins: wins };
    }
    case "market_holders": {
      const m = engine.getState().byMarket.get(String(a.marketId));
      return m ? traders.smartHolders(m) : { error: "Market not found in the live scan" };
    }
    case "list_rewards":
      return { liquidity: engine.rewards().slice(0, lim(a.limit, 20)), holding: engine.holdingMarkets().slice(0, lim(a.limit, 20)), holdingApr: 0.04 };
    case "today":
      return engine.today();
    case "list_settling":
      return engine.settling().slice(0, lim(a.limit, 20));
    default:
      throw Object.assign(new Error(`Unknown tool ${name}`), { code: -32602 });
  }
}

async function one(msg, ctx) {
  const { id, method, params = {} } = msg || {};
  const ok = (result) => ({ jsonrpc: "2.0", id, result });
  if (id === undefined) return null; // notification
  if (method === "initialize") return ok({ protocolVersion: params.protocolVersion || "2025-06-18", capabilities: { tools: {} }, serverInfo: { name: "oddity", version: "0.1.0" } });
  if (method === "ping") return ok({});
  if (method === "tools/list") return ok({ tools: TOOLS });
  if (method === "tools/call") {
    try {
      const data = await callTool(params.name, params.arguments || {}, ctx);
      return ok({ content: [{ type: "text", text: JSON.stringify(data) }] });
    } catch (e) {
      if (e.code === -32602) return { jsonrpc: "2.0", id, error: { code: -32602, message: e.message } };
      return ok({ content: [{ type: "text", text: e.message }], isError: true });
    }
  }
  return { jsonrpc: "2.0", id, error: { code: -32601, message: `Method not found: ${method}` } };
}

export async function handleMcp(body, ctx) {
  if (Array.isArray(body)) {
    const out = (await Promise.all(body.map((m) => one(m, ctx)))).filter(Boolean);
    return out.length ? out : null;
  }
  return one(body, ctx);
}
