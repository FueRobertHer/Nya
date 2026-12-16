import { describe, expect, test, mock, spyOn, beforeEach, afterEach } from 'bun:test';
import { FakeRedis, storageMock, TEST_CTX, ctxKey, registerTestContainer, unscopedDataKeys } from './fake-redis';

// One change to many transactions at once (app/api/transactions/bulk,
// lib/bulk-edit.ts), end to end through the routes and the Activity tab's own
// read: a category for bank and manual rows together, tags put on and taken
// off, an exclusion; each Undo puts every row back exactly, approvals too, and
// leaves a row changed since as it is; a row changed since the list loaded, or
// one that can't take the change, is named and the rest saved; a write landing
// between the read and the compare-and-set is read again; storage failing part
// way still answers the Undo of what was saved; and what isn't a posted
// transaction of the person's, or an Undo asking for more than the change
// wrote, is refused.

const ctx = TEST_CTX;
process.env.PLAID_ENCRYPTION_KEY = Buffer.alloc(32, 7).toString('base64');
delete process.env.MAX_TXN_BLOB_CHARS;
const DAY = 86_400_000;
const daysAgo = (n: number) => new Date(Date.now() - n * DAY).toISOString().slice(0, 10);

const first: any[] = [];
let cursor = 0;
mock.module('@/lib/plaid', () => ({
  plaidClient: {
    transactionsSync: async (req: any) => ({
      data: {
        added: req.cursor ? [] : first,
        modified: [],
        removed: [],
        accounts: [account('acct_a')],
        next_cursor: `c${++cursor}`,
        has_more: false,
        transactions_update_status: 'HISTORICAL_UPDATE_COMPLETE',
      },
    }),
  },
}));

/** The test double, able to run something just before a script: what
 *  another device does at that moment, or storage failing there. */
class HookedRedis extends FakeRedis {
  beforeEval: ((script: string, keys: string[]) => Promise<void> | void) | null = null;
  override async eval(script: string, keys: string[], args: string[]) {
    const hook = this.beforeEval;
    if (hook) await hook(script, keys);
    return super.eval(script, keys, args);
  }
  override reset(): void {
    this.beforeEval = null;
    super.reset();
  }
}

const fake = new HookedRedis();
afterEach(() => expect(unscopedDataKeys(fake)).toEqual([]));
mock.module('@/lib/storage', () => storageMock(fake));

const { encrypt } = await import('@/lib/crypto');
const { rememberAccounts } = await import('@/lib/last-known');
const { saveManualAccount } = await import('@/lib/manual');
const { addManualTxn, newManualTxn, manualTxnStore } = await import('@/lib/manual-txns');
const { getOverride, setOverride } = await import('@/lib/overrides');
const { clearTransactionsCache } = await import('@/lib/cache');
const { txnAnnotationStore } = await import('@/lib/txn-annotations');
const { ensureTag } = await import('@/lib/tags-store');
const { approvalStore } = await import('@/lib/review-store');
const { approvalInputOf } = await import('@/lib/review-layer');
const { PART_PREFIX } = await import('@/lib/split-rows');
const bulkEditModule = await import('@/lib/bulk-edit');
const { MAX_BULK, openUndo, sealUndo } = bulkEditModule;

function account(id: string) {
  return {
    account_id: id,
    name: 'Card',
    official_name: null,
    type: 'credit',
    subtype: 'credit card',
    mask: '4821',
    balances: { available: null, current: 100, limit: 5000, iso_currency_code: 'USD' },
  };
}
const plaidRow = (id: string, over: Record<string, unknown> = {}) => ({
  transaction_id: id,
  account_id: 'acct_a',
  amount: 6.45,
  iso_currency_code: 'USD',
  date: daysAgo(3),
  name: 'STARBUCKS 1234',
  merchant_name: 'Starbucks',
  pending: false,
  counterparties: [],
  personal_finance_category: { primary: 'FOOD_AND_DRINK', detailed: 'FOOD_AND_DRINK_COFFEE' },
  ...over,
});

