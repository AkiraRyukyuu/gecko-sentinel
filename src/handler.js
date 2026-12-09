// Request handler shared by the local Node server (server.js) and the Vercel function (api/index.js): static UI + JSON API. Zero dependencies (Node >= 20). Hardened for a public demo:
// per-IP + daily scan limits, short scan-result cache, strict input validation, no proxying.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { config, publicStatus, KNOWN_TOKENS, ROOT } from './config.js';
import { runScan, readFeed } from './agent.js';
import { isValidSolanaAddress } from './base58.js';
import { clientIp, takeScanSlot, cacheGet, cacheSet, dailyUsage } from './limits.js';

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

const badBody = (msg, status) => Object.assign(new Error(msg), { status });

function parseJsonBody(text) {
  try { return JSON.parse(text || '{}'); } catch { throw badBody('Invalid JSON body.', 400); }
}

// Reads the raw stream with a 4 KB cap (local server). If the platform already consumed and parsed the
// body (Vercel Node helpers expose it as req.body), fall back to that parsed value, still capped at 4 KB.
function readBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0; const chunks = [];
    let tooBig = false;
    const declared = Number(req.headers['content-length']);
    if (Number.isFinite(declared) && declared > MAX_BODY) return reject(badBody('Request too large.', 413));
    if (req.readableEnded) { // stream already fully read (e.g. parsed by the platform): 'end' will not fire again
      queueMicrotask(() => req.emit('end'));
    }
    req.on('data', (c) => {
      size += c.length;
      if (size > MAX_BODY) { tooBig = true; chunks.length = 0; return; } // stop buffering, answer on 'end'
      if (!tooBig) chunks.push(c);
    });
    req.on('end', () => {
      if (tooBig) return reject(badBody('Request too large.', 413));
      const raw = Buffer.concat(chunks);
      if (raw.length === 0 && req.body !== undefined && req.body !== null && req.body !== '') {
        let parsed = req.body;
        if (Buffer.isBuffer(parsed)) parsed = parsed.toString('utf8');
        if (typeof parsed === 'string') {
          if (Buffer.byteLength(parsed) > MAX_BODY) return reject(badBody('Request too large.', 413));
          try { return resolve(parseJsonBody(parsed)); } catch (e) { return reject(e); }
        }
        if (Buffer.byteLength(JSON.stringify(parsed)) > MAX_BODY) return reject(badBody('Request too large.', 413));
        return resolve(parsed);
      }
      try { resolve(parseJsonBody(raw.toString('utf8'))); } catch (e) { reject(e); }
    });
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
  const job = { id, key, status: 'running', progress: { msg: 'Starting…', pct: 1 }, result: null, error: null, created: Date.now(), finished: Promise.resolve() };
  jobs.set(id, job);
  if (cached) {
    job.result = { ...cached.result, cached: true, cachedAgeSec: Math.round((Date.now() - cached.at) / 1000) };
    job.status = 'done'; job.progress = { msg: 'Done (cached)', pct: 100 };
    return job;
  }
  running++;
  inflight.set(key, id);
  job.finished = runScan({ wallet, watchlist }, (p) => (job.progress = p))
    .then((r) => { if (Array.isArray(r.errors)) r.errors = r.errors.map(safeMessage); job.result = r; job.status = 'done'; job.progress = { msg: 'Done', pct: 100 }; cacheSet(key, r); })
    .catch((e) => { job.error = safeMessage(e.message); job.status = 'error'; })
    .finally(() => { running--; inflight.delete(key); });
  return job;
}

// Local server: answer 202 right away and let the UI poll GET /api/scan/:id (live progress).
// Vercel: a function can't keep working after it responds, and the next poll may land on another
// instance that doesn't know the job. So run the scan inside this request and return the finished job.
async function sendScanJob(res, job, extra = {}) {
  if (!job) return send(res, 404, { error: 'unknown job' });
  if (!SYNC_SCANS) return send(res, 202, { id: job.id, ...extra });
  await job.finished;
  if (job.status === 'error') return send(res, 500, { id: job.id, status: 'error', error: job.error });
  return send(res, 200, { id: job.id, status: job.status, progress: job.progress, result: job.result, ...extra });
}

setInterval(() => {
  const cutoff = Date.now() - 15 * 60_000;
  for (const [id, j] of jobs) if (j.created < cutoff && j.status !== 'running') jobs.delete(id);
}, 60_000).unref();

const REWRITE_PARAM = '__gs_path';
const SYNC_SCANS = Boolean(process.env.VERCEL);

export async function handleRequest(req, res) {
  const url = new URL(req.url, 'http://localhost');
  // Vercel rewrites /api/* and /healthz to /api/index and passes the original path in __gs_path.
  // Only trust it when the function was reached through its own path, so it cannot re-route anything else.
  const rewritten = url.searchParams.get(REWRITE_PARAM);
  const p = rewritten && (url.pathname === '/api' || url.pathname === '/api/index' || url.pathname === '/api/index.js') ? rewritten : url.pathname;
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
      if (cached) { const job = startJob(key, wallet, w.list, cached); return sendScanJob(res, job, { cached: true }); }
      const runningId = inflight.get(key);
      if (runningId) return sendScanJob(res, jobs.get(runningId), { joined: true }); // same request already running: share it, no extra API calls
      if (running >= config.limits.maxConcurrentScans) return send(res, 503, { error: 'The demo is busy with other scans right now. Please try again in a few seconds.' }, { 'retry-after': '10' });
      const limited = takeScanSlot(clientIp(req));
      if (limited) return send(res, 429, { error: limited.error }, { 'retry-after': String(limited.retryAfterSec) });
      const job = startJob(key, wallet, w.list, null);
      return sendScanJob(res, job);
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
}
