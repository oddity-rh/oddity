import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import * as engine from "./engine.js";
import * as ledger from "./ledger.js";
import { aiEnabled, aiRead } from "./ai.js";
import { tierOf, takeQuota, refundQuota, token, TIERS, claimBurn, recentBurns, BURN_MIN, BURN_DAYS } from "./tier.js";
import { handleMcp } from "./mcp.js";
import * as flow from "./flow.js";
import * as traders from "./traders.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const WEB = path.resolve(here, "../web");
const VENDOR = { "/vendor/ethers.js": path.resolve(here, "../node_modules/ethers/dist/ethers.umd.min.js"), "/oddity.js": path.resolve(here, "../bin/oddity.js") };
const PORT = Number(process.env.PORT || 3630);
const HOST = process.env.HOST || "127.0.0.1";
const TYPES = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8", ".svg": "image/svg+xml", ".png": "image/png", ".ico": "image/x-icon", ".txt": "text/plain; charset=utf-8", ".md": "text/markdown; charset=utf-8", ".json": "application/json" };

const pendingAi = new Map();

function send(res, status, body, type = "application/json; charset=utf-8", extra = {}) {
  const data = typeof body === "string" || Buffer.isBuffer(body) ? body : JSON.stringify(body);
  res.writeHead(status, { "content-type": type, "access-control-allow-origin": "*", "cache-control": "no-store", ...extra });
  res.end(data);
}
const readBody = (req) =>
  new Promise((resolve, reject) => {
    let b = "";
    let over = false;
    req.on("data", (c) => {
      if (over) return;
      b += c;
      if (b.length > 1e5) (over = true), reject(Object.assign(new Error("Request is too large"), { status: 413 }));
    });
    req.on("end", () => {
      if (over) return;
      try {
        resolve(b ? JSON.parse(b) : {});
      } catch {
        reject(Object.assign(new Error("Invalid JSON body"), { status: 400 }));
      }
    });
  });
// Only trust forwarding headers when the request came through our own proxy on this machine,
// and then take the address the proxy saw, not anything the visitor typed into the header.
const clientIp = (req) => {
  const sock = String(req.socket.remoteAddress || "").replace(/^::ffff:/, "");
  if (sock !== "127.0.0.1" && sock !== "::1") return sock;
  const real = String(req.headers["x-real-ip"] || "").trim();
  if (real) return real;
  const fwd = String(req.headers["x-forwarded-for"] || "").split(",").map((x) => x.trim()).filter(Boolean);
  return fwd.at(-1) || sock;
};
const clampNum = (v, lo, hi, dflt) => {
  const n = Number(v);
  return v == null || v === "" || !Number.isFinite(n) ? dflt : Math.min(hi, Math.max(lo, n));
};
const clampInt = (v, lo, hi, dflt) => Math.round(clampNum(v, lo, hi, dflt));
// Hard ceiling on paid AI reads per day across every visitor, whatever their tier.
const AI_DAILY_CAP = Number(process.env.AI_DAILY_CAP || 100);

export async function runAiRead(id, wallet, ip) {
  const st = engine.getState();
  const m = st.byMarket.get(String(id));
  if (!m) throw Object.assign(new Error("Market not found in the live scan"), { status: 404 });
  const cachedRead = engine.getAiRead(m.id);
  if (cachedRead && Date.now() - cachedRead.at < 6 * 3_600_000) return { read: cachedRead, cached: true };
  if (!aiEnabled()) throw Object.assign(new Error("AI reads are not available right now"), { status: 503 });
  const tier = await tierOf(wallet).catch(() => ({ ...TIERS[0] }));
  // A typed wallet is not proof of ownership, so the visitor's network address is always charged too.
  // Holders get their tier's allowance, but never more than that per address.
  const keys = [`ip:${ip}`, ...(tier.wallet ? [`w:${tier.wallet.toLowerCase()}`] : [])];
  const all = takeQuota("all", AI_DAILY_CAP);
  if (!all.ok) throw Object.assign(new Error("Today's AI reads are used up. They reset at 00:00 UTC."), { status: 429 });
  const taken = [];
  let q = null;
  for (const k of keys) {
    const r = (q = takeQuota(k, tier.aiPerDay));
    if (!r.ok) {
      for (const t of [...taken, "all"]) refundQuota(t);
      throw Object.assign(new Error(`Daily AI read limit reached (${tier.aiPerDay}/day for ${tier.name}). Holding more $ODDS raises it.`), { status: 429 });
    }
    taken.push(k);
  }
  if (!pendingAi.has(m.id)) {
    pendingAi.set(
      m.id,
      aiRead({ ...m, ...(engine.getState().board.find((r) => r.id === m.id) || {}), description: m.description })
        .then((read) => (engine.setAiRead(m.id, read), read))
        .finally(() => pendingAi.delete(m.id))
    );
  }
  try {
    return { read: await pendingAi.get(m.id), cached: false, quota: q };
  } catch (e) {
    for (const k of [...keys, "all"]) refundQuota(k);
    console.error("[ai]", e.status || "", e.message);
    throw Object.assign(new Error("AI reads are paused for a moment. Your daily count was not used. Try again later."), { status: 503 });
  }
}

