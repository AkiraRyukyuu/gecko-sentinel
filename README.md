# Gecko Sentinel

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

## How Coingecko API is used

CoinGecko data is the core of the product: every price, liquidity, volume, security and holder figure on the dashboard, and every alert, comes from a CoinGecko endpoint, and the UI tags each number with the endpoint behind it.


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

## How Solana is used

- **Read wallet holdings (mainnet, read-only)**: reads the wallet's SOL balance and every SPL Token and Token-2022 account via JSON-RPC (`getBalance`, `getTokenAccountsByOwner` for both programs, `getSlot`). Phantom "connect" only reads the public key; nothing is signed.
- **Position-aware alerts**: exit-risk compares your actual on-chain balance with the token's DEX liquidity from CoinGecko.
- **Sign alert snapshot (devnet, implemented)**: after a scan, the "Sign snapshot on devnet" button builds a legacy Solana transaction with one instruction to the Memo program (`MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr`). The memo is `gecko-sentinel:v1:<first 16 hex chars of SHA-256>` over a canonical string of the scan's alert set (sorted `type|mint|severity|title` lines plus the wallet address). Phantom signs it; the app then broadcasts it itself to `https://api.devnet.solana.com` and shows the signature with a Solana Explorer devnet link. Anyone can recompute the hash from the alerts and compare it with the on-chain memo.
  - Devnet only by design: the RPC and explorer link are hard-coded to devnet, and because the app broadcasts itself, Phantom's own network setting cannot send it to mainnet. The blockhash is a devnet blockhash, which mainnet would reject anyway.
  - No private keys anywhere: signing happens inside Phantom. The transaction is built in the browser with a small dependency-free serializer (`public/solana-tx.js`), no CDN and no npm runtime packages.
  - Tested headlessly: the serialized transaction from `public/solana-tx.js` is byte-identical to the same memo transaction built with `@solana/web3.js` 1.99 (dev-only comparison, not a dependency). `node scripts/devnet-memo-test.js` builds it with a throwaway in-memory keypair (never saved) and simulates it on devnet; devnet parsed it and checked the signature, and only rejected it with `InvalidAccountForFee` because the public devnet airdrop faucet is closed, so no on-chain devnet transaction has been sent yet.

### Try the devnet snapshot in Phantom

1. Install the Phantom browser extension if needed.
2. In Phantom open Settings → Developer Settings → turn on **Testnet Mode**, then pick **Solana Devnet**.
3. Get free devnet SOL: copy your address and use https://faucet.solana.com (select Devnet). The in-app RPC airdrop is currently closed.
4. Open http://localhost:8787, run a scan, then scroll to **Sign alert snapshot · Solana devnet** and click **Sign snapshot on devnet**.
5. Approve in Phantom. The app sends the signed transaction to devnet and shows the signature plus a Solana Explorer (devnet) link, where the memo `gecko-sentinel:v1:…` appears in the instruction data / logs.
- **Planned**: let a viewer paste a transaction signature and re-verify the alert hash automatically.

**Attribution**: market and onchain data is provided by CoinGecko API. The app footer and post images carry "Data by Coingecko API".

## Deploy (Render, free web service)

The repo ships a Render Blueprint (`render.yaml`). Two ways to deploy:

1. **Blueprint**: Render dashboard → **New → Blueprint** → pick this repo → Render reads `render.yaml`.
2. **Manual**: **New → Web Service** → pick this repo → Runtime **Node**, Build command `npm install`, Start command `npm start`, Health check path `/healthz`, instance type **Free**.

In either case, set the secret in the Render dashboard under **Environment**:

| Variable | Value |
|---|---|
| `COINGECKO_API_KEY` | your CoinGecko API key (entered in the dashboard only, never in the repo) |
| `COINGECKO_API_TIER` | `pro` |
| `DEMO_WALLET` | `HuE8EMigM33DSWTF8FYAWmLbVR86KKMXVfoKQDisseZj` (pre-filled in the UI so visitors can hit one button) |

The server reads `PORT` from the environment (Render sets it) and binds `0.0.0.0`. `GET /healthz` returns `{ "ok": true }`.

## Deploy on Vercel (Hobby, free, no card)

1. Vercel dashboard → **Add New… → Project** → import `AkiraRyukyuu/gecko-sentinel` from GitHub.
2. **Framework Preset: Other**. Root Directory: repo root (`./`). Leave Build Command, Output Directory and Install Command on their defaults (no build step is needed; the UI in `public/` is served statically and `api/index.js` becomes one Node.js serverless function, served at `/api`).
3. Under **Environment Variables**, add:

