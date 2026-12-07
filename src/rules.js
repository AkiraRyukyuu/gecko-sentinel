// Deterministic alert rules. Each alert carries the CoinGecko endpoint(s) behind it.
const pct = (x) => `${x >= 0 ? '+' : ''}${x.toFixed(1)}%`;
const usd = (x) => {
  if (x === null || x === undefined) return 'n/a';
  const a = Math.abs(x);
  if (a >= 1e9) return `$${(x / 1e9).toFixed(2)}B`;
  if (a >= 1e6) return `$${(x / 1e6).toFixed(2)}M`;
  if (a >= 1e3) return `$${(x / 1e3).toFixed(1)}K`;
  if (a > 0 && a < 0.01) return `$${x.toPrecision(3)}`;
  return `$${x.toFixed(2)}`;
};
export const fmt = { pct, usd };

// Mint/freeze authority on USDC/USDT and concentrated SOL stake accounts are by design.
export const CORE_ASSETS = new Set([
  'So11111111111111111111111111111111111111112',
  'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v',
  'Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB',
]);

export const THRESHOLDS = {
  move1h: 5, move24h: 10, volSpikeX: 3, volSpikeMinUsd: 10_000,
  liqDrop: -20, thinLiquidityUsd: 50_000, liqShareWarn: 0.02,
  top10Warn: 50, devHoldWarn: 10, gtScoreWarn: 30, sellSkew: 1.5, concentration: 0.6,
};