// Endpoints that call Polymarket or the chain on each request. One visitor hammering them
// could get this server's address throttled for everyone, so each address gets a budget.
const UPSTREAM = new Set(["/api/market", "/api/history", "/api/book", "/api/trades", "/api/holders", "/api/smart", "/api/traders", "/api/wins", "/api/wallet", "/api/tier", "/api/burns", "/api/flow", "/api/watch"]);
const hits = new Map();
function overBudget(ip, perMin = 120) {
  const now = Date.now();
  const h = hits.get(ip);
  if (!h || now - h.start > 60_000) return hits.set(ip, { start: now, n: 1 }), false;
  if (hits.size > 50_000) hits.clear();
  return ++h.n > perMin;
}

async function api(req, res, url) {
  const p = url.pathname;
  const qs = url.searchParams;
  if (UPSTREAM.has(p) && overBudget(clientIp(req))) return send(res, 429, { error: "Too many requests from your connection. Wait a minute and try again." }, undefined, { "retry-after": "60" });
  if (p === "/api/summary") return send(res, 200, { ...engine.summary(), ai: aiEnabled(), token: token(), ledger: ledger.stats(), error: engine.getState().error });
  if (p === "/api/board") return send(res, 200, engine.board({ domain: qs.get("domain") || "all", model: qs.get("model") || "all", onlyGaps: qs.get("gaps") === "1", limit: clampInt(qs.get("limit"), 1, 200, 80) }));
  if (p === "/api/market") {
    const v = await engine.lookup(qs.get("q") || qs.get("id") || "");
    return v ? send(res, 200, v) : send(res, 404, { error: "No live market matched. Paste a polymarket.com/event/… link or a few words from the question." });
  }
  if (["/api/history", "/api/book", "/api/trades", "/api/holders"].includes(p)) {
    const m = engine.getState().byMarket.get(String(qs.get("id") || ""));
    if (!m) return send(res, 404, { error: "Market not found in the live scan" });
    try {
      if (p === "/api/history") return send(res, 200, await flow.history(m, qs.get("range") || "1w"));
      if (p === "/api/book") return send(res, 200, await flow.book(m));
      if (p === "/api/trades") return send(res, 200, await flow.trades(m));
      return send(res, 200, await flow.holders(m));
    } catch (e) {
      return send(res, 502, { error: "Polymarket did not answer in time. Try again in a moment." });
    }
  }
  if (p === "/api/flow") {
    const min = [500, 1000, 5000, 25000].includes(Number(qs.get("min"))) ? Number(qs.get("min")) : 1000;
    try {
      const t = engine.annotateFlow(await flow.bigTrades(min));
      return send(res, 200, { min, trades: t.slice(0, 120), markets: engine.flowSummary(t), movers: engine.movers() });
    } catch {
      return send(res, 502, { error: "Polymarket did not answer in time. Try again in a moment." });
    }
  }
  if (p === "/api/rewards") return send(res, 200, { lp: engine.rewards().slice(0, 150), holding: engine.holdingMarkets(), holdApr: 0.04 });
  if (p === "/api/today") return send(res, 200, engine.today());
  if (p === "/api/settling") return send(res, 200, engine.settling());
  if (["/api/traders", "/api/wins", "/api/wallet", "/api/smart"].includes(p)) {
    try {
      if (p === "/api/traders") return send(res, 200, await traders.leaderboard({ period: qs.get("period") || "week", category: qs.get("category") || "overall", sort: qs.get("sort") || "pnl", limit: 50 }));
      if (p === "/api/wins") return send(res, 200, await traders.biggestWins({ period: qs.get("period") || "week", category: qs.get("category") || "overall" }));
      if (p === "/api/wallet") return send(res, 200, await traders.wallet(String(qs.get("address") || "").trim()));
      const m = engine.getState().byMarket.get(String(qs.get("id") || ""));
      if (!m) return send(res, 404, { error: "Market not found in the live scan" });
      return send(res, 200, await traders.smartHolders(m));
    } catch (e) {
      return send(res, e.status || 502, { error: e.status ? e.message : "Polymarket did not answer in time. Try again in a moment." });
    }
  }
  if (p === "/api/traps") return send(res, 200, engine.trapRadar({ domain: qs.get("domain") || "all", limit: clampInt(qs.get("limit"), 1, 80, 40) }));
  if (p === "/api/negrisk") return send(res, 200, engine.negRisk({ mode: qs.get("mode") || "all", limit: clampInt(qs.get("limit"), 1, 80, 40) }));
  if (p === "/api/slate") return send(res, 200, engine.slate({ ids: String(qs.get("ids") || "").split(",").filter(Boolean).slice(0, 8), bankroll: clampNum(qs.get("bankroll"), 10, 10_000_000, 1000), cap: clampNum(qs.get("cap"), 0.05, 0.9, 0.55) }));
  if (p === "/api/burns" && req.method === "POST") {
    const body = await readBody(req);
    try {
      return send(res, 200, await claimBurn(String(body.tx || "").trim()));
    } catch (e) {
      return send(res, e.status || 502, { error: e.status ? e.message : "Robinhood Chain did not answer. Try again in a moment." });
    }
  }
  if (p === "/api/burns") return send(res, 200, { min: BURN_MIN, days: BURN_DAYS, recent: recentBurns() });
  if (p === "/api/yield") return send(res, 200, engine.yields({ minPrice: 0.9 }).slice(0, 300));
  if (p === "/api/watch") return send(res, 200, await engine.watch(String(qs.get("ids") || "").split(",").filter(Boolean)));
  if (p === "/api/ladders") return send(res, 200, engine.getState().ladders.slice(0, 100));
  if (p === "/api/books") return send(res, 200, engine.getState().books.slice(0, 100));
  if (p === "/api/fineprint") return send(res, 200, engine.getState().fine);
  if (p === "/api/record") return send(res, 200, ledger.trackRecord());
  if (p === "/api/seals") return send(res, 200, ledger.epochs(clampInt(qs.get("limit"), 1, 500, 48)));
  if (p.startsWith("/api/seals/")) {
    const d = ledger.epochDetail(p.split("/").pop());
    return d ? send(res, 200, d) : send(res, 404, { error: "No sealed epoch for that hour" });
  }
  if (p === "/api/tier") {
    try {
      return send(res, 200, { ...(await tierOf(qs.get("wallet") || "")), tiers: TIERS, token: token() });
    } catch {
      return send(res, 502, { error: "Robinhood Chain did not answer, so we could not read this balance. Try again in a moment." });
    }
  }
  if (p === "/api/ai" && req.method === "POST") {
    const body = await readBody(req);
    try {
      return send(res, 200, await runAiRead(body.id, body.wallet, clientIp(req)));
    } catch (e) {
      return send(res, e.status || 500, { error: e.message });
    }
  }
  return send(res, 404, { error: "Unknown endpoint" });
}

