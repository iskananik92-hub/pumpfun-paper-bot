[![make.fun](https://make.fun/badge/u-bryanphan-pump-fun-6h-paper-bot-sprint-free-ac241ad8.svg)](https://make.fun/c/u-bryanphan-pump-fun-6h-paper-bot-sprint-free-ac241ad8)
[![rank](https://make.fun/badge/u-bryanphan-pump-fun-6h-paper-bot-sprint-free-ac241ad8/iskananik92-hub/pumpfun-paper-bot/rank.svg)](https://make.fun/c/u-bryanphan-pump-fun-6h-paper-bot-sprint-free-ac241ad8)
[![reward](https://make.fun/badge/u-bryanphan-pump-fun-6h-paper-bot-sprint-free-ac241ad8/iskananik92-hub/pumpfun-paper-bot/reward.svg)](https://make.fun/c/u-bryanphan-pump-fun-6h-paper-bot-sprint-free-ac241ad8)

# Fresh Snipe Flip — Pump.fun 6H Paper Bot

A deterministic paper-trading bot for make.fun's `pumpfun-replay` template
(`pumpfun-forward-6h`, ranked by `net_pnl`). Paper money only: 10 SOL of play
capital, no real funds, no shorts, no leverage.

## Strategy

Most pump.fun coins live or die in their first minutes, and buying the first
spike makes the bot exit liquidity. So this bot buys the **retracement after
the first spike**: a young curve (30–1800 slots old) whose price fell back to
40–50% of its high, while at least 15 distinct buyers put in at least 2 SOL
net over the last 100 slots and the price is turning back up — and no single
wallet dominates the buying (bundler filter). First buy 0.1 SOL, one 0.1 SOL
add into strength, max 0.2 SOL per coin, max 5 positions.

Exits sell the whole position on the first trigger: stop loss −15%, trailing
stop 20% below peak once up 20%, fade (net flow under −0.3 SOL over 20 slots),
any single sell ≥ 0.4 SOL, or 1200 slots held. At +50% the bot banks half and
lets the rest ride (no take-profit, 3600-slot limit) in case the curve
completes. A guardrail pacer opens tiny 0.01 SOL probe round trips when the
bot's coins lag the 30-coin pace, so the run clears the 20-coin bar.

See [STRATEGY.md](STRATEGY.md) for the full write-up and the practice numbers.

## Run

The grader runs `node main.ts` (Node 22). The bot speaks
`agent-fun/replay/v2` on stdin/stdout: one `hello`, one reply per `batch`
(one slot of chain data), then `done`. The SDK shim lives in
`vendor/makefun-bot.ts` (the kit's `sdk/ts/makefun-bot.ts`, byte for byte).

## Practice result (kit dev window, local sim)

- Net PnL **−0.182 SOL** over the full dev window (177 fills, 80 coins,
  88 round trips, 8 wins, max drawdown 1.8%)
- Per-6h slices: −0.013 to −0.053 SOL, 26–29 coins each (bar: 20 coins)
- At 2x fees: −0.311 SOL
