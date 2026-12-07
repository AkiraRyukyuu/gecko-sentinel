// Summary writer. Default: deterministic, rule-based template (no LLM).
// Pluggable hook: if OPENAI_API_KEY is set, an LLM rewrites the same facts in plain
// language; any LLM failure falls back to the template. The output is always labeled.
import { config } from './config.js';
import { fmt } from './rules.js';

const { usd, pct } = fmt;

export function templateSummary({ portfolio, tokens, alerts }) {
  const held = tokens.filter((t) => t.inWallet);
  const watch = tokens.filter((t) => !t.inWallet);
  const high = alerts.filter((a) => a.severity === 'high');
  const med = alerts.filter((a) => a.severity === 'medium');
  const lines = [];

  if (portfolio.wallet) {
    const movers = held.filter((t) => t.d.chg24h).sort((a, b) => Math.abs(b.d.chg24h.v) - Math.abs(a.d.chg24h.v));
    let weighted = null;
    const w = held.filter((t) => t.d.chg24h && t.valueUsd);
    if (w.length) weighted = w.reduce((s, t) => s + t.d.chg24h.v * t.valueUsd, 0) / w.reduce((s, t) => s + t.valueUsd, 0);
    if (held.length) lines.push(`Your wallet holds ${usd(portfolio.totalUsd)} across ${held.length} tracked token${held.length === 1 ? '' : 's'}${weighted !== null ? `, ${weighted >= 0 ? 'up' : 'down'} ${pct(weighted).replace(/^[+-]/, '')} over 24h (value-weighted)` : ''}.`);
    if (movers.length) lines.push(`Biggest 24h mover: ${movers[0].symbol} at ${pct(movers[0].d.chg24h.v)}${movers[1] ? `, then ${movers[1].symbol} at ${pct(movers[1].d.chg24h.v)}` : ''}.`);
    const skipped = portfolio.unpriced + portfolio.dust + portfolio.hiddenSmall;
    if (!held.length) lines.push(skipped ? `Your wallet has about ${usd(portfolio.walletSolUsd ?? 0)} in SOL and no other tokens above the $${config.minPositionUsd} threshold, so the cards below come from your watchlist.` : 'Your wallet holds no SOL or SPL tokens right now, so the cards below come from your watchlist.');
    if (skipped && held.length) lines.push(`${skipped} other token account${skipped === 1 ? '' : 's'} skipped (no DEX price on CoinGecko, dust under $${config.minPositionUsd}, or below the top ${config.maxWalletTokens}).`);
  }
  if (watch.length) {
    lines.push(`Watchlist: ${watch.map((t) => `${t.symbol} ${usd(t.d.price?.v)}${t.d.chg24h ? ` (${pct(t.d.chg24h.v)} 24h)` : ''}`).join(', ')}.`);
  }
  if (high.length) lines.push(`Needs attention now: ${high.slice(0, 3).map((a) => a.title).join('; ')}.`);
  else if (med.length) lines.push(`Worth a look: ${med.slice(0, 3).map((a) => a.title).join('; ')}.`);
  else lines.push('No high-priority alerts on this scan.');
  return {
    headline: high.length ? `${high.length} high-priority alert${high.length > 1 ? 's' : ''}, ${med.length} to watch` : med.length ? `${med.length} alert${med.length > 1 ? 's' : ''} to watch, nothing urgent` : 'Quiet scan, nothing urgent',
    text: lines.join(' '),
    bullets: lines,
    engine: 'template',
    label: 'Rule-based summary (template, no LLM)',
  };
}

async function llmSummary(facts, fallback) {
  const compact = {
    portfolio: facts.portfolio,
    tokens: facts.tokens.map((t) => ({ symbol: t.symbol, inWallet: t.inWallet, valueUsd: Math.round(t.valueUsd), price: t.d.price?.v, chg1h: t.d.chg1h?.v, chg24h: t.d.chg24h?.v, liquidityUsd: t.d.reserve?.v, vol24: t.d.vol24?.v })),
    alerts: facts.alerts.map((a) => ({ severity: a.severity, title: a.title, detail: a.detail })),
  };
  const res = await fetch(`${config.llm.base}/chat/completions`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${config.llm.key}` },
    body: JSON.stringify({
      model: config.llm.model,
      temperature: 0.2,
      messages: [
        { role: 'system', content: 'You are a Solana portfolio watch agent. Write a 3-5 sentence plain-language summary of the scan for the wallet owner using ONLY the facts given. No financial advice, no price predictions, no buy/sell recommendations.' },
        { role: 'user', content: JSON.stringify(compact) },
      ],
    }),
    signal: AbortSignal.timeout(30_000),
  });
  if (!res.ok) throw new Error(`LLM HTTP ${res.status}`);
  const j = await res.json();
  const text = j.choices?.[0]?.message?.content?.trim();
  if (!text) throw new Error('empty LLM response');
  return { ...fallback, text, bullets: [text], engine: 'llm', label: `LLM summary (${config.llm.model}), facts from CoinGecko + Solana RPC` };
}

export async function summarize(facts) {
  const base = templateSummary(facts);
  if (!config.llm.key) return base;
  try { return await llmSummary(facts, base); } catch (e) { return { ...base, label: `${base.label}; LLM failed: ${e.message}` }; }
}