const route = async (path: string, method: string, body?: unknown, raw?: string) => {
  const mod: any = await import(`@/app/api/${path}/route`);
  const res = await mod[method](new Request(`http://x/api/${path}`, { method, body: raw ?? (body !== undefined ? JSON.stringify(body) : undefined) }));
  return { status: res.status, body: await res.json() };
};
const listed = async () => (await route('transactions', 'GET')).body.transactions as any[];
const shown = async () => new Map((await listed()).map((t) => [t.transaction_id, t]));
const bulk = (body: unknown) => route('transactions/bulk', 'POST', body);
const undo = (ticket: unknown) => route('transactions/bulk', 'PUT', { undo: ticket });
/** What a sealed Undo holds, as only the server can read it. */
const opened = (body: any) => openUndo(ctx, body.undo) as Promise<any[]>;
const statuses = (body: any) => Object.fromEntries(body.results.map((r: any) => [r.transaction_id, r.status === 'refused' ? `refused: ${r.reason}` : r.status]));
const quietly = async <T>(fn: () => Promise<T>): Promise<T> => {
  const [error, warn] = [console.error, console.warn];
  console.error = console.warn = () => {};
  try {
    return await fn();
  } finally {
    [console.error, console.warn] = [error, warn];
  }
};

let categories: any;
const catId = (name: string) => categories.categories.find((c: any) => c.name === name).id;
const MANUAL = 'manual_6b1f3e2a-1c4d-4e5f-8a9b-0c1d2e3f4a5b';
let typed = '';
let typed2 = '';

beforeEach(async () => {
  fake.reset();
  first.length = 0;
  first.push(
    plaidRow('t_a'),
    plaidRow('t_b', { amount: 12.8, date: daysAgo(4), personal_finance_category: { primary: 'GENERAL_MERCHANDISE', detailed: 'GENERAL_MERCHANDISE_OTHER' } }),
    plaidRow('t_c', { amount: 5.95, date: daysAgo(5) }),
    plaidRow('t_pending', { amount: 7.25, date: daysAgo(1), pending: true })
  );
  (await import('@/lib/deployment')).forgetDeployment();
  await registerTestContainer(fake);
  await fake.hset(ctxKey('plaid:items'), { item_a: JSON.stringify({ item_id: 'item_a', institution_name: 'Chase', encrypted_access_token: await encrypt(ctx, 'token-a') }) });
  await rememberAccounts(ctx, [{ item_id: 'item_a', institution_name: 'Chase', institution_id: null, error: null, accounts: [{ ...account('acct_a'), balance: 100 }] } as any]);
  await saveManualAccount(ctx, { account_id: MANUAL, name: 'Cash', institution_name: 'Wallet', type: 'depository', subtype: 'cash', balance: 50 } as any);
  const t = newManualTxn(MANUAL, { date: daysAgo(2), name: 'Farmers market', amount: 30, currency: 'USD', category: null, note: 'eggs' });
  await addManualTxn(ctx, t);
  typed = t.id;
  const t2 = newManualTxn(MANUAL, { date: daysAgo(6), name: 'Bakery', amount: 8, currency: 'USD', category: 'food and drink', note: null });
  await addManualTxn(ctx, t2);
  typed2 = t2.id;
  categories = (await route('categories', 'GET')).body.categories;
  await listed(); // the first sync
});

