# AUSPEX ($AUSPEX)

Polymarket prices read against a real model. Dev: `npm run dev` → http://localhost:3630

## What it does
- **Price gaps** — crypto price markets (reach / dip / above / between) priced from Coinbase spot, realised volatility (12-day hourly + 300-day daily blend) and time left, with a light fat-tail mix (90% σ, 10% 1.6σ). Touch markets check the running high/low since the market's own listing time (Polymarket relists strikes). Edge is against the executable side of the book; gaps need ≥2¢/share and ≥$500 depth.
- **Ladder breaks** — harder rung priced above an easier rung (strike or date ladders) → buy easier YES + harder NO for < $1.
- **Baskets** — negRisk events whose outcome prices don't add to $1.
- **Fine print** — rule wording + live UMA oracle status (proposed/disputed).
- **AI read** — Claude (`claude-opus-5-5`, web search, server-side fallback) researched probability. Needs `ANTHROPIC_API_KEY`; limited per wallet/IP per day by $AUSPEX tier.
- **Track record** — hourly Merkle seal (OZ-compatible leaves) of every forecast; settled markets scored by Brier vs market price at the same moment. `contracts/ForecastLedger.sol` posts roots on Robinhood Chain when `SEALER_KEY` + `LEDGER_ADDRESS` are set (not deployed).
- **MCP** at `/mcp`, JSON API under `/api/*`, `llms.txt`.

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
