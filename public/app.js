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

async function status() {
  const s = await fetch('/api/status').then((r) => r.json());
  const mode = { pro: 'Pro API (Analyst)', demo: 'Demo API', keyless: 'Keyless dev mode' }[s.cgMode] || s.cgMode;
  $('#pills').innerHTML = [
    `<span class="pill ${s.cgMode === 'keyless' ? 'warn' : 'ok'}">CoinGecko <b>${esc(mode)}</b></span>`,
    `<span class="pill ok">Solana <b>mainnet RPC</b></span>`,
    `<span class="pill">Summary <b>${s.summarizer.startsWith('LLM') ? 'LLM' : 'Rule-based'}</b></span>`,
  ].join('');
  if (s.watchlist?.length) $('#watch').value = s.watchlist.join(', ');
  return s;
}

function spark(values, up) {
  if (!values || values.length < 2) return '';
  const min = Math.min(...values), max = Math.max(...values), w = 280, h = 44;
  const pts = values.map((v, i) => `${(i / (values.length - 1)) * w},${h - 4 - ((v - min) / (max - min || 1)) * (h - 8)}`).join(' ');
  const c = up ? '#8bf27c' : '#ff5d6c';
  return `<svg class="spark" viewBox="0 0 ${w} ${h}" preserveAspectRatio="none"><defs><linearGradient id="sg${up}" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${c}" stop-opacity=".25"/><stop offset="1" stop-color="${c}" stop-opacity="0"/></linearGradient></defs><polygon points="0,${h} ${pts} ${w},${h}" fill="url(#sg${up})"/><polyline points="${pts}" fill="none" stroke="${c}" stroke-width="1.8"/></svg>`;
}

const row = (k, v, src, klass = '') => `<span class="k">${k}</span><span class="v ${klass}">${v}</span>${chip(src)}`;

