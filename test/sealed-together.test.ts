import { describe, expect, test, mock, beforeEach, afterEach } from 'bun:test';
import { FakeRedis, storageMock, TEST_CTX, ctxKey, unscopedDataKeys } from './fake-redis';

// Writers that seal many values do them together, not one after another
// (lib/history.ts restoreHistoryDays says why), a thousand at most at once,
// and forgetting an account opens every distinct value across the layers at
// once before it rewrites any. What they store, and in what order, is what
// doing them in turn gave, and a seal that fails writes what it did before.

const ctx = TEST_CTX;
process.env.PLAID_ENCRYPTION_KEY = Buffer.alloc(32, 7).toString('base64');

const fake = new FakeRedis();
afterEach(() => expect(unscopedDataKeys(fake)).toEqual([]));
mock.module('@/lib/storage', () => storageMock(fake));

const { encrypt, decrypt } = await import('@/lib/crypto');
const { restoreOverrides, restoreCarried, setOverrides } = await import('@/lib/overrides');
const { restoreRenames } = await import('@/lib/renames');
const { restoreHiddenAccounts } = await import('@/lib/hidden');
const { restoreDirectoryEntries, restoreLinks } = await import('@/lib/links');
const { forgetAccountBalances } = await import('@/lib/history');

beforeEach(() => fake.reset());

type Subtle = Record<'encrypt' | 'decrypt', (...a: unknown[]) => Promise<ArrayBuffer>>;

/** What `fn` did with Web Crypto: `rounds`, how many times it waited on it
 *  with nothing else in flight (each is a round trip to the crypto thread,
 *  which a busy machine can take a scheduler tick to come back from), and
 *  `seals`, how many encryptions it began. The `failing`-th seal from now
 *  (1-based) fails, when given; what `fn` threw is `error`. */
async function watch(fn: () => Promise<unknown>, failing = 0): Promise<{ rounds: number; seals: number; error: unknown }> {
  const subtle = crypto.subtle as unknown as Subtle;
  const real = { encrypt: subtle.encrypt, decrypt: subtle.decrypt };
  let n = 0;
  let inFlight = 0;
  let seals = 0;
  for (const name of ['encrypt', 'decrypt'] as const) {
    subtle[name] = (...a) => {
      if (inFlight++ === 0) n++;
      const call = name === 'encrypt' && ++seals === failing ? Promise.reject(new Error('sealing failed')) : real[name].apply(crypto.subtle, a);
      return call.finally(() => inFlight--);
    };
  }
  let error: unknown = null;
  try {
    await fn();
  } catch (err) {
    error = err;
  } finally {
    subtle.encrypt = real.encrypt;
    subtle.decrypt = real.decrypt;
  }
  return { rounds: n, seals, error };
}

/** `fn`'s rounds (watch), which must not throw. */
async function rounds(fn: () => Promise<unknown>): Promise<number> {
  const seen = await watch(fn);
  if (seen.error !== null) throw seen.error;
  return seen.rounds;
}

/** The hashes `fn` wrote: its HSETs, counted. Only writes, so a key the
 *  crypto module reads once a minute, and an earlier test may already have
 *  read, never moves the count. */
async function hashWrites(fn: () => Promise<unknown>): Promise<number> {
  let writes = 0;
  fake.guard = (command) => void (command === 'hset' && writes++);
  try {
    await fn();
  } finally {
    fake.guard = null;
  }
  return writes;
}

/** A hash as stored, its fields in order, each value opened. */
async function opened(key: string): Promise<[string, string][]> {
  const stored = (await fake.hgetall<Record<string, string>>(ctxKey(key))) ?? {};
  return Promise.all(Object.entries(stored).map(async ([field, value]) => [field, await decrypt(ctx, value)] as [string, string]));
}

