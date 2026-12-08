// Web server: static UI + JSON API. Zero dependencies (Node >= 20). Hardened for a public demo:
// per-IP + daily scan limits, short scan-result cache, strict input validation, no proxying.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { config, publicStatus, KNOWN_TOKENS, ROOT } from './src/config.js';
import { runScan, readFeed } from './src/agent.js';
import { isValidSolanaAddress } from './src/base58.js';
import { clientIp, takeScanSlot, cacheGet, cacheSet, dailyUsage } from './src/limits.js';

const PUBLIC_DIR = path.join(ROOT, 'public');
const jobs = new Map();
const inflight = new Map(); // request key -> job id
let running = 0;
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon' };
const MAX_BODY = 4096;

const SECURITY = {
  'x-content-type-options': 'nosniff',
  'referrer-policy': 'no-referrer',
  'x-frame-options': 'SAMEORIGIN',
};

function send(res, code, obj, extra = {}) {
  res.writeHead(code, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...SECURITY, ...extra });
  res.end(JSON.stringify(obj));
}

// Never let the API key or upstream auth headers reach a client, whatever an error says.
function safeMessage(msg) {
  let m = String(msg ?? 'Unexpected error');
  if (config.cg.key) m = m.split(config.cg.key).join('[redacted]');
  if (config.llm.key) m = m.split(config.llm.key).join('[redacted]');
  return m.replace(/x[-_]cg[-_]\w*api[-_]?key\S*/gi, '[redacted]').slice(0, 300);
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0; const chunks = [];
    let tooBig = false;
    req.on('data', (c) => {
      size += c.length;
      if (size > MAX_BODY) { tooBig = true; chunks.length = 0; return; } // stop buffering, answer on 'end'
      if (!tooBig) chunks.push(c);
    });
    req.on('end', () => { if (tooBig) return reject(Object.assign(new Error('Request too large.'), { status: 413 })); try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}')); } catch { reject(Object.assign(new Error('Invalid JSON body.'), { status: 400 })); } });
    req.on('error', reject);
  });
}

function parseWatchlist(input) {
  const raw = Array.isArray(input) ? input : typeof input === 'string' ? input.split(/[\s,]+/) : null;
  if (!raw || !raw.length) return { list: config.watchlist.slice(0, config.limits.maxWatchlist) };
  const items = raw.map((s) => String(s).trim()).filter(Boolean);
  if (items.length > config.limits.maxWatchlist) return { error: `Watchlist is limited to ${config.limits.maxWatchlist} tokens on the public demo.` };
  for (const s of items) {
    if (!KNOWN_TOKENS[s.toUpperCase()] && !isValidSolanaAddress(s)) return { error: `Watchlist item "${s.slice(0, 20).replace(/[^\w.-]/g, '')}" is not a known symbol or Solana mint address.` };
  }
  return { list: items };
}

function startJob(key, wallet, watchlist, cached) {
  const id = crypto.randomUUID();
  const job = { id, key, status: 'running', progress: { msg: 'Starting…', pct: 1 }, result: null, error: null, created: Date.now() };
  jobs.set(id, job);
  if (cached) {
    job.result = { ...cached.result, cached: true, cachedAgeSec: Math.round((Date.now() - cached.at) / 1000) };
    job.status = 'done'; job.progress = { msg: 'Done (cached)', pct: 100 };
    return job;
  }
  running++;
  inflight.set(key, id);
  runScan({ wallet, watchlist }, (p) => (job.progress = p))
    .then((r) => { if (Array.isArray(r.errors)) r.errors = r.errors.map(safeMessage); job.result = r; job.status = 'done'; job.progress = { msg: 'Done', pct: 100 }; cacheSet(key, r); })
    .catch((e) => { job.error = safeMessage(e.message); job.status = 'error'; })
    .finally(() => { running--; inflight.delete(key); });
  return job;
}