function serveStatic(res, p) {
  if (p === "/favicon.ico") p = "/icon-32.png";
  if (VENDOR[p]) return fs.createReadStream(VENDOR[p]).pipe((res.writeHead(200, { "content-type": TYPES[".js"], "cache-control": "public, max-age=86400" }), res));
  let file = path.normalize(path.join(WEB, p));
  if (!file.startsWith(WEB)) return send(res, 403, "Forbidden", "text/plain");
  if (!fs.existsSync(file) || fs.statSync(file).isDirectory()) file = path.join(WEB, "index.html"); // SPA fallback
  const ext = path.extname(file);
  res.writeHead(200, { "content-type": TYPES[ext] || "application/octet-stream", "cache-control": [".html", ".css", ".js"].includes(ext) ? "no-cache" : "public, max-age=300" });
  fs.createReadStream(file).pipe(res);
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, "http://localhost");
  try {
    if (req.method === "OPTIONS") return send(res, 204, "", "text/plain", { "access-control-allow-headers": "content-type, mcp-session-id", "access-control-allow-methods": "GET, POST, OPTIONS" });
    if (url.pathname === "/mcp") {
      if (req.method !== "POST") return send(res, 405, { error: "POST JSON-RPC 2.0 to /mcp" });
      const body = await readBody(req);
      if (body?.method === "tools/call" && overBudget(clientIp(req))) return send(res, 200, { jsonrpc: "2.0", id: body.id ?? null, error: { code: -32029, message: "Too many requests from your connection. Wait a minute and try again." } });
      const out = await handleMcp(body, { ip: clientIp(req), runAiRead });
      return out == null ? send(res, 202, "", "text/plain") : send(res, 200, out);
    }
    if (url.pathname.startsWith("/api/")) return await api(req, res, url);
    return serveStatic(res, url.pathname);
  } catch (e) {
    if (!e.status) console.error(e);
    return send(res, e.status || 500, { error: e.status ? e.message : "Something went wrong on our side. Try again in a moment." });
  }
});

