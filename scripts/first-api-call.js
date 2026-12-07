// "First API call" for build-in-public post 1. Writes docs/first-api-call.md.
// Uses your CoinGecko key from .env if set (never printed); otherwise keyless dev mode.
import fs from 'node:fs';
import { config, ROOT } from '../src/config.js';

const JUP = 'JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN';
const BONK = 'DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263';
const WIF = 'EKpQGSJtjMFqKZ9KQanSqYXRcF8fBopzLHYxdM65zcjm';
const path = `/onchain/simple/networks/solana/token_price/${JUP},${BONK},${WIF}`;
const qs = 'include_24hr_vol=true&include_24hr_price_change=true&include_total_reserve_in_usd=true';

const keyless = config.cg.tier === 'keyless';
const url = keyless
  ? `${config.cg.keylessOnchainBase}${path.replace('/onchain', '')}?${qs}`
  : `${config.cg.base}${path}?${qs}`;
const headerName = config.cg.tier === 'demo' ? 'x-cg-demo-api-key' : 'x-cg-pro-api-key';
const headers = { accept: 'application/json' };
if (!keyless) headers[headerName] = config.cg.key;

const t0 = Date.now();
const res = await fetch(url, { headers });
const json = await res.json();
const ms = Date.now() - t0;
const at = new Date();
const a = json?.data?.attributes || {};
const sym = { [JUP]: 'JUP', [BONK]: 'BONK', [WIF]: 'WIF' };
const rows = Object.keys(a.token_prices || {}).map((addr) => {
  const k = Object.keys(sym).find((m) => m.toLowerCase() === addr.toLowerCase()) || addr;
  return `| ${sym[k] || addr} | $${Number(a.token_prices[addr]).toPrecision(4)} | ${Number(a.h24_price_change_percentage?.[addr] ?? 0).toFixed(2)}% | $${Math.round(Number(a.h24_volume_usd?.[addr] ?? 0)).toLocaleString('en-US')} | $${Math.round(Number(a.total_reserve_in_usd?.[addr] ?? 0)).toLocaleString('en-US')} |`;
});

const md = `# First API call

The first thing the agent needs is a live price for the Solana tokens it watches. One request to the CoinGecko onchain **Token Price by Token Addresses** endpoint returns price, 24h change, 24h volume and DEX liquidity for up to 30 Solana mints at once (100 on the Analyst plan).

Docs: https://docs.coingecko.com/reference/onchain-simple-price

## The call (Analyst / Pro key)

\`\`\`bash
curl -s "https://pro-api.coingecko.com/api/v3${path}?${qs}" \\
  -H "x-cg-pro-api-key: $COINGECKO_API_KEY"
\`\`\`

(Demo key: use \`https://api.coingecko.com/api/v3\` and the \`x-cg-demo-api-key\` header. Keep the key in \`.env\`, never in code or screenshots.)

## Same call in JavaScript (Node 20+, no packages)

\`\`\`js
const mints = ['${JUP}', '${BONK}', '${WIF}'];
const url = \`https://pro-api.coingecko.com/api/v3/onchain/simple/networks/solana/token_price/\${mints.join(',')}?${qs}\`;
const res = await fetch(url, { headers: { 'x-cg-pro-api-key': process.env.COINGECKO_API_KEY } });
const { data } = await res.json();
console.log(data.attributes.token_prices);
\`\`\`

## Output captured ${at.toISOString().replace('T', ' ').slice(0, 16)} UTC (${new Date(at.getTime() + 7 * 3600_000).toISOString().replace('T', ' ').slice(0, 16)} WIB)

Mode: **${keyless ? 'keyless dev mode (no key yet). CoinGecko onchain endpoints need a key, so this run used the same onchain dataset from GeckoTerminal\'s public API. Re-run `npm run first-call` after adding the Analyst key to capture it from pro-api.coingecko.com.' : `${config.cg.tier} API (${new URL(config.cg.base).host})`}**, HTTP ${res.status}, ${ms} ms.

| Token | Price | 24h change | 24h volume | DEX liquidity |
|---|---|---|---|---|
${rows.join('\n')}

Raw response:

\`\`\`json
${JSON.stringify(json, null, 2)}
\`\`\`
`;
fs.mkdirSync(`${ROOT}/docs`, { recursive: true });
fs.writeFileSync(`${ROOT}/docs/first-api-call.md`, md);
console.log(`HTTP ${res.status} in ${ms} ms -> docs/first-api-call.md`);
console.log(rows.join('\n'));
