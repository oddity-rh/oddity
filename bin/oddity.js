#!/usr/bin/env node
// Oddity CLI: read Polymarket from the terminal, run a local MCP bridge, or wire your agents.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import readline from "node:readline";

const BASE = ((process.env.ODDITY_URL || process.env.VERNIER_URL) || "https://oddityrh.trade").replace(/\/$/, "");
const args = process.argv.slice(2);
const flags = {};
const pos = [];
for (let i = 0; i < args.length; i++) {
  if (args[i].startsWith("--")) {
    const k = args[i].slice(2);
    const n = args[i + 1];
    if (!n || n.startsWith("--")) flags[k] = true;
    else (flags[k] = n), i++;
  } else pos.push(args[i]);
}
const VERSION = "0.1.2";
const cmd = flags.version || flags.v || pos[0] === "version" ? "version" : pos[0] || "help";
const pct = (x) => (x == null ? "  –  " : `${(x * 100).toFixed(1)}%`);
const c = (x) => (x == null ? "–" : `${(x * 100).toFixed(1)}¢`);
const cut = (s, n) => (s.length > n ? s.slice(0, n - 1) + "…" : s.padEnd(n));

async function get(p) {
  const r = await fetch(BASE + p, { headers: { accept: "application/json" }, signal: AbortSignal.timeout(30_000) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error || `HTTP ${r.status}`);
  return j;
}
const out = (j, fmt) => (flags.json ? console.log(JSON.stringify(j, null, 2)) : fmt(j));

const HELP = `oddity: Polymarket reads in your terminal  (server: ${BASE}, set ODDITY_URL to change)

  oddity today                               the day in one read: settled, closing, gaps
  oddity scan "<polymarket url or words>"   price one market, with the reason
  oddity gaps [--topic crypto|macro|ai|world|politics|other]
  oddity arb                                 ladder breaks + outcome sums
  oddity traps                               trap radar
  oddity yield [--days 31]                   near-certain outcomes per year
  oddity slate [--bankroll 1000] [--ids a,b] several bets sized together
  oddity wallet 0x…                          any wallet: value, profit, positions vs Oddity
  oddity traders [--period week] [--category crypto]
  oddity rewards                             markets paying liquidity rewards
  oddity mcp                                 stdio MCP bridge to the server
  oddity init                                add Oddity MCP to Claude Code, Claude Desktop, Cursor

  oddity --version

  add --json to any read for raw output`;

async function main() {
  if (cmd === "version") return console.log(`oddityrh ${VERSION}`);
  if (cmd === "scan") {
    const q = pos.slice(1).join(" ").trim();
    if (!q) throw new Error('Usage: oddity scan "<polymarket url or words>"');
    const m = await get(`/api/market?q=${encodeURIComponent(q)}`);
    return out(m, () => {
      console.log(`\n${m.question}\n${m.url}\n`);
      console.log(`  Market says   ${pct(m.yes)}     Oddity says  ${pct(m.fair)}   (${m.model || "no model"})`);
      console.log(`  Bid / ask     ${c(m.bid)} / ${c(m.ask)}   24h volume $${Math.round(m.volume24h).toLocaleString()}   depth $${Math.round(m.liquidity).toLocaleString()}`);
      if (m.factors) for (const f of m.factors) console.log(`    ${cut(f.label, 30)} ${(f.value >= 0 ? "+" : "") + (f.value * 100).toFixed(1)} pts`);
      console.log(m.side ? `\n  → Buy ${m.side} at ${c(m.entry)}: worth +${c(m.edge)} per share. Quarter-Kelly ${(m.kelly.pct * 100).toFixed(1)}% of bankroll.` : `\n  → No trade: the gap is smaller than the cost to trade.`);
      if (m.trap?.count) console.log(`  Trap score ${m.trap.score}/98: ${m.traps.map((t) => t.title).join("; ")}`);
      console.log("");
    });
  }
  if (cmd === "today") {
    const d = await get("/api/today");
    return out(d, () => {
      const s = d.settled;
      console.log(`\nLast 24 hours · ${s.count} settled · Oddity closer on ${s.closer}${s.calls ? ` · won ${s.callsWon} of ${s.calls} disagreements` : ""}`);
      s.rows.slice(0, 8).forEach((r) => console.log(`  ${r.modelErr < r.crowdErr ? "✓" : r.modelErr > r.crowdErr ? "✗" : "·"} ${cut(r.question, 58)} ${r.outcome ? "YES" : "NO "}  Oddity ${pct(r.fair)}  market ${pct(r.crowd)}`));
      console.log("\nClosing within 24 hours, where we disagree");
      if (!d.closing.length) console.log("  none right now");
      d.closing.slice(0, 8).forEach((r) => console.log(`  ${cut(r.question, 58)} market ${pct(r.yes)} → Oddity ${pct(r.fair)}`));
      console.log("\nWidest gaps now");
      d.gaps.forEach((r) => console.log(`  ${cut(r.question, 58)} ${r.side || ""} +${c(r.edge)}`));
      console.log("");
    });
  }
  if (cmd === "gaps") {
    const rows = await get(`/api/board?gaps=1&limit=${flags.limit || 20}&domain=${flags.topic || "all"}`);
    return out(rows, () => rows.forEach((r) => console.log(`${cut(r.question, 64)} ${pct(r.yes)} → ${pct(r.fair)}  ${r.side || ""} +${c(r.edge)}`)));
  }
  if (cmd === "arb") {
    const [l, n] = await Promise.all([get("/api/ladders"), get("/api/negrisk?limit=15")]);
    return out({ ladders: l, outcomeSums: n }, () => {
      console.log("\nLadder breaks");
      l.slice(0, 10).forEach((b) => console.log(`  ${cut(b.eventTitle, 54)} +${c(b.lockedProfit)} per pair`));
      console.log("\nOutcome sums");
      n.forEach((b) => console.log(`  ${cut(b.eventTitle, 54)} ${pct(b.sumMid)}  ${b.verdict}`));
    });
  }
  if (cmd === "traps") {
    const rows = await get("/api/traps?limit=20");
    return out(rows, () => rows.forEach((r) => console.log(`${String(r.trap.score).padStart(2)}  ${cut(r.question, 60)} ${r.traps.map((t) => t.code).join(",")}`)));
  }
  if (cmd === "yield") {
    const rows = (await get("/api/yield")).filter((y) => y.daysLeft <= Number(flags.days || 31)).slice(0, 20);
    return out(rows, () => rows.forEach((y) => console.log(`${cut(y.question, 60)} ${y.side} ${c(y.price)}  ${(y.ret * 100).toFixed(2)}% in ${y.daysLeft.toFixed(1)}d`)));
  }
  if (cmd === "slate") {
    const d = await get(`/api/slate?bankroll=${flags.bankroll || 1000}${flags.ids ? `&ids=${flags.ids}` : ""}`);
    return out(d, () => {
      d.legs.forEach((l) => console.log(`${cut(l.question, 52)} ${l.side.padEnd(3)} ${c(l.entry)}  $${l.usd.toFixed(2)}  (+$${l.expectedUsd.toFixed(2)})`));
      console.log(`\nIn play $${d.total.toFixed(2)} of $${d.bankroll} · cash $${d.reserve.toFixed(2)} · expected +$${d.expectedUsd.toFixed(2)}${d.capped ? " · scaled to cap" : ""}`);
    });
  }
  if (cmd === "wallet") {
    const d = await get(`/api/wallet?address=${encodeURIComponent(pos[1] || "")}`);
    return out(d, () => {
      const u = (x) => `${x < 0 ? "-" : ""}$${Math.abs(Math.round(x)).toLocaleString()}`;
      console.log(`\n${d.name}  value ${u(d.value)}  all-time ${u(d.pnl.total)}  (trading ${u(d.pnl.trading)}, rewards ${u(d.pnl.rewards)})${d.monthRank ? `  #${d.monthRank} this month` : ""}`);
      if (d.redeemValue > 0.5) console.log(`  ${u(d.redeemValue)} waiting to be claimed`);
      console.log("");
      d.positions.slice(0, 25).forEach((p) => console.log(`${cut(p.title, 52)} ${cut(p.outcome, 4)} ${c(p.avgPrice)}→${c(p.price)}  ${u(p.value).padStart(8)}  ${p.holdEdge == null ? "" : p.holdEdge >= 0.02 ? "HOLD" : p.holdEdge <= -0.02 ? "SELL" : "fair"}`));
    });
  }
  if (cmd === "traders") {
    const rows = await get(`/api/traders?period=${flags.period || "week"}&category=${flags.category || "overall"}`);
    return out(rows, () => rows.slice(0, 25).forEach((r) => console.log(`${String(r.rank).padStart(3)}  ${cut(r.name, 28)} ${r.wallet}  $${Math.round(r.pnl).toLocaleString()}`)));
  }
  if (cmd === "rewards") {
    const d = await get("/api/rewards");
    return out(d, () => d.lp.slice(0, 25).forEach((r) => console.log(`${cut(r.question, 56)} $${r.daily}/day  ±${r.maxSpread}¢  min ${r.minSize}  book $${Math.round(r.liquidity)}`)));
  }
  if (cmd === "mcp") {
    // stdio ↔ HTTP bridge: each JSON-RPC line goes to the server's /mcp.
    const rl = readline.createInterface({ input: process.stdin });
    for await (const line of rl) {
      if (!line.trim()) continue;
      try {
        const r = await fetch(`${BASE}/mcp`, { method: "POST", headers: { "content-type": "application/json" }, body: line });
        if (r.status === 202) continue;
        process.stdout.write(JSON.stringify(await r.json()) + "\n");
      } catch (e) {
        const id = (() => { try { return JSON.parse(line).id; } catch { return null; } })();
        if (id != null) process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id, error: { code: -32000, message: e.message } }) + "\n");
      }
    }
    return;
  }
  if (cmd === "init") {
    const entry = { url: `${BASE}/mcp` };
    // Run through npx when we were started by npx (its cache can be cleared); otherwise run this very file.
    const viaNpx = /[\\/]_npx[\\/]/.test(process.argv[1] || "");
    const stdio = viaNpx ? { command: "npx", args: ["-y", "oddityrh", "mcp"], env: { ODDITY_URL: BASE } } : { command: process.execPath, args: [path.resolve(process.argv[1]), "mcp"], env: { ODDITY_URL: BASE } };
    const home = os.homedir();
    const targets = [
      ["Claude Code", path.join(home, ".claude.json"), { type: "http", ...entry }],
      ["Cursor", path.join(home, ".cursor", "mcp.json"), entry],
      ["Claude Desktop", process.platform === "darwin" ? path.join(home, "Library", "Application Support", "Claude", "claude_desktop_config.json") : process.platform === "win32" ? path.join(process.env.APPDATA || "", "Claude", "claude_desktop_config.json") : path.join(home, ".config", "Claude", "claude_desktop_config.json"), stdio],
    ];
    for (const [name, file, cfg] of targets) {
      if (!fs.existsSync(path.dirname(file))) {
        console.log(`  skip  ${name} (not installed)`);
        continue;
      }
      let j = {};
      if (fs.existsSync(file)) {
        try {
          j = JSON.parse(fs.readFileSync(file, "utf8"));
        } catch {
          console.log(`  skip  ${name} (config is not valid JSON, left untouched)`);
          continue;
        }
        if (!fs.existsSync(file + ".oddity-bak")) fs.copyFileSync(file, file + ".oddity-bak");
      }
      j.mcpServers = { ...(j.mcpServers || {}), oddity: cfg };
      fs.writeFileSync(file, JSON.stringify(j, null, 2));
      console.log(`  added ${name} → ${file}`);
    }
    console.log("\nRestart your client, then ask it: “list the best Polymarket price gaps”.");
    return;
  }
  console.log(HELP);
}

main().catch((e) => {
  console.error(`oddity: ${e.message}`);
  process.exit(1);
});
