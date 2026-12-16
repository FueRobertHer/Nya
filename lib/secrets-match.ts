// lib/secrets-match.ts
//
// Comparing a secret someone sent with the one configured, without the time
// it takes saying how close they came. The cron routes check CRON_SECRET with
// it, the balance ingest INGEST_SECRET, and lib/ops.ts OPS_SECRET.
//
// Uses Web Crypto and imports nothing, so it runs the same in the proxy, Bun
// and Node.

/** The bytes as lowercase hex, two digits each. */
export function toHex(buf: ArrayBuffer): string {
  return Array.from(new Uint8Array(buf))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

async function sha256Hex(input: string): Promise<string> {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(input));
  return toHex(buf);
}

/**
 * Constant-time string equality. Hashes both sides first so the comparison runs
 * over fixed-length hex regardless of input, so neither the length nor the
 * content of the real secret leaks through timing. For shared secrets and
 * signatures; not a password hash.
 */
export async function secretsMatch(candidate: string, expected: string): Promise<boolean> {
  const [a, b] = await Promise.all([sha256Hex(candidate), sha256Hex(expected)]);
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}
