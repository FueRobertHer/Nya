import { describe, expect, test, mock, beforeEach, afterEach, afterAll } from 'bun:test';
import { FakeRedis, storageMock, testKey, TEST_CTX, ctxKey, TEST_CONTAINER, unscopedDataKeys } from './fake-redis';

const ctx = TEST_CTX;

// Real AES-256-GCM, not a stub. Every stored blob in this module goes through
// encrypt -> gzip -> Redis and back, and the whole point of several of these
// tests is what happens when that round trip FAILS, so a stubbed cipher would
// test nothing.
process.env.PLAID_ENCRYPTION_KEY = Buffer.alloc(32, 7).toString('base64');

// A ceiling a fixture can actually cross. The real one is 8M characters, which
// would take roughly a hundred megabytes of JSON to reach after gzip, far too
// slow to build in a unit test. A one-row blob encodes to about 800 characters,
// so this sits well clear of the ordinary fixtures and is crossed only by the
// deliberately bulky one. lib/blob.ts reads it each time it is used, so it is
// set before each test here (test/preload.ts puts it back before every test),
// and put back as it was once this file is done: every test file runs in one
// process, and a ceiling left lowered refuses the next files' saves.
const BLOB_CEILING_BEFORE = process.env.MAX_TXN_BLOB_CHARS;
beforeEach(() => {
  process.env.MAX_TXN_BLOB_CHARS = '5000';
});
afterAll(() => {
  if (BLOB_CEILING_BEFORE === undefined) delete process.env.MAX_TXN_BLOB_CHARS;
  else process.env.MAX_TXN_BLOB_CHARS = BLOB_CEILING_BEFORE;
});

// Drives /transactions/sync deterministically. Declared before mock.module
// because that call is hoisted above the imports below it (same hazard as
// test/investments.test.ts).
let pages: {
  added?: any[];
  modified?: any[];
  removed?: { transaction_id: string }[];
  accounts?: any[];
  next_cursor?: string;
  has_more?: boolean;
  status?: string;
  error?: string;
}[] = [];
let calls: { cursor: string | undefined }[] = [];

mock.module('@/lib/plaid', () => ({
  plaidClient: {
    transactionsSync: async (req: any) => {
      calls.push({ cursor: req.cursor });
      const page = pages[calls.length - 1] ?? { added: [] };
      if (page.error) throw { response: { data: { error_code: page.error } } };
      return {
        data: {
          added: page.added ?? [],
          modified: page.modified ?? [],
          removed: page.removed ?? [],
          accounts: page.accounts ?? [acct()],
          next_cursor: page.next_cursor ?? 'cursor-1',
          has_more: page.has_more ?? false,
          transactions_update_status: page.status ?? 'HISTORICAL_UPDATE_COMPLETE',
        },
      };
    },
  },
}));

const fake = new FakeRedis();
// Nothing may be written outside a container (#53).
afterEach(() => expect(unscopedDataKeys(fake)).toEqual([]));
mock.module('@/lib/storage', () => storageMock(fake));

const { encrypt } = await import('@/lib/crypto');
const { setExcluded } = await import('@/lib/txn-annotations');
const { setOverride, getOverrides } = await import('@/lib/overrides');
const {
  syncItemTransactions,
  readItemTransactions,
  clearItemTransactions,
  TXN_SCHEMA_VERSION,
} =
  await import('@/lib/transactions');

const ITEM = {
  item_id: 'item_a',
  institution_name: 'Test Bank',
  encrypted_access_token: await encrypt(TEST_CTX, 'access-token'),
};

function acct(over: Record<string, unknown> = {}) {
  return {
    account_id: 'acct_1',
    name: 'Checking',
    official_name: null,
    type: 'depository',
    subtype: 'checking',
    mask: '4821',
    balances: { available: 100, current: 100, limit: null, iso_currency_code: 'USD' },
    ...over,
  };
}

function txn(over: Record<string, unknown> = {}) {
  return {
    transaction_id: 't1',
    account_id: 'acct_1',
    amount: 12.34,
    iso_currency_code: 'USD',
    date: daysAgo(3),
    name: 'COFFEE SHOP',
    pending: false,
    counterparties: [],
    ...over,
  };
}

function daysAgo(n: number): string {
  return new Date(Date.now() - n * 86_400_000).toISOString().slice(0, 10);
}