describe('a category for many transactions', () => {
  test('bank and manual rows change together, and Undo puts each back exactly as it was', async () => {
    // One bank row with a category of its own already.
    expect((await route('recategorize', 'POST', { transaction_id: 't_b', category_id: catId('transportation') })).status).toBe(200);
    const before = await shown();
    const ids = ['t_a', 't_b', typed, typed2];
    const done = await bulk({ action: 'category', category_id: catId('home improvement'), rows: ids.map((transaction_id) => ({ transaction_id })) });
    expect(done.status).toBe(200);
    expect(statuses(done.body)).toEqual({ t_a: 'saved', t_b: 'saved', [typed]: 'saved', [typed2]: 'saved' });
    expect(done.body.incomplete).toBeUndefined();
    const after = await shown();
    expect(ids.map((id) => after.get(id).category_name)).toEqual(['home improvement', 'home improvement', 'home improvement', 'home improvement']);
    // What the page keeps for its Undo, sealed: the words before and after, nothing more.
    expect(typeof done.body.undo).toBe('string');
    expect(await opened(done.body)).toEqual([
      { kind: 'override', transaction_id: 't_a', before: null, after: 'home improvement' },
      { kind: 'override', transaction_id: 't_b', before: 'transportation', after: 'home improvement' },
      { kind: 'row', transaction_id: typed, account_id: MANUAL, before: null, after: 'home improvement' },
      { kind: 'row', transaction_id: typed2, account_id: MANUAL, before: 'food and drink', after: 'home improvement' },
    ]);

    const undone = await undo(done.body.undo);
    expect(undone.status).toBe(200);
    expect(statuses(undone.body)).toEqual({ t_a: 'restored', t_b: 'restored', [typed]: 'restored', [typed2]: 'restored' });
    const back = await shown();
    // A bank row exactly as it was; a manual row's category as it was (its
    // updated_at moves on, as recategorize's restore moves it).
    expect(back.get('t_a')).toEqual(before.get('t_a'));
    expect(back.get('t_b')).toEqual(before.get('t_b'));
    expect(await getOverride(ctx, 't_a')).toBeNull();
    expect(await getOverride(ctx, 't_b')).toBe('transportation');
    for (const id of [typed, typed2]) {
      expect([back.get(id).category, back.get(id).category_id, back.get(id).category_name]).toEqual([before.get(id).category, before.get(id).category_id, before.get(id).category_name]);
    }

    // Sent again, its answer lost: each is already back, nothing written.
    expect(statuses((await undo(done.body.undo)).body)).toEqual({ t_a: 'already', t_b: 'already', [typed]: 'already', [typed2]: 'already' });
  });

  test('a row already in the category is left unwritten', async () => {
    await route('recategorize', 'POST', { transaction_id: 't_a', category_id: catId('home improvement') });
    const done = await bulk({ action: 'category', category_id: catId('home improvement'), rows: [{ transaction_id: 't_a' }, { transaction_id: 't_c' }] });
    expect(statuses(done.body)).toEqual({ t_a: 'unchanged', t_c: 'saved' });
    expect((await opened(done.body)).map((e: any) => e.transaction_id)).toEqual(['t_c']);
  });

  test('an approved row with no category of its own shows as approved again after Undo', async () => {
    expect((await route('review', 'POST', { action: 'start', today: daysAgo(0), since: daysAgo(10) })).status).toBe(200);
    const row = (await shown()).get('t_a');
    // Approved under a category of its own choosing, not the bank's.
    const approved = await route('review', 'POST', { action: 'approve', items: [{ ...approvalInputOf(row), category_id: catId('transportation') }] });
    expect(approved.status).toBe(200);
    const before = (await shown()).get('t_a');
    expect(before.category_name).toBe('transportation');

    const done = await bulk({ action: 'category', category_id: catId('home improvement'), rows: [{ transaction_id: 't_a' }] });
    expect(statuses(done.body)).toEqual({ t_a: 'saved' });
    expect((await approvalStore.get(ctx, 't_a'))!.category_id).toBe(catId('home improvement'));
    expect((await opened(done.body))[0].approval).toEqual({ id: 't_a', before: catId('transportation'), after: catId('home improvement') });

    expect(statuses((await undo(done.body.undo)).body)).toEqual({ t_a: 'restored' });
    // Through the read: filed where it was approved, not where the change put it.
    expect((await shown()).get('t_a')).toEqual(before);
    expect((await approvalStore.get(ctx, 't_a'))!.category_id).toBe(catId('transportation'));
  });

  test('an approval changed since on another device keeps that change; the row’s own category comes back', async () => {
    await route('review', 'POST', { action: 'start', today: daysAgo(0), since: daysAgo(10) });
    const row = (await shown()).get('t_a');
    await route('review', 'POST', { action: 'approve', items: [{ ...approvalInputOf(row), category_id: catId('transportation') }] });
    const done = await bulk({ action: 'category', category_id: catId('home improvement'), rows: [{ transaction_id: 't_a' }] });
    // Approved again on another device, in another category.
    await approvalStore.update(ctx, 't_a', (a) => ({ ...a!, category_id: catId('general merchandise') }));
    expect(statuses((await undo(done.body.undo)).body)).toEqual({ t_a: 'restored' });
    expect(await getOverride(ctx, 't_a')).toBeNull();
    expect((await approvalStore.get(ctx, 't_a'))!.category_id).toBe(catId('general merchandise'));
  });

  test('a category longer than an edit makes (one a restored download brought back) still comes back', async () => {
    const long = 'groceries and household things bought at the market on the way home from work';
    expect(long.length).toBeGreaterThan(60);
    await setOverride(ctx, 't_a', long);
    await clearTransactionsCache(ctx); // as every write of an override does
    const loaded = await shown();
    expect(loaded.get('t_a').category).toBe(long);
    const done = await bulk({ action: 'category', category_id: catId('home improvement'), rows: [{ transaction_id: 't_a', expect: loaded.get('t_a').category }, { transaction_id: 't_c' }] });
    expect(statuses(done.body)).toEqual({ t_a: 'saved', t_c: 'saved' });
    expect(statuses((await undo(done.body.undo)).body)).toEqual({ t_a: 'restored', t_c: 'restored' });
    expect(await getOverride(ctx, 't_a')).toBe(long);
  });

  test('an approval kept under another id (review_via) follows the change, and comes back', async () => {
    // Approved while pending, kept under the pending row's id.
    await approvalStore.set(ctx, 't_was_pending', { version: 1, approved_at: new Date().toISOString(), amount: 6.45, currency: 'USD', category_id: catId('transportation'), name: 'Starbucks' } as any);
    const done = await bulk({ action: 'category', category_id: catId('home improvement'), rows: [{ transaction_id: 't_a', review_via: 't_was_pending' }] });
    expect(statuses(done.body)).toEqual({ t_a: 'saved' });
    expect((await approvalStore.get(ctx, 't_was_pending'))!.category_id).toBe(catId('home improvement'));
    expect(statuses((await undo(done.body.undo)).body)).toEqual({ t_a: 'restored' });
    expect((await approvalStore.get(ctx, 't_was_pending'))!.category_id).toBe(catId('transportation'));
  });

  test('a row changed on another device since the list loaded is left and named, and the rest are saved', async () => {
    const loaded = await shown();
    // Meanwhile, on another device.
    await route('recategorize', 'POST', { transaction_id: 't_b', category_id: catId('transportation') });
    await route('recategorize', 'POST', { transaction_id: typed2, category_id: catId('transportation') });
    const rows = ['t_a', 't_b', typed, typed2].map((id) => ({ transaction_id: id, expect: loaded.get(id).category ?? null }));
    const done = await bulk({ action: 'category', category_id: catId('home improvement'), rows });
    expect(statuses(done.body)).toEqual({ t_a: 'saved', t_b: 'refused: changed', [typed]: 'saved', [typed2]: 'refused: changed' });
    const refused = done.body.results.find((r: any) => r.transaction_id === 't_b');
    expect(refused.now).toBe('transportation');
    expect(refused.message).toBe('Its category was changed on another device since this list loaded, so it was left as it is there.');
    expect(await getOverride(ctx, 't_b')).toBe('transportation');
    expect((await opened(done.body)).map((e: any) => e.transaction_id)).toEqual(['t_a', typed]);
  });

  test('a write landing between the read and the compare-and-set is read again, and Undo puts back what it wrote over', async () => {
    let landed = false;
    fake.beforeEval = async (script, keys) => {
      if (landed || !script.startsWith('-- nya:repo-update-entries') || !keys[0].endsWith('txn-category-overrides')) return;
      landed = true;
      await setOverride(ctx, 't_a', 'transportation'); // another device, at that moment
    };
    const done = await bulk({ action: 'category', category_id: catId('home improvement'), rows: [{ transaction_id: 't_a' }] });
    expect(landed).toBe(true);
    expect(statuses(done.body)).toEqual({ t_a: 'saved' });
    expect(await opened(done.body)).toEqual([{ kind: 'override', transaction_id: 't_a', before: 'transportation', after: 'home improvement' }]);
    expect(await getOverride(ctx, 't_a')).toBe('home improvement');
    fake.beforeEval = null;

    expect(statuses((await undo(done.body.undo)).body)).toEqual({ t_a: 'restored' });
    expect(await getOverride(ctx, 't_a')).toBe('transportation');
  });

  test('storage failing part way answers what was saved, with its Undo, and the rest not reached', async () => {
    fake.beforeEval = (script, keys) => {
      if (script.startsWith('-- nya:repo-update-entries') && keys[0].includes('manual-transactions')) throw new Error('storage unreachable');
    };
    const done = await quietly(() => bulk({ action: 'category', category_id: catId('home improvement'), rows: [{ transaction_id: 't_a' }, { transaction_id: typed }] }));
    expect(done.status).toBe(200);
    expect(done.body.incomplete).toBe(true);
    expect(statuses(done.body)).toEqual({ t_a: 'saved', [typed]: 'not_reached' });
    expect(await opened(done.body)).toEqual([{ kind: 'override', transaction_id: 't_a', before: null, after: 'home improvement' }]);
    fake.beforeEval = null;
    expect((await manualTxnStore.get(ctx, MANUAL))!.rows.find((r) => r.id === typed)!.category).toBeNull();
    expect(statuses((await undo(done.body.undo)).body)).toEqual({ t_a: 'restored' });
    expect(await getOverride(ctx, 't_a')).toBeNull();
  });

  test('storage failing before anything is saved refuses the change whole', async () => {
    fake.beforeEval = (script, keys) => {
      if (script.startsWith('-- nya:repo-update-entries') && keys[0].endsWith('txn-category-overrides')) throw new Error('storage unreachable');
    };
    const done = await quietly(() => bulk({ action: 'category', category_id: catId('home improvement'), rows: [{ transaction_id: 't_a' }, { transaction_id: typed }] }));
    expect(done.status).toBe(500);
    fake.beforeEval = null;
    expect(await getOverride(ctx, 't_a')).toBeNull();
  });
});

