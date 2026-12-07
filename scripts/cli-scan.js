// Usage: node scripts/cli-scan.js [walletAddress] [JUP,BONK,WIF]  (defaults to DEMO_WALLET)
import { runScan } from '../src/agent.js';

const { publicStatus } = await import('../src/config.js');
const [arg, watch] = process.argv.slice(2);
const wallet = arg || publicStatus().demoWallet;
console.log('Mode:', publicStatus());
const r = await runScan({ wallet, watchlist: watch ? watch.split(',') : undefined }, (p) => console.log(`[${p.pct}%] ${p.msg}`));
console.log('\nSUMMARY:', r.summary.label, '\n ', r.summary.headline, '\n ', r.summary.text);
console.log('\nTOKENS');
for (const t of r.tokens) console.log(` ${t.symbol.padEnd(8)} wallet=${t.inWallet} value=$${t.valueUsd.toFixed(2)} price=${t.d.price?.v} 1h=${t.d.chg1h?.v?.toFixed?.(2)} 24h=${t.d.chg24h?.v?.toFixed?.(2)} liq=${t.d.reserve?.v?.toFixed?.(0)} gt=${t.d.gtScore?.v?.toFixed?.(0)} top10=${t.d.holdersDist?.v?.top_10}`);
console.log('\nALERTS');
for (const a of r.alerts) console.log(` [${a.severity}] ${a.title} <- ${a.sources.join(' | ')}`);
console.log('\nUSAGE', r.usage, '\nERRORS', r.errors, `\n${r.ms} ms`);