setInterval(() => {
  const cutoff = Date.now() - 15 * 60_000;
  for (const [id, j] of jobs) if (j.created < cutoff && j.status !== 'running') jobs.delete(id);
}, 60_000).unref();

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost');
  const p = url.pathname;
  try {
    if (p === '/healthz') return send(res, 200, { ok: true, uptimeSec: Math.round(process.uptime()), cgMode: config.cg.tier, cgKeyConfigured: Boolean(config.cg.key) });
    if (req.method !== 'GET' && req.method !== 'HEAD' && !(req.method === 'POST' && p === '/api/scan')) return send(res, 405, { error: 'Method not allowed.' });

    if (p === '/api/status') {
      const d = dailyUsage();
      return send(res, 200, { ...publicStatus(), limits: { perIpScans: config.limits.perIpScans, perIpWindowMin: config.limits.perIpWindowMs / 60_000, dailyScansLeft: Math.max(0, d.cap - d.used), scanCacheMin: config.limits.scanCacheMs / 60_000 } });
    }
    if (p === '/api/feed') return send(res, 200, readFeed().slice(0, 100));

    if (p === '/api/scan' && req.method === 'POST') {
      let b;
      try { b = await readBody(req); } catch (e) { return send(res, e.status || 400, { error: e.message }); }
      if (!b || typeof b !== 'object' || Array.isArray(b)) return send(res, 400, { error: 'Invalid request body.' });
      const wallet = typeof b.wallet === 'string' ? b.wallet.trim() : b.wallet == null ? '' : null;
      if (wallet === null || (wallet && !isValidSolanaAddress(wallet))) return send(res, 400, { error: 'That is not a valid Solana address.' });
      const w = parseWatchlist(b.watchlist);
      if (w.error) return send(res, 400, { error: w.error });
      if (!wallet && !w.list.length) return send(res, 400, { error: 'Paste a Solana wallet or add a watchlist token.' });

      const key = `${wallet}|${w.list.map((s) => s.toUpperCase()).sort().join(',')}`;
      const cached = cacheGet(key);
      if (cached) { const job = startJob(key, wallet, w.list, cached); return send(res, 202, { id: job.id, cached: true }); }
      const runningId = inflight.get(key);
      if (runningId) return send(res, 202, { id: runningId, joined: true }); // same request already running: share it, no extra API calls
      if (running >= config.limits.maxConcurrentScans) return send(res, 503, { error: 'The demo is busy with other scans right now. Please try again in a few seconds.' }, { 'retry-after': '10' });
      const limited = takeScanSlot(clientIp(req));
      if (limited) return send(res, 429, { error: limited.error }, { 'retry-after': String(limited.retryAfterSec) });
      const job = startJob(key, wallet, w.list, null);
      return send(res, 202, { id: job.id });
    }

    if (p.startsWith('/api/scan/')) {
      const job = jobs.get(p.slice('/api/scan/'.length));
      if (!job) return send(res, 404, { error: 'unknown job' });
      return send(res, 200, { id: job.id, status: job.status, progress: job.progress, result: job.result, error: job.error });
    }
    if (p.startsWith('/api/')) return send(res, 404, { error: 'not found' });

    // static files: only inside public/
    let rel;
    try { rel = decodeURIComponent(p === '/' ? '/index.html' : p); } catch { return send(res, 400, { error: 'bad path' }); }
    const file = path.resolve(PUBLIC_DIR, '.' + path.posix.normalize('/' + rel));
    if (!file.startsWith(PUBLIC_DIR + path.sep) || !fs.existsSync(file) || !fs.statSync(file).isFile()) { res.writeHead(404, SECURITY); return res.end('not found'); }
    res.writeHead(200, { 'content-type': MIME[path.extname(file)] || 'application/octet-stream', ...SECURITY });
    fs.createReadStream(file).pipe(res);
  } catch (e) {
    send(res, 500, { error: safeMessage(e.message) });
  }
});

server.listen(config.port, '0.0.0.0', () => {
  const s = publicStatus();
  const L = config.limits;
  console.log(`Gecko Sentinel listening on 0.0.0.0:${config.port}`);
  console.log(`CoinGecko mode: ${s.cgMode} (key configured: ${s.cgKeyConfigured}) | onchain host: ${s.onchainHost}`);
  console.log(`Limits: ${L.perIpScans} scans/IP/${L.perIpWindowMs / 60_000} min, ${L.dailyScans}/day global, cache ${L.scanCacheMs / 60_000} min, max ${config.maxWalletTokens} wallet tokens`);
});
