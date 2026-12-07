# Gecko Sentinel (working name)

An AI agent that watches the tokens in your Solana wallet and tells you, in plain language, what changed and what needs attention. Built for the CoinGecko x Superteam **Long Tail** hackathon, **AI Agents** track ("learn from CoinGecko data, execute on Solana").

> Informational alerts only. Not financial advice, no price predictions.

## The problem

Solana traders, especially people holding a mix of majors and small caps, have the same routine every day: open a wallet, open GeckoTerminal tab by tab, check if anything dumped, if liquidity got pulled, if a whale sold, if a token still has mint authority. Nobody does it for every token every hour, which is exactly when long-tail tokens hurt you.

Gecko Sentinel does that check for you: paste (or connect) a wallet, and the agent reads what you hold on Solana, pulls CoinGecko onchain data for each token, runs risk and movement rules, and writes a short summary plus an alert feed. Every number on screen shows the CoinGecko endpoint it came from.

## How it works

1. **Solana (read-only)**: reads the wallet's SOL balance and every SPL Token and Token-2022 account via JSON-RPC (`getBalance`, `getTokenAccountsByOwner` for both programs, `getSlot`). Phantom "connect" only reads the public key; nothing is signed.
2. **CoinGecko data**: prices all held mints plus your watchlist in one batched call, then runs a deeper pass on the top positions: security and holders, pools, hourly OHLCV and large trades on the most active pool, plus CoinGecko market data.
3. **Rules**: deterministic detectors (see below) compare against the previous scan, stored in `data/snapshots.json`.
4. **Agent summary**: a rule-based template summarizer writes the summary (clearly labeled in the UI). Set `OPENAI_API_KEY` to switch on an LLM rewrite of the same facts; any LLM error falls back to the template.
5. **Alert feed**: persisted in `data/alerts.json`, deduplicated per alert type, token and hour. Optional Telegram push (`TELEGRAM_BOT_TOKEN` + `TELEGRAM_CHAT_ID`). Auto-watch re-runs the scan every 5 minutes while the page is open.

## CoinGecko endpoints used

| Tag in UI | Endpoint | What it powers |
|---|---|---|
| `tokens/multi` | `GET /onchain/networks/solana/tokens/multi/{addresses}?include=top_pools` | Price, FDV, market cap, 24h volume, total DEX liquidity, top pool, 24h buys/sells (one call per 30 mints) |
| `token/info` | `GET /onchain/networks/solana/tokens/{address}/info` | GT Score, mint/freeze authority, honeypot flag, holder count and distribution, developer holding |
| `token/pools` | `GET /onchain/networks/solana/tokens/{token_address}/pools` | Most-traded pool (reference pool), pool count, new pools in the last 72h |
| `pool/ohlcv` | `GET /onchain/networks/solana/pools/{pool_address}/ohlcv/hour?token={mint}` | 1h and 24h price change, hourly volume spike, sparkline |
| `pool/trades` | `GET /onchain/networks/solana/pools/{pool_address}/trades?trade_volume_in_usd_greater_than=5000` | Large trades in the last hour, net buy/sell |
| `top_holders` | `GET /onchain/networks/solana/tokens/{address}/top_holders` | Exact top-10 holder share (Analyst/Pro key only) |
| `coins/markets` | `GET /coins/markets?ids=...` | Market cap rank, 7d change, distance from ATH |
| first call | `GET /onchain/simple/networks/solana/token_price/{addresses}` | `docs/first-api-call.md` |

All shapes were checked against https://docs.coingecko.com (reference pages linked in the UI table).

## Alert rules

| Alert | Trigger |
|---|---|
| Price move | abs(1h) ≥ 5% or abs(24h) ≥ 10% (from hourly OHLCV) |
| Volume spike | last full hour ≥ 3x the 24h hourly average and ≥ $10K |
| Liquidity drop | total DEX liquidity down ≥ 20% since the last scan |
| Thin liquidity / exit risk | liquidity < $50K, or your position ≥ 2% of the token's liquidity |
| Unreliable price | a held token has a price but < $1K liquidity (excluded from the wallet total) |
| New pools | pools created in the last 72h with ≥ $10K liquidity |
| Security | mint or freeze authority enabled, honeypot flag, GT Score < 30, dev wallet ≥ 10% |
| Holder concentration | top 10 holders ≥ 50% |
| Sell pressure | 24h sells ≥ 1.5x buys on the reference pool |
| Whale trades | trades over $5K in the last hour, with net direction |
| Wallet concentration | one token ≥ 60% of the tracked wallet value |

SOL, USDC and USDT skip the token-risk rules (mint/freeze authority on stablecoins is by design).

## Run it

Requires Node 20+. No runtime dependencies.

```bash
cp .env.example .env        # add COINGECKO_API_KEY (Analyst key -> COINGECKO_API_TIER=pro)
npm start                   # http://localhost:8787
# optional
npm run scan -- <wallet> JUP,BONK,WIF   # same agent in the terminal
npm run first-call                      # regenerates docs/first-api-call.md
npm install && npm run screenshots -- <wallet>   # headless Chrome screenshots -> screenshots/
```

Open `http://localhost:8787/?autorun=1` to scan the default demo wallet straight away (`?wallet=<address>` overrides it). Default demo wallet: `HuE8EMigM33DSWTF8FYAWmLbVR86KKMXVfoKQDisseZj` (public address, pre-filled in the UI; change via `DEMO_WALLET`).

### API modes

| Mode | When | Base URL | Header |
|---|---|---|---|
| `pro` | `COINGECKO_API_KEY` set, `COINGECKO_API_TIER=pro` (default) | `https://pro-api.coingecko.com/api/v3` | `x-cg-pro-api-key` |
| `demo` | key set, `COINGECKO_API_TIER=demo` | `https://api.coingecko.com/api/v3` | `x-cg-demo-api-key` |
| `keyless` | no key (dev only) | `/coins/*` keyless on api.coingecko.com; onchain via `api.geckoterminal.com/api/v2` (CoinGecko onchain endpoints return 401 without a key) | none |

The key is only read from the environment, sent as a header, and never logged, returned by the API, or rendered. A built-in rate limiter (24 rpm keyless, 28 demo, 250 pro) and a short response cache keep scans inside plan limits. Keyless mode runs the deep pass on 6 tokens; Pro runs 12 (`DEEP_TOKENS`).

## Solana integration

- Read-only wallet ingestion over Solana JSON-RPC, both token programs, configurable `SOLANA_RPC_URL`.
- Position-aware alerts: exit-risk uses your actual balance vs. the token's onchain liquidity.
- Phantom connect (public key only).
- Planned: "sign alert snapshot" memo on devnet via Phantom (hash of the alert set written with the Memo program) so an alert report is verifiable onchain.

## Project layout

```
server.js            HTTP server + JSON API (POST /api/scan, GET /api/scan/:id, /api/feed, /api/status)
src/config.js        env loading, modes, known token mints
src/coingecko.js     CoinGecko client (pro/demo/keyless), rate limiter, cache, endpoint call log
src/solana.js        wallet holdings via RPC
src/agent.js         the scan pipeline
src/rules.js         alert rules
src/summarizer.js    template summarizer + optional LLM hook
src/notify.js        optional Telegram push
public/              UI (vanilla JS, dark theme)
scripts/             CLI scan, first API call, screenshots
docs/                first-api-call.md
```

Built during the hackathon window (started Dec 8, 2026).