/**
 * Writes a blob at the key the module reads, in the SAME encoding it writes:
 * JSON -> gzip -> base64 -> encrypt. Mirrors the private encodeState, which is
 * not exported, so the seeding path and the production path can drift. If these
 * tests start failing mysteriously, check that this still matches.
 */
async function seedState(item_id: string, state: unknown): Promise<void> {
  const gz = new Response(JSON.stringify(state)).body!.pipeThrough(new CompressionStream('gzip'));
  const bytes = new Uint8Array(await new Response(gz).arrayBuffer());
  let binary = '';
  bytes.forEach((b) => (binary += String.fromCharCode(b)));
  await fake.set(ctxKey(`txns:${item_id}`), await encrypt(TEST_CTX, btoa(binary)));
}

/** Writes a blob in the pre-compression encoding: JSON straight into encrypt. */
async function seedUncompressedState(item_id: string, state: unknown): Promise<void> {
  await fake.set(ctxKey(`txns:${item_id}`), await encrypt(TEST_CTX, JSON.stringify(state)));
}

beforeEach(() => {
  fake.reset();
  pages = [];
  calls = [];
});

describe('persistence round trip', () => {
  test('stores state on first sync and resumes from the stored cursor', async () => {
    pages = [{ added: [txn()], next_cursor: 'cursor-1' }];
    const first = await syncItemTransactions(ctx, ITEM);

    expect(first.note).toBeNull();
    expect(first.txns.map((t) => t.transaction_id)).toEqual(['t1']);
    expect(calls[0].cursor).toBeUndefined(); // '' means never synced

    // Second sync: a different Plaid page, resuming from the persisted cursor.
    calls = [];
    pages = [{ added: [txn({ transaction_id: 't2', date: daysAgo(1) })], next_cursor: 'cursor-2' }];
    const second = await syncItemTransactions(ctx, ITEM);

    expect(calls[0].cursor).toBe('cursor-1');
    // t1 came from the persisted blob, t2 from this page: the store accumulates.
    expect(second.txns.map((t) => t.transaction_id).sort()).toEqual(['t1', 't2']);
  });

  test('a removed delta deletes the stored row', async () => {
    pages = [{ added: [txn(), txn({ transaction_id: 't2' })] }];
    await syncItemTransactions(ctx, ITEM);

    calls = [];
    pages = [{ removed: [{ transaction_id: 't1' }] }];
    const after = await syncItemTransactions(ctx, ITEM);

    expect(after.txns.map((t) => t.transaction_id)).toEqual(['t2']);
  });
});

describe('a sync that starts over', () => {
  // Plaid's rows changed between two pages (TRANSACTIONS_SYNC_MUTATION_DURING_PAGINATION):
  // the sync starts again from the stored cursor, and nothing the first
  // attempt did may reach the second. Each attempt works on a copy of the
  // stored maps that shares their rows (syncItem), so this holds only while
  // nothing in a sync changes a stored row or account in place. The state the
  // sync read is kept as it was decoded, to show it is the same afterwards.
  test('drops what the abandoned attempt did, and leaves the state it read as it was', async () => {
    pages = [{ added: [txn(), txn({ transaction_id: 't2', amount: 5 })], next_cursor: 'cursor-1' }];
    await syncItemTransactions(ctx, ITEM);

    const read: { value: unknown; text: string }[] = [];
    const parse = JSON.parse;
    JSON.parse = ((text: string, reviver?: Parameters<typeof JSON.parse>[1]) => {
      const value = parse(text, reviver);
      if (read.length === 0 && value && typeof value === 'object' && 'txns' in value && 'cursor' in value) read.push({ value, text });
      return value;
    }) as typeof JSON.parse;
    calls = [];
    pages = [
      // The first attempt: t1 changed, t2 removed, t3 added and a new balance, then the error.
      {
        modified: [txn({ amount: 99, name: 'CHANGED' })],
        removed: [{ transaction_id: 't2' }],
        added: [txn({ transaction_id: 't3' })],
        accounts: [acct({ balances: { available: 1, current: 1, limit: null, iso_currency_code: 'USD' } })],
        has_more: true,
        next_cursor: 'c-2',
      },
      { error: 'TRANSACTIONS_SYNC_MUTATION_DURING_PAGINATION' },
      // The second, from the stored cursor: nothing new, and no accounts, so an
      // account the first attempt changed in place is not written over again.
      { accounts: [] },
    ];
    let res: Awaited<ReturnType<typeof syncItemTransactions>>;
    try {
      res = await syncItemTransactions(ctx, ITEM);
    } finally {
      JSON.parse = parse;
    }

    expect(calls.map((c) => c.cursor)).toEqual(['cursor-1', 'c-2', 'cursor-1']);
    expect(res.note).toBeNull();
    expect(res.txns.map((t) => [t.transaction_id, t.name, t.amount]).sort()).toEqual([
      ['t1', 'COFFEE SHOP', 12.34],
      ['t2', 'COFFEE SHOP', 5],
    ]);
    expect(read).toHaveLength(1);
    expect(read[0].value).toEqual(parse(read[0].text));
  });
});

