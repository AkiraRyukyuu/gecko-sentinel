import { initSnapshot, prepareSnapshot } from './snapshot.js';
const $ = (s) => document.querySelector(s);
const TAGS = {
  '/onchain/networks/{network}/tokens/multi/{addresses}': { tag: 'tokens/multi', powers: 'Price, FDV, market cap, 24h volume, total liquidity, top pool, 24h buys/sells' },
  '/onchain/networks/{network}/tokens/{address}/info': { tag: 'token/info', powers: 'GT Score, mint/freeze authority, honeypot flag, holder count + distribution, dev holding' },
  '/onchain/networks/{network}/tokens/{token_address}/pools': { tag: 'token/pools', powers: 'Pool count, new pools in 72h, liquidity across pools' },
  '/onchain/networks/{network}/pools/{pool_address}/ohlcv/{timeframe}': { tag: 'pool/ohlcv', powers: '1h/24h price change, hourly volume spike, sparkline' },
  '/onchain/networks/{network}/pools/{pool_address}/trades': { tag: 'pool/trades', powers: 'Large (whale) trades in the last hour, net buy/sell' },
  '/onchain/networks/{network}/tokens/{address}/top_holders': { tag: 'top_holders', powers: 'Exact top-10 holder share (Analyst plan)' },
  '/coins/markets': { tag: 'coins/markets', powers: 'Market cap rank, 7d change, distance from ATH' },
  'Solana RPC getTokenAccountsByOwner / getBalance': { tag: 'solana rpc', powers: 'Wallet balances', rpc: true },
};
const DOCS = {
  'tokens/multi': 'https://docs.coingecko.com/reference/tokens-data-contract-addresses',
  'token/info': 'https://docs.coingecko.com/reference/token-info-contract-address',
  'token/pools': 'https://docs.coingecko.com/reference/top-pools-contract-address',
  'pool/ohlcv': 'https://docs.coingecko.com/reference/pool-ohlcv-contract-address',
  'pool/trades': 'https://docs.coingecko.com/reference/pool-trades-contract-address',
  'top_holders': 'https://docs.coingecko.com/reference/top-token-holders-token-address',
  'coins/markets': 'https://docs.coingecko.com/reference/coins-markets',
};
const chip = (src) => { if (!src) return ''; const t = TAGS[src] || { tag: src }; return `<span class="chip ${t.rpc ? 'rpc' : ''}" title="GET ${esc(src)}">${esc(t.tag)}</span>`; };
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const short = (a) => (a ? `${a.slice(0, 4)}…${a.slice(-5)}` : '');
function usd(x) {
  if (x === null || x === undefined || isNaN(x)) return '–';
  const a = Math.abs(x);
  if (a >= 1e9) return `$${(x / 1e9).toFixed(2)}B`;
  if (a >= 1e6) return `$${(x / 1e6).toFixed(2)}M`;
  if (a >= 1e4) return `$${(x / 1e3).toFixed(1)}K`;
  if (a >= 1) return `$${x.toLocaleString('en-US', { maximumFractionDigits: 2 })}`;
  if (a === 0) return '$0';
  return `$${x.toPrecision(3)}`;
}
const pct = (x) => (x === null || x === undefined ? '–' : `${x >= 0 ? '+' : ''}${x.toFixed(2)}%`);
const cls = (x) => (x === null || x === undefined ? '' : x >= 0 ? 'up' : 'down');
const amt = (x) => (x >= 1e6 ? `${(x / 1e6).toFixed(2)}M` : x >= 1e3 ? `${(x / 1e3).toFixed(1)}K` : x.toLocaleString('en-US', { maximumFractionDigits: 4 }));


const ICONS = {
  high: '<svg viewBox="0 0 24 24"><path d="M12 3.5 2.8 19.5h18.4z" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linejoin="round"/><path d="M12 10v4.5" stroke="currentColor" stroke-width="2" stroke-linecap="round"/><circle cx="12" cy="17" r="1.1" fill="currentColor"/></svg>',
  medium: '<svg viewBox="0 0 24 24"><path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12z" fill="none" stroke="currentColor" stroke-width="1.8"/><circle cx="12" cy="12" r="3" fill="currentColor"/></svg>',
  info: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="9" fill="none" stroke="currentColor" stroke-width="1.8"/><path d="M12 11v5.5" stroke="currentColor" stroke-width="2" stroke-linecap="round"/><circle cx="12" cy="7.8" r="1.1" fill="currentColor"/></svg>',
  ok: '<svg viewBox="0 0 24 24" width="20" height="20"><path d="M5 12.5l4.5 4.5L19 7.5" fill="none" stroke="#7ee26b" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/></svg>',
};

