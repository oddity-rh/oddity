---
name: oddity
description: Read Polymarket markets against a model before trading. Use when asked whether a Polymarket price is wrong, what to buy, how much to stake, whether a market's rules are risky, or for arbitrage across outcomes.
---

# Oddity

Oddity is a live Polymarket reader. Connect it as an MCP server (`/mcp`, Streamable HTTP) or call the JSON API.

## When to use which tool

| Question | Tool |
|---|---|
| "Is this market mispriced?" (URL, slug or words) | `read_market` |
| "What happened today?" / "Daily brief" | `today` |
| "What are the best trades right now?" | `list_price_gaps` |
| "Size these for my bankroll" | `kelly_slate` (pass `marketIds`, `bankroll`) |
| "Any risk-free trades?" | `list_ladder_breaks`, `list_outcome_sums`, `list_book_sums` |
| "Is the fine print dangerous?" | `list_traps`, `list_fine_print` |
| "Safe short-term yield?" | `list_yield` |
| "Where is big money going?" | `list_flow` |
| "What does my order really cost?" | `fill_cost` |
| "Deeper read with news" | `ai_read` (rate limited) |
| "Has Oddity been right before?" | `track_record`, `get_seal` |
| "Check this wallet / my portfolio" | `check_wallet` |
| "Who are the best traders?" | `list_traders` |
| "Who holds this market?" | `market_holders` |
| "Where can I earn rewards?" | `list_rewards` |
| "What's about to pay out?" | `list_settling` |

## How to read the numbers

- `yes` is the market's YES price (0–1). `fair` is Oddity's probability, already scaled by the model's earned weight (see `track_record.models`).
- `model`: `price-path` (crypto price markets: live spot, volatility, time left), `actuarial` (four order-book signals listed in `factors`, each capped), or `ai-read` (three-role AI panel).
- `side`, `entry`, `edge`: what to buy, at what price, and how much each $1 share is worth above its cost. No `side` means no trade.
- `trap.score` (0–98) and `traps`: rule and book hazards. Treat `trap.verdict = "high"` as "read the rules before trading".
- Kelly sizes are quarter-Kelly. A slate shrinks same-topic picks by 1/sqrt(k) and caps the total.

## Rules for agents

- Quote the market's own numbers; never invent prices.
- Always mention traps with `severity: "high"` when recommending a trade.
- An edge is not a guarantee. Say so when giving sizes.

## Command line

`npx oddityrh gaps`, `npx oddityrh scan "<link or words>"`, `npx oddityrh wallet 0x…`. Install with `npm i -g oddityrh` for the short `oddity` command; `oddity init` adds the MCP server to Claude Code, Claude Desktop and Cursor.
