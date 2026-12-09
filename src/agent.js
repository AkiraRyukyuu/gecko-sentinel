// The agent loop: Solana wallet -> CoinGecko onchain + market data -> rules -> summary.
import fs from 'node:fs';
import path from 'node:path';
import { config, KNOWN_TOKENS } from './config.js';
import { cg, callLog } from './coingecko.js';
import { getWalletHoldings, isSolanaAddress, WSOL } from './solana.js';
import { evaluateRules } from './rules.js';
import { summarize } from './summarizer.js';
import { notify } from './notify.js';

export const E = {
  multi: '/onchain/networks/{network}/tokens/multi/{addresses}',
  info: '/onchain/networks/{network}/tokens/{address}/info',
  pools: '/onchain/networks/{network}/tokens/{token_address}/pools',
  ohlcv: '/onchain/networks/{network}/pools/{pool_address}/ohlcv/{timeframe}',
  trades: '/onchain/networks/{network}/pools/{pool_address}/trades',
  holders: '/onchain/networks/{network}/tokens/{address}/top_holders',
  markets: '/coins/markets',
  rpc: 'Solana RPC getTokenAccountsByOwner / getBalance',
};

const f = (x) => (x === null || x === undefined || x === '' ? null : Number(x));
const dp = (v, src) => (v === null || v === undefined || Number.isNaN(v) ? null : { v, src });

const SNAP_FILE = () => path.join(config.dataDir, 'snapshots.json');
const FEED_FILE = () => path.join(config.dataDir, 'alerts.json');
const readJson = (file, d) => { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return d; } };
// Snapshot/feed persistence is best effort: a read-only filesystem must never fail a scan.
const writeJson = (file, obj) => { try { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, JSON.stringify(obj, null, 2)); } catch { /* ignore */ } };

export function resolveWatchlist(list) {
  return list.map((s) => s.trim()).filter(Boolean).map((s) => {
    const sym = s.toUpperCase();
    if (KNOWN_TOKENS[sym]) return { mint: KNOWN_TOKENS[sym], label: sym };
    if (isSolanaAddress(s)) return { mint: s, label: s.slice(0, 4) + '…' };
    return null;
  }).filter(Boolean);
}

function chunk(a, n) { const out = []; for (let i = 0; i < a.length; i += n) out.push(a.slice(i, i + n)); return out; }