describe('retention beyond the display window', () => {
  test('rows older than the display window stay in the store', async () => {
    pages = [{ added: [txn({ transaction_id: 'old', date: daysAgo(700) }), txn()] }];

    // The display projection filters to the trailing LOOKBACK_DAYS window.
    const displayed = await syncItemTransactions(ctx, ITEM);
    expect(displayed.txns.map((t) => t.transaction_id)).toEqual(['t1']);

    // But the row is still persisted, which is the entire premise of this
    // module: it exists to outlive institutions that only expose a short
    // window to Plaid. A wider read finds it without another Plaid call.
    calls = [];
    pages = [{}];
    const stored = await readItemTransactions(ctx, ITEM, 1000);
    expect(stored.txns.map((t) => t.transaction_id).sort()).toEqual(['old', 't1']);
  });
});

describe('stored blob compatibility', () => {
  test('reads a pre-compression blob (raw JSON inside the ciphertext)', async () => {
    await seedUncompressedState('item_a', {
      schema_version: TXN_SCHEMA_VERSION,
      cursor: 'legacy-cursor',
      accounts: { acct_1: { name: 'Checking' } },
      txns: {
        t_old: {
          transaction_id: 't_old',
          account_id: 'acct_1',
          date: daysAgo(5),
          name: 'OLD ROW',
          amount: 5,
          pending: false,
          institution_name: 'Test Bank',
          category: null,
          counterparties: [],
        },
      },
    });

    pages = [{}];
    const res = await syncItemTransactions(ctx, ITEM);

    expect(calls[0].cursor).toBe('legacy-cursor');
    expect(res.txns.map((t) => t.transaction_id)).toEqual(['t_old']);
  });

  test('upgrades an unversioned blob in place, keeping every row and the cursor', async () => {
    await seedState('item_a', {
      // No schema_version at all: the pre-v2 shape.
      cursor: 'v1-cursor',
      accountNames: { acct_1: 'Checking' },
      txns: {
        t_v1: {
          transaction_id: 't_v1',
          date: daysAgo(4),
          name: 'LEGACY ROW',
          amount: 9.99,
          pending: false,
          account_name: 'Checking',
          institution_name: 'Test Bank',
          category: 'food and drink',
          account_id: 'acct_1',
        },
      },
    });

    pages = [{}];
    const res = await syncItemTransactions(ctx, ITEM);

    // Re-pulling would only recover what the bank still exposes, so the upgrade
    // must preserve the row rather than start clean.
    expect(calls[0].cursor).toBe('v1-cursor');
    expect(res.txns.map((t) => t.transaction_id)).toEqual(['t_v1']);
    const row = res.txns[0];
    expect(row.name).toBe('LEGACY ROW');
    expect(row.category).toBe('food and drink');
    // Fields the legacy shape never carried come back null rather than absent.
    expect(row.payment_channel).toBeNull();
    expect(row.counterparty).toBeNull();
  });

  test('passes a NEWER blob through untouched instead of downgrading it', async () => {
    // What an older deploy sees after a rollback. The blob is a superset, so
    // feeding it to the legacy migrator would null the fields it does not know.
    await seedState('item_a', {
      schema_version: TXN_SCHEMA_VERSION + 1,
      cursor: 'future-cursor',
      accounts: { acct_1: { name: 'Checking' } },
      txns: {
        t_future: {
          transaction_id: 't_future',
          account_id: 'acct_1',
          date: daysAgo(2),
          name: 'FUTURE ROW',
          merchant_name: 'Future Merchant',
          amount: 1,
          pending: false,
          institution_name: 'Test Bank',
          category: null,
          counterparties: [],
          some_unknown_future_field: 'preserved',
        },
      },
    });

    pages = [{}];
    const res = await syncItemTransactions(ctx, ITEM);

    expect(calls[0].cursor).toBe('future-cursor');
    expect(res.txns[0].name).toBe('Future Merchant');
  });
});

