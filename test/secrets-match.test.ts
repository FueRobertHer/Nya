import { describe, expect, test } from 'bun:test';
import { secretsMatch, toHex } from '@/lib/secrets-match';

// Comparing a secret someone sent with the one configured (lib/secrets-match.ts):
// the cron routes' CRON_SECRET, the balance ingest's INGEST_SECRET, OPS_SECRET.

describe('secretsMatch', () => {
  test('the same secret matches', async () => {
    expect(await secretsMatch('s3cret-value', 's3cret-value')).toBe(true);
    expect(await secretsMatch('', '')).toBe(true);
  });

  test('anything else does not: a different secret, a prefix, a longer one, a change of case', async () => {
    expect(await secretsMatch('s3cret-valuf', 's3cret-value')).toBe(false);
    expect(await secretsMatch('s3cret', 's3cret-value')).toBe(false);
    expect(await secretsMatch('s3cret-value!', 's3cret-value')).toBe(false);
    expect(await secretsMatch('S3CRET-VALUE', 's3cret-value')).toBe(false);
  });

  test('an empty side never matches one that is not', async () => {
    expect(await secretsMatch('', 's3cret-value')).toBe(false);
    expect(await secretsMatch('s3cret-value', '')).toBe(false);
  });

  test('characters beyond one byte are compared in full', async () => {
    expect(await secretsMatch('café', 'café')).toBe(true);
    expect(await secretsMatch('café', 'cafe')).toBe(false);
    expect(await secretsMatch('🔑', '🔒')).toBe(false);
    // The same low byte (U+0161 and U+0061): only the bytes above it differ.
    expect(await secretsMatch('š', 'a')).toBe(false);
  });
});

describe('toHex', () => {
  test('two lowercase digits for every byte, zeros kept', () => {
    expect(toHex(new Uint8Array([0, 1, 15, 16, 171, 255]).buffer)).toBe('00010f10abff');
    expect(toHex(new ArrayBuffer(0))).toBe('');
  });
});