async function status() {
  const s = await fetch('/api/status').then((r) => r.json());
  const mode = { pro: 'Pro API', demo: 'Demo API', keyless: 'Keyless dev mode' }[s.cgMode] || s.cgMode;
  $('#pills').innerHTML = [
    '<span class="pill ' + (s.cgMode === 'keyless' ? 'warn' : 'ok') + '"><i class="dot"></i>CoinGecko <b>' + esc(mode) + '</b></span>',
    '<span class="pill sol"><i class="dot"></i>Solana <b>mainnet RPC</b></span>',
    '<span class="pill ai"><i class="dot"></i>Summary <b>' + (s.summarizer.startsWith('LLM') ? 'LLM' : 'Rule-based') + '</b></span>',
  ].join('');
  if (s.watchlist?.length) $('#watch').value = s.watchlist.join(', ');
  if (s.limits) $('#limits').textContent = s.limits.perIpScans + ' scans / ' + s.limits.perIpWindowMin + ' min per visitor';
  return s;
}

let sparkId = 0;
function spark(values, up, w = 280, h = 52, klass = 'spark', fill = true) {
  if (!values || values.length < 2) return '';
  const min = Math.min(...values), max = Math.max(...values);
  const pts = values.map((v, i) => ((i / (values.length - 1)) * w).toFixed(1) + ',' + (h - 4 - ((v - min) / (max - min || 1)) * (h - 8)).toFixed(1)).join(' ');
  const c = up ? '#7ee26b' : '#ff5d6c';
  const id = 'sg' + (sparkId++);
  return '<svg class="' + klass + '" viewBox="0 0 ' + w + ' ' + h + '" preserveAspectRatio="none"><defs><linearGradient id="' + id + '" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="' + c + '" stop-opacity=".3"/><stop offset="1" stop-color="' + c + '" stop-opacity="0"/></linearGradient></defs>' + (fill ? '<polygon points="0,' + h + ' ' + pts + ' ' + w + ',' + h + '" fill="url(#' + id + ')"/>' : '') + '<polyline points="' + pts + '" fill="none" stroke="' + c + '" stroke-width="1.8" vector-effect="non-scaling-stroke" stroke-linejoin="round"/></svg>';
}
const badgePct = (x) => (x === null || x === undefined ? '<span class="chg flat">–</span>' : '<span class="chg ' + (x >= 0 ? 'up' : 'down') + '">' + (x >= 0 ? '▲ ' : '▼ ') + Math.abs(x).toFixed(2) + '%</span>');
const icon = (t, size = '') => {
  const letter = esc((t.symbol || '?').slice(0, 1));
  return t.image ? '<img class="ticon ' + size + '" src="' + esc(t.image) + '" alt="" loading="lazy" referrerpolicy="no-referrer" onerror="this.outerHTML=\'<div class=&quot;ticon ph&quot;>' + letter + '</div>\'" />' : '<div class="ticon ph">' + letter + '</div>';
};
const row = (k, v, src, klass = '') => '<span class="k">' + k + '</span><span class="v ' + klass + '">' + v + '</span>' + chip(src);
const chgbox = (k, o) => '<div class="chgbox"><span class="k">' + k + '</span><span class="v ' + cls(o?.v) + '">' + pct(o?.v) + '</span>' + chip(o?.src) + '</div>';