describe('hard stops leave the stored blob alone', () => {
  test('undecryptable credentials stop before any Plaid call', async () => {
    const res = await syncItemTransactions(ctx, { ...ITEM, encrypted_access_token: 'not-ciphertext' });

    expect(res.txns).toEqual([]);
    expect(res.note).toContain('could not decrypt stored credentials');
    expect(calls).toHaveLength(0);
  });

  test('ITEM_LOGIN_REQUIRED does not overwrite the stored blob', async () => {
    pages = [{ added: [txn()] }];
    await syncItemTransactions(ctx, ITEM);
    const stored = await fake.get<string>(ctxKey('txns:item_a'));
    expect(stored).not.toBeNull();

    calls = [];
    pages = [{ error: 'ITEM_LOGIN_REQUIRED' }];
    const res = await syncItemTransactions(ctx, ITEM);

    expect(res.note).toContain('needs to be reconnected');
    expect(await fake.get<string>(ctxKey('txns:item_a'))).toBe(stored as string);
    // None of its rows came back, which Activity's month totals say (#51).
    expect(res.txns).toEqual([]);
    expect(res.coverage).toBe('missing');
  });

  test('says how much of the history it returned: all, or older rows still arriving', async () => {
    pages = [{ added: [txn()] }];
    expect((await syncItemTransactions(ctx, ITEM)).coverage).toBe('complete');
    calls = [];
    pages = Array.from({ length: 50 }, (_, i) => ({ added: [txn({ transaction_id: `p${i}` })], has_more: true, next_cursor: `c${i}` }));
    const importing = await syncItemTransactions(ctx, ITEM);
    expect(importing.note).toContain('still importing older transactions');
    expect(importing.coverage).toBe('importing');
  });
});