export function evaluateRules(tokens, snaps, portfolio, config) {
  const T = THRESHOLDS;
  const out = [];
  const hourBucket = Math.floor(Date.now() / 3600_000);
  const add = (tok, type, severity, title, detail, sources) =>
    out.push({ key: `${type}:${tok?.mint || 'portfolio'}:${hourBucket}`, type, severity, mint: tok?.mint || null, symbol: tok?.symbol || null, title, detail, sources: [...new Set(sources.filter(Boolean))] });

  for (const t of tokens) {
    const d = t.d || {};
    const core = CORE_ASSETS.has(t.mint); // SOL / major stables: skip token-risk rules that are by design
    const who = t.inWallet ? 'in your wallet' : 'on your watchlist';
    const S = t.symbol;

    if (d.chg1h && Math.abs(d.chg1h.v) >= T.move1h)
      add(t, 'price_move_1h', Math.abs(d.chg1h.v) >= 2 * T.move1h ? 'high' : 'medium', `${S} moved ${pct(d.chg1h.v)} in 1h`, `${S} (${who}) is now ${usd(d.price?.v)}. Hourly candles show a ${pct(d.chg1h.v)} move vs. the previous hour.`, [d.chg1h.src, d.price?.src]);
    if (d.chg24h && Math.abs(d.chg24h.v) >= T.move24h)
      add(t, 'price_move_24h', Math.abs(d.chg24h.v) >= 2 * T.move24h ? 'high' : 'medium', `${S} ${d.chg24h.v > 0 ? 'up' : 'down'} ${pct(d.chg24h.v)} in 24h`, `${S} (${who}) changed ${pct(d.chg24h.v)} over 24h on its most liquid pool.`, [d.chg24h.src]);

    if (d.vol1h && d.volAvg1h?.v && d.vol1h.v >= T.volSpikeX * d.volAvg1h.v && d.vol1h.v >= T.volSpikeMinUsd)
      add(t, 'volume_spike', 'medium', `${S} volume spike ${(d.vol1h.v / d.volAvg1h.v).toFixed(1)}x`, `Last full hour traded ${usd(d.vol1h.v)} on the top pool vs. a 24h hourly average of ${usd(d.volAvg1h.v)}.`, [d.vol1h.src]);

    const prev = snaps[t.mint];
    if (prev?.reserve && d.reserve?.v) {
      const ch = (d.reserve.v / prev.reserve - 1) * 100;
      if (ch <= T.liqDrop) add(t, 'liquidity_drop', 'high', `${S} liquidity down ${pct(ch)}`, `DEX liquidity fell from ${usd(prev.reserve)} to ${usd(d.reserve.v)} since the last scan (${new Date(prev.at).toISOString().slice(0, 16).replace('T', ' ')} UTC).`, [d.reserve.src]);
    }
    if (!t.illiquid && d.reserve?.v !== undefined && d.reserve?.v !== null && d.reserve.v < T.thinLiquidityUsd)
      add(t, 'thin_liquidity', t.inWallet ? 'high' : 'medium', `${S} has thin liquidity (${usd(d.reserve.v)})`, `Total DEX liquidity for ${S} is only ${usd(d.reserve.v)}. Large exits will move the price.`, [d.reserve.src]);
    if (t.illiquid)
      add(t, 'unreliable_price', 'high', `${S} price is not reliable`, `${S} shows a price of ${usd(d.price?.v)} but only ${usd(d.reserve?.v)} of DEX liquidity, so your ${usd(t.rawValueUsd)} on paper cannot really be sold. It is excluded from the wallet total.`, [d.reserve?.src, d.price?.src]);
    else if (t.liquidityShare && t.liquidityShare >= T.liqShareWarn)
      add(t, 'exit_risk', t.liquidityShare >= 0.1 ? 'high' : 'medium', `Your ${S} is ${(t.liquidityShare * 100).toFixed(1)}% of its liquidity`, `Your position (${usd(t.valueUsd)}) is large relative to ${S}'s total DEX liquidity (${usd(d.reserve?.v)}). Selling could cause heavy slippage.`, [d.reserve?.src, 'Solana RPC getTokenAccountsByOwner / getBalance']);

    if (!core && d.newPools?.v?.length)
      add(t, 'new_pool', 'info', `${d.newPools.v.length} new ${S} pool${d.newPools.v.length > 1 ? 's' : ''} in 72h`, d.newPools.v.slice(0, 3).map((p) => `${p.name} on ${p.dex} (${usd(p.reserve)} liquidity)`).join('; '), [d.newPools.src]);

    const flags = [];
    if (d.mintAuthority?.v === 'yes') flags.push('mint authority is still enabled');
    if (d.freezeAuthority?.v === 'yes') flags.push('freeze authority is still enabled');
    if (d.honeypot?.v === 'yes') flags.push('flagged as a possible honeypot');
    if (d.gtScore?.v != null && d.gtScore.v < T.gtScoreWarn) flags.push(`low GT Score (${d.gtScore.v.toFixed(0)}/100)`);
    if (d.devHolding?.v != null && d.devHolding.v >= T.devHoldWarn) flags.push(`developer wallet holds ${d.devHolding.v.toFixed(1)}%`);
    if (!core && flags.length)
      add(t, 'security', d.honeypot?.v === 'yes' || d.freezeAuthority?.v === 'yes' ? 'high' : 'medium', `${S} security flags: ${flags.length}`, `${S}: ${flags.join(', ')}.`, [d.gtScore?.src || d.mintAuthority?.src]);

    const top10 = d.top10Exact?.v ?? d.holdersDist?.v?.top_10;
    if (!core && top10 != null && top10 >= T.top10Warn)
      add(t, 'holder_concentration', top10 >= 75 ? 'high' : 'medium', `${S} top 10 holders own ${top10.toFixed(1)}%`, `Supply is concentrated: the 10 largest wallets hold ${top10.toFixed(1)}% of ${S}${d.holdersCount?.v ? ` across ${Math.round(d.holdersCount.v).toLocaleString('en-US')} holders` : ''}. Exchange and protocol wallets can be part of this.`, [d.top10Exact?.src || d.holdersDist?.src]);

    const tx = d.txns24?.v;
    if (tx && tx.sells > 50 && tx.sells >= T.sellSkew * Math.max(tx.buys, 1))
      add(t, 'sell_pressure', 'medium', `${S} sells outnumber buys ${(tx.sells / Math.max(tx.buys, 1)).toFixed(1)}x`, `Top pool, last 24h: ${tx.sells.toLocaleString('en-US')} sells vs ${tx.buys.toLocaleString('en-US')} buys.`, [d.txns24.src]);

    const w = d.whales?.v;
    if (w?.count) {
      const net = w.buyUsd - w.sellUsd;
      add(t, 'whale_trades', Math.abs(net) >= 100_000 ? 'medium' : 'info', `${w.count} large ${S} trade${w.count > 1 ? 's' : ''} in 1h (net ${net >= 0 ? 'buy' : 'sell'} ${usd(Math.abs(net))})`, `Trades over ${usd(w.minUsd)} on the top pool in the last hour: ${usd(w.buyUsd)} bought, ${usd(w.sellUsd)} sold. Largest: ${usd(w.largest.usd)} ${w.largest.side}.`, [d.whales.src]);
    }
  }

  const held = tokens.filter((t) => t.inWallet && t.valueUsd > 0).sort((a, b) => b.valueUsd - a.valueUsd);
  if (portfolio.totalUsd > 0 && held.length) {
    const top = held[0];
    const share = top.valueUsd / portfolio.totalUsd;
    if (share >= T.concentration && held.length > 1)
      add(null, 'portfolio_concentration', 'info', `${(share * 100).toFixed(0)}% of the wallet is ${top.symbol}`, `${top.symbol} is ${usd(top.valueUsd)} of ${usd(portfolio.totalUsd)} tracked value. One token drives most of this wallet's risk.`, ['Solana RPC getTokenAccountsByOwner / getBalance', top.d.price?.src]);
  }

  const rank = { high: 0, medium: 1, info: 2 };
  return out.sort((a, b) => rank[a.severity] - rank[b.severity]);
}