function card(t, alertsFor) {
  const d = t.d || {};
  const yn = (x) => (x == null ? '–' : x === 'yes' ? '<span class="down">enabled</span>' : x === 'no' ? '<span class="up">revoked</span>' : esc(x));
  const dist = d.holdersDist?.v;
  const bar = dist ? '<div class="holderbar" title="Top 10 / 11-20 / 21-40 / rest"><i style="width:' + dist.top_10 + '%;background:#ff5d6c"></i><i style="width:' + (dist['11_20'] || 0) + '%;background:#ffb547"></i><i style="width:' + (dist['21_40'] || 0) + '%;background:#5ab0ff"></i><i style="flex:1;background:#2b3a4c"></i></div>' : '';
  const w = d.whales?.v;
  const hasFlag = alertsFor.some((a) => a.severity === 'high');
  return '<div class="card glass ' + (hasFlag ? 'flag' : '') + '" id="tok-' + esc(t.mint) + '">' +
    '<div class="card-head">' + icon(t) +
      '<div class="nm"><div class="sym">' + esc(t.symbol) + (t.inWallet ? '<span class="badge w">wallet</span>' : '') + (t.inWatchlist ? '<span class="badge wl">watchlist</span>' : '') + (d.rank?.v ? '<span class="badge">#' + d.rank.v + '</span>' : '') + '</div><div class="full">' + esc(t.name) + ' · ' + short(t.mint) + '</div></div>' +
    '</div>' +
    '<div class="price"><span class="p">' + usd(d.price?.v) + '</span>' + chip(d.price?.src) + '</div>' +
    '<div class="chgrow">' + chgbox('1h', d.chg1h) + chgbox('24h', d.chg24h) + (d.chg7d ? chgbox('7d', d.chg7d) : '') + '</div>' +
    spark(d.spark?.v, (d.chg24h?.v ?? 0) >= 0) +
    '<div class="kv">' +
      row('Liquidity', usd(d.reserve?.v), d.reserve?.src) +
      row('24h volume', usd(d.vol24?.v), d.vol24?.src) +
      row(d.mcap?.v ? 'Market cap' : 'FDV', usd(d.mcap?.v ?? d.fdv?.v), (d.mcap || d.fdv)?.src) +
      (d.vol1h ? row('Last hour vol', usd(d.vol1h.v) + (d.volAvg1h?.v ? ' <span class="muted">(' + (d.vol1h.v / d.volAvg1h.v).toFixed(1) + 'x avg)</span>' : ''), d.vol1h.src) : '') +
      (d.txns24 ? row('24h buys / sells', d.txns24.v.buys.toLocaleString() + ' / ' + d.txns24.v.sells.toLocaleString(), d.txns24.src) : '') +
      (d.poolsCount ? row('Pools (top 20)', d.poolsCount.v + (d.newPools?.v?.length ? ' · <span class="up">' + d.newPools.v.length + ' new</span>' : ''), d.poolsCount.src) : '') +
      (w ? row('Whale trades 1h', w.count ? w.count + ' · <span class="' + (w.buyUsd >= w.sellUsd ? 'up' : 'down') + '">net ' + (w.buyUsd >= w.sellUsd ? 'buy' : 'sell') + ' ' + usd(Math.abs(w.buyUsd - w.sellUsd)) + '</span>' : 'none &gt; ' + usd(w.minUsd), d.whales.src) : '') +
      (d.gtScore ? row('GT Score', d.gtScore.v.toFixed(0) + '/100', d.gtScore.src, d.gtScore.v < 30 ? 'down' : '') : '') +
      (d.mintAuthority ? row('Mint / freeze auth', yn(d.mintAuthority.v) + ' / ' + yn(d.freezeAuthority?.v), d.mintAuthority.src) : '') +
      (d.holdersCount ? row('Holders', Math.round(d.holdersCount.v).toLocaleString('en-US'), d.holdersCount.src) : '') +
      (dist ? row('Top 10 holders', (d.top10Exact?.v ?? dist.top_10).toFixed(1) + '%', (d.top10Exact || d.holdersDist).src, dist.top_10 >= 50 ? 'down' : '') : '') +
    '</div>' + bar +
    (t.inWallet ? '<div class="pos"><span class="muted">Your position ' + chip('Solana RPC getTokenAccountsByOwner / getBalance') + '</span><span><b>' + amt(t.amount) + ' ' + esc(t.symbol) + '</b> · ' + (t.illiquid ? '<span class="down">' + usd(t.rawValueUsd) + ' on paper, illiquid</span>' : usd(t.valueUsd)) + '</span></div>' : '') +
    (!t.deep ? '<div class="muted basic">Basic data only (raise DEEP_TOKENS or use the Analyst key for full analysis)</div>' : '') +
  '</div>';
}

