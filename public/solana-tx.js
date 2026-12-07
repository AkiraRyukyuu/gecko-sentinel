// Minimal Solana legacy-transaction builder for the devnet "Sign alert snapshot" memo.
// No dependencies: base58, shortvec, message serialization. Works in the browser and Node 20+.
// DEVNET ONLY by design: the RPC URL and explorer link are fixed to devnet.

export const DEVNET_RPC = 'https://api.devnet.solana.com';
export const MEMO_PROGRAM_ID = 'MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr';

const B58 = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';

export function b58encode(bytes) {
  let n = 0n;
  for (const b of bytes) n = (n << 8n) | BigInt(b);
  let out = '';
  while (n > 0n) { out = B58[Number(n % 58n)] + out; n /= 58n; }
  for (const b of bytes) { if (b === 0) out = '1' + out; else break; }
  return out;
}

export function b58decode(str) {
  let n = 0n;
  for (const c of str) {
    const i = B58.indexOf(c);
    if (i < 0) throw new Error('invalid base58');
    n = n * 58n + BigInt(i);
  }
  const bytes = [];
  while (n > 0n) { bytes.unshift(Number(n & 0xffn)); n >>= 8n; }
  for (const c of str) { if (c === '1') bytes.unshift(0); else break; }
  return Uint8Array.from(bytes);
}

export function shortvec(n) {
  const out = [];
  for (;;) {
    let b = n & 0x7f;
    n >>= 7;
    if (n === 0) { out.push(b); return out; }
    out.push(b | 0x80);
  }
}

function concat(parts) {
  const len = parts.reduce((s, p) => s + p.length, 0);
  const out = new Uint8Array(len);
  let o = 0;
  for (const p of parts) { out.set(p, o); o += p.length; }
  return out;
}

/**
 * Legacy transaction message with one Memo instruction.
 * Account order: [fee payer (signer, writable), memo program (readonly)].
 */
export function buildMemoMessage({ payer, memo, blockhash }) {
  const payerKey = b58decode(payer);
  const memoKey = b58decode(MEMO_PROGRAM_ID);
  const bh = b58decode(blockhash);
  if (payerKey.length !== 32 || memoKey.length !== 32 || bh.length !== 32) throw new Error('bad key/blockhash length');
  const data = new TextEncoder().encode(memo);
  const header = [1, 0, 1]; // 1 required signature, 0 readonly signed, 1 readonly unsigned
  const ix = concat([
    Uint8Array.from([1]), // program id index = memo program
    Uint8Array.from(shortvec(1)), Uint8Array.from([0]), // accounts: [payer]
    Uint8Array.from(shortvec(data.length)), data,
  ]);
  return concat([
    Uint8Array.from(header),
    Uint8Array.from(shortvec(2)), payerKey, memoKey,
    bh,
    Uint8Array.from(shortvec(1)), ix,
  ]);
}

/** Unsigned serialized transaction: shortvec(1) + 64 zero bytes + message. Phantom fills the signature. */
export function serializeUnsigned(message) {
  return concat([Uint8Array.from(shortvec(1)), new Uint8Array(64), message]);
}

/** Signed serialized transaction (for headless tests with a local keypair). */
export function serializeSigned(message, signature) {
  if (signature.length !== 64) throw new Error('bad signature length');
  return concat([Uint8Array.from(shortvec(1)), signature, message]);
}

export function toBase64(bytes) {
  let s = '';
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s);
}

async function rpc(method, params) {
  const res = await fetch(DEVNET_RPC, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
  });
  const j = await res.json();
  if (j.error) throw new Error(`devnet ${method}: ${j.error.message}`);
  return j.result;
}

export const devnet = {
  latestBlockhash: async () => (await rpc('getLatestBlockhash', [{ commitment: 'finalized' }])).value,
  balance: async (addr) => (await rpc('getBalance', [addr])).value,
  sendRaw: (b64) => rpc('sendTransaction', [b64, { encoding: 'base64', preflightCommitment: 'confirmed' }]),
  signatureStatus: async (sig) => (await rpc('getSignatureStatuses', [[sig], { searchTransactionHistory: true }])).value[0],
  airdrop: (addr, lamports) => rpc('requestAirdrop', [addr, lamports]),
  getTransaction: (sig) => rpc('getTransaction', [sig, { encoding: 'json', maxSupportedTransactionVersion: 0 }]),
};

export const explorerTx = (sig) => `https://explorer.solana.com/tx/${sig}?cluster=devnet`;

/** Canonical string of a scan's alert set: sorted "type|mint|severity|title" lines + wallet. */
export function canonicalAlerts(scan) {
  const lines = (scan.alerts || []).map((a) => `${a.type}|${a.mint || ''}|${a.severity}|${a.title}`).sort();
  return `gecko-sentinel:v1\nwallet=${scan.wallet?.owner || ''}\n${lines.join('\n')}`;
}

export async function alertSnapshotMemo(scan) {
  const text = canonicalAlerts(scan);
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)));
  const hex = [...digest].map((b) => b.toString(16).padStart(2, '0')).join('').slice(0, 16);
  return { memo: `gecko-sentinel:v1:${hex}`, canonical: text };
}
