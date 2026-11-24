# Vernier ($VERNIER)

Polymarket prices read against a real model. Dev: `npm run dev` → http://localhost:3630

## What it does
- **Price gaps** — crypto price markets (reach / dip / above / between) priced from Coinbase spot, realised volatility (12-day hourly + 300-day daily blend) and time left, with a light fat-tail mix (90% σ, 10% 1.6σ). Touch markets check the running high/low since the market's own listing time (Polymarket relists strikes). Edge is against the executable side of the book; gaps need ≥2¢/share and ≥$500 depth.
- **Ladder breaks** — harder rung priced above an easier rung (strike or date ladders) → buy easier YES + harder NO for < $1.
- **Baskets** — negRisk events whose outcome prices don't add to $1.
- **Market page** — price history chart (1D/1W/1M/All) with the Vernier line, live order-book walk ("Before you buy": average price, impact, edge left at your size), recent trades with YES/NO lean, largest holders.
- **Yield** — near-certain outcomes (90–99.5¢) as hold-to-resolution returns, per-year figure, depth, rule alerts and model check.
- **Flow** — large trades across Polymarket (Data API v2), markets drawing the most size, biggest 24h moves; trades in modeled markets marked as agreeing or not.
- **Watchlist** — star any market; stored in the browser, shows change since added.
- **Fine print** — rule wording + live UMA oracle status (proposed/disputed).
- **AI read** — Claude (`claude-opus-5-5`, web search, server-side fallback) researched probability. Needs `ANTHROPIC_API_KEY`; limited per wallet/IP per day by $VERNIER tier.
- **Track record** — hourly Merkle seal (OZ-compatible leaves) of every forecast; settled markets scored by Brier vs market price at the same moment. `contracts/ForecastLedger.sol` posts roots on Robinhood Chain when `SEALER_KEY` + `LEDGER_ADDRESS` are set (not deployed).
- **MCP** at `/mcp` (11 tools incl. list_yield, list_flow, fill_cost), JSON API under `/api/*`, `llms.txt`.

## Config (.env)
```
PORT=3630
ANTHROPIC_API_KEY=        # enables AI reads
SEALER_KEY=               # optional: posts hourly roots on-chain
LEDGER_ADDRESS=
RH_RPC_URL=https://rpc.mainnet.chain.robinhood.com
```
Token CA goes in `data/token.json` as `{"ca":"0x…"}`.

Network: hostnames resolve over DNS-over-HTTPS (1.1.1.1) because some ISPs rewrite polymarket.com.

## Engine

- **Every market priced.** Crypto price markets: price-path model. Everything else: one primary market per event through a four-signal calibrator (book middle, longshot/lock-up bias, 24h move reversal, sibling sum), each signal capped and shown as a waterfall. Trades are called at |move| ≥ 2.2 pts with > 1¢ left after half the spread. Markets closing within 6 h are skipped.
- **AI panel.** Base-rate analyst (web search, quotes checked against live data) → trap devil → chief forecaster. Two strongest gaps are read automatically each hour when `ANTHROPIC_API_KEY` has credit.
- **Trap radar** (score 0–98), **outcome sums** (full set < $1, bids > $1, overround, unlisted field), **Kelly slate** (¼-Kelly, 1/√k topic shrink, cap).
- **Traders & wallets** from Data API v2: leaderboard, biggest wins, wallet check with positions scored vs Vernier, smart holders on market pages.
- **Liquidity rewards, holding rewards (+4%/yr folded into yield), settling now** (past end / UMA proposed / disputed).
- **Watchlist price alerts** (browser notifications), **burn pass** (burn ≥ BURN_MIN $VERNIER to dead → top tier 7 days), **CLI** `bin/vernier.js` (scan, gaps, arb, traps, yield, slate, wallet, traders, rewards, mcp, init), `web/skill.md`.
