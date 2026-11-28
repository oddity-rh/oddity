# Oddity

**Most prices are right. Oddity finds the one that isn't, and shows its work.**

Oddity reads every live Polymarket market every three minutes, prices it with its own model, and lists
only the gaps that are bigger than the cost of trading. Every forecast is sealed hourly before the
result and scored after it, and that record decides how much each model is allowed to count.

- Live: **https://oddityrh.trade**
- CLI: **`npx oddityrh`** ([npm](https://www.npmjs.com/package/oddityrh))
- X: **[@oddity_rh](https://x.com/oddity_rh)**
- MCP: `https://oddityrh.trade/mcp` · Agent guide: [`/skill.md`](https://oddityrh.trade/skill.md) · [`/llms.txt`](https://oddityrh.trade/llms.txt)

## Read · Seal · Earn

**Read.** Crypto price markets (reach / dip / above / between) are priced from Coinbase spot,
blended realised volatility and the time left, with a light fat-tail mix; touch markets check the
running high and low since the market opened. Every other event is priced from the crowd price plus
four capped order-book signals (book middle, longshot and lock-up bias, 24h move reversal, sibling
sum), each shown on the market page. Edge is measured against the side of the book you would
actually hit, after Polymarket's taker fee.

**Seal.** Each hour every live forecast becomes a leaf in a Merkle tree (OpenZeppelin-compatible:
double-hashed leaves, sorted pairs). When a market settles, the last forecast made at least an hour
before close is scored with the Brier score next to the market price at the same moment. Any
forecast can be checked against its hourly root in the browser on the Track record page.
`contracts/ForecastLedger.sol` can post the roots on-chain.

**Earn.** After every settlement each model is re-scored: Oddity finds the share α of the model's
move away from the market price that would have scored best so far, and applies
`fair = market + α · (model − market)`. A model that beats the market speaks at 100%; one that
doesn't yet is turned down until it does. Models with fewer than 40 settled forecasts keep a starting
weight (the AI panel starts at 25%). The weights in use are public at `/api/record`.

## Also in the engine

- **Today** – what settled in the last 24 hours and who was closer, what closes next where Oddity disagrees.
- **Arbitrage** – ladder breaks, baskets and outcome sums that don't add to $1.
- **Risk** – trap radar (rule wording, clock cutoffs, thin books, scored 0–98) and fine print with UMA oracle status.
- **Sizing** – quarter-Kelly per trade, slates of up to 8 picks shrunk by shared topic, live order-book walk for your size.
- **Income** – near-certain yield per year, liquidity rewards, markets awaiting the oracle.
- **Traders** – leaderboard, biggest wins, any wallet's positions scored against Oddity.
- **AI panel** – base-rate analyst, trap devil and chief forecaster, with every quoted figure checked against live data.

## Run it

```bash
npm install
npm run dev          # http://localhost:3630
npm test
```

Optional `.env`:

```
PORT=3630
NVIDIA_API_KEY=      # AI panel (or ANTHROPIC_API_KEY)
AI_DAILY_CAP=100
SEALER_KEY=          # optional: post hourly roots on-chain
LEDGER_ADDRESS=
```

Hostnames resolve over DNS-over-HTTPS (1.1.1.1) because some ISPs rewrite polymarket.com.

## Layout

```
server/            engine, scan loop, ledger (seals + scoring + weights), MCP, API
server/models/     crypto price-path model, order-book calibrator, structure checks
web/               the site (no build step)
bin/oddity.js      CLI, published as oddityrh
contracts/         ForecastLedger.sol
```

Data: public Polymarket Gamma, CLOB and Data APIs; Coinbase spot. Not affiliated with Polymarket.
Nothing here is financial advice.

## License

MIT