function holdings(r) {
  const first = (k) => r.tokens.find((t) => t.d?.[k]?.src)?.d[k].src;
  $('#holdhead').innerHTML = '<tr><th>Token</th><th>' + chip(first('price')) + 'Price</th><th class="c-1h">' + chip(first('chg1h')) + '1h</th><th>' + chip(first('chg24h')) + '24h</th><th class="c-7d">' + chip(first('chg7d')) + '7d</th><th class="c-spark">24h chart</th><th class="c-liq">' + chip(first('reserve')) + 'Liquidity</th><th>' + chip('Solana RPC getTokenAccountsByOwner / getBalance') + 'Position</th></tr>';
  const sorted = [...r.tokens].sort((a, b) => (b.inWallet - a.inWallet) || ((b.valueUsd || 0) - (a.valueUsd || 0)));
  $('#holdbody').innerHTML = sorted.map((t) => {
    const d = t.d || {};
    return '<tr data-mint="' + esc(t.mint) + '" title="Show token details">' +
      '<td><div class="tok">' + icon(t) + '<div><div class="s">' + esc(t.symbol) + '<span class="badges">' + (t.inWallet ? '<span class="badge w">wallet</span>' : '<span class="badge wl">watch</span>') + '</span></div><div class="n">' + esc(t.name) + '</div></div></div></td>' +
      '<td class="price-c">' + usd(d.price?.v) + '</td>' +
      '<td class="c-1h">' + badgePct(d.chg1h?.v) + '</td>' +
      '<td>' + badgePct(d.chg24h?.v) + '</td>' +
      '<td class="c-7d">' + badgePct(d.chg7d?.v) + '</td>' +
      '<td class="c-spark">' + spark(d.spark?.v, (d.chg24h?.v ?? 0) >= 0, 96, 30, 'minispark', false) + '</td>' +
      '<td class="c-liq">' + usd(d.reserve?.v) + '</td>' +
      '<td class="posv">' + (t.inWallet ? (t.illiquid ? '<b class="down">' + usd(t.rawValueUsd) + '</b><small>illiquid</small>' : '<b>' + usd(t.valueUsd) + '</b><small>' + amt(t.amount) + ' ' + esc(t.symbol) + '</small>') : '<span class="muted">–</span>') + '</td>' +
    '</tr>';
  }).join('');
  $('#holdcount').textContent = r.tokens.filter((t) => t.inWallet).length + ' in wallet · ' + r.tokens.filter((t) => !t.inWallet).length + ' watchlist';
}