describe('a blob too large to persist', () => {
  // Rows whose names are random, so gzip cannot compress the bulk away: the
  // blob's size has to come from real entropy, or the encoded length barely
  // moves however many rows are added. Two are dated outside the display
  // window so the refusal can be shown not to drop the irreplaceable ones.
  const bulky = () =>
    Array.from({ length: 140 }, (_, i) => {
      const age = i < 2 ? 900 - i * 100 : 3;
      return txn({
        transaction_id: i < 2 ? `old_${i + 1}` : `t${i}`,
        date: daysAgo(age),
        name: `MERCHANT ${crypto.randomUUID()}`,
      });
    });

  test('refuses to write, and drops nothing from the returned set', async () => {
    pages = [{ added: bulky() }];
    const res = await readItemTransactions(ctx, ITEM, 1000);

    // THE point of the change. The old code trimmed oldest-first until the blob
    // fit, mutating the caller's state in place, and syncItem returns that same
    // object, so the trimmed set reached lib/backfill.ts through this very
    // function and reconstructed balances from a set with a hole in it.
    expect(res.txns).toHaveLength(140);
    // The two oldest are the ones the old code would have dropped first, and
    // the ones no bank will re-serve.
    expect(res.txns.map((t) => t.transaction_id)).toContain('old_1');
    expect(res.txns.map((t) => t.transaction_id)).toContain('old_2');
    expect(res.note).toContain("won't persist");
  });

  test('leaves the previously stored blob untouched', async () => {
    // One small row fits and persists.
    pages = [{ added: [txn()], next_cursor: 'cursor-small' }];
    await syncItemTransactions(ctx, ITEM);
    const stored = await fake.get<string>(ctxKey('txns:item_a'));
    expect(stored).not.toBeNull();

    // Now a pull that pushes it over. The stored blob must survive intact: the
    // cursor has not advanced, so the deltas replay safely next time.
    calls = [];
    pages = [{ added: bulky() }];
    await syncItemTransactions(ctx, ITEM);

    expect(await fake.get<string>(ctxKey('txns:item_a'))).toBe(stored as string);
  });

  test('sets the blocked marker so the next sync does not re-pull', async () => {
    pages = [{ added: bulky() }];
    await syncItemTransactions(ctx, ITEM);

    expect(await fake.get<string>(ctxKey('txns-blocked:item_a'))).not.toBeNull();
  });

  test('a failed persist never drops rows from the returned set', async () => {
    pages = [{ added: [txn(), txn({ transaction_id: 't2' })] }];
    fake.failNext('set');

    const res = await syncItemTransactions(ctx, ITEM);

    expect(res.txns.map((t) => t.transaction_id).sort()).toEqual(['t1', 't2']);
  });

  /** A marker recording a refusal at `chars`, as writeState would write it. */
  const blockedAt = (chars: number) =>
    fake.set(
      ctxKey('txns-blocked:item_a'),
      JSON.stringify({ at: '2026-01-15T00:00:00.000Z', chars })
    );

  test('a blocked item short-circuits instead of re-pulling from Plaid', async () => {
    await blockedAt(99_999_999); // still far over the 5000 test ceiling

    pages = [{ added: [txn()] }];
    const res = await syncItemTransactions(ctx, ITEM);

    // The whole point of the marker: no Plaid call at all. Without it, every
    // dashboard load would re-pull the Item's full history and refuse to write
    // it again, forever, at real cost.
    expect(calls).toHaveLength(0);
    expect(res.txns).toEqual([]);
    expect(res.note).toContain('too large to save');
    expect(res.note).toContain('2026-01-15');
    // The note must state what reconnecting costs, not just offer it.
    expect(res.note).toContain('discards');
  });

  test('raising the ceiling unblocks the item', async () => {
    // The legitimate fix is a bigger plan and a bigger limit. Before this was
    // handled, the short-circuit fired before any size was computed, so raising
    // the limit did nothing and reconnecting (which discards the stored
    // history) was the only way out.
    await blockedAt(1000); // under the 5000 ceiling now in force

    pages = [{ added: [txn()] }];
    const res = await syncItemTransactions(ctx, ITEM);

    expect(calls).toHaveLength(1);
    expect(res.txns.map((t) => t.transaction_id)).toEqual(['t1']);
    expect(await fake.get(ctxKey('txns-blocked:item_a'))).toBeNull();
  });

  test('an uninterpretable marker clears rather than blocking forever', async () => {
    await fake.set(ctxKey('txns-blocked:item_a'), 'not-json');

    pages = [{ added: [txn()] }];
    const res = await syncItemTransactions(ctx, ITEM);

    // Costs one wasted pull; writeState re-sets it if the blob is still too
    // big. Better than a permanently stuck Item nothing can interpret.
    expect(calls).toHaveLength(1);
    expect(res.note).toBeNull();
  });

  test('disconnecting clears the marker so a reconnect is not blocked', async () => {
    await blockedAt(99_999_999);
    await clearItemTransactions(ctx, 'item_a');

    pages = [{ added: [txn()] }];
    const res = await syncItemTransactions(ctx, ITEM);

    expect(calls).toHaveLength(1);
    expect(res.txns.map((t) => t.transaction_id)).toEqual(['t1']);
  });
});

describe('a ceiling error names the container (#58)', () => {
  test('in the refusal log line', async () => {
    const errors: string[] = [];
    const origError = console.error;
    console.error = (...a: unknown[]) => errors.push(a.join(' '));
    try {
      pages = [{ added: Array.from({ length: 140 }, (_, i) => txn({ transaction_id: `b${i}`, name: `M ${crypto.randomUUID()}` })) }];
      await syncItemTransactions(ctx, ITEM);
    } finally {
      console.error = origError;
    }
    // The container being synced, whatever this deployment's is.
    expect(errors.join(' ')).toContain(`refusing to persist item_a in container ${TEST_CONTAINER}`);
  });
});