describe('tags and exclusions for many transactions', () => {
  test('a row holding the most tags is refused, the rest saved; Undo takes the tag off again, leaving a row changed since', async () => {
    const tags = [];
    for (let i = 0; i < 21; i++) tags.push((await ensureTag(ctx, { name: `Tag ${i}` })).tag.id);
    expect((await route('transaction-annotations', 'PATCH', { transaction_id: 't_b', add_tags: tags.slice(0, 20) })).status).toBe(200);
    const done = await bulk({ action: 'add_tags', tag_ids: [tags[20]], rows: ['t_a', 't_b', typed].map((transaction_id) => ({ transaction_id })) });
    expect(done.status).toBe(200);
    expect(statuses(done.body)).toEqual({ t_a: 'saved', t_b: 'refused: too_many', [typed]: 'saved' });
    expect(done.body.results.find((r: any) => r.transaction_id === 't_b').message).toBe('A transaction can carry at most 20 tags put on by hand.');
    const after = await shown();
    expect(after.get('t_a').tags).toEqual([tags[20]]);
    expect(after.get(typed).tags).toEqual([tags[20]]);

    // Meanwhile, on another device: t_a is left out of budgets.
    await route('transaction-annotations', 'PATCH', { transaction_id: 't_a', excluded: true });
    const undone = await undo(done.body.undo);
    expect(statuses(undone.body)).toEqual({ t_a: 'refused: changed', [typed]: 'restored' });
    expect(await txnAnnotationStore.get(ctx, typed)).toBeNull(); // nothing was said about it before
    expect(await txnAnnotationStore.get(ctx, 't_a')).toMatchObject({ excluded: true, tags: [tags[20]] });
  });

  test('taking a tag off records it as taken off, and Undo brings the record back exactly', async () => {
    const work = (await ensureTag(ctx, { name: 'Work' })).tag.id;
    await route('transaction-annotations', 'PATCH', { transaction_id: 't_a', add_tags: [work], note: 'client lunch' });
    const before = await txnAnnotationStore.get(ctx, 't_a');
    const done = await bulk({ action: 'remove_tags', tag_ids: [work], rows: [{ transaction_id: 't_a' }, { transaction_id: 't_c' }] });
    expect(statuses(done.body)).toEqual({ t_a: 'saved', t_c: 'saved' });
    expect(await txnAnnotationStore.get(ctx, 't_a')).toMatchObject({ untagged: [work], note: 'client lunch' });
    expect((await txnAnnotationStore.get(ctx, 't_a'))!.tags).toBeUndefined();
    // The note stays out of what the page keeps.
    expect(JSON.stringify(await opened(done.body))).not.toContain('client lunch');

    // Taken off again: already as asked.
    expect(statuses((await bulk({ action: 'remove_tags', tag_ids: [work], rows: [{ transaction_id: 't_a' }] })).body)).toEqual({ t_a: 'unchanged' });

    expect(statuses((await undo(done.body.undo)).body)).toEqual({ t_a: 'restored', t_c: 'restored' });
    expect(await txnAnnotationStore.get(ctx, 't_a')).toEqual(before);
    expect(await txnAnnotationStore.get(ctx, 't_c')).toBeNull();
  });

  test('a tag made as it is typed is put on every row', async () => {
    const done = await bulk({ action: 'add_tags', tag_ids: [], new_tag: 'Lisbon trip', rows: [{ transaction_id: 't_a' }, { transaction_id: 't_c' }] });
    expect(done.status).toBe(200);
    expect(done.body.created_tag.name).toBe('Lisbon trip');
    const after = await shown();
    expect([after.get('t_a').tags, after.get('t_c').tags]).toEqual([[done.body.created_tag.id], [done.body.created_tag.id]]);
  });

  test('include puts excluded rows back in, and its Undo leaves them out again', async () => {
    await bulk({ action: 'exclude', rows: [{ transaction_id: 't_a' }, { transaction_id: 't_c' }] });
    const before = await txnAnnotationStore.get(ctx, 't_a');
    const done = await bulk({ action: 'include', rows: [{ transaction_id: 't_a' }, { transaction_id: 't_c' }] });
    expect(statuses(done.body)).toEqual({ t_a: 'saved', t_c: 'saved' });
    expect((await shown()).get('t_a').excluded).toBeFalsy();
    expect((await txnAnnotationStore.get(ctx, 't_a'))!.excluded).toBe(false);
    expect(statuses((await undo(done.body.undo)).body)).toEqual({ t_a: 'restored', t_c: 'restored' });
    expect(await txnAnnotationStore.get(ctx, 't_a')).toEqual(before);
    expect((await shown()).get('t_c').excluded).toBe(true);
  });

  test('exclude and its Undo: every row left out, then each record back exactly', async () => {
    await route('transaction-annotations', 'PATCH', { transaction_id: 't_a', note: 'a long note about this one' });
    const before = await txnAnnotationStore.get(ctx, 't_a');
    const done = await bulk({ action: 'exclude', rows: [{ transaction_id: 't_a' }, { transaction_id: 't_c' }, { transaction_id: typed }] });
    expect(statuses(done.body)).toEqual({ t_a: 'saved', t_c: 'saved', [typed]: 'saved' });
    const after = await shown();
    expect([after.get('t_a').excluded, after.get('t_c').excluded, after.get(typed).excluded]).toEqual([true, true, true]);
    expect(statuses((await bulk({ action: 'exclude', rows: [{ transaction_id: 't_a' }] })).body)).toEqual({ t_a: 'unchanged' });

    expect(statuses((await undo(done.body.undo)).body)).toEqual({ t_a: 'restored', t_c: 'restored', [typed]: 'restored' });
    expect(await txnAnnotationStore.get(ctx, 't_a')).toEqual(before);
    expect(await txnAnnotationStore.get(ctx, 't_c')).toBeNull();
    expect((await shown()).get('t_a').excluded).toBeFalsy();
  });
});