function render(r) {
  $('#out').classList.remove('hidden');
  $('#headline').textContent = r.summary.headline;
  $('#engine').textContent = r.summary.label;
  const when = r.at ? new Date(r.at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : '';
  $('#meta').innerHTML = (r.wallet ? '<span>Wallet <code>' + short(r.wallet.owner) + '</code></span>' : '<span>Watchlist-only scan</span>') + (when ? '<span>Scanned at ' + esc(when) + '</span>' : '') + '<span>Data by CoinGecko API</span>';
  $('#sumtext').innerHTML = r.summary.bullets.map((b) => '<li>' + esc(b) + '</li>').join('');
  const sev = (s) => r.alerts.filter((a) => a.severity === s).length;
  const calls = Object.values(r.usage).reduce((s, u) => s + u.calls + u.cached, 0);
  $('#stats').innerHTML = [
    ['Wallet value', r.wallet ? usd(r.portfolio.totalUsd) : '–'],
    ['Tokens watched', r.tokens.length],
    ['High alerts', '<span class="' + (sev('high') ? 'down' : '') + '">' + sev('high') + '</span>'],
    ['To watch', '<span style="color:var(--amber)">' + sev('medium') + '</span> <small>+' + sev('info') + ' info</small>'],
    ['CoinGecko calls', calls + ''],
    ['Scan time', (r.ms / 1000).toFixed(1) + '<small>s</small>'],
  ].map(([k, v]) => '<div class="stat"><div class="k">' + k + '</div><div class="v">' + v + '</div></div>').join('');
  $('#feedcount').textContent = r.alerts.length + ' this scan · ' + r.newAlerts + ' new';
  const order = { high: 0, medium: 1, info: 2 };
  const alerts = [...r.alerts].sort((a, b) => (order[a.severity] ?? 3) - (order[b.severity] ?? 3));
  $('#alerts').innerHTML = alerts.length ? alerts.map((a, i) => '<div class="alert ' + esc(a.severity) + '" style="animation-delay:' + (i * 60) + 'ms"><div class="a-ic">' + (ICONS[a.severity] || ICONS.info) + '</div><div><div class="t"><span>' + esc(a.title) + '</span><span class="sev ' + esc(a.severity) + '">' + esc(a.severity) + '</span></div><div class="d">' + esc(a.detail) + '</div><div class="srcs">' + a.sources.map(chip).join('') + '</div></div></div>').join('') : '<div class="no-alerts">' + ICONS.ok + 'No alerts on this scan.</div>';
  holdings(r);
  $('#cards').innerHTML = r.tokens.map((t) => card(t, r.alerts.filter((a) => a.mint === t.mint))).join('');
  $('#usage').innerHTML = Object.entries(r.usage).map(([e, u]) => { const t = TAGS[e] || { tag: e, powers: '' }; return '<tr><td>' + chip(e) + '</td><td><a href="' + (DOCS[t.tag] || 'https://docs.coingecko.com') + '" target="_blank" rel="noopener"><code>GET ' + esc(e) + '</code></a></td><td>' + u.calls + (u.cached ? ' <span class="muted">(+' + u.cached + ' cached)</span>' : '') + '</td><td class="muted">' + esc(t.powers) + '</td></tr>'; }).join('');
  $('#mode').textContent = window.__mode === 'keyless' ? 'keyless dev mode (same onchain dataset via GeckoTerminal)' : 'CoinGecko API';
  const w = r.wallet;
  $('#solana').innerHTML = w ? '<div class="solgrid">' +
    '<div><span class="muted">Wallet</span><code>' + short(w.owner) + '</code></div>' +
    '<div><span class="muted">RPC</span><code>' + esc(w.rpcHost) + '</code></div>' +
    '<div><span class="muted">Slot read at</span><code>' + w.slot.toLocaleString('en-US') + '</code></div>' +
    '<div><span class="muted">Token accounts found</span><code>' + w.tokenAccounts + '</code></div>' +
    '<div><span class="muted">SOL balance</span><code>' + w.solBalance.toFixed(4) + ' SOL</code></div>' +
    '<div><span class="muted">Priced / skipped</span><code>' + r.portfolio.positions + ' tracked · ' + r.portfolio.unpriced + ' no DEX price · ' + r.portfolio.dust + ' dust</code></div>' +
    '<div><span class="muted">Methods</span><code>' + w.methods.map(esc).join(', ') + '</code></div></div>' : '<div class="muted">No wallet entered. Watchlist-only scan.</div>';
}

// Pipeline stage from the server's progress message (or elapsed time when the scan runs inside one request).
function stageOf(msg = '') {
  if (/Writing the agent summary/i.test(msg)) return 3;
  if (/alert rules/i.test(msg)) return 2;
  if (/Pricing|Analysing|market data|CoinGecko/i.test(msg)) return 1;
  if (/Solana|wallet/i.test(msg)) return 0;
  return -1;
}
const TIMED = [[0, 'Reading wallet token accounts from Solana RPC…', 0, 6], [1800, 'Pricing tokens with CoinGecko onchain data…', 1, 20], [3800, 'Analysing tokens: security, pools, OHLCV, trades…', 1, 45], [7000, 'Adding CoinGecko market data (rank, 7d, ATH)…', 1, 78], [9500, 'Running alert rules…', 2, 88], [11000, 'Writing the agent summary…', 3, 94]];
function setStage(i) {
  document.querySelectorAll('#pipeline .node').forEach((n) => {
    const s = Number(n.dataset.stage);
    n.classList.toggle('done', s < i);
    n.classList.toggle('active', s === i);
  });
}
function setProgress(pctV, msg, kind = '') {
  $('#bar').style.width = pctV + '%';
  $('#pmsg').textContent = msg;
  $('#progress').className = 'progress ' + kind;
}

let timer = null;
async function scan() {
  const wallet = $('#wallet').value.trim();
  const watchlist = $('#watch').value.split(/[\s,]+/).filter(Boolean);
  const pipe = $('#pipeline');
  const t0 = Date.now();
  let real = false, stage = 0, best = 3;
  $('#scan').disabled = true;
  $('.btn-label').textContent = 'Agent scanning…';
  pipe.classList.add('running');
  setStage(0);
  setProgress(3, 'Starting the agent…');
  if (innerWidth > 760) pipe.scrollIntoView({ behavior: 'smooth', block: 'center' });
  const tick = setInterval(() => {
    const el = Date.now() - t0;
    $('#elapsed').textContent = (el / 1000).toFixed(1) + 's';
    if (real) return;
    const step = [...TIMED].reverse().find((s) => el >= s[0]);
    if (step && step[3] > best) { best = step[3]; stage = step[2]; setStage(stage); setProgress(best, step[1]); }
  }, 200);
  try {
    const r = await fetch('/api/scan', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ wallet, watchlist }) });
    let j;
    try { j = await r.json(); } catch { j = {}; }
    if (r.status === 429) throw new Error(j.error || 'Rate limit reached. Please wait a few minutes and try again.');
    if (!r.ok) throw new Error(j.error || 'Scan failed (HTTP ' + r.status + ')');
    let result;
    if (j.status === 'done' && j.result) {
      // Serverless (Vercel) runs the scan inside the POST and returns the finished result.
      result = j.result;
    } else for (;;) {
      await new Promise((res) => setTimeout(res, 800));
      const s = await fetch('/api/scan/' + j.id).then((x) => x.json());
      real = true;
      const st = stageOf(s.progress?.msg);
      if (st >= 0) setStage(st);
      setProgress(Math.max(3, s.progress?.pct || 0), s.progress?.msg || 'Working…');
      if (s.status === 'done') { result = s.result; break; }
      if (s.status === 'error') throw new Error(s.error);
    }
    real = true;
    setStage(4);
    setProgress(100, 'Done · ' + result.alerts.length + ' alert' + (result.alerts.length === 1 ? '' : 's') + ' in ' + (result.ms / 1000).toFixed(1) + 's', 'ok');
    render(result); window.__last = result; prepareSnapshot(result);
    setTimeout(() => { pipe.classList.remove('running'); setStage(-1); $('#progress').classList.add('hidden'); }, 1400);
    setTimeout(() => $('#out').scrollIntoView({ behavior: 'smooth', block: 'start' }), 350);
  } catch (e) {
    real = true;
    pipe.classList.remove('running'); setStage(-1);
    setProgress(100, 'Error: ' + e.message, 'err');
  } finally {
    clearInterval(tick);
    $('#scan').disabled = false;
    $('.btn-label').textContent = 'Run agent scan';
  }
}

