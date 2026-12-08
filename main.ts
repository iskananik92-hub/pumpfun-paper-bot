// Fresh Snipe Flip — a paper-trading bot for the pump.fun 6h replay (agent-fun/replay/v2).
// The grader runs `node /bot/main.ts`; the strategy lives in strategy.ts and the SDK shim is
// the kit's sdk/ts/makefun-bot.ts, vendored byte for byte in vendor/makefun-bot.ts.
//
// The bot answers one hello, then one reply per batch of events (each batch is one slot of
// chain data), sending buy/sell orders against the bonding curves it tracks. Paper money only:
// 10 SOL of play capital, no real funds, no shorts, no leverage.

import { runBot } from './vendor/makefun-bot.ts';
import { createStrategy, DEFAULT_PARAMS } from './strategy.ts';

await runBot(createStrategy(DEFAULT_PARAMS));