export async function runScan({ wallet, watchlist }, progress = () => {}) {
  const started = Date.now();
  const logStart = callLog.length;
  const step = (msg, pct) => progress({ msg, pct });
  const errors = [];

  // 1) Solana: read wallet holdings
  let walletData = null;
  if (wallet) {
    step('Reading wallet token accounts from Solana RPC…', 5);
    walletData = await getWalletHoldings(wallet.trim());
  }
  const watch = resolveWatchlist(watchlist?.length ? watchlist : config.watchlist);

  // 2) Price every candidate mint with one multi-token call per 30 addresses
  const walletMints = walletData ? walletData.holdings : [];
  const candidates = [...new Set([...walletMints.map((h) => h.mint), ...watch.map((w) => w.mint)])];
  step(`Pricing ${candidates.length} tokens with CoinGecko onchain data…`, 15);
  const tokenData = new Map();
  const poolsById = new Map();
  for (const part of chunk(candidates, 30)) {
    try {
      const r = await cg.tokensMulti(part);
      for (const inc of r?.included || []) poolsById.set(inc.id, inc);
      for (const t of r?.data || []) tokenData.set(t.attributes.address, t);
    } catch (e) { errors.push(e.message); }
  }

  // 3) Build token list: wallet positions above threshold (by value) + watchlist
  const tokens = [];
  for (const h of walletMints) {
    const t = tokenData.get(h.mint);
    const price = f(t?.attributes?.price_usd);
    if (!t || !price) continue;
    const value = price * h.amount;
    if (value < config.minPositionUsd) continue;
    const reserve = f(t.attributes.total_reserve_in_usd) ?? 0;
    tokens.push({ mint: h.mint, amount: h.amount, valueUsd: value, inWallet: true, program: h.program, native: !!h.native, sortValue: reserve < 1000 ? value / 1e6 : value });
  }
  tokens.sort((a, b) => b.sortValue - a.sortValue);
  const unpriced = walletMints.filter((h) => !tokenData.get(h.mint) && !tokens.some((t) => t.mint === h.mint)).length;
  const dust = walletMints.length - unpriced - tokens.length;
  const selected = tokens.slice(0, config.maxWalletTokens);
  for (const w of watch) {
    const ex = selected.find((t) => t.mint === w.mint);
    if (ex) ex.inWatchlist = true;
    else if (tokenData.get(w.mint) && selected.length < config.maxWalletTokens + config.limits.maxWatchlist) selected.push({ mint: w.mint, amount: 0, valueUsd: 0, inWallet: false, inWatchlist: true });
  }

  // 4) Base fields from the multi-token endpoint
  for (const tok of selected) {
    const a = tokenData.get(tok.mint).attributes;
    const rel = tokenData.get(tok.mint).relationships?.top_pools?.data || [];
    const pool = rel.length ? poolsById.get(rel[0].id) : null;
    const pa = pool?.attributes;
    const isBase = pool?.relationships?.base_token?.data?.id === `solana_${tok.mint}`;
    Object.assign(tok, {
      symbol: (a.symbol || '').replace(/^\$/, '').toUpperCase(),
      name: a.name,
      image: a.image_url && a.image_url !== 'missing.png' ? a.image_url : null,
      coingeckoId: a.coingecko_coin_id || null,
      d: {
        price: dp(f(a.price_usd), E.multi),
        fdv: dp(f(a.fdv_usd), E.multi),
        mcap: dp(f(a.market_cap_usd), E.multi),
        vol24: dp(f(a.volume_usd?.h24), E.multi),
        reserve: dp(f(a.total_reserve_in_usd), E.multi),
        topPool: pa ? dp({ address: pa.address, name: pa.name, dex: pool.relationships?.dex?.data?.id, reserve: f(pa.reserve_in_usd), createdAt: pa.pool_created_at, isBase }, E.multi) : null,
        // buys/sells are relative to the pool's base token; flip them when our token is the quote
        txns24: pa?.transactions?.h24 ? dp(isBase ? pa.transactions.h24 : { ...pa.transactions.h24, buys: pa.transactions.h24.sells, sells: pa.transactions.h24.buys }, E.multi) : null,
        chg24h: isBase && pa?.price_change_percentage?.h24 != null ? dp(f(pa.price_change_percentage.h24), E.multi) : null,
        chg1h: isBase && pa?.price_change_percentage?.h1 != null ? dp(f(pa.price_change_percentage.h1), E.multi) : null,
      },
    });
    if (tok.mint === WSOL) { tok.symbol = 'SOL'; tok.name = 'Solana'; tok.coingeckoId = 'solana'; }
    // A price with (almost) no liquidity behind it is not sellable: flag it and keep it out of totals.
    if (tok.inWallet && (tok.d.reserve?.v ?? 0) < 1000) { tok.illiquid = true; tok.rawValueUsd = tok.valueUsd; tok.valueUsd = 0; }
    tok.liquidityShare = tok.valueUsd && tok.d.reserve?.v ? tok.valueUsd / tok.d.reserve.v : null;
  }

  // 5) Deep analysis: info (security + holders), pools, OHLCV, large trades
  const deep = selected.slice(0, Math.max(Math.min(config.cg.deepTokens, 10), 0));
  const deepSet = new Set(deep.map((t) => t.mint));
  let i = 0;
  for (const tok of deep) {
    i++;
    const pct = 20 + Math.round((i / deep.length) * 65);
    step(`Analysing ${tok.symbol} (${i}/${deep.length}): security, pools, OHLCV, trades…`, pct);
    tok.deep = true;
    try {
      const info = await cg.tokenInfo(tok.mint);
      const ia = info?.data?.attributes;
      if (ia) {
        Object.assign(tok.d, {
          gtScore: dp(f(ia.gt_score), E.info),
          gtVerified: dp(ia.gt_verified ?? null, E.info),
          mintAuthority: dp(ia.mint_authority ?? null, E.info),
          freezeAuthority: dp(ia.freeze_authority ?? null, E.info),
          honeypot: dp(ia.is_honeypot ?? null, E.info),
          holdersCount: dp(f(ia.holders?.count), E.info),
          holdersDist: ia.holders?.distribution_percentage ? dp(Object.fromEntries(Object.entries(ia.holders.distribution_percentage).map(([k, v]) => [k, f(v)])), E.info) : null,
          devHolding: dp(f(ia.developer_holding_percentage), E.info),
          categories: dp(ia.categories?.length ? ia.categories.slice(0, 3) : null, E.info),
        });
        if (!tok.coingeckoId && ia.coingecko_coin_id && tok.mint !== WSOL) tok.coingeckoId = ia.coingecko_coin_id;
        if (!tok.image && ia.image?.small) tok.image = ia.image.small;
      }
    } catch (e) { errors.push(e.message); }

    try {
      const pools = await cg.tokenPools(tok.mint);
      const list = (pools?.data || []).map((p) => ({ address: p.attributes.address, name: p.attributes.name, reserve: f(p.attributes.reserve_in_usd), vol24: f(p.attributes.volume_usd?.h24), createdAt: p.attributes.pool_created_at, dex: p.relationships?.dex?.data?.id, isBase: p.relationships?.base_token?.data?.id === `solana_${tok.mint}`, tx24: p.attributes.transactions?.h24 }));
      // Pick the most actively traded pool as the reference pool for OHLCV + trades.
      // (Liquidity alone can be gamed by thin or self-funded pools.)
      const best = list.filter((p) => (p.reserve || 0) >= 10_000).sort((a, b) => (b.vol24 || 0) - (a.vol24 || 0))[0];
      if (best && best.address !== tok.d.topPool?.v?.address) {
        tok.d.topPool = dp({ address: best.address, name: best.name, dex: best.dex, reserve: best.reserve, createdAt: best.createdAt, isBase: best.isBase }, E.pools);
        if (best.tx24) tok.d.txns24 = dp(best.isBase ? best.tx24 : { ...best.tx24, buys: best.tx24.sells, sells: best.tx24.buys }, E.pools);
      }
      tok.d.poolsCount = dp(list.length, E.pools);
      const cutoff = Date.now() - 72 * 3600_000;
      tok.d.newPools = dp(list.filter((p) => p.createdAt && Date.parse(p.createdAt) > cutoff && (p.reserve || 0) >= 10_000), E.pools);
      tok.d.poolLiquidity = dp(list.reduce((s, p) => s + (p.reserve || 0), 0), E.pools);
    } catch (e) { errors.push(e.message); }

    const poolAddr = tok.d.topPool?.v?.address;
    if (poolAddr) {
      try {
        const o = await cg.poolOhlcv(poolAddr, tok.mint, 'hour', 48);
        const list = (o?.data?.attributes?.ohlcv_list || []).slice().sort((a, b) => a[0] - b[0]);
        if (list.length >= 3) {
          const closes = list.map((c) => c[4]);
          const last = closes[closes.length - 1];
          const prev1 = closes[closes.length - 2];
          const prev24 = closes.length > 24 ? closes[closes.length - 25] : closes[0];
          tok.d.spark = dp(closes.slice(-24), E.ohlcv);
          tok.d.chg1h = dp((last / prev1 - 1) * 100, E.ohlcv);
          tok.d.chg24h = dp((last / prev24 - 1) * 100, E.ohlcv);
          const vols = list.map((c) => c[5]);
          const lastFull = vols[vols.length - 2];
          const base = vols.slice(-26, -2);
          const avg = base.length ? base.reduce((s, v) => s + v, 0) / base.length : null;
          tok.d.vol1h = dp(lastFull, E.ohlcv);
          tok.d.volAvg1h = dp(avg, E.ohlcv);
          tok.d.ohlcvRange = dp({ from: list[0][0], to: list[list.length - 1][0], candles: list.length }, E.ohlcv);
        }
      } catch (e) { errors.push(e.message); }

      try {
        const tr = await cg.poolTrades(poolAddr, config.whaleTradeUsd);
        const isBase = tok.d.topPool.v.isBase;
        const since = Date.now() - 3600_000;
        const recent = (tr?.data || []).map((t) => t.attributes).filter((t) => Date.parse(t.block_timestamp) > since);
        let buy = 0, sell = 0, largest = null;
        for (const t of recent) {
          const usd = f(t.volume_in_usd) || 0;
          let side = t.kind; // kind is relative to the pool's base token
          if (!isBase) side = side === 'buy' ? 'sell' : 'buy';
          if (side === 'buy') buy += usd; else sell += usd;
          if (!largest || usd > largest.usd) largest = { usd, side, at: t.block_timestamp, tx: t.tx_hash };
        }
        tok.d.whales = dp({ count: recent.length, buyUsd: buy, sellUsd: sell, largest, minUsd: config.whaleTradeUsd }, E.trades);
      } catch (e) { errors.push(e.message); }
    }

    if (config.cg.tier === 'pro') {
      try {
        const th = await cg.topHolders(tok.mint);
        const holders = th?.data?.attributes?.holders;
        if (Array.isArray(holders) && holders.length) {
          const top = holders.slice(0, 10).reduce((s, h) => s + (f(h.percentage) || 0), 0);
          tok.d.top10Exact = dp(top, E.holders);
        }
      } catch (e) { errors.push(e.message); }
    }
  }

  // 6) CoinGecko market data for tokens that map to a CoinGecko coin id
  const ids = [...new Set(selected.map((t) => t.coingeckoId).filter(Boolean))];
  if (ids.length) {
    step('Adding CoinGecko market data (rank, 7d, ATH)…', 88);
    try {
      const m = await cg.coinsMarkets(ids);
      const byId = new Map((m || []).map((c) => [c.id, c]));
      for (const t of selected) {
        const c = byId.get(t.coingeckoId);
        if (!c) continue;
        t.d.rank = dp(c.market_cap_rank, E.markets);
        t.d.chg7d = dp(c.price_change_percentage_7d_in_currency, E.markets);
        t.d.athChange = dp(c.ath_change_percentage, E.markets);
        t.d.cexVol24 = dp(c.total_volume, E.markets);
        if (c.market_cap) t.d.mcap = dp(c.market_cap, E.markets);
      }
    } catch (e) { errors.push(e.message); }
  }

  // 7) Rules vs. previous snapshot
  step('Running alert rules…', 92);
  const snaps = readJson(SNAP_FILE(), {});
  const portfolio = {
    wallet: walletData ? walletData.owner : null,
    totalUsd: selected.filter((t) => t.inWallet).reduce((s, t) => s + t.valueUsd, 0),
    illiquid: selected.filter((t) => t.illiquid).length,
    solBalance: walletData?.solBalance ?? 0,
    walletSolUsd: walletData ? walletData.solBalance * (Number(tokenData.get(WSOL)?.attributes?.price_usd) || 0) : 0,
    positions: selected.filter((t) => t.inWallet).length,
    walletTokenAccounts: walletData?.tokenAccounts ?? 0,
    walletMints: walletMints.length,
    unpriced, dust,
    hiddenSmall: Math.max(0, tokens.length - config.maxWalletTokens),
  };
  const alerts = evaluateRules(selected, snaps, portfolio, config);
  const now = Date.now();
  for (const t of selected) snaps[t.mint] = { at: now, price: t.d.price?.v, reserve: t.d.reserve?.v, vol24: t.d.vol24?.v, symbol: t.symbol };
  writeJson(SNAP_FILE(), snaps);

  // 8) Summary (template, or LLM if configured)
  step('Writing the agent summary…', 96);
  const summary = await summarize({ portfolio, tokens: selected, alerts });

  // 9) Feed (persisted) + optional push
  const feed = readJson(FEED_FILE(), []);
  const seen = new Set(feed.map((a) => a.key));
  const fresh = alerts.filter((a) => !seen.has(a.key));
  const nextFeed = [...fresh.map((a) => ({ ...a, at: now, wallet: portfolio.wallet })), ...feed].slice(0, 300);
  writeJson(FEED_FILE(), nextFeed);
  if (fresh.length) notify(fresh, summary).catch(() => {});

  const calls = callLog.slice(logStart);
  const usage = {};
  for (const c of calls) {
    usage[c.endpoint] = usage[c.endpoint] || { calls: 0, cached: 0, failed: 0 };
    if (c.cached) usage[c.endpoint].cached++;
    else if (c.ok) usage[c.endpoint].calls++;
    else usage[c.endpoint].failed++; // includes 429 retries
  }
  return {
    at: now,
    ms: Date.now() - started,
    wallet: walletData ? { owner: walletData.owner, slot: walletData.slot, rpcHost: walletData.rpcHost, tokenAccounts: walletData.tokenAccounts, methods: walletData.methods, solBalance: walletData.solBalance } : null,
    portfolio,
    tokens: selected.map((t) => ({ ...t, deep: deepSet.has(t.mint) })),
    alerts,
    newAlerts: fresh.length,
    summary,
    usage,
    errors: [...new Set(errors)].slice(0, 10),
  };
}

export const readFeed = () => readJson(FEED_FILE(), []);
