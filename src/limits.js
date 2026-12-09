// Public-demo protection for the CoinGecko key: per-IP scan limit, global daily scan cap,
// and a short per-request result cache. In-memory only (fine for a single long-running instance; per-instance on serverless like Vercel).
import { config } from './config.js';

const ipHits = new Map();     // ip -> [timestamps]
const resultCache = new Map(); // request key -> { at, result }
const day = { key: '', count: 0 };

const utcDay = () => new Date().toISOString().slice(0, 10);
const mins = (ms) => Math.max(1, Math.ceil(ms / 60_000));

export function clientIp(req) {
  // On Vercel this header is set by the platform and can't be spoofed by the client.
  const vercel = req.headers['x-vercel-forwarded-for'];
  if (typeof vercel === 'string' && vercel.trim()) return vercel.split(',')[0].trim();
  const cf = req.headers['cf-connecting-ip'];
  if (typeof cf === 'string' && cf.trim()) return cf.trim();
  const xff = req.headers['x-forwarded-for'];
  if (typeof xff === 'string' && xff.trim()) {
    const parts = xff.split(',').map((s) => s.trim()).filter(Boolean);
    return parts[parts.length - 1]; // the hop appended by the hosting proxy
  }
  return req.socket.remoteAddress || 'unknown';
}

export function dailyUsage() {
  if (day.key !== utcDay()) return { used: 0, cap: config.limits.dailyScans };
  return { used: day.count, cap: config.limits.dailyScans };
}

/** Returns null if allowed (and records the scan), or { error, retryAfterSec }. */
export function takeScanSlot(ip) {
  const now = Date.now();
  const { perIpScans, perIpWindowMs, dailyScans } = config.limits;
  if (day.key !== utcDay()) { day.key = utcDay(); day.count = 0; }
  if (day.count >= dailyScans) {
    const d = new Date();
    const reset = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() + 1);
    return { error: 'The public demo reached its daily scan limit. Please come back after 00:00 UTC, or run Gecko Sentinel yourself from the GitHub repo.', retryAfterSec: Math.ceil((reset - now) / 1000) };
  }
  const hits = (ipHits.get(ip) || []).filter((t) => now - t < perIpWindowMs);
  if (hits.length >= perIpScans) {
    const wait = perIpWindowMs - (now - hits[0]);
    ipHits.set(ip, hits);
    return { error: `You've used your ${perIpScans} demo scans for now. Please try again in about ${mins(wait)} min. Cached results for wallets scanned recently are still instant.`, retryAfterSec: Math.ceil(wait / 1000) };
  }
  hits.push(now);
  ipHits.set(ip, hits);
  day.count++;
  if (ipHits.size > 20_000) for (const [k, v] of ipHits) if (!v.some((t) => now - t < perIpWindowMs)) ipHits.delete(k);
  return null;
}

export function cacheGet(key) {
  const hit = resultCache.get(key);
  if (!hit) return null;
  if (Date.now() - hit.at > config.limits.scanCacheMs) { resultCache.delete(key); return null; }
  return hit;
}

export function cacheSet(key, result) {
  resultCache.set(key, { at: Date.now(), result });
  if (resultCache.size > 500) {
    const oldest = [...resultCache.entries()].sort((a, b) => a[1].at - b[1].at).slice(0, 100);
    for (const [k] of oldest) resultCache.delete(k);
  }
}
