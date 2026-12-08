// CoinGecko API client: Pro (Analyst), Demo, or keyless dev fallback.
// Every call is logged by its CoinGecko endpoint template so the UI can show
// exactly which endpoint powered each data point. The API key is never logged.
import { config } from './config.js';

const DOCS = {
  '/onchain/networks/{network}/tokens/multi/{addresses}': 'https://docs.coingecko.com/reference/tokens-data-contract-addresses',
  '/onchain/networks/{network}/tokens/{address}/info': 'https://docs.coingecko.com/reference/token-info-contract-address',
  '/onchain/networks/{network}/tokens/{token_address}/pools': 'https://docs.coingecko.com/reference/top-pools-contract-address',
  '/onchain/networks/{network}/pools/{pool_address}/ohlcv/{timeframe}': 'https://docs.coingecko.com/reference/pool-ohlcv-contract-address',
  '/onchain/networks/{network}/pools/{pool_address}/trades': 'https://docs.coingecko.com/reference/pool-trades-contract-address',
  '/onchain/networks/{network}/tokens/{address}/top_holders': 'https://docs.coingecko.com/reference/top-token-holders-token-address',
  '/coins/markets': 'https://docs.coingecko.com/reference/coins-markets',
};
export const endpointDocs = (t) => DOCS[t] || 'https://docs.coingecko.com';

class Limiter {
  constructor(rpm) { this.gap = Math.ceil(60000 / Math.max(1, rpm)); this.next = 0; this.chain = Promise.resolve(); }
  wait() {
    const p = this.chain.then(async () => {
      const now = Date.now();
      const t = Math.max(0, this.next - now);
      this.next = Math.max(now, this.next) + this.gap;
      if (t) await new Promise((r) => setTimeout(r, t));
    });
    this.chain = p.catch(() => {});
    return p;
  }
}

const limiter = new Limiter(config.cg.rpm);
const cache = new Map();
export const callLog = []; // { endpoint, ok, status, ms, at, cached }
// Append and keep the log bounded (long-running public server). Entries before `from` are safe to drop
// only if no scan is using them; scans read callLog.slice(logStart), so trim from the front sparingly.
function logCall(entry) {
  callLog.push(entry);
  if (callLog.length > 50_000) callLog.splice(0, 25_000);
}

function buildUrl(kind, path, params) {
  let base;
  if (kind === 'onchain') base = config.cg.tier === 'keyless' ? config.cg.keylessOnchainBase + path : config.cg.base + '/onchain' + path;
  else base = config.cg.base + path;
  const u = new URL(base);
  for (const [k, v] of Object.entries(params || {})) if (v !== undefined && v !== null) u.searchParams.set(k, String(v));
  return u;
}

function headers() {
  const h = { accept: 'application/json', 'user-agent': 'longtail-solana-token-agent/0.1' };
  if (config.cg.key) h[config.cg.tier === 'demo' ? 'x-cg-demo-api-key' : 'x-cg-pro-api-key'] = config.cg.key;
  return h;
}

/**
 * @param kind 'onchain' | 'core'
 * @param template CoinGecko endpoint template, used for labeling (e.g. '/onchain/networks/{network}/tokens/{address}/info')
 * @param path concrete path without the /onchain prefix for onchain calls
 */
export async function cgGet(kind, template, path, params = {}, { ttlMs = 60_000 } = {}) {
  const url = buildUrl(kind, path, params);
  const ck = url.toString();
  const hit = cache.get(ck);
  if (hit && Date.now() - hit.at < ttlMs) {
    logCall({ endpoint: template, ok: true, status: 200, ms: 0, at: Date.now(), cached: true });
    return hit.data;
  }
  for (let attempt = 0; attempt < 3; attempt++) {
    await limiter.wait();
    const t0 = Date.now();
    let res;
    try {
      res = await fetch(url, { headers: headers(), signal: AbortSignal.timeout(20_000) });
    } catch (e) {
      logCall({ endpoint: template, ok: false, status: 0, ms: Date.now() - t0, at: Date.now() });
      if (attempt === 2) throw new Error(`CoinGecko ${template}: network error`);
      continue;
    }
    logCall({ endpoint: template, ok: res.ok, status: res.status, ms: Date.now() - t0, at: Date.now() });
    if (res.status === 429) { await new Promise((r) => setTimeout(r, 4000 * (attempt + 1))); continue; }
    if (res.status === 404) return null; // token/pool not indexed
    if (!res.ok) {
      const body = await res.text().catch(() => '');
      const err = new Error(`CoinGecko ${template} -> HTTP ${res.status} ${body.slice(0, 160).replace(/x[-_]cg[-_]\w+[-_]api[-_]key=[^&\s]+/gi, '[key]')}`);
      err.status = res.status;
      throw err;
    }
    const data = await res.json();
    cache.set(ck, { at: Date.now(), data });
    return data;
  }
  throw new Error(`CoinGecko ${template}: rate limited`);
}

const NET = 'solana';

export const cg = {
  tokensMulti: (addresses) =>
    cgGet('onchain', '/onchain/networks/{network}/tokens/multi/{addresses}', `/networks/${NET}/tokens/multi/${addresses.join(',')}`, { include: 'top_pools' }),
  tokenInfo: (address) =>
    cgGet('onchain', '/onchain/networks/{network}/tokens/{address}/info', `/networks/${NET}/tokens/${address}/info`, {}, { ttlMs: 30 * 60_000 }),
  tokenPools: (address) =>
    cgGet('onchain', '/onchain/networks/{network}/tokens/{token_address}/pools', `/networks/${NET}/tokens/${address}/pools`, { page: 1 }),
  poolOhlcv: (pool, tokenAddress, timeframe = 'hour', limit = 48) =>
    cgGet('onchain', '/onchain/networks/{network}/pools/{pool_address}/ohlcv/{timeframe}', `/networks/${NET}/pools/${pool}/ohlcv/${timeframe}`, { aggregate: 1, limit, currency: 'usd', token: tokenAddress }),
  poolTrades: (pool, minUsd) =>
    cgGet('onchain', '/onchain/networks/{network}/pools/{pool_address}/trades', `/networks/${NET}/pools/${pool}/trades`, { trade_volume_in_usd_greater_than: minUsd }),
  topHolders: (address) => // Pro (Analyst+) only
    cgGet('onchain', '/onchain/networks/{network}/tokens/{address}/top_holders', `/networks/${NET}/tokens/${address}/top_holders`, { holders: 10 }, { ttlMs: 30 * 60_000 }),
  coinsMarkets: (ids) =>
    cgGet('core', '/coins/markets', '/coins/markets', { vs_currency: 'usd', ids: ids.join(','), price_change_percentage: '1h,24h,7d' }),
};