// Each hour the panel reads the two strongest non-crypto gaps with no fresh AI read
// (crypto price markets already have the price model, which does better than any panel).
let lastAutoHour = 0;
let panelPausedUntil = 0;
async function autoPanel() {
  const hour = Math.floor(Date.now() / 3_600_000);
  if (!aiEnabled() || hour === lastAutoHour || Date.now() < panelPausedUntil) return;
  lastAutoHour = hour;
  const st = engine.getState();
  const picks = engine.board({ onlyGaps: true, limit: 200 }).filter((r) => r.model === "actuarial" && !engine.getAiRead(r.id)).slice(0, 2);
  for (const r of picks) {
    const m = st.byMarket.get(r.id);
    if (!m) continue;
    if (!takeQuota("all", AI_DAILY_CAP).ok) break;
    try {
      engine.setAiRead(m.id, await aiRead({ ...m, ...r, description: m.description }));
      console.log("[panel] read", r.question.slice(0, 60));
    } catch (e) {
      console.warn("[panel]", e.message.slice(0, 120));
      // An unfunded or rejected key will fail every time; stop spending requests for a day.
      if (/credit balance|invalid x-api-key|authentication|unauthorized|forbidden|HTTP 40[13]/i.test(e.message)) {
        panelPausedUntil = Date.now() + 24 * 3_600_000;
        console.warn("[panel] paused 24h: the AI key cannot be used");
        break;
      }
    }
  }
}

async function loop() {
  await engine.scan();
  // A failed first scan leaves the site empty; try again soon instead of waiting the full interval.
  if (engine.getState().error && !engine.getState().byMarket.size) setTimeout(loop, 20_000);
  autoPanel().catch(() => {});
  const s = engine.summary();
  console.log(`[scan] ${s.markets} markets, ${s.modeled} modeled, ${s.gaps} gaps, ${s.ladderBreaks} ladder breaks in ${s.scanMs}ms`);
}

server.listen(PORT, HOST, () => {
  console.log(`Oddity on http://localhost:${PORT}`);
  loop();
  setInterval(loop, 3 * 60_000);
  setInterval(() => ledger.settle().then((n) => n && console.log(`[ledger] settled ${n}`)).catch((e) => console.warn("[ledger]", e.message)), 20 * 60_000);
  setTimeout(() => ledger.settle().then((n) => console.log(`[ledger] settled ${n}`)).catch((e) => console.warn("[ledger]", e.message)), 30_000);
});
for (const sig of ["SIGINT", "SIGTERM"]) process.on(sig, () => (ledger.flush(), process.exit(0)));