describe('unreadable stored blob', () => {
  // readState used to catch ANY throw and return an empty state, which the next
  // writeState then persisted over the real blob: silent permanent loss of
  // everything past the bank's window. It now hard-stops instead.
  test('refuses to sync rather than overwriting history it cannot read', async () => {
    await fake.set(ctxKey('txns:item_a'), 'not-ciphertext');

    pages = [{ added: [txn({ transaction_id: 't_new' })] }];
    const res = await syncItemTransactions(ctx, ITEM);

    expect(calls).toHaveLength(0); // never reached Plaid
    expect(res.txns).toEqual([]);
    expect(res.note).toContain('refusing to re-sync over it');
    // The one that actually matters: the blob is still there.
    expect(await fake.get<string>(ctxKey('txns:item_a'))).toBe('not-ciphertext');
  });

  test('a failed Redis read is not treated as an empty store', async () => {
    pages = [{ added: [txn()] }];
    await syncItemTransactions(ctx, ITEM);
    const stored = await fake.get<string>(ctxKey('txns:item_a'));

    // A transient read failure used to mean "start clean", which would re-pull
    // from scratch and persist the bank's short window over years of rows. The
    // read is transient; that overwrite would not be.
    calls = [];
    // Two, because syncItem reads the blocked marker before the state blob and
    // deliberately tolerates that first read failing. The second is the one
    // under test.
    fake.failNext('get', 2);
    const res = await syncItemTransactions(ctx, ITEM);

    expect(calls).toHaveLength(0);
    expect(res.note).toContain('refusing to re-sync over it');
    expect(await fake.get<string>(ctxKey('txns:item_a'))).toBe(stored as string);
  });

  test('an absent blob is still a legitimate fresh start', async () => {
    pages = [{ added: [txn()] }];
    const res = await syncItemTransactions(ctx, ITEM);

    // The one case that should start from empty, and the reason the null check
    // sits outside the try rather than inside it.
    expect(res.note).toBeNull();
    expect(res.txns.map((t) => t.transaction_id)).toEqual(['t1']);
  });
});