function card(t, alertsFor) {
  const d = t.d || {};
  const yn = (x) => (x == null ? '–' : x === 'yes' ? '<span class="down">enabled</span>' : x === 'no' ? '<span class="up">revoked</span>' : esc(x));
  const dist = d.holdersDist?.v;
  const bar = dist ? `<div class="holderbar" title="Top 10 / 11-20 / 21-40 / rest"><i style="width:${dist.top_10}%;background:#ff5d6c"></i><i style="width:${dist['11_20'] || 0}%;background:#ffb547"></i><i style="width:${dist['21_40'] || 0}%;background:#5ab0ff"></i><i style="flex:1;background:#2b3a4c"></i></div>` : '';
  const w = d.whales?.v;
  const hasFlag = alertsFor.some((a) => a.severity === 'high');
  return `<div class="card ${hasFlag ? 'flag' : ''}">
    <div class="card-head">${t.image ? `<img src="${esc(t.image)}" alt="" />` : '<div class="ph"></div>'}
      <div class="nm"><div class="sym">${esc(t.symbol)}${t.inWallet ? '<span class="badge w">wallet</span>' : ''}${t.inWatchlist ? '<span class="badge wl">watchlist</span>' : ''}${d.rank?.v ? `<span class="badge">#${d.rank.v}</span>` : ''}</div><div class="full">${esc(t.name)} · ${short(t.mint)}</div></div>
    </div>
    <div class="price"><span class="p">${usd(d.price?.v)}</span>${chip(d.price?.src)}</div>
    <div class="kv" style="margin-bottom:4px">
      ${row('1h', pct(d.chg1h?.v), d.chg1h?.src, cls(d.chg1h?.v))}
      ${row('24h', pct(d.chg24h?.v), d.chg24h?.src, cls(d.chg24h?.v))}
      ${d.chg7d ? row('7d', pct(d.chg7d.v), d.chg7d.src, cls(d.chg7d.v)) : ''}
    </div>
    ${spark(d.spark?.v, (d.chg24h?.v ?? 0) >= 0)}
    <div class="kv">
      ${row('Liquidity', usd(d.reserve?.v), d.reserve?.src)}
      ${row('24h volume', usd(d.vol24?.v), d.vol24?.src)}
      ${row(d.mcap?.v ? 'Market cap' : 'FDV', usd(d.mcap?.v ?? d.fdv?.v), (d.mcap || d.fdv)?.src)}
      ${d.vol1h ? row('Last hour vol', `${usd(d.vol1h.v)}${d.volAvg1h?.v ? ` <span class="muted">(${(d.vol1h.v / d.volAvg1h.v).toFixed(1)}x avg)</span>` : ''}`, d.vol1h.src) : ''}
      ${d.txns24 ? row('24h buys / sells', `${d.txns24.v.buys.toLocaleString()} / ${d.txns24.v.sells.toLocaleString()}`, d.txns24.src) : ''}
      ${d.poolsCount ? row('Pools (top 20)', `${d.poolsCount.v}${d.newPools?.v?.length ? ` · <span class="up">${d.newPools.v.length} new</span>` : ''}`, d.poolsCount.src) : ''}
      ${w ? row('Whale trades 1h', w.count ? `${w.count} · <span class="${w.buyUsd >= w.sellUsd ? 'up' : 'down'}">net ${w.buyUsd >= w.sellUsd ? 'buy' : 'sell'} ${usd(Math.abs(w.buyUsd - w.sellUsd))}</span>` : `none &gt; ${usd(w.minUsd)}`, d.whales.src) : ''}
      ${d.gtScore ? row('GT Score', `${d.gtScore.v.toFixed(0)}/100`, d.gtScore.src, d.gtScore.v < 30 ? 'down' : '') : ''}
      ${d.mintAuthority ? row('Mint / freeze auth', `${yn(d.mintAuthority.v)} / ${yn(d.freezeAuthority?.v)}`, d.mintAuthority.src) : ''}
      ${d.holdersCount ? row('Holders', Math.round(d.holdersCount.v).toLocaleString('en-US'), d.holdersCount.src) : ''}
      ${dist ? row('Top 10 holders', `${(d.top10Exact?.v ?? dist.top_10).toFixed(1)}%`, (d.top10Exact || d.holdersDist).src, dist.top_10 >= 50 ? 'down' : '') : ''}
    </div>
    ${bar}
    ${t.inWallet ? `<div class="pos"><span class="muted">Your position ${chip('Solana RPC getTokenAccountsByOwner / getBalance')}</span><span><b>${amt(t.amount)} ${esc(t.symbol)}</b> · ${t.illiquid ? `<span class="down">${usd(t.rawValueUsd)} on paper, illiquid</span>` : usd(t.valueUsd)}</span></div>` : ''}
    ${!t.deep ? '<div class="muted" style="margin-top:6px">Basic data only (raise DEEP_TOKENS or use the Analyst key for full analysis)</div>' : ''}
  </div>`;
}

function render(r) {
  $('#empty').classList.add('hidden');
  $('#out').classList.remove('hidden');
  $('#headline').textContent = r.summary.headline;
  $('#engine').textContent = r.summary.label;
  $('#sumtext').innerHTML = r.summary.bullets.map((b) => `<li>${esc(b)}</li>`).join('');
  const sev = (s) => r.alerts.filter((a) => a.severity === s).length;
  const calls = Object.values(r.usage).reduce((s, u) => s + u.calls + u.cached, 0);
  $('#stats').innerHTML = [
    ['Wallet value', r.wallet ? usd(r.portfolio.totalUsd) : '–'],
    ['Tokens watched', r.tokens.length],
    ['High alerts', `<span class="down">${sev('high')}</span>`],
    ['To watch', `<span style="color:var(--amber)">${sev('medium')}</span> <span class="muted">+${sev('info')} info</span>`],
    ['CoinGecko calls', `${calls} <span class="muted">in ${(r.ms / 1000).toFixed(1)}s</span>`],
  ].map(([k, v]) => `<div class="stat"><div class="k">${k}</div><div class="v">${v}</div></div>`).join('');
  $('#feedcount').textContent = `${r.alerts.length} this scan · ${r.newAlerts} new`;
  $('#alerts').innerHTML = r.alerts.length ? r.alerts.map((a) => `<div class="alert ${a.severity}"><div class="t"><span>${esc(a.title)}</span><span class="sev ${a.severity}">${a.severity}</span></div><div class="d">${esc(a.detail)}</div><div class="srcs">${a.sources.map(chip).join('')}</div></div>`).join('') : '<div class="muted">No alerts on this scan.</div>';
  $('#cards').innerHTML = r.tokens.map((t) => card(t, r.alerts.filter((a) => a.mint === t.mint))).join('');
  $('#usage').innerHTML = Object.entries(r.usage).map(([e, u]) => { const t = TAGS[e] || { tag: e, powers: '' }; return `<tr><td>${chip(e)}</td><td><a href="${DOCS[t.tag] || 'https://docs.coingecko.com'}" target="_blank"><code>GET ${esc(e)}</code></a></td><td>${u.calls}${u.cached ? ` <span class="muted">(+${u.cached} cached)</span>` : ''}</td><td class="muted">${esc(t.powers)}</td></tr>`; }).join('');
  $('#mode').textContent = window.__mode === 'keyless' ? 'keyless dev mode (same onchain dataset via GeckoTerminal)' : 'CoinGecko API';
  const w = r.wallet;
  $('#solana').innerHTML = w ? `<div class="sol">
    <div><span class="muted">Wallet</span><code>${short(w.owner)}</code></div>
    <div><span class="muted">RPC</span><code>${esc(w.rpcHost)}</code></div>
    <div><span class="muted">Slot read at</span><code>${w.slot.toLocaleString('en-US')}</code></div>
    <div><span class="muted">Token accounts found</span><code>${w.tokenAccounts}</code></div>
    <div><span class="muted">SOL balance</span><code>${w.solBalance.toFixed(4)} SOL</code></div>
    <div><span class="muted">Priced / skipped</span><code>${r.portfolio.positions} tracked · ${r.portfolio.unpriced} no DEX price · ${r.portfolio.dust} dust</code></div>
    <div><span class="muted">Methods</span><code style="text-align:right">${w.methods.join(', ')}</code></div></div>` : '<div class="muted">No wallet entered. Watchlist-only scan.</div>';
}

let timer = null;
async function scan() {
  const wallet = $('#wallet').value.trim();
  const watchlist = $('#watch').value.split(/[\s,]+/).filter(Boolean);
  $('#scan').disabled = true;
  $('#progress').classList.remove('hidden');
  $('#bar').style.width = '5%';
  $('#pmsg').textContent = 'Scanning with CoinGecko data… usually 10–20 seconds';
  try {
    const r = await fetch('/api/scan', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ wallet, watchlist }) });
    const j = await r.json();
    if (!r.ok) throw new Error(j.error);
    if (j.status === 'done' && j.result) {
      // Serverless (Vercel) runs the scan inside the POST and returns the finished result.
      $('#bar').style.width = '100%';
      $('#pmsg').textContent = j.progress?.msg || 'Done';
      render(j.result); window.__last = j.result; prepareSnapshot(j.result);
    } else for (;;) {
      await new Promise((res) => setTimeout(res, 800));
      const s = await fetch(`/api/scan/${j.id}`).then((x) => x.json());
      $('#bar').style.width = `${s.progress.pct}%`;
      $('#pmsg').textContent = s.progress.msg;
      if (s.status === 'done') { render(s.result); window.__last = s.result; prepareSnapshot(s.result); break; }
      if (s.status === 'error') throw new Error(s.error);
    }
    setTimeout(() => $('#progress').classList.add('hidden'), 600);
  } catch (e) {
    $('#pmsg').textContent = `Error: ${e.message}`;
  } finally { $('#scan').disabled = false; }
}

$('#scan').addEventListener('click', scan);
$('#auto').addEventListener('change', (e) => { clearInterval(timer); if (e.target.checked) timer = setInterval(scan, 5 * 60_000); });
$('#phantom').addEventListener('click', async () => {
  const p = window.phantom?.solana || window.solana;
  if (!p?.isPhantom) { alert('Phantom not found in this browser. Paste your address instead.'); return; }
  const r = await p.connect(); // public key only, no signing
  $('#wallet').value = r.publicKey.toString();
});
const params = new URLSearchParams(location.search);
initSnapshot();
status().then((s) => { window.__mode = s.cgMode; $('#wallet').value = params.get('wallet') ?? s.demoWallet ?? ''; if (params.get('watch')) $('#watch').value = params.get('watch'); if (params.get('autorun')) scan(); });
