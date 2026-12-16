import { describe, expect, test, mock, beforeEach, afterEach } from 'bun:test';
import { FakeRedis, storageMock, TEST_CTX, ctxKey, registerTestContainer, unscopedDataKeys } from './fake-redis';

// The weekly summary's review count, gathered from what is stored
// (lib/weekly-summary/gather.ts): with the review queue on, the transactions
// waiting for review, whatever their week, as Home's Needs attention counts
// them; with it off, none. The outside UX review of Dec 8 found the summary
// saying "Nothing needs your attention this week." while Home listed
// transactions to review.

process.env.PLAID_ENCRYPTION_KEY = Buffer.alloc(32, 7).toString('base64');
delete process.env.MAX_TXN_BLOB_CHARS;
mock.module('@/lib/plaid', () => ({
  plaidClient: new Proxy(
    {},
    {
      get: () => async () => {
        throw new Error('Plaid must not be called');
      },
    }
  ),
}));

const fake = new FakeRedis({ deserialize: true });
afterEach(() => expect(unscopedDataKeys(fake)).toEqual([]));
mock.module('@/lib/storage', () => storageMock(fake));

const { encrypt } = await import('@/lib/crypto');
const { encodeJsonBlob } = await import('@/lib/blob');
const { saveItem } = await import('@/lib/storage');
const { forgetDeployment } = await import('@/lib/deployment');
const { assembleBankRows, finishActivity } = await import('@/lib/activity');
const { approve, startReview, stopReview } = await import('@/lib/review-store');
const { approvalInputOf, countToReview } = await import('@/lib/review-layer');
const { gatherWeekly } = await import('@/lib/weekly-summary/gather');
const { composeWeekly } = await import('@/lib/weekly-summary/compose');
const { isUnread } = await import('@/lib/weekly-summary/content');

const ctx = TEST_CTX;
const DAY = 86_400_000;
const daysAgo = (n: number) => new Date(Date.now() - n * DAY).toISOString().slice(0, 10);

function bankTxn(id: string, days: number, amount: number) {
  return {
    transaction_id: id,
    pending_transaction_id: null,
    account_id: 'acc_chk',
    amount,
    iso_currency_code: 'USD',
    unofficial_currency_code: null,
    date: daysAgo(days),
    authorized_date: null,
    authorized_datetime: null,
    datetime: null,
    name: `MARKET ${id}`,
    merchant_name: null,
    merchant_entity_id: null,
    website: null,
    logo_url: null,
    personal_finance_category: null,
    personal_finance_category_icon_url: null,
    pending: false,
    payment_channel: 'in store',
    transaction_code: null,
    transaction_type: null,
    check_number: null,
    account_owner: null,
    location: null,
    payment_meta: null,
    counterparties: [],
    category: 'general merchandise',
    account_name: 'Checking',
    institution_name: 'Chase',
  };
}

// Two from after the queue's first day (day 20), weeks apart, and one before it.
const ROWS = [bankTxn('b_recent', 2, 40), bankTxn('b_older', 15, 25), bankTxn('b_before', 28, 10)];

beforeEach(async () => {
  fake.reset();
  forgetDeployment();
  await registerTestContainer(fake);
  await saveItem(ctx, { item_id: 'item_chase', institution_name: 'Chase', encrypted_access_token: await encrypt(ctx, 'access-sandbox-chase') });
  await fake.hset(ctxKey('accounts:meta'), {
    item_chase: await encrypt(
      ctx,
      JSON.stringify([{ account_id: 'acc_chk', name: 'Checking', official_name: null, mask: '1111', type: 'depository', subtype: 'checking', limit: null, currency: 'USD' }])
    ),
  });
  await fake.set(
    ctxKey('txns:item_chase'),
    await encodeJsonBlob(ctx, {
      schema_version: 2,
      cursor: 'c1',
      accounts: { acc_chk: { name: 'Checking', official_name: null, type: 'depository', subtype: 'checking', mask: '1111', balances: null } },
      txns: Object.fromEntries(ROWS.map((t) => [t.transaction_id, t])),
      synced_at: new Date().toISOString(),
    })
  );
});

const gather = () => gatherWeekly(ctx, { now: Date.now(), timeZone: 'UTC', weekday: 1 });
/** The rows Home counts, as the Activity tab has them. */
async function homeRows() {
  const bank = await assembleBankRows(ctx, { sync: false, readOnly: true, withAccountIds: true });
  return (await finishActivity(ctx, bank.payload, bank.hidden)).transactions;
}

describe('the weekly summary counts what waits for review, as Home does', () => {
  test('with the queue off, none, and nothing asks for review', async () => {
    const facts = await gather();
    expect(facts.review).toBe(0);
    expect(composeWeekly(facts, { link: null, unsubscribe: null, requested: false, schedule: 1, now: Date.now() }).text).not.toContain('to review');
  });

  test('with it on, every transaction from its first day waiting, this week’s or not, and one approved no longer', async () => {
    await startReview(ctx, daysAgo(20));
    const facts = await gather();
    expect(facts.review).toBe(2);
    expect(facts.review).toBe(countToReview(await homeRows()));
    const { text } = composeWeekly(facts, { link: null, unsubscribe: null, requested: false, schedule: 1, now: Date.now() });
    expect(text).toContain('\n\n2 transactions to review.\n\n');
    expect(text).not.toContain('Nothing needs your attention');

    const recent = (await homeRows()).find((t) => t.transaction_id === 'b_recent')!;
    await approve(ctx, [approvalInputOf(recent)]);
    expect((await gather()).review).toBe(1);
    expect(countToReview(await homeRows())).toBe(1);

    await stopReview(ctx);
    expect((await gather()).review).toBe(0);
  });

  // Never a guess: what can't be read marks nothing to review, so a count of
  // 0 would read as nothing needing the person.
  const DAMAGED = 'not-ciphertext-but-long-enough-to-be-tried';
  const quietly = async <T>(fn: () => Promise<T>): Promise<T> => {
    const error = console.error;
    console.error = () => {};
    try {
      return await fn();
    } finally {
      console.error = error;
    }
  };

  test('the queue’s settings that can’t be read: left out, and the email says some data couldn’t be read', async () => {
    await fake.set(ctxKey('review-settings'), DAMAGED);
    const facts = await quietly(gather);
    expect(isUnread(facts.review)).toBe(true);
    const { text } = composeWeekly(facts, { link: null, unsubscribe: null, requested: false, schedule: 1, now: Date.now() });
    expect(text).toContain("Some of your data couldn't be read, so part of this summary is left out.");
    expect(text).not.toContain('Nothing needs your attention');
  });

  test('with the queue on, an approval that can’t be read leaves the count out; with it off, it changes nothing', async () => {
    await startReview(ctx, daysAgo(20));
    await fake.hset(ctxKey('transaction-approvals'), { b_recent: DAMAGED });
    expect(isUnread((await quietly(gather)).review)).toBe(true);
    await stopReview(ctx);
    expect((await quietly(gather)).review).toBe(0);
  });
});
