// Local / long-running Node server (npm start). Zero dependencies (Node >= 20).
// All routing lives in src/handler.js, which the Vercel function (api/index.js) reuses.
import http from 'node:http';
import { config, publicStatus } from './src/config.js';
import { handleRequest } from './src/handler.js';

const server = http.createServer(handleRequest);
server.listen(config.port, '0.0.0.0', () => {
  const s = publicStatus();
  const L = config.limits;
  console.log(`Gecko Sentinel listening on 0.0.0.0:${config.port}`);
  console.log(`CoinGecko mode: ${s.cgMode} (key configured: ${s.cgKeyConfigured}) | onchain host: ${s.onchainHost}`);
  console.log(`Limits: ${L.perIpScans} scans/IP/${L.perIpWindowMs / 60_000} min, ${L.dailyScans}/day global, cache ${L.scanCacheMs / 60_000} min, max ${config.maxWalletTokens} wallet tokens`);
});