| Variable | Value |
|---|---|
| `COINGECKO_API_KEY` | your CoinGecko API key (entered in the dashboard only, never in the repo) |
| `COINGECKO_API_TIER` | `pro` |
| `DEMO_WALLET` | `HuE8EMigM33DSWTF8FYAWmLbVR86KKMXVfoKQDisseZj` |

4. **Deploy**. The app is served at `https://<project>.vercel.app`.

How it maps (`vercel.json`):

| URL | Served by |
|---|---|
| `/`, `/app.js`, `/style.css`, … | static files from `public/` (CDN) |
| `POST /api/scan`, `GET /api/scan/:id`, `GET /api/status`, `GET /api/feed` | `api/index.js` (rewrite `/api/:path*` → `/api?__gs_path=/api/:path*`) |
| `GET /healthz` | `api/index.js` (rewrite `/healthz` → `/api?__gs_path=/healthz`) |

- The function uses the Node.js runtime (not Edge) and the same request handler as `npm start` (`src/handler.js`). `maxDuration` is 60 s (a scan takes about 10–30 s).
- **Scan flow on Vercel:** a serverless function can't keep working after it responds, and the UI's next poll could hit another instance. So on Vercel `POST /api/scan` runs the scan inside the request and returns the finished result (`status: "done"` + `result`); the UI renders it directly instead of polling. Locally (`npm start`) nothing changes: `202` + job id, then polling `GET /api/scan/:id` with live progress.
- Snapshots and the alert feed are written to `/tmp` on Vercel (the bundle is read-only), so they are per-instance and disappear when the instance is recycled. Rules that compare with the previous scan are best effort there.
- **Limits are in memory, so on Vercel they are per function instance (best effort).** Vercel can run several instances and recycles idle ones, so the per-IP limit (5 / 10 min), the daily cap (300 / UTC day), the 5-minute result cache and the concurrency cap (3) apply per instance, not globally. All other hardening (strict base58 wallet validation, top 10 wallet tokens, 5 watchlist tokens, 4 KB body cap, key scrubbed from errors) is unchanged.

### Public-demo protection for the API key

| Protection | Default | Env override |
|---|---|---|
| Per-IP scan limit | 5 scans per IP per 10 min | `RATE_LIMIT_PER_IP`, `RATE_LIMIT_WINDOW_MIN` |
| Global daily scan cap | 300 scans per UTC day | `DAILY_SCAN_CAP` |
| Scan-result cache per wallet + watchlist | 5 min (cached results don't count toward the limits) | `SCAN_CACHE_MIN` |
| Same scan already running | joins the running job instead of starting another | – |
| Concurrent scans | 3 | `MAX_CONCURRENT_SCANS` |
| Wallet tokens analysed | top 10 by value | `MAX_WALLET_TOKENS` |
| Watchlist size | 5 | `MAX_WATCHLIST` |

- When a limit is hit the UI shows a friendly message (HTTP 429 with `Retry-After`).
- The wallet must be a valid Solana address (base58 that decodes to 32 bytes). Watchlist items must be known symbols or valid mints.
- The server never proxies arbitrary URLs. Upstream hosts are fixed in code, and the request body is capped at 4 KB.
- The API key is only read from the environment and sent as a request header. It is never logged, and any error text is scrubbed before it reaches a client.
- The devnet "Sign alert snapshot" runs in the visitor's browser with the visitor's own Phantom wallet.

Limits are kept in memory, so they reset when a free instance restarts or spins down (on Vercel they are also per function instance, see above).

License: MIT (see `LICENSE`).

## Project layout

```
server.js            local Node HTTP server (npm start); delegates to src/handler.js
src/handler.js       shared request handler: static UI + JSON API (POST /api/scan, GET /api/scan/:id, /api/feed, /api/status, /healthz)
api/index.js         Vercel serverless function (Node.js runtime) using src/handler.js
vercel.json          Vercel rewrites (/api/*, /healthz -> api/index.js) + maxDuration
src/config.js        env loading, modes, known token mints
src/coingecko.js     CoinGecko client (pro/demo/keyless), rate limiter, cache, endpoint call log
src/solana.js        wallet holdings via RPC
src/limits.js        per-IP + daily scan limits, scan-result cache
src/base58.js        strict Solana address validation (base58, 32 bytes)
render.yaml          Render Blueprint (free web service)
src/agent.js         the scan pipeline
src/rules.js         alert rules
src/summarizer.js    template summarizer + optional LLM hook
src/notify.js        optional Telegram push
public/              UI (vanilla JS, dark theme) + devnet memo tx builder (solana-tx.js, snapshot.js)
scripts/             CLI scan, first API call, screenshots
docs/                first-api-call.md
```

Built during the hackathon window (started Dec 8, 2026).