// What the person said about a transaction (lib/txn-annotations.ts) goes once
// the bank removes the transaction and a sync saves that, as a category goes
// once no stored Item holds its row: by the same rules, so never while a
// store can't be read or is behind, never a record this release doesn't
// recognise, and never a manual row's.
describe('what was said about a transaction the bank removed', () => {
  const MANUAL = 'manual-txn:00000000-0000-4000-8000-000000000001';
  const recordOf = (id: string) => fake.hashes.get(ctxKey('transaction-annotations'))?.get(id);
  /** item_a stored with t1 to t4 and t6; t1 and t2 excluded, t3's record
   *  from a later version, t4's damaged, t6 with none, and a manual row's. */
  const seed = async () => {
    await fake.hset(ctxKey('plaid:items'), { item_a: JSON.stringify(ITEM) });
    pages = [{ added: ['t1', 't2', 't3', 't4', 't6'].map((transaction_id) => txn({ transaction_id })) }];
    await syncItemTransactions(ctx, ITEM);
    for (const id of ['t1', 't2', MANUAL]) await setExcluded(ctx, id, true);
    await fake.hset(ctxKey('transaction-annotations'), { t3: await encrypt(TEST_CTX, '{"excluded":"a later version’s"}'), t4: 'damaged' });
    calls = [];
  };
  const removing = (...ids: string[]) => {
    pages = [{ removed: ids.map((transaction_id) => ({ transaction_id })) }];
  };

  test('goes once a sync saves its removal; a record this release doesn’t recognise, and a manual row’s, stay', async () => {
    await seed();
    removing('t2', 't3', 't4', 'never_stored');
    const res = await syncItemTransactions(ctx, ITEM);
    expect(res.txns.map((t) => t.transaction_id).sort()).toEqual(['t1', 't6']);
    expect(recordOf('t2')).toBeUndefined();
    // Damaged, and its transaction gone: nothing in it can be read or shown.
    expect(recordOf('t4')).toBeUndefined();
    // Intact as far as this release can tell: left for the release that wrote it.
    expect(recordOf('t3')).toBeDefined();
    expect(recordOf('t1')).toBeDefined();
    expect(recordOf(MANUAL)).toBeDefined();
  });

  test('nothing goes while another Item’s store can’t be read, or is behind what it showed', async () => {
    await seed();
    const item_b = { ...ITEM, item_id: 'item_b' };
    await fake.hset(ctxKey('plaid:items'), { item_b: JSON.stringify(item_b) });
    await fake.set(ctxKey('txns:item_b'), 'not-ciphertext');
    removing('t2');
    await syncItemTransactions(ctx, ITEM);
    expect(recordOf('t2')).toBeDefined();

    // Readable, but its last save failed: rows it showed may not be stored.
    await fake.del(ctxKey('txns:item_b'));
    await fake.set(ctxKey('txns-unsaved:item_b'), new Date().toISOString());
    pages = [{ added: [txn({ transaction_id: 't5' })] }, { removed: [{ transaction_id: 't5' }] }];
    calls = [];
    await syncItemTransactions(ctx, ITEM);
    await setExcluded(ctx, 't5', true);
    await syncItemTransactions(ctx, ITEM);
    expect(recordOf('t5')).toBeDefined();
  });

  test('nothing goes when the sync’s own save fails: the removed rows are still stored', async () => {
    await seed();
    removing('t2');
    fake.failNext('set');
    const warn = console.warn;
    console.warn = () => {};
    try {
      await syncItemTransactions(ctx, ITEM);
    } finally {
      console.warn = warn;
    }
    expect(recordOf('t2')).toBeDefined();
  });

  test('the stores are read again only when a removed transaction has a record', async () => {
    await seed();
    let reads = 0;
    const get = fake.get.bind(fake);
    fake.get = (async (key: string) => {
      if (key === ctxKey('txns:item_a')) reads++;
      return get(key);
    }) as typeof fake.get;
    try {
      // Nothing was said about t6: the sync's own read of its store, and no other.
      removing('t6');
      await syncItemTransactions(ctx, ITEM);
      expect(reads).toBe(1);
      // t1 was excluded: the stores are read once more, to be sure none holds it.
      reads = 0;
      calls = [];
      removing('t1');
      await syncItemTransactions(ctx, ITEM);
      expect(reads).toBe(2);
      expect(recordOf('t1')).toBeUndefined();
    } finally {
      fake.get = get;
    }
  });

  test('a category chosen for it goes too, by the same rules; one of a transaction still stored, or of a row imported from a file, stays', async () => {
    await seed();
    const IMPORTED = 'import:00000000-0000-4000-8000-000000000002';
    for (const id of ['t1', 't2', 't6', IMPORTED]) await setOverride(ctx, id, 'travel');
    removing('t2', 'never_stored');
    await syncItemTransactions(ctx, ITEM);
    expect(Object.keys(await getOverrides(ctx)).sort()).toEqual([IMPORTED, 't1', 't6'].sort());
    // Not while another Item's store can't be read: it may hold the row.
    await fake.hset(ctxKey('plaid:items'), { item_b: JSON.stringify({ ...ITEM, item_id: 'item_b' }) });
    await fake.set(ctxKey('txns:item_b'), 'not-ciphertext');
    removing('t6');
    await syncItemTransactions(ctx, ITEM);
    expect(Object.keys(await getOverrides(ctx))).toContain('t6');
    // Nor when the sync's own save fails.
    await fake.del(ctxKey('txns:item_b'));
    await fake.hdel(ctxKey('plaid:items'), 'item_b');
    removing('t1');
    fake.failNext('set');
    const warn = console.warn;
    console.warn = () => {};
    try {
      await syncItemTransactions(ctx, ITEM);
    } finally {
      console.warn = warn;
    }
    expect(Object.keys(await getOverrides(ctx))).toContain('t1');
  });

  // The removal and the row's return in one sync: the store it saves has the
  // row, so the record is on a transaction still shown.
  test('removed on one page and added back on a later page of the same sync: it stays', async () => {
    await seed();
    pages = [
      { removed: [{ transaction_id: 't1' }], has_more: true, next_cursor: 'c-1' },
      { added: [txn({ transaction_id: 't1', amount: 2 })] },
    ];
    const res = await syncItemTransactions(ctx, ITEM);
    expect(res.txns.map((t) => t.transaction_id)).toContain('t1');
    expect(recordOf('t1')).toBeDefined();
  });

  test('and the category chosen for it stays with it, as its other records do', async () => {
    await seed();
    await setOverride(ctx, 't1', 'travel');
    await setOverride(ctx, 't2', 'travel');
    pages = [
      { removed: [{ transaction_id: 't1' }, { transaction_id: 't2' }], has_more: true, next_cursor: 'c-1' },
      { added: [txn({ transaction_id: 't1', amount: 2 })] },
    ];
    const res = await syncItemTransactions(ctx, ITEM);
    expect(res.txns.map((t) => t.transaction_id)).toContain('t1');
    // t1 came back in the store the sync saved; t2 didn't.
    expect(Object.keys(await getOverrides(ctx)).sort()).toEqual(['t1']);
  });
});
