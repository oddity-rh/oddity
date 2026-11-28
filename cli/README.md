# oddityrh

Read Polymarket the way [Oddity](https://oddityrh.trade) does, from your terminal or your AI agent.

Every live market priced by a real model, compared with the order book after fees, with the arbitrage, rule traps and bet sizes worked out.

```sh
npx oddityrh gaps
# or
npm i -g oddityrh
oddity gaps
```

## Commands

| Command | What you get |
|---|---|
| `oddity today` | The day in one read: what settled and who was closer, what closes next where Oddity disagrees, the widest gaps |
| `oddity scan "<polymarket link or words>"` | One market: crowd price, Oddity's price, the reason, the trade if there is one |
| `oddity gaps [--topic crypto\|macro\|ai\|world\|politics\|other]` | Markets where Oddity's price beats the book after fees |
| `oddity arb` | Ladder breaks and outcome sums that lock a profit |
| `oddity traps` | Markets whose rules or order book can catch you out |
| `oddity yield [--days 31]` | Near-certain outcomes, return per year |
| `oddity slate [--bankroll 1000] [--ids a,b]` | Several bets sized together with quarter-Kelly |
| `oddity wallet 0x…` | Any Polymarket wallet: value, profit and every position scored |
| `oddity traders [--period week] [--category crypto]` | Leaderboard |
| `oddity rewards` | Markets paying liquidity rewards |
| `oddity --version` | Installed version |

Add `--json` to any read for raw output.

## AI agents (MCP)

```sh
oddity init
```

Adds Oddity to Claude Code, Claude Desktop and Cursor if they are installed, and keeps a `.oddity-bak` copy of each config it changes.

Or add the server yourself:

```json
{ "mcpServers": { "oddity": { "url": "https://oddityrh.trade/mcp" } } }
```

`oddity mcp` runs a stdio bridge for clients that only speak stdio.

## Settings

`ODDITY_URL` points the CLI at another Oddity server (default `https://oddityrh.trade`).

Needs Node 18 or newer. No dependencies.

Not financial advice. Not affiliated with Polymarket.
