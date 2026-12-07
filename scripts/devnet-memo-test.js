// Headless devnet test for the "Sign alert snapshot" memo transaction.
// Generates a throwaway ed25519 keypair IN MEMORY (never written to disk), airdrops devnet SOL,
// builds the memo tx with public/solana-tx.js, signs, sends to devnet, and checks the memo on-chain.
import crypto from 'node:crypto';
import { buildMemoMessage, serializeSigned, b58encode, devnet, toBase64, explorerTx, alertSnapshotMemo, MEMO_PROGRAM_ID } from '../public/solana-tx.js';

const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519');
const pub = publicKey.export({ type: 'spki', format: 'der' }).subarray(-32);
const addr = b58encode(pub);
console.log('throwaway devnet address:', addr);

let bal = await devnet.balance(addr);
if (bal < 10_000) {
  try {
    const sig = await devnet.airdrop(addr, 100_000_000);
    console.log('airdrop requested:', sig);
    for (let i = 0; i < 30 && bal < 10_000; i++) { await new Promise((r) => setTimeout(r, 2000)); bal = await devnet.balance(addr); }
  } catch (e) { console.log('airdrop failed:', e.message); }
}
console.log('devnet balance:', bal / 1e9, 'SOL');
if (bal < 10_000) { console.log('NO DEVNET FUNDS: cannot send. Message construction still verified below.'); }

// Fake scan shaped like a real result, to test the canonical hash.
const scan = { wallet: { owner: 'HuE8EMigM33DSWTF8FYAWmLbVR86KKMXVfoKQDisseZj' }, alerts: [
  { type: 'price_move_1h', mint: 'AAA', severity: 'high', title: 'SANTAHAT moved -27.5% in 1h' },
  { type: 'holder_concentration', mint: 'BBB', severity: 'medium', title: 'JUP top 10 holders own 64.7%' },
] };
const { memo } = await alertSnapshotMemo(scan);
const again = await alertSnapshotMemo({ ...scan, alerts: [...scan.alerts].reverse() });
console.log('memo:', memo, '| order-independent:', memo === again.memo);

const { blockhash } = await devnet.latestBlockhash();
const message = buildMemoMessage({ payer: addr, memo, blockhash });
const signature = crypto.sign(null, message, privateKey);
const raw = serializeSigned(message, signature);
console.log('serialized tx bytes:', raw.length);

if (process.argv.includes('--simulate') || bal >= 10_000) {
  const sim = await fetch('https://api.devnet.solana.com', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'simulateTransaction', params: [toBase64(raw), { encoding: 'base64', sigVerify: true }] }) }).then((r) => r.json());
  console.log('simulate:', JSON.stringify(sim.result?.value?.err ?? sim.error ?? null), (sim.result?.value?.logs || []).join(' | '));
}

if (bal >= 10_000) {
  const sig = await devnet.sendRaw(toBase64(raw));
  console.log('sent:', sig);
  for (let i = 0; i < 30; i++) {
    const st = await devnet.signatureStatus(sig);
    if (st && (st.confirmationStatus === 'confirmed' || st.confirmationStatus === 'finalized')) { console.log('status:', st.confirmationStatus, 'err:', st.err); break; }
    await new Promise((r) => setTimeout(r, 1500));
  }
  const tx = await devnet.getTransaction(sig);
  const logs = tx?.meta?.logMessages || [];
  console.log('memo program in tx:', JSON.stringify(tx?.transaction?.message?.accountKeys || []).includes(MEMO_PROGRAM_ID));
  console.log('logs:', logs.filter((l) => /Memo|success/i.test(l)).join(' | '));
  console.log(explorerTx(sig));
}