describe('many rows, past one batch of sixteen', () => {
  test('storage failing in the second batch answers the first sixteen with their Undo, and it puts them back', async () => {
    const ids: string[] = [];
    for (let i = 0; i < 20; i++) {
      const t = newManualTxn(MANUAL, { date: daysAgo(7), name: `Coffee ${i}`, amount: 3 + i, currency: 'USD', category: null, note: null });
      await addManualTxn(ctx, t);
      ids.push(t.id);
    }
    let batches = 0;
    fake.beforeEval = (script, keys) => {
      if (script.startsWith('-- nya:repo-update-entries') && keys[0].endsWith('transaction-annotations') && ++batches === 2) throw new Error('storage unreachable');
    };
    const done = await quietly(() => bulk({ action: 'exclude', rows: ids.map((transaction_id) => ({ transaction_id })) }));
    fake.beforeEval = null;
    expect(done.status).toBe(200);
    expect(done.body.incomplete).toBe(true);
    const by = statuses(done.body);
    expect(ids.slice(0, 16).every((id) => by[id] === 'saved')).toBe(true);
    expect(ids.slice(16).every((id) => by[id] === 'not_reached')).toBe(true);
    expect((await opened(done.body)).map((e: any) => e.transaction_id)).toEqual(ids.slice(0, 16));
    for (const id of ids.slice(16)) expect(await txnAnnotationStore.get(ctx, id)).toBeNull();

    const undone = await undo(done.body.undo);
    expect(Object.values(statuses(undone.body))).toEqual(Array(16).fill('restored'));
    for (const id of ids) expect(await txnAnnotationStore.get(ctx, id)).toBeNull();
  });

  test('a record that can’t be read fails alone; the rest of its batch is saved', async () => {
    await fake.hset(ctxKey('transaction-annotations'), { t_c: 'not a sealed value' });
    const done = await quietly(() => bulk({ action: 'exclude', rows: [{ transaction_id: 't_a' }, { transaction_id: 't_c' }, { transaction_id: typed }] }));
    expect(statuses(done.body)).toEqual({ t_a: 'saved', t_c: 'refused: unreadable', [typed]: 'saved' });
    expect(await fake.hget(ctxKey('transaction-annotations'), 't_c')).toBe('not a sealed value');
  });
});