$('#scan').addEventListener('click', scan);
$('#wallet').addEventListener('keydown', (e) => { if (e.key === 'Enter') scan(); });
$('#auto').addEventListener('change', (e) => { clearInterval(timer); if (e.target.checked) timer = setInterval(scan, 5 * 60_000); });
$('#holdbody').addEventListener('click', (e) => {
  const tr = e.target.closest('tr[data-mint]'); if (!tr) return;
  const c = document.getElementById('tok-' + tr.dataset.mint); if (!c) return;
  c.scrollIntoView({ behavior: 'smooth', block: 'center' });
  c.classList.add('hl'); setTimeout(() => c.classList.remove('hl'), 1600);
});
$('#phantom').addEventListener('click', async () => {
  const p = window.phantom?.solana || window.solana;
  if (!p?.isPhantom) { alert('Phantom not found in this browser. Paste your address instead.'); return; }
  const r = await p.connect(); // public key only, no signing
  $('#wallet').value = r.publicKey.toString();
});
const params = new URLSearchParams(location.search);
initSnapshot();
status().then((s) => { window.__mode = s.cgMode; $('#wallet').value = params.get('wallet') ?? s.demoWallet ?? ''; if (params.get('watch')) $('#watch').value = params.get('watch'); if (params.get('autorun')) scan(); })
  .catch(() => { $('#pills').innerHTML = '<span class="pill warn"><i class="dot"></i>Status <b>unavailable</b></span>'; });