describe('a restore’s writers', () => {
  /** `n` overrides, their ids not in sorted order. */
  const overrides = (n: number) => Array.from({ length: n }, (_, i) => [`txn-${n - i}`, `Category ${i % 7}`] as const);

  test('store each value under its own id, in the order given, sealed in one round', async () => {
    const few = overrides(300);
    expect(await rounds(() => restoreOverrides(ctx, few))).toBe(1);
    expect(await opened('txn-category-overrides')).toEqual(few.map(([id, c]) => [id, c]));

    const renames = Array.from({ length: 40 }, (_, i) => [`mid:vendor-${i}`, `Vendor ${i}`] as const);
    expect(await rounds(() => restoreRenames(ctx, renames))).toBe(1);
    expect(await opened('txn-vendor-renames')).toEqual(renames.map(([k, n]) => [k, n]));

    const carried = Array.from({ length: 20 }, (_, i) => [`acc_old${i}`, { [`acc_old${i}|2025-12-20|725|bakery`]: 'Bread' }] as const);
    expect(await rounds(() => restoreCarried(ctx, carried))).toBe(1);
    expect(await opened('txn-category-carry')).toEqual(carried.map(([id, rows]) => [id, JSON.stringify(rows)]));

    const hidden = Array.from({ length: 20 }, (_, i) => [`acc_h${i}`, { type: 'credit', hidden_at: '2026-03-01T00:00:00.000Z' }] as const);
    expect(await rounds(() => restoreHiddenAccounts(ctx, hidden))).toBe(1);
    expect(await opened('hidden:accounts')).toEqual(hidden.map(([id, e]) => [id, JSON.stringify(e)]));

    const entry = (i: number) => ({ item_id: 'item_a', institution_id: 'ins_3', institution_name: 'Chase', name: `Account ${i}`, official_name: null, mask: String(1000 + i), type: 'depository', subtype: 'checking', persistent_account_id: null, first_seen: '2025-01-01', last_seen: '2026-10-05' });
    const directory = Array.from({ length: 20 }, (_, i) => [`acc_${i}`, entry(i)] as const);
    expect(await rounds(() => restoreDirectoryEntries(ctx, directory))).toBe(1);
    expect(await opened('accounts:directory')).toEqual(directory.map(([id, e]) => [id, JSON.stringify(e)]));

    const links = Array.from({ length: 20 }, (_, i) => [`acc_was${i}`, { to: `acc_${i}`, linked_at: '2025-06-02T00:00:00.000Z', evidence: { old_last: '2025-05-31' } }] as const);
    expect(await rounds(() => restoreLinks(ctx, links))).toBe(1);
    expect(await opened('account-links')).toEqual(links.map(([id, l]) => [id, JSON.stringify(l)]));
  });

  test('seal a thousand in one round', async () => {
    const thousand = overrides(1000);
    expect(await rounds(() => restoreOverrides(ctx, thousand))).toBe(1);
    expect(await opened('txn-category-overrides')).toEqual(thousand.map(([id, c]) => [id, c]));
  });

  test('seal more than a thousand a thousand at a time, then write them all at once, in the order given', async () => {
    const many = overrides(2500);
    expect(await hashWrites(async () => expect(await rounds(() => restoreOverrides(ctx, many))).toBe(3))).toBe(1);
    expect(await opened('txn-category-overrides')).toEqual(many.map(([id, c]) => [id, c]));
  });

  test('write nothing when a seal fails, and seal no thousand after its own', async () => {
    const seen = await watch(() => restoreOverrides(ctx, overrides(2500)), 1500);
    expect((seen.error as Error).message).toBe('sealing failed');
    // The first thousand sealed and the second begun, all of them dropped.
    expect({ rounds: seen.rounds, seals: seen.seals }).toEqual({ rounds: 2, seals: 2000 });
    expect(await fake.hgetall(ctxKey('txn-category-overrides'))).toBeNull();
  });
});

describe('categories an import sets', () => {
  test('go a thousand to a write, each thousand sealed in one round', async () => {
    const categories = new Map(Array.from({ length: 2500 }, (_, i) => [`imp-${i}`, `Category ${i % 7}`] as const));
    expect(await hashWrites(async () => expect(await rounds(() => setOverrides(ctx, categories))).toBe(3))).toBe(3);
    expect(await opened('txn-category-overrides')).toEqual([...categories]);
  });

  test('a seal that fails stops at its thousand: those before it are written', async () => {
    const categories = new Map(Array.from({ length: 2500 }, (_, i) => [`imp-${i}`, 'Treats'] as const));
    const seen = await watch(() => setOverrides(ctx, categories), 1500);
    expect((seen.error as Error).message).toBe('sealing failed');
    expect({ rounds: seen.rounds, seals: seen.seals }).toEqual({ rounds: 2, seals: 2000 });
    expect(Object.keys((await fake.hgetall(ctxKey('txn-category-overrides')))!)).toEqual([...categories.keys()].slice(0, 1000));
  });
});

describe('the balance history', () => {
  const day = (i: number) => new Date(Date.UTC(2025, 0, 1 + i)).toISOString().slice(0, 10);
  const DAYS = 200;
  async function plant() {
    const days = Array.from({ length: DAYS }, (_, i) => day(i));
    const sealed = (value: (i: number) => unknown) => Promise.all(days.map(async (d, i) => [d, await encrypt(ctx, JSON.stringify(value(i)))] as const));
    await fake.hset(ctxKey('history:accounts:est'), Object.fromEntries(await sealed((i) => ({ acc_a: i, acc_b: 2 * i }))));
    await fake.hset(ctxKey('history:accounts:est:flatd'), Object.fromEntries(await sealed(() => ({ acc_house: 400_000 }))));
  }

  test('forgetting an account opens every map before it rewrites any, together', async () => {
    await plant();
    // Every map opened in one round, then the rewrites, sixteen days at a time.
    expect(await rounds(() => forgetAccountBalances(ctx, 'acc_a'))).toBe(1 + Math.ceil(DAYS / 16));
    for (const [, map] of await opened('history:accounts:est')) expect(Object.keys(JSON.parse(map))).toEqual(['acc_b']);
  });
});