describe('parts failing', () => {
  const approved = (category_id: string) => ({ version: 1, approved_at: new Date().toISOString(), amount: 6.45, currency: 'USD', category_id, name: 'Starbucks' }) as any;
  const overrideEntry = (id: string, approval: boolean) => ({
    kind: 'override' as const,
    transaction_id: id,
    before: null,
    after: 'home improvement',
    ...(approval ? { approval: { id, before: catId('transportation'), after: catId('home improvement') } } : {}),
  });

  test('approvals failing after a row is put back answer what was done, in every batch', async () => {
    await setOverride(ctx, 't_a', 'home improvement');
    // t_a comes back; sixteen more were back already (an Undo sent again).
    const entries = [overrideEntry('t_a', true), ...Array.from({ length: 16 }, (_, i) => overrideEntry(`t_n${i}`, true))];
    fake.beforeEval = (_script, keys) => {
      if (keys[0].endsWith('transaction-approvals')) throw new Error('storage unreachable');
    };
    const undone = await quietly(async () => undo(await sealUndo(ctx, entries)));
    fake.beforeEval = null;
    expect(undone.status).toBe(200);
    expect(undone.body.incomplete).toBe(true);
    expect(new Set(Object.values(statuses(undone.body)))).toEqual(new Set(['not_reached']));
    expect(await getOverride(ctx, 't_a')).toBeNull();
  });

  test('an approval that can’t be read is left as it is; the rest come back', async () => {
    await setOverride(ctx, 't_a', 'home improvement');
    await setOverride(ctx, 't_c', 'home improvement');
    await approvalStore.set(ctx, 't_a', approved(catId('home improvement')));
    await fake.hset(ctxKey('transaction-approvals'), { t_c: 'not a sealed value' });
    const undone = await quietly(async () => undo(await sealUndo(ctx, [overrideEntry('t_a', true), overrideEntry('t_c', true)])));
    expect(undone.body.incomplete).toBeUndefined();
    expect(statuses(undone.body)).toEqual({ t_a: 'restored', t_c: 'restored' });
    expect((await approvalStore.get(ctx, 't_a'))!.category_id).toBe(catId('transportation'));
    expect(await fake.hget(ctxKey('transaction-approvals'), 't_c')).toBe('not a sealed value');
    expect(await getOverride(ctx, 't_c')).toBeNull();
  });

  test('an Undo that can’t be sealed still answers what was saved', async () => {
    const seal = spyOn(bulkEditModule, 'sealUndo').mockRejectedValue(new Error('key store unreachable'));
    try {
      const done = await quietly(() => bulk({ action: 'exclude', rows: [{ transaction_id: 't_a' }] }));
      expect(done.status).toBe(200);
      expect(statuses(done.body)).toEqual({ t_a: 'saved' });
      expect(done.body.undo).toBeNull();
      expect(done.body.undo_unavailable).toBe(true);
    } finally {
      seal.mockRestore();
    }
  });

  test('an override under a key the deployment no longer has fails the change, not the row', async () => {
    const sealedAway = 'A'.repeat(44); // a value under the original key, as a replaced key reads it
    await fake.hset(ctxKey('txn-category-overrides'), { t_a: sealedAway });
    const done = await quietly(() => bulk({ action: 'category', category_id: catId('home improvement'), rows: [{ transaction_id: 't_a' }, { transaction_id: 't_c' }] }));
    expect(done.status).toBeGreaterThanOrEqual(500);
    expect(await fake.hget(ctxKey('txn-category-overrides'), 't_a')).toBe(sealedAway);
    expect(await getOverride(ctx, 't_c')).toBeNull();
  });
});

