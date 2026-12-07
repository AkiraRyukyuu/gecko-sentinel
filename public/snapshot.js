// "Sign alert snapshot" on Solana DEVNET via Phantom.
// Builds a legacy transaction with one Memo instruction: gecko-sentinel:v1:<sha256 first 16 hex>
// of the current scan's alert set. Phantom only signs; the app broadcasts to devnet itself,
// so the transaction can never land on mainnet. No private keys are used or stored by the app.
import {
  buildMemoMessage, serializeUnsigned, b58encode, b58decode, devnet, toBase64, explorerTx, alertSnapshotMemo,
} from './solana-tx.js';

const $ = (s) => document.querySelector(s);
let current = null; // { memo, scanAt }

function phantom() {
  const p = window.phantom?.solana || (window.solana?.isPhantom ? window.solana : null);
  return p?.isPhantom ? p : null;
}

function setStatus(html, kind = '') {
  const el = $('#snap-status');
  el.className = `snap-status ${kind}`;
  el.innerHTML = html;
}

export async function prepareSnapshot(scan) {
  if (!scan) return;
  const { memo } = await alertSnapshotMemo(scan);
  current = { memo, scanAt: scan.at };
  $('#snap-memo').textContent = memo;
  $('#snap-count').textContent = `${(scan.alerts || []).length} alert${(scan.alerts || []).length === 1 ? '' : 's'} in this scan`;
  $('#snap-btn').disabled = false;
  setStatus('');
}

function extractSignedBytes(result) {
  // Phantom's request() may return { signature: <base58 signed tx> } or the signed tx directly.
  const v = typeof result === 'string' ? result : result?.signature || result?.transaction;
  if (typeof v === 'string') return b58decode(v);
  if (v instanceof Uint8Array) return v;
  if (result && typeof result.serialize === 'function') return result.serialize();
  throw new Error('Unexpected Phantom response');
}

async function signOnly(provider, unsignedBytes) {
  const message = b58encode(unsignedBytes);
  if (typeof provider.request === 'function') {
    try {
      return extractSignedBytes(await provider.request({ method: 'signTransaction', params: { message } }));
    } catch (e) {
      if (/reject|denied|cancel/i.test(e?.message || '')) throw e;
      // fall through to object-based API
    }
  }
  throw new Error('This Phantom version does not support raw signTransaction requests. Update Phantom and try again.');
}

async function waitConfirmed(sig, timeoutMs = 60_000) {
  const t0 = Date.now();
  while (Date.now() - t0 < timeoutMs) {
    const st = await devnet.signatureStatus(sig).catch(() => null);
    if (st?.err) throw new Error(`Transaction failed on devnet: ${JSON.stringify(st.err)}`);
    if (st && (st.confirmationStatus === 'confirmed' || st.confirmationStatus === 'finalized')) return st.confirmationStatus;
    await new Promise((r) => setTimeout(r, 1500));
  }
  return 'pending';
}

async function onClick() {
  const btn = $('#snap-btn');
  if (!current) return;
  const p = phantom();
  if (!p) { setStatus('Phantom not found. Install the Phantom extension, switch it to Devnet, and reload.', 'err'); return; }
  btn.disabled = true;
  try {
    setStatus('Connecting to Phantom…');
    const conn = p.publicKey ? { publicKey: p.publicKey } : await p.connect();
    const payer = conn.publicKey.toString();

    setStatus('Checking devnet balance…');
    const bal = await devnet.balance(payer);
    if (bal < 10_000) {
      setStatus(`This wallet has no devnet SOL (${(bal / 1e9).toFixed(4)} SOL). Get free devnet SOL at <a href="https://faucet.solana.com" target="_blank" rel="noopener">faucet.solana.com</a> (choose Devnet), then try again.`, 'err');
      return;
    }

    const { blockhash } = await devnet.latestBlockhash();
    const msg = buildMemoMessage({ payer, memo: current.memo, blockhash });
    const unsigned = serializeUnsigned(msg);

    setStatus('Approve the signature in Phantom (devnet memo, fee ≈ 0.000005 SOL)…');
    const signed = await signOnly(p, unsigned);

    setStatus('Sending to Solana devnet…');
    const sig = await devnet.sendRaw(toBase64(signed));
    const link = `<a href="${explorerTx(sig)}" target="_blank" rel="noopener">View on Solana Explorer (devnet)</a>`;
    setStatus(`Sent: <code>${sig.slice(0, 12)}…${sig.slice(-8)}</code> · ${link} · waiting for confirmation…`);
    const status = await waitConfirmed(sig);
    setStatus(`<b>${status === 'pending' ? 'Sent (not confirmed yet)' : 'Confirmed on devnet'}</b> · <code>${sig}</code><br>${link}<br><span class="muted">Memo: <code>${current.memo}</code></span>`, status === 'pending' ? '' : 'ok');
  } catch (e) {
    const m = e?.message || String(e);
    setStatus(/reject|denied|cancel/i.test(m) ? 'Signature cancelled in Phantom.' : `Error: ${m}`, 'err');
  } finally {
    btn.disabled = false;
  }
}

export function initSnapshot() {
  $('#snap-btn').addEventListener('click', onClick);
}
