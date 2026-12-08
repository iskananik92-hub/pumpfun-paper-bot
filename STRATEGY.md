# Fresh Snipe Flip — strategy notes

## Market read

Pump.fun bonding curves start near zero real SOL and most of them dump within
minutes of creation. Buying the first spike makes the bot exit liquidity for
the creator and bundlers: on the kit's dev window the first version of this
bot (buy after a 12% rise, 30–900 slots old) won only 15% of its 461 round
trips and lost 0.98 SOL. Letting winners run longer was worse (−2.0 SOL:
spikes retrace), buying every coin was worse still (−2.2 SOL).

## The entry that survived tuning

Buy the retracement after the first spike, only when buyers are genuinely
returning:

- Age 30–1800 slots since the CreateEvent.
- Price now 40–50% of the high since creation (deep pullback, not dead).
- At least 15 distinct buying wallets and at least 2 SOL net inflow over the
  last 100 slots; price turning back up (≥2% above 100 slots ago).
- No single wallet over 50% of the buy SOL (bundler filter).
- Real SOL reserves 1–50 at entry; first buy 0.1 SOL, one 0.1 SOL add into
  strength, 0.2 SOL max per coin, 5 positions max, 6 SOL max exposure.

Tightening the dip (buyers 8→15, net 0.2→2.0 SOL, below-high 0.75→0.5) moved
the dev result from −0.60 to −0.23 SOL. Loosening the fade exit or the time
limit did not help; the exits below are what the tuning settled on.

## Exits

Sell the whole position on the first trigger: stop loss −15%, trailing stop
20% below peak once up 20%, fade (net flow under −0.3 SOL over 20 slots),
any single sell ≥ 0.4 SOL, or 1200 slots held. At +50% the bot banks half
and lets the rest ride (no take-profit, 3600-slot limit) in case the curve
completes — the one payoff big enough to matter in a 6h window.

## Guardrail pacing

The bar is 20 coins with a round trip of at least 0.01 SOL each and max
drawdown 50%. The pacer opens tiny 0.01 SOL probe round trips on liquid
curves when the bot's coins lag a 30-coin pace (scaled by block time). It
chases coins, not fills — an earlier version chased 240 fills and the probes
ate the PnL. Per-6h slices land at 26–29 coins.

## Practice numbers (kit dev window, local sim port of the grader engine)

| run | net PnL | fills | coins | trips | wins | max dd |
| --- | --- | --- | --- | --- | --- | --- |
| v1 spike entry | −0.984 SOL | 965 | 312 | 461 | 70 | 9.8% |
| v2 dip entry | −0.600 SOL | 785 | 269 | 389 | 50 | 6.0% |
| v3 ultra-tight dip | −0.232 SOL | 351 | 91 | 175 | 12 | 2.3% |
| final (v3 + coin pacer + trim) | **−0.182 SOL** | 177 | 80 | 88 | 8 | 1.8% |

Per-6h slices of the final version: −0.013 to −0.053 SOL, 26–29 coins each,
drawdown ≤ 0.5%. At 2x fees the full window is −0.311 SOL. Honest read: the
dev window has no free lunch — the bot loses a little when nothing runs, and
its paid-place chance rides on catching a completing curve in the fresh final
window, which the moonbag trim is built to hold.