describe('what the route refuses', () => {
  test('a pending row and one no longer stored are named; a part of a split refuses the request', async () => {
    const done = await bulk({ action: 'exclude', rows: [{ transaction_id: 't_a' }, { transaction_id: 't_pending' }, { transaction_id: 't_gone' }] });
    expect(statuses(done.body)).toEqual({ t_a: 'saved', t_pending: 'refused: pending', t_gone: 'refused: gone' });
    expect(await txnAnnotationStore.get(ctx, 't_pending')).toBeNull();
    expect(await txnAnnotationStore.get(ctx, 't_gone')).toBeNull();

    const part = await bulk({ action: 'exclude', rows: [{ transaction_id: `${PART_PREFIX}abc` }] });
    expect(part.status).toBe(400);
  });

  test('too many rows, a field another action takes, or no rows at all', async () => {
    const many = Array.from({ length: MAX_BULK + 1 }, (_, i) => ({ transaction_id: `t_${i}` }));
    expect((await bulk({ action: 'exclude', rows: many })).status).toBe(400);
    expect((await bulk({ action: 'exclude', category_id: catId('home improvement'), rows: [{ transaction_id: 't_a' }] })).status).toBe(400);
    expect((await bulk({ action: 'exclude', rows: [{ transaction_id: 't_a', expect: 'x' }] })).status).toBe(400);
    expect((await bulk({ action: 'exclude', rows: [] })).status).toBe(400);
    // A category none has, as recategorize answers it.
    expect((await bulk({ action: 'category', category_id: 'nope', rows: [{ transaction_id: 't_a' }] })).status).toBe(404);
    expect(await getOverride(ctx, 't_a')).toBeNull();
  });

  test('only an Undo the server sealed is taken, and what it holds is checked again', async () => {
    await route('transaction-annotations', 'PATCH', { transaction_id: 't_a', note: 'mine' });
    const done = await bulk({ action: 'exclude', rows: [{ transaction_id: 't_a' }] });
    const [entry] = await opened(done.body);
    const sealed = done.body.undo as string;
    // Made up by a page: as it was answered, but unsealed, or with a null
    // before that would take the whole record away.
    expect((await undo([entry])).status).toBe(400);
    expect((await undo([{ ...entry, before: null }])).status).toBe(400);
    // Garbled.
    const garbled = await undo(sealed.slice(0, -4) + (sealed.endsWith('AAAA') ? 'BBBB' : 'AAAA'));
    expect([garbled.status, garbled.body.error]).toEqual([400, 'That Undo can’t be read, so nothing was changed. Change the transactions back from their rows.']);
    // Sealed, yet asking for more than a change writes: a note, tags in an
    // exclusion's Undo, an override's Undo aimed at a manual row.
    const now = new Date().toISOString();
    expect((await undo(await sealUndo(ctx, [{ ...entry, before: { excluded: false, note: 'not mine', updated_at: now } as any }]))).status).toBe(400);
    expect((await undo(await sealUndo(ctx, [{ ...entry, before: { tags: [], updated_at: now } as any }]))).status).toBe(400);
    expect((await undo(await sealUndo(ctx, [{ kind: 'override', transaction_id: typed, before: null, after: 'x' }]))).status).toBe(400);
    expect(await txnAnnotationStore.get(ctx, 't_a')).toMatchObject({ excluded: true, note: 'mine' });
    // Sealed for another container: never this one's.
    const elsewhere = await sealUndo({ container: '9c1d2e3f-4a5b-4c6d-8e7f-0a1b2c3d4e5f' } as any, [entry]);
    expect((await undo(elsewhere)).status).toBe(400);
    // The real one still works.
    expect(statuses((await undo(sealed)).body)).toEqual({ t_a: 'restored' });
  });
});
