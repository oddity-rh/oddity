// Minimal Streamable-HTTP MCP server (JSON responses, stateless).
import * as engine from "./engine.js";
import * as ledger from "./ledger.js";

const TOOLS = [
  {
    name: "read_market",
    description: "Price one Polymarket market: crowd price, AUSPEX fair probability (when modeled), executable edge after the spread, quarter-Kelly stake, and fine-print flags. Accepts a polymarket.com/event URL, a slug, a market id, or words from the question.",
    inputSchema: { type: "object", properties: { query: { type: "string" } }, required: ["query"] },
  },
  {
    name: "list_price_gaps",
    description: "Live markets where the AUSPEX model disagrees with the order book by more than the cost of trading. Sorted by edge per share.",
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
    description: "Run a researched AI forecast (web search, base rate, fine print) on a live market id. Rate limited per caller.",
    inputSchema: { type: "object", properties: { marketId: { type: "string" }, wallet: { type: "string", description: "Optional Robinhood Chain address holding $AUSPEX for a higher daily limit" } }, required: ["marketId"] },
  },
  {
    name: "track_record",
    description: "Settled forecasts scored against outcomes: AUSPEX Brier score vs the market price at the same moment, calibration buckets, and recent results.",
    inputSchema: { type: "object", properties: {} },
  },
  {
    name: "get_seal",
    description: "Hourly Merkle seal of AUSPEX forecasts, with every leaf and its proof. Omit hour for the list of recent seals.",
    inputSchema: { type: "object", properties: { hour: { type: "number", description: "Unix seconds at the top of the hour" } } },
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
    default:
      throw Object.assign(new Error(`Unknown tool ${name}`), { code: -32602 });
  }
}

async function one(msg, ctx) {
  const { id, method, params = {} } = msg || {};
  const ok = (result) => ({ jsonrpc: "2.0", id, result });
  if (id === undefined) return null; // notification
  if (method === "initialize") return ok({ protocolVersion: params.protocolVersion || "2025-06-18", capabilities: { tools: {} }, serverInfo: { name: "auspex", version: "0.1.0" } });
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
