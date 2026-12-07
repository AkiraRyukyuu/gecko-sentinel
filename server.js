// Local web server: static UI + JSON API. Zero dependencies (Node >= 20).
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { config, publicStatus, ROOT } from './src/config.js';
import { runScan, readFeed } from './src/agent.js';
import { endpointDocs } from './src/coingecko.js';
import { isSolanaAddress } from './src/solana.js';

const jobs = new Map();
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon' };

const send = (res, code, obj) => { res.writeHead(code, { 'content-type': 'application/json', 'cache-control': 'no-store' }); res.end(JSON.stringify(obj)); };

async function body(req) { let b = ''; for await (const c of req) b += c; try { return JSON.parse(b || '{}'); } catch { return {}; } }

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost');
  try {
    if (url.pathname === '/api/status') return send(res, 200, publicStatus());
    if (url.pathname === '/api/feed') return send(res, 200, readFeed().slice(0, 100));
    if (url.pathname === '/api/docs') return send(res, 200, { url: endpointDocs(url.searchParams.get('e')) });
    if (url.pathname === '/api/scan' && req.method === 'POST') {
      const b = await body(req);
      const wallet = (b.wallet ?? '').trim();
      if (wallet && !isSolanaAddress(wallet)) return send(res, 400, { error: 'That is not a valid Solana address.' });
      const watchlist = Array.isArray(b.watchlist) ? b.watchlist.slice(0, 12) : undefined;
      const id = crypto.randomUUID();
      const job = { id, status: 'running', progress: { msg: 'Starting…', pct: 1 }, result: null, error: null };
      jobs.set(id, job);
      runScan({ wallet, watchlist }, (p) => (job.progress = p))
        .then((r) => { job.result = r; job.status = 'done'; job.progress = { msg: 'Done', pct: 100 }; })
        .catch((e) => { job.error = e.message; job.status = 'error'; });
      return send(res, 202, { id });
    }
    if (url.pathname.startsWith('/api/scan/')) {
      const job = jobs.get(url.pathname.split('/').pop());
      return job ? send(res, 200, job) : send(res, 404, { error: 'unknown job' });
    }
    // static
    let p = url.pathname === '/' ? '/index.html' : url.pathname;
    const file = path.join(ROOT, 'public', path.normalize(p).replace(/^(\.\.[/\\])+/, ''));
    if (!file.startsWith(path.join(ROOT, 'public')) || !fs.existsSync(file)) { res.writeHead(404); return res.end('not found'); }
    res.writeHead(200, { 'content-type': MIME[path.extname(file)] || 'application/octet-stream' });
    fs.createReadStream(file).pipe(res);
  } catch (e) { send(res, 500, { error: e.message }); }
});

server.listen(config.port, () => {
  const s = publicStatus();
  console.log(`Agent running on http://localhost:${config.port}`);
  console.log(`CoinGecko mode: ${s.cgMode} (key configured: ${s.cgKeyConfigured}) | onchain host: ${s.onchainHost}`);
  console.log(`Solana RPC: ${s.solanaRpcHost} | Summarizer: ${s.summarizer}`);
});
