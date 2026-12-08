// Strict Solana address check: base58 (Bitcoin alphabet) that decodes to exactly 32 bytes.
const ALPHABET = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
const MAP = new Map([...ALPHABET].map((c, i) => [c, i]));

export function b58decodeLen(s) {
  if (typeof s !== 'string' || s.length === 0 || s.length > 64) return -1;
  let zeros = 0;
  for (const ch of s) { if (ch === '1') zeros++; else break; }
  const bytes = [];
  for (const ch of s.slice(zeros)) {
    let carry = MAP.get(ch);
    for (let i = 0; i < bytes.length; i++) { carry += bytes[i] * 58; bytes[i] = carry & 0xff; carry >>= 8; }
    while (carry > 0) { bytes.push(carry & 0xff); carry >>= 8; }
  }
  const len = bytes.length;
  return len + zeros;
}

export function isValidSolanaAddress(s) {
  if (typeof s !== 'string') return false;
  const t = s.trim();
  if (!/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(t)) return false;
  return b58decodeLen(t) === 32;
}
