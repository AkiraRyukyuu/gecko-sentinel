// Read-only Solana integration: reads a wallet's SOL + SPL token holdings
// (classic Token program and Token-2022) over JSON-RPC. No keys, no signing.
import { config } from './config.js';

export const TOKEN_PROGRAM = 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA';
export const TOKEN_2022_PROGRAM = 'TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb';
export const WSOL = 'So11111111111111111111111111111111111111112';

const B58 = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
export const isSolanaAddress = (s) => typeof s === 'string' && B58.test(s.trim());

async function rpc(method, params) {
  for (let attempt = 0; attempt < 3; attempt++) {
    const res = await fetch(config.solanaRpc, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
      signal: AbortSignal.timeout(25_000),
    });
    if (res.status === 429) { await new Promise((r) => setTimeout(r, 1500 * (attempt + 1))); continue; }
    const j = await res.json();
    if (j.error) throw new Error(`Solana RPC ${method}: ${j.error.message}`);
    return j.result;
  }
  throw new Error(`Solana RPC ${method}: rate limited`);
}

export async function getWalletHoldings(owner) {
  if (!isSolanaAddress(owner)) throw new Error('Not a valid Solana address');
  const [bal, classic, t22, slot] = await Promise.all([
    rpc('getBalance', [owner]),
    rpc('getTokenAccountsByOwner', [owner, { programId: TOKEN_PROGRAM }, { encoding: 'jsonParsed' }]),
    rpc('getTokenAccountsByOwner', [owner, { programId: TOKEN_2022_PROGRAM }, { encoding: 'jsonParsed' }]).catch(() => ({ value: [] })),
    rpc('getSlot', []),
  ]);
  const byMint = new Map();
  let accounts = 0;
  for (const [program, list] of [['spl-token', classic.value], ['token-2022', t22.value]]) {
    for (const acc of list) {
      accounts++;
      const info = acc.account.data.parsed.info;
      const amt = Number(info.tokenAmount.uiAmountString ?? info.tokenAmount.uiAmount ?? 0);
      if (!(amt > 0)) continue;
      const prev = byMint.get(info.mint) || { mint: info.mint, amount: 0, decimals: info.tokenAmount.decimals, program, accounts: 0 };
      prev.amount += amt;
      prev.accounts += 1;
      byMint.set(info.mint, prev);
    }
  }
  const sol = (bal?.value ?? 0) / 1e9;
  if (sol > 0) {
    const w = byMint.get(WSOL) || { mint: WSOL, amount: 0, decimals: 9, program: 'native', accounts: 0 };
    w.amount += sol;
    w.native = true;
    byMint.set(WSOL, w);
  }
  return {
    owner,
    slot,
    rpcHost: new URL(config.solanaRpc).host,
    solBalance: sol,
    tokenAccounts: accounts,
    holdings: [...byMint.values()],
    methods: ['getBalance', 'getTokenAccountsByOwner (Token program)', 'getTokenAccountsByOwner (Token-2022)', 'getSlot'],
  };
}
