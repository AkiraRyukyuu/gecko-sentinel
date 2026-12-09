import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

// Minimal .env loader (no dependency). Existing process env wins.
function loadDotEnv() {
  const file = path.join(ROOT, '.env');
  if (!fs.existsSync(file)) return;
  for (const raw of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const i = line.indexOf('=');
    if (i < 0) continue;
    const k = line.slice(0, i).trim();
    let v = line.slice(i + 1).trim();
    if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) v = v.slice(1, -1);
    if (process.env[k] === undefined) process.env[k] = v;
  }
}
loadDotEnv();

const env = (k, d) => (process.env[k] !== undefined && process.env[k] !== '' ? process.env[k] : d);
const num = (k, d) => Number(env(k, d));

const key = env('COINGECKO_API_KEY', '');
const tier = key ? env('COINGECKO_API_TIER', 'pro').toLowerCase() : 'keyless';

const defaults = {
  pro: { base: 'https://pro-api.coingecko.com/api/v3', rpm: 250, deep: 12 },
  demo: { base: 'https://api.coingecko.com/api/v3', rpm: 28, deep: 6 },
  keyless: { base: 'https://api.coingecko.com/api/v3', rpm: 24, deep: 6 },
}[tier] || { base: 'https://pro-api.coingecko.com/api/v3', rpm: 250, deep: 12 };

export const config = {
  port: num('PORT', 8787),
  cg: {
    key, // never log this
    tier,
    base: env('COINGECKO_BASE_URL', defaults.base).replace(/\/$/, ''),
    // Keyless mode only: CoinGecko onchain endpoints require a key, so we read the same
    // onchain dataset from GeckoTerminal's public API (CoinGecko's own DEX data product).
    keylessOnchainBase: 'https://api.geckoterminal.com/api/v2',
    rpm: num('COINGECKO_RPM', defaults.rpm),
    deepTokens: num('DEEP_TOKENS', defaults.deep),
  },
  solanaRpc: env('SOLANA_RPC_URL', 'https://api.mainnet-beta.solana.com'),
  watchlist: env('WATCHLIST', 'JUP,BONK,WIF').split(',').map((s) => s.trim()).filter(Boolean),
  demoWallet: env('DEMO_WALLET', 'HuE8EMigM33DSWTF8FYAWmLbVR86KKMXVfoKQDisseZj').trim(),
  minPositionUsd: num('MIN_POSITION_USD', 0.1),
  maxWalletTokens: num('MAX_WALLET_TOKENS', 10),
  whaleTradeUsd: num('WHALE_TRADE_USD', 5000),
  llm: {
    key: env('OPENAI_API_KEY', ''),
    model: env('OPENAI_MODEL', 'gpt-4o-mini'),
    base: env('OPENAI_BASE_URL', 'https://api.openai.com/v1').replace(/\/$/, ''),
  },
  telegram: { token: env('TELEGRAM_BOT_TOKEN', ''), chat: env('TELEGRAM_CHAT_ID', '') },
  // Serverless (Vercel) has a read-only bundle; only /tmp is writable there.
  dataDir: env('DATA_DIR', '') || (process.env.VERCEL ? path.join(os.tmpdir(), 'gecko-sentinel-data') : path.join(ROOT, 'data')),
  limits: {
    perIpScans: num('RATE_LIMIT_PER_IP', 5),
    perIpWindowMs: num('RATE_LIMIT_WINDOW_MIN', 10) * 60_000,
    dailyScans: num('DAILY_SCAN_CAP', 300),
    scanCacheMs: num('SCAN_CACHE_MIN', 5) * 60_000,
    maxConcurrentScans: num('MAX_CONCURRENT_SCANS', 3),
    maxWatchlist: num('MAX_WATCHLIST', 5),
  },
};

// Known Solana tokens for the watchlist (symbol -> mint).
export const KNOWN_TOKENS = {
  SOL: 'So11111111111111111111111111111111111111112',
  JUP: 'JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN',
  BONK: 'DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263',
  WIF: 'EKpQGSJtjMFqKZ9KQanSqYXRcF8fBopzLHYxdM65zcjm',
  JTO: 'jtojtomepa8beP8AuQc6eXt5FriJwfFMwQx2v2f9mCL',
  PYTH: 'HZ1JovNiVvGrGNiiYvEozEVgZ58xaU3RKwX8eACQBCt3',
  RAY: '4k3Dyjzvzp8eMZWUXbBCjEvwSkkk59S5iCNLY3QrkX6R',
  USDC: 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v',
};

export function publicStatus() {
  return {
    cgMode: config.cg.tier,
    cgKeyConfigured: Boolean(config.cg.key),
    onchainHost: config.cg.tier === 'keyless' ? 'api.geckoterminal.com (keyless dev fallback)' : new URL(config.cg.base).host,
    solanaRpcHost: new URL(config.solanaRpc).host,
    summarizer: config.llm.key ? `LLM (${config.llm.model}) with template fallback` : 'Rule-based template (no LLM key set)',
    telegram: Boolean(config.telegram.token && config.telegram.chat),
    watchlist: config.watchlist,
    demoWallet: config.demoWallet,
  };
}
