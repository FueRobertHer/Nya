import { describe, expect, test, mock, beforeEach, afterEach } from 'bun:test';
import { factsAbout } from './facts-about';
import { FakeRedis, storageMock, TEST_CTX, ctxKey, testKey, registerTestContainer, unscopedDataKeys } from './fake-redis';
import { seedOld, TXNS } from './restore-fixture';
import { clerk } from './clerk-mock';

// Bringing a download back through the routes (app/api/user-restore and its
// batch route), as the page does it (lib/user-restore/file.ts collect and
// previewOf, lib/user-restore/send.ts): a real download of a seeded container
// (test/restore-fixture.ts), read, planned and checked, started, sent in
// batches and finished into an empty container, then downloaded again and
// compared part by part; Activity before and after the bank is connected
// again; and each route's refusals, an interrupted restore and its resume,
// undo, emptying, and what stays in the container.

process.env.PLAID_ENCRYPTION_KEY = Buffer.alloc(32, 7).toString('base64');
process.env.APP_PASSWORD = 'hunter2';
process.env.RESTORE_UNDO_PAUSE_MS = '0';

const fake = new FakeRedis({ deserialize: true });
afterEach(() => expect(unscopedDataKeys(fake)).toEqual([]));
mock.module('@/lib/storage', () => storageMock(fake));

const { collect, previewOf } = await import('@/lib/user-restore/file');
const { startBody, startRestore, sendBatches, finishRestore, RestoreStopped, NOT_THE_FILE } = await import('@/lib/user-restore/send');
const { newUserRestoreId, restoredId, MAX_BATCH_BODY } = await import('@/lib/user-restore/ids');
const { userRestoreStore, restoredTxnStore, restoredAccountsStore, startsCount, STARTS_PER_DAY } = await import('@/lib/user-restore/store');
const { scanAccount } = await import('@/lib/user-restore/empty');
const { planFactsStore } = await import('@/lib/plan-copies');
const { restoreUnfinished } = await import('@/lib/user-restore/restored');
const { forgetEpochs } = await import('@/lib/sessions');
const { encrypt } = await import('@/lib/crypto');
const { saveItem } = await import('@/lib/storage');
const { saveManualAccount } = await import('@/lib/manual');
const { linkAccounts } = await import('@/lib/links');
const { reportSettingsStore } = await import('@/lib/report/store');
const lifecycleRoute = await import('@/app/api/account-lifecycle/route');
const linksRoute = await import('@/app/api/account-links/route');
const { earlierNames } = await import('@/lib/earlier-names');
const { unreadableNotes, canUndo } = await import('@/components/restore-state');
const { EXPORTED, holdClockAfterExport, sent, fetcher, call, downloadText, sourceOf, planned, restoreAll, activity, rowsOf, hold, connectAgain } = await import('./restore-run');
holdClockAfterExport();
type Source = import('./restore-run').Source;

const ctx = TEST_CTX;
const OTHER = { container: '9c1d2e3f-4a5b-4c6d-8e7f-0a1b2c3d4e5f' } as typeof TEST_CTX;

/** Every key the fake holds, with its value(s) as stored. */
function snapshot(prefix = ''): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of (fake as any).strings as Map<string, string>) if (k.startsWith(prefix)) out[k] = v;
  for (const [k, h] of (fake as any).hashes as Map<string, Map<string, string>>) if (k.startsWith(prefix)) out[k] = Object.fromEntries(h);
  return out;
}

// The old copy: its download, and what Activity showed there.
fake.reset();
await registerTestContainer(fake);
await seedOld(fake, ctx);
const OLD = { text: await downloadText(EXPORTED), activity: rowsOf(await activity()) };

beforeEach(async () => {
  fake.reset();
  forgetEpochs();
  await registerTestContainer(fake);
  process.env.RESTORE_ENABLED = '1';
});

/** A book of restored rows, as another account's. */
const moved = (book: any, account_id: string) => ({
  ...book,
  account_id,
  rows: book.rows.map((r: any) => ({ ...r, account_id, bank: { ...r.bank, account_id } })),
});

const differing = (a: Record<string, unknown>, b: Record<string, unknown>) =>
  [...new Set([...Object.keys(a), ...Object.keys(b)])].filter((k) => JSON.stringify(a[k]) !== JSON.stringify(b[k])).sort();

/** What `fn` asks, with the shared password instead of Clerk: Clerk's keys
 *  taken away and nobody signed in with it while it runs, then put back. Only
 *  the shared password asks for the password again (lib/fresh-sign-in.ts);
 *  with Clerk, which every test here runs with, a fresh sign-in is Clerk's
 *  own reverification (`clerk.reverified`). */
async function withPassword<T>(fn: () => Promise<T>): Promise<T> {
  const names = ['NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY', 'CLERK_SECRET_KEY'] as const;
  const keys = names.map((name) => process.env[name]);
  const signedIn = clerk.signedIn;
  for (const name of names) delete process.env[name];
  clerk.signedIn = null;
  try {
    return await fn();
  } finally {
    names.forEach((name, i) => {
      if (keys[i] === undefined) delete process.env[name];
      else process.env[name] = keys[i];
    });
    clerk.signedIn = signedIn;
  }
}

/** What `fn` asks, with a Clerk sign-in that isn't fresh, then a fresh one again. */
async function stale<T>(fn: () => Promise<T>): Promise<T> {
  clerk.reverified = false;
  try {
    return await fn();
  } finally {
    clerk.reverified = true;
  }
}

describe('a round trip', () => {
  test('everything comes back as the download had it, but the bank connection, whose posted rows come back held under their own ids', async () => {
    const record = await restoreAll(OLD.text);
    expect(record).toMatchObject({ status: 'finished', done: record.plan.batches, earlier: [], without: {} });
    expect(Date.parse(record.undo_until!) - Date.parse(record.finished_at!)).toBe(7 * 86_400_000);
    expect(record.left_out).toEqual({ pending_transactions: 1, 'category_overrides:pending': 1, 'transaction-annotations:pending': 1, 'transaction-groups:pending': 1 });

    const a = JSON.parse(OLD.text);
    const b = JSON.parse(await downloadText(new Date()));
    expect(differing(a, b)).toEqual(
      [
        'exported_at',
        'institutions',
        'accounts',
        'transactions',
        'category_overrides',
        'restored-accounts',
        'restored-transactions',
        'transaction-annotations',
        'transaction-approvals',
        'transaction-groups',
        'transaction-splits',
        'user-restore',
      ].sort()
    );
    // No connection: its accounts are earlier ones, each as the download had
    // it but what only the bank's own store held (the limit), its currency
    // kept in its directory entry; the card, which the old copy hadn't
    // listed yet, is listed from its days.
    expect(b.institutions).toEqual([]);
    const accounts = new Map<string, any>(b.accounts.map((x: any) => [x.account_id, x]));
    for (const x of a.accounts) {
      const y = accounts.get(x.account_id);
      const restored = x.account_id === 'acc_chk' || x.account_id === 'acc_card';
      expect(y).toEqual(
        restored
          ? { ...x, connected: false, credit_limit: null, ...(x.account_id === 'acc_card' ? { first_seen: '2025-12-30', last_seen: '2026-10-06' } : {}) }
          : x
      );
    }
    // The bank's posted rows, whole, under their restored ids; the pending
    // one and what was said only about it left out.
    expect(b.transactions).toEqual([]);
    const posted = a.transactions.filter((t: any) => !t.pending);
    const restored = b['restored-transactions'].flatMap((e: any) => e.value.rows);
    expect(restored.map((r: any) => r.id).sort()).toEqual(posted.map((t: any) => restoredId(t.transaction_id)).sort());
    for (const r of restored) expect(r.bank).toEqual(TXNS[r.bank.transaction_id as keyof typeof TXNS]);
    expect(b['restored-accounts'].map((e: any) => [e.id, e.value.institution_name, e.value.rows])).toEqual([
      ['acc_card', 'Chase', { first: '2026-01-03', last: '2026-01-03', count: 1, books: 1 }],
      ['acc_chk', 'Chase', { first: '2025-11-20', last: '2026-01-04', count: 3, books: 1 }],
    ]);
    const rekeyed = (list: any[], key = 'id') => list.filter((x) => x[key] !== 't_pending').map((x) => ({ ...x, [key]: restoredId(x[key]) }));
    expect(b.category_overrides).toEqual(rekeyed(a.category_overrides, 'transaction_id'));
    expect(b['transaction-annotations']).toEqual(rekeyed(a['transaction-annotations']));
    expect(b['transaction-splits']).toEqual(rekeyed(a['transaction-splits']));
    // The pending row's approval stays, under its restored id: the posted row
    // that replaced it is approved by it (lib/review-store.ts).
    expect(b['transaction-approvals']).toEqual(a['transaction-approvals'].map((x: any) => ({ ...x, id: restoredId(x.id) })));
    // A group left with one member is no group.
    expect(b['transaction-groups']).toEqual([{ ...a['transaction-groups'][0], value: { ...a['transaction-groups'][0].value, members: ['t_card', 't_coffee'].map(restoredId) } }]);
    expect(b['user-restore']).toMatchObject({ id: record.id, status: 'finished', source: { exported_at: EXPORTED.toISOString(), version: 2, protected: false } });
  });

  test('the restored copy’s own download brings it all back again, with the restore before it recorded', async () => {
    const first = await restoreAll(OLD.text);
    const second = await downloadText(new Date());
    fake.reset();
    forgetEpochs();
    await registerTestContainer(fake);
    const again = await restoreAll(second);
    expect(again.earlier).toEqual([{ exported_at: EXPORTED.toISOString(), restored_at: first.started_at }]);
    const b = JSON.parse(second);
    const c = JSON.parse(await downloadText(new Date()));
    expect(differing(b, c)).toEqual(['exported_at', 'user-restore']);
  });

  test('Activity: the bank’s rows held until their account is linked, and said so; no total recorded meanwhile', async () => {
    await restoreAll(OLD.text);
    const held = await activity();
    expect(rowsOf(held)).toEqual([['manual-txn:00000000-0000-4000-8000-000000000001', '2026-02-01', 120, 'Home', null, null]]);
    expect((held as any).incomplete).toEqual([{ institution_name: 'Chase', coverage: 'held', from: '2025-11-20', to: '2026-01-04' }]);
    expect(await hold()).toEqual({ unfinished: false, waiting: [{ institution_name: 'Chase', last: '2026-01-04' }], unreadable: false, history_last: '2026-01-04' });
  });

  test('connected again and linked: each restored row counts once, the bank’s own taking its place where its window reaches, with what was said', async () => {
    await restoreAll(OLD.text);
    await connectAgain(fake);
    // Not linked yet: the new connection's rows alone.
    expect(rowsOf(await activity()).map((r) => r[0])).toEqual(['n_new', 'manual-txn:00000000-0000-4000-8000-000000000001', 'n_gas', 'n_card', 'n_coffee']);
    await linkAccounts(ctx, 'acc_chk', 'new_chk', {});
    await linkAccounts(ctx, 'acc_card', 'new_card', {});
    const linked = await activity();
    // As the old copy showed them: the group of the coffee and the (hidden)
    // card's books, the split of the old grocery, now older than the bank's
    // window, and the gas, whose bank row is sent again; with one new row.
    expect(rowsOf(linked)).toEqual([['n_new', '2026-02-01', 9.99, 'food and drink', null, null], ...OLD.activity.map((r) => (r[0] === 't_posted' ? ['n_gas', ...r.slice(1)] : r))]);
    expect((linked as any).incomplete).toEqual([]);
    expect((await hold()).waiting).toEqual([]);
  });

  test('the transactions CSV and a linked account’s statement say the rows brought back are in the JSON download only', async () => {
    await restoreAll(OLD.text);
    const { collectUserData, buildUserExport, exportFile } = await import('@/lib/user-export');
    const { ofxFile } = await import('@/lib/ofx-export');
    const note = (what: string) => `The transactions a download brought back from Chase are in the JSON download only (restored-transactions): ${what} doesn’t list them yet.`;
    const doc = buildUserExport(await collectUserData({ ctx, userId: 'user_me' }), new Date());
    expect(exportFile(doc, 'transactions-csv').notes).toContain(note('this CSV'));
    expect(exportFile(doc, 'balances-csv').notes.join(' ')).not.toContain('restored-transactions');
    await connectAgain(fake);
    await linkAccounts(ctx, 'acc_chk', 'new_chk', {});
    const data = await collectUserData({ ctx, userId: 'user_me' });
    const statement = ofxFile(data, buildUserExport(data, new Date()), 'new_chk', new Date());
    expect('file' in statement ? statement.file.notes : []).toContain(note('this statement'));
    const card = ofxFile(data, buildUserExport(data, new Date()), 'new_card', new Date());
    expect('file' in card ? card.file.notes.join(' ') : '').not.toContain('restored-transactions');
  });

  test('or not connected again: stopping following each restored account lets the totals go on', async () => {
    await restoreAll(OLD.text);
    for (const account_id of ['acc_chk', 'acc_card']) {
      const res = await lifecycleRoute.POST(new Request('http://localhost/api/account-lifecycle', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ account_id, state: 'untracked', from: '2026-01-05' }) }));
      expect(res.status).toBe(200);
    }
    expect((await hold()).waiting).toEqual([]);
  });
});

describe('the routes', () => {
  test('off unless RESTORE_ENABLED=1: what is recorded is still said, and still undone; the rest refused', async () => {
    const record = await restoreAll(OLD.text);
    delete process.env.RESTORE_ENABLED;
    const state = await call('GET', '/api/user-restore');
    expect(state.status).toBe(200);
    expect(state.body).toMatchObject({ enabled: false, demo: false, record_unreadable: false, accounts_unreadable: { entries: [], ends: false }, record: { id: record.id, status: 'finished' } });
    // What the card's next steps name: each restored account still waiting.
    expect(state.body.waiting).toEqual([
      { account_id: 'acc_chk', institution_name: 'Chase', name: 'Checking', mask: '1111', last: '2026-01-04' },
      { account_id: 'acc_card', institution_name: 'Chase', name: 'Sapphire', mask: '2222', last: '2026-01-03' },
    ]);
    expect((await call('POST', '/api/user-restore', { action: 'empty', confirm: 'empty my account', password: 'hunter2' })).status).toBe(403);
    expect((await call('POST', `/api/user-restore/batch?restore_id=${record.id}&finish=1`)).status).toBe(403);
    expect((await call('POST', '/api/user-restore/batch?check=1&exported=2026-10-06', '{"part":"store:tags","records":[]}')).status).toBe(403);
    expect((await call('DELETE', '/api/user-restore', { restore_id: record.id, confirm: true, password: 'hunter2' })).status).toBe(200);
    expect((await call('GET', '/api/user-restore')).body.record).toBeNull();
  });

  test('a restored account’s entry or end that can’t be read is said apart from the record: totals hold, and emptying isn’t the answer', async () => {
    await restoreAll(OLD.text);
    await fake.hset(ctxKey('account-lifecycle'), { acc_chk: 'not a value Nya wrote' });
    expect((await call('GET', '/api/user-restore')).body).toMatchObject({ record_unreadable: false, accounts_unreadable: { entries: [], ends: true }, record: { status: 'finished' } });
    expect((await hold()).unreadable).toBe(true);
    await fake.hdel(ctxKey('account-lifecycle'), 'acc_chk');
    // Named as the Earlier accounts list names them, so the one to forget is
    // the one meant: the card's books, listed; the checking account, which
    // an earlier one is linked to, isn't until that link goes.
    await fake.hset(ctxKey('restored-accounts'), { acc_card: 'not a value Nya wrote', acc_chk: 'not a value Nya wrote' });
    const named = (await call('GET', '/api/user-restore')).body;
    expect(named).toMatchObject({ record_unreadable: false, accounts_unreadable: { ends: false, unnamed: false, broken_links: false } });
    expect(named.accounts_unreadable.entries).toEqual([
      { account_id: 'acc_card', label: 'Chase Sapphire ••2222', listed: { name: 'Chase Sapphire ••2222', first: expect.any(String), last: expect.any(String) }, unlisted: null },
      { account_id: 'acc_chk', label: 'Chase Checking ••1111', listed: null, unlisted: { why: 'linked-to', others: ['Chase Old Checking ••0000'], listable: true, rows: null } },
    ]);
    const { forgettableAccounts, loadSuggestionInputs, liveAccountIds } = await import('@/lib/links');
    const listed = forgettableAccounts(await loadSuggestionInputs(ctx, await liveAccountIds(ctx, { strict: true, readOnly: true })), new Set(['acc_card']), new Set()).find((e) => e.id === 'acc_card')!;
    expect([listed.label, listed.first, listed.last]).toEqual(['Chase Sapphire ••2222', named.accounts_unreadable.entries[0].listed.first, named.accounts_unreadable.entries[0].listed.last]);
    await fake.set(ctxKey('user-restore'), 'not a value Nya wrote');
    expect((await call('GET', '/api/user-restore')).body).toMatchObject({ record: null, record_unreadable: true });
  });

  test('three damaged accounts at once that the list would show alike are named apart, each as the Earlier accounts list names it, and forgetting one takes that one', async () => {
    await restoreAll(OLD.text);
    // Restored accounts whose entries can't be read, nor their directory
    // entries, with balance history over the same days: each is listed as
    // "Balance history" over those days.
    const ids = ['acc_9f2Lq7', 'acc_Xw31Bd', 'acc_kP0z5e'];
    const damaged = Object.fromEntries(ids.map((id) => [id, 'not a value Nya wrote']));
    await fake.hset(ctxKey('restored-accounts'), damaged);
    await fake.hset(ctxKey('accounts:directory'), damaged);
    await fake.hset(ctxKey('history:accounts'), {
      '2025-11-01': await encrypt(ctx, JSON.stringify({ acc_9f2Lq7: 10, acc_Xw31Bd: 20, acc_kP0z5e: 30 })),
      '2025-11-02': await encrypt(ctx, JSON.stringify({ acc_9f2Lq7: 11, acc_Xw31Bd: 21, acc_kP0z5e: 31 })),
    });
    const state = (await call('GET', '/api/user-restore')).body;
    const entries = state.accounts_unreadable.entries;
    expect(entries.map((e: any) => [e.account_id, e.label, e.listed])).toEqual([
      ['acc_9f2Lq7', null, { name: 'Balance history · …2Lq7', first: '2025-11-01', last: '2025-11-02' }],
      ['acc_Xw31Bd', null, { name: 'Balance history · …31Bd', first: '2025-11-01', last: '2025-11-02' }],
      ['acc_kP0z5e', null, { name: 'Balance history · …0z5e', first: '2025-11-01', last: '2025-11-02' }],
    ]);
    // The list names each the same way (components/AccountLinks.tsx), and no
    // two notes read the same.
    const earlier = (await (await linksRoute.GET()).json()).earlier;
    const shown = earlierNames(earlier);
    for (const e of entries) expect(shown.get(e.account_id)).toBe(e.listed.name);
    expect([...shown.values()].filter((n) => n.startsWith('Balance history'))).toHaveLength(3);
    const notes = unreadableNotes(state);
    expect(new Set(notes.map((n) => n.words)).size).toBe(3);
    // Forgetting the one named …31Bd takes that one, and only it.
    const forgot = await linksRoute.POST(new Request('http://localhost/api/account-links', { method: 'POST', body: JSON.stringify({ action: 'forget', old: 'acc_Xw31Bd' }) }));
    expect(forgot.status).toBe(200);
    expect(await fake.hget(ctxKey('restored-accounts'), 'acc_Xw31Bd')).toBeNull();
    const left = (await call('GET', '/api/user-restore')).body.accounts_unreadable.entries;
    expect(left.map((e: any) => [e.account_id, e.listed.name])).toEqual([
      ['acc_9f2Lq7', 'Balance history · …2Lq7'],
      ['acc_kP0z5e', 'Balance history · …0z5e'],
    ]);
  });

  test('one the list doesn’t show is said why, truly; unlinked it is listed and forgotten there; nothing to list it by, it is forgotten from the card, restores on or off', async () => {
    await restoreAll(OLD.text);
    await fake.hset(ctxKey('restored-accounts'), { acc_lost: 'not a value Nya wrote', acc_old: 'not a value Nya wrote', acc_chk: 'not a value Nya wrote' });
    // Its directory entry can't be read either, and it has no balance
    // history: nothing lists it, and nothing links it.
    await fake.hset(ctxKey('accounts:directory'), { acc_lost: 'not a value Nya wrote' });
    // A book of its rows that can still be read: the card's own one, as if it were this account's.
    await restoredTxnStore.set(ctx, 'acc_lost.1', moved(await restoredTxnStore.get(ctx, 'acc_card.1'), 'acc_lost'));
    const state = (await call('GET', '/api/user-restore')).body;
    expect(state.accounts_unreadable).toMatchObject({ ends: false, unnamed: false, broken_links: false });
    expect(state.accounts_unreadable.entries).toEqual([
      { account_id: 'acc_chk', label: 'Chase Checking ••1111', listed: null, unlisted: { why: 'linked-to', others: ['Chase Old Checking ••0000'], listable: true, rows: null } },
      // What the card's Forget takes, for its confirm: the rows it can read.
      { account_id: 'acc_lost', label: null, listed: null, unlisted: { why: 'unknown', others: [], listable: false, rows: { count: 1, first: '2026-01-03', last: '2026-01-03', unreadable: false, unrecognised: false } } },
      { account_id: 'acc_old', label: 'Chase Old Checking ••0000', listed: null, unlisted: { why: 'linked', others: ['Chase Checking ••1111'], listable: true, rows: null } },
    ]);
    const notes = unreadableNotes(state);
    expect(notes.map((n) => n.remove?.account_id ?? null)).toEqual([null, 'acc_lost', null]);
    expect(notes[1].words).not.toContain('linked');
    expect((await hold()).unreadable).toBe(true);

    // The card forgets only a damaged entry nothing else can show.
    const forget = (account_id: string, more: Record<string, unknown> = { confirm: true }) => call('POST', '/api/user-restore/forget', { account_id, ...more });
    expect((await forget('acc_lost', {})).status).toBe(400);
    expect((await forget('acc_lost', { confirm: true, password: 'hunter2' })).status).toBe(400);
    expect((await forget('acc_card')).status).toBe(409);
    expect((await forget('acc_old')).status).toBe(409);
    expect((await fake.hget(ctxKey('restored-accounts'), 'acc_old')) as unknown).toBe('not a value Nya wrote');
    // What the tax facts say about each stays through a refusal, and goes with the account.
    await planFactsStore.set(ctx, factsAbout('acc_lost', 'acc_old'));
    expect((await forget('acc_old')).status).toBe(409);
    expect(await planFactsStore.get(ctx)).toEqual(factsAbout('acc_lost', 'acc_old'));
    // With restores turned off too: what it ends holds the totals either way.
    delete process.env.RESTORE_ENABLED;
    expect(await forget('acc_lost')).toEqual({ status: 200, body: { forgotten: true, unreadable_days: 0 } });
    expect(await planFactsStore.get(ctx)).toEqual(factsAbout('acc_old'));
    expect(await fake.hget(ctxKey('restored-accounts'), 'acc_lost')).toBeNull();
    expect(await fake.hget(ctxKey('accounts:directory'), 'acc_lost')).toBeNull();
    expect(await restoredTxnStore.has(ctx, 'acc_lost.1')).toBe(false);
    expect((await forget('acc_lost')).status).toBe(409);

    // Unlinked, the other two are listed under Earlier accounts, by name.
    const unlink = await linksRoute.DELETE(new Request('http://localhost/api/account-links', { method: 'DELETE', body: JSON.stringify({ old: 'acc_old' }) }));
    expect(unlink.status).toBe(200);
    const after = (await call('GET', '/api/user-restore')).body.accounts_unreadable.entries;
    expect(after.map((e: any) => [e.account_id, e.listed?.name ?? null, e.unlisted])).toEqual([
      ['acc_chk', 'Chase Checking ••1111', null],
      ['acc_old', 'Chase Old Checking ••0000', null],
    ]);
    const forgot = await linksRoute.POST(new Request('http://localhost/api/account-links', { method: 'POST', body: JSON.stringify({ action: 'forget', old: 'acc_old' }) }));
    expect(forgot.status).toBe(200);
    expect(await planFactsStore.get(ctx)).toEqual(factsAbout());
    expect((await call('GET', '/api/user-restore')).body.accounts_unreadable.entries.map((e: any) => e.account_id)).toEqual(['acc_chk']);
  });

  test('forgotten from the card, the one entry that held the totals lets them go on', async () => {
    await restoreAll(OLD.text);
    for (const id of ['acc_chk', 'acc_card']) {
      const res = await lifecycleRoute.POST(new Request('http://localhost/api/account-lifecycle', { method: 'POST', body: JSON.stringify({ account_id: id, state: 'untracked', from: '2026-10-07' }) }));
      expect(res.status).toBe(200);
    }
    expect(await hold()).toMatchObject({ waiting: [], unreadable: false });
    await fake.hset(ctxKey('restored-accounts'), { acc_lost: 'not a value Nya wrote' });
    expect(await hold()).toMatchObject({ waiting: [], unreadable: true });
    expect((await call('POST', '/api/user-restore/forget', { account_id: 'acc_lost', confirm: true })).status).toBe(200);
    expect(await hold()).toMatchObject({ unfinished: false, waiting: [], unreadable: false });
  });

  test('when what names them can’t be read, the card keeps the record and its undo, and says the names couldn’t be read', async () => {
    const record = await restoreAll(OLD.text);
    await fake.hset(ctxKey('restored-accounts'), { acc_card: 'not a value Nya wrote' });
    // A hidden account's entry that can't be read: of this route's reads,
    // only the naming reads those.
    await fake.hset(ctxKey('hidden:accounts'), { acc_zzz: 'not a value Nya wrote' });
    const state = await call('GET', '/api/user-restore');
    expect(state.status).toBe(200);
    expect(state.body).toMatchObject({ record: { id: record.id, status: 'finished' }, record_unreadable: false });
    expect(state.body.accounts_unreadable).toEqual({ entries: [{ account_id: 'acc_card', label: null, listed: null, unlisted: null }], unrecognised: [], ends: false, unnamed: true, broken_links: false });
    expect(canUndo(state.body.record, Date.now())).toBe(true);
    expect(unreadableNotes(state.body).map((n) => n.key)).toEqual(['unnamed']);
  });

  test('an entry this version doesn’t know (a newer version’s, or a fault) holds the totals, is said apart, and is never forgotten: not from the card, not under Earlier accounts', async () => {
    await restoreAll(OLD.text);
    // Intact, in a newer shape: the card's own entry, and one more with
    // nothing to list it by.
    const newer = async (from: string) => encrypt(ctx, JSON.stringify({ ...(await restoredAccountsStore.get(ctx, from)), version: 2 }));
    const card = await newer('acc_card');
    await fake.hset(ctxKey('restored-accounts'), { acc_card: card, acc_newer: await newer('acc_chk') });
    const state = (await call('GET', '/api/user-restore')).body;
    expect(state.accounts_unreadable).toMatchObject({
      entries: [],
      unrecognised: [
        { account_id: 'acc_card', label: 'Chase Sapphire ••2222' },
        { account_id: 'acc_newer', label: null },
      ],
    });
    const notes = unreadableNotes(state);
    expect(notes.map((n) => [n.key, n.remove])).toEqual([
      ['account:acc_card', undefined],
      ['account:acc_newer', undefined],
    ]);
    expect(notes.every((n) => n.words.includes('a newer version wrote it, or it is a fault') && !n.words.includes('Forget') && n.words.includes('ask whoever runs this copy of Nya'))).toBe(true);
    expect((await hold()).unreadable).toBe(true);
    // Refused by the card's route, and by the Earlier accounts list, before
    // anything is changed.
    const refused = await call('POST', '/api/user-restore/forget', { account_id: 'acc_newer', confirm: true });
    expect(refused.status).toBe(409);
    expect(refused.body.error).toContain('a newer version wrote it, or it is a fault');
    // The Earlier accounts list names it with those words, and offers no
    // Forget for it (components/AccountLinks.tsx), once it is opened; the
    // others as before. Closed, it reads nothing a restore brought back.
    const closed = await (await linksRoute.GET(new Request('http://localhost/api/account-links'))).json();
    expect([closed.earlier_checked, closed.earlier.filter((e: any) => e.refused || e.unchecked)]).toEqual([false, []]);
    const earlier = (await (await linksRoute.GET(new Request('http://localhost/api/account-links?earlier=1'))).json()).earlier as { id: string; refused?: string }[];
    expect(earlier.find((e) => e.id === 'acc_card')?.refused).toContain('a newer version wrote it, or it is a fault');
    expect(earlier.filter((e) => e.refused).map((e) => e.id)).toEqual(['acc_card']);
    const viaList = await linksRoute.POST(new Request('http://localhost/api/account-links', { method: 'POST', body: JSON.stringify({ action: 'forget', old: 'acc_card' }) }));
    expect(viaList.status).toBe(409);
    expect((await viaList.json()).error).toContain('a newer version wrote it, or it is a fault');
    expect((await fake.hget(ctxKey('restored-accounts'), 'acc_card')) as unknown).toBe(card);
    expect(await fake.hget(ctxKey('restored-accounts'), 'acc_newer')).not.toBeNull();
    expect(await fake.hget(ctxKey('accounts:directory'), 'acc_card')).not.toBeNull();
    expect(await restoredTxnStore.has(ctx, 'acc_card.1')).toBe(true);
  });

  test('a damaged entry the Earlier accounts list shows, whose rows this version doesn’t know, isn’t told to be forgotten there, and the list offers no Forget', async () => {
    await restoreAll(OLD.text);
    await fake.hset(ctxKey('restored-accounts'), { acc_card: 'not a value Nya wrote' });
    const book = await restoredTxnStore.get(ctx, 'acc_card.1');
    const sealed = await encrypt(ctx, JSON.stringify({ ...book, version: 2 }));
    await fake.hset(ctxKey('restored-transactions'), { 'acc_card.1': sealed });
    const state = (await call('GET', '/api/user-restore')).body;
    expect(state.accounts_unreadable.entries).toEqual([
      { account_id: 'acc_card', label: 'Chase Sapphire ••2222', listed: { name: 'Chase Sapphire ••2222', first: expect.any(String), last: expect.any(String), unrecognised: true }, unlisted: null },
    ]);
    const [note] = unreadableNotes(state);
    expect(note.words).toContain('It is listed under Earlier accounts (Settings, Connections) as Chase Sapphire ••2222');
    expect(note.words).toContain('a newer version wrote them, or it is a fault. They are kept as they are, so it can’t be forgotten here');
    expect(note.words).not.toContain('Forget it');
    expect(note.remove).toBeUndefined();
    const earlier = (await (await linksRoute.GET(new Request('http://localhost/api/account-links?earlier=1'))).json()).earlier as { id: string; refused?: string }[];
    expect(earlier.find((e) => e.id === 'acc_card')?.refused).toContain('a newer version wrote it, or it is a fault');
    // As the forget itself says, and nothing changed.
    const viaList = await linksRoute.POST(new Request('http://localhost/api/account-links', { method: 'POST', body: JSON.stringify({ action: 'forget', old: 'acc_card' }) }));
    expect(viaList.status).toBe(409);
    expect((await fake.hget(ctxKey('restored-transactions'), 'acc_card.1')) as unknown).toBe(sealed);
  });

  test('an earlier account whose restored books can’t be checked is said so, with no Forget, and the rest are listed as they are', async () => {
    await restoreAll(OLD.text);
    const book = await restoredTxnStore.get(ctx, 'acc_card.1');
    // Sealed under another PLAID_ENCRYPTION_KEY: neither damaged nor unknown.
    const key = await crypto.subtle.importKey('raw', new Uint8Array(32).fill(1), 'AES-GCM', false, ['encrypt']);
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const sealed = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, new TextEncoder().encode(JSON.stringify(book))));
    await fake.hset(ctxKey('restored-transactions'), { 'acc_card.1': Buffer.concat([iv, sealed]).toString('base64') });
    const body = await (await linksRoute.GET(new Request('http://localhost/api/account-links?earlier=1'))).json();
    expect(body.earlier_checked).toBe(true);
    const card = body.earlier.find((e: any) => e.id === 'acc_card');
    expect([card.unchecked, card.refused]).toEqual(['sealed', undefined]);
    // Listed, never the whole list emptied for one account's check.
    expect(body.earlier.filter((e: any) => e.id !== 'acc_card').every((e: any) => !e.unchecked && !e.refused)).toBe(true);
  });

  test('a restored entry sealed under another key leaves only its own account unchecked, and the rest checked as ever', async () => {
    await restoreAll(OLD.text);
    // Unlinked, so the old checking account and the one it was linked to are
    // earlier accounts too, with nothing restored for the old one.
    await fake.hdel(ctxKey('account-links'), 'acc_old');
    const entry = await restoredAccountsStore.get(ctx, 'acc_card');
    const key = await crypto.subtle.importKey('raw', new Uint8Array(32).fill(1), 'AES-GCM', false, ['encrypt']);
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const sealed = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, new TextEncoder().encode(JSON.stringify(entry))));
    await fake.hset(ctxKey('restored-accounts'), { acc_card: Buffer.concat([iv, sealed]).toString('base64') });
    const body = await (await linksRoute.GET(new Request('http://localhost/api/account-links?earlier=1'))).json();
    const said = Object.fromEntries(body.earlier.map((e: any) => [e.id, e.unchecked ?? (e.refused ? 'refused' : 'ok')]));
    expect(said).toMatchObject({ acc_card: 'sealed', acc_old: 'ok', acc_chk: 'ok' });
  });

  test('an earlier account whose only restored data is a book this version doesn’t know, with no entry, offers no Forget, as the forget refuses it', async () => {
    await restoreAll(OLD.text);
    const book = await restoredTxnStore.get(ctx, 'acc_card.1');
    await fake.hdel(ctxKey('restored-accounts'), 'acc_card');
    const newer = await encrypt(ctx, JSON.stringify({ ...book, version: 2 }));
    await fake.hset(ctxKey('restored-transactions'), { 'acc_card.1': newer });
    const body = await (await linksRoute.GET(new Request('http://localhost/api/account-links?earlier=1'))).json();
    expect(body.earlier.find((e: any) => e.id === 'acc_card')?.refused).toContain('a newer version wrote it, or it is a fault');
    const viaList = await linksRoute.POST(new Request('http://localhost/api/account-links', { method: 'POST', body: JSON.stringify({ action: 'forget', old: 'acc_card' }) }));
    expect(viaList.status).toBe(409);
    expect((await fake.hget(ctxKey('restored-transactions'), 'acc_card.1')) as unknown).toBe(newer);
  });

  test('a damaged entry with nothing to list it by whose rows this version doesn’t know isn’t offered for forgetting, and the route refuses it', async () => {
    await restoreAll(OLD.text);
    await fake.hset(ctxKey('restored-accounts'), { acc_lost: 'not a value Nya wrote' });
    const book = moved(await restoredTxnStore.get(ctx, 'acc_card.1'), 'acc_lost');
    const sealed = await encrypt(ctx, JSON.stringify({ ...book, version: 2 }));
    await fake.hset(ctxKey('restored-transactions'), { 'acc_lost.1': sealed });
    const state = (await call('GET', '/api/user-restore')).body;
    expect(state.accounts_unreadable.entries).toEqual([
      { account_id: 'acc_lost', label: null, listed: null, unlisted: { why: 'unknown', others: [], listable: false, rows: { count: 0, first: null, last: null, unreadable: false, unrecognised: true } } },
    ]);
    expect(unreadableNotes(state).map((n) => n.remove)).toEqual([undefined]);
    const refused = await call('POST', '/api/user-restore/forget', { account_id: 'acc_lost', confirm: true });
    expect(refused.status).toBe(409);
    expect((await fake.hget(ctxKey('restored-transactions'), 'acc_lost.1')) as unknown).toBe(sealed);
    expect(await fake.hget(ctxKey('restored-accounts'), 'acc_lost')).not.toBeNull();
  });

  test('refused into an account in use, saying what was found, and nothing kept; settings alone are replaced', async () => {
    await saveManualAccount(ctx, { account_id: 'manual_car', name: 'Car', institution_name: 'Manual', type: 'other', subtype: null, balance: 9000, updated_at: '2026-10-01T00:00:00.000Z' } as never);
    const scan = await call('GET', '/api/user-restore?scan=1');
    expect(scan.body.scan).toMatchObject({ empty: false, found: ['manual accounts'], unseen: false });
    expect(scan.body.scan.message).toContain('This account already has manual accounts.');
    const { source, p, plan } = await planned(OLD.text);
    const start = await call('POST', '/api/user-restore', startBody(p, plan, source, newUserRestoreId(), 'hunter2'));
    expect(start.status).toBe(409);
    expect(start.body.error).toContain('manual accounts');
    expect(await userRestoreStore.get(ctx)).toBeNull();

    fake.reset();
    forgetEpochs();
    await registerTestContainer(fake);
    await reportSettingsStore.set(ctx, { v: 1, marked: ['travel'] });
    expect((await call('GET', '/api/user-restore?scan=1')).body.scan).toMatchObject({ empty: true, settings: ['report-settings'] });
    await restoreAll(OLD.text);
    expect(await reportSettingsStore.get(ctx)).toEqual({ v: 1, marked: ['food and drink'] });
  });

  test('an account that has only been opened is empty: what the dashboard writes on its first open counts as nothing', async () => {
    const month = new Date().toISOString().slice(0, 7);
    // The dashboard's loads as it opens, then the Budgets tab's and the goals'.
    for (const path of ['net-worth', 'transactions', 'budgets', 'goals', 'planned-items', 'categories', `budgets/month?month=${month}&today=${month}`, `goals/progress?month=${month}`]) {
      const route = await import(`@/app/api/${path.split('?')[0]}/route`);
      const res: Response = await route.GET(new Request(`http://localhost/api/${path}`));
      expect([path, res.status]).toEqual([path, 200]);
    }
    const { budgetSetStore } = await import('@/lib/budget-store');
    const { setBudgets } = await import('@/lib/budgets');
    // The first read of budgets stored a set that holds none; a save that
    // leaves none, an empty copy by name.
    expect(await budgetSetStore.get(ctx)).toMatchObject({ categories: {}, groups: {}, mirror: {} });
    await setBudgets(ctx, {});
    expect((await call('GET', '/api/user-restore?scan=1')).body.scan).toMatchObject({ empty: true, found: [] });
    const record = await restoreAll(OLD.text);
    expect(record.status).toBe('finished');
    // The file's budgets in their place.
    const restored = await budgetSetStore.get(ctx);
    expect(Object.values(restored!.categories)).toEqual([{ amount: 400 }]);

    // A set that holds a budget is budgets.
    fake.reset();
    forgetEpochs();
    await registerTestContainer(fake);
    await budgetSetStore.set(ctx, { ...restored!, mirror_before: null });
    expect((await call('GET', '/api/user-restore?scan=1')).body.scan).toMatchObject({ empty: false, found: ['budgets'] });
  });

  test('two starts at once: one claims the record; the same start sent again answers it', async () => {
    const { source, p, plan } = await planned(OLD.text);
    const one = startBody(p, plan, source, newUserRestoreId(), 'hunter2');
    const two = startBody(p, plan, source, newUserRestoreId(), 'hunter2');
    const answers = await Promise.all([call('POST', '/api/user-restore', one), call('POST', '/api/user-restore', two)]);
    expect(answers.map((a) => a.status).sort()).toEqual([200, 409]);
    expect(answers.find((a) => a.status === 409)!.body.error).toContain('A restore is already under way here');
    const winner = answers.find((a) => a.status === 200)!.body.record;
    const again = await call('POST', '/api/user-restore', winner.id === one.restore_id ? one : two);
    expect(again).toEqual({ status: 200, body: { record: winner } });
  });

  test('a wrong password, a plan whose digest isn’t its batches, a field it doesn’t take: refused, nothing claimed', async () => {
    const { source, p, plan } = await planned(OLD.text);
    const body = startBody(p, plan, source, newUserRestoreId(), 'hunter2');
    expect((await withPassword(() => call('POST', '/api/user-restore', { ...body, password: 'nope' }))).body).toMatchObject({ wrong_password: true });
    expect((await call('POST', '/api/user-restore', { ...body, plan: { ...plan, digest: '0'.repeat(64) } })).status).toBe(400);
    expect((await call('POST', '/api/user-restore', { ...body, later: 1 })).status).toBe(400);
    const late = await call('POST', '/api/user-restore', { ...body, history: { first: '2025-12-29', last: '2026-10-07' } });
    expect(late.status).toBe(400);
    expect(late.body.error).toContain('balance history after the day its file was made');
    expect((await call('POST', '/api/user-restore', { ...body, source: { ...(body.source as object), name: 'my file.json' } })).status).toBe(400);
    expect(await userRestoreStore.get(ctx)).toBeNull();
  });

  test('starts, undos and emptyings are counted together', async () => {
    for (let i = 0; i < STARTS_PER_DAY; i++) await startsCount.take(ctx);
    const { source, p, plan } = await planned(OLD.text);
    const start = await call('POST', '/api/user-restore', startBody(p, plan, source, newUserRestoreId(), 'hunter2'));
    expect(start.status).toBe(429);
    expect(await userRestoreStore.get(ctx)).toBeNull();
  });

  test('batches go in order; one sent again is answered as written; a finish waits for every batch', async () => {
    const { source, c, p, plan } = await planned(OLD.text);
    const record = await startRestore(fetcher, startBody(p, plan, source, newUserRestoreId(), 'hunter2'));
    const bodies: string[] = [];
    const { buildBatches } = await import('@/lib/user-restore/file');
    await buildBatches(source, c, async (b) => void bodies.push(b.body));
    const post = (i: number, body = bodies[i]) => call('POST', `/api/user-restore/batch?restore_id=${record.id}&index=${i}`, body);
    expect(await post(1)).toMatchObject({ status: 409, body: { done: 0 } });
    expect(await post(0)).toEqual({ status: 200, body: { done: 1 } });
    expect(await post(0)).toEqual({ status: 200, body: { done: 1 } });
    expect((await call('POST', `/api/user-restore/batch?restore_id=${record.id}&finish=1`)).body).toMatchObject({ done: 1 });
    const rows = plan.batches.findIndex((b) => b.part === 'restored-rows');
    for (let i = 1; i <= rows; i++) expect((await post(i)).status).toBe(200);
    expect((await post(rows)).body).toEqual({ done: rows + 1 });
    const books = await restoredTxnStore.getAll(ctx);
    expect([...books.values()].flatMap((b) => b.rows).length).toBe(4);
    // Another restore's batch, or one past the plan.
    expect((await call('POST', `/api/user-restore/batch?restore_id=${newUserRestoreId()}&index=0`, bodies[0])).status).toBe(409);
    expect((await call('POST', `/api/user-restore/batch?restore_id=${record.id}&index=${plan.batches.length}`, bodies[0])).status).toBe(400);
  });

  test('a batch cut short, or changed since the plan, or larger than taken, is refused with nothing written', async () => {
    const { source, c, p, plan } = await planned(OLD.text);
    const record = await startRestore(fetcher, startBody(p, plan, source, newUserRestoreId(), 'hunter2'));
    const { buildBatches } = await import('@/lib/user-restore/file');
    const bodies: string[] = [];
    await buildBatches(source, c, async (b) => void bodies.push(b.body));
    const before = snapshot();
    const post = (body: string, headers: Record<string, string> = {}) =>
      fetcher(`/api/user-restore/batch?restore_id=${record.id}&index=0`, { method: 'POST', headers, body }).then(async (r) => ({ status: r.status, body: await r.json() }));
    expect(await post(bodies[0].slice(0, -5))).toMatchObject({ status: 409, body: { mismatch: true, done: 0 } });
    expect(await post(bodies[0].replace('"', ' "'))).toMatchObject({ status: 409, body: { mismatch: true } });
    expect((await post('x'.repeat(MAX_BATCH_BODY + 1))).status).toBe(413);
    expect((await post(bodies[0], { 'content-length': String(MAX_BATCH_BODY + 1) })).status).toBe(413);
    expect(differing(before, snapshot())).toEqual([]);
  });

  test('a bank connected in another tab while it runs stops the next batch', async () => {
    const { source, c, p, plan } = await planned(OLD.text);
    const record = await startRestore(fetcher, startBody(p, plan, source, newUserRestoreId(), 'hunter2'));
    sent.failAfter = 1;
    await expect(sendBatches(source, c, record, { fetcher, plan })).rejects.toThrow(RestoreStopped);
    await saveItem(ctx, { item_id: 'item_new', institution_name: 'Chase', encrypted_access_token: await encrypt(ctx, 'access-sandbox-b') } as never);
    sent.failAfter = Infinity;
    const stopped = await sendBatches(source, c, { ...record, done: 1 }, { fetcher, plan }).catch((err) => err);
    expect(stopped).toBeInstanceOf(RestoreStopped);
    expect(stopped.status).toBe(409);
    expect(stopped.answer).toMatchObject({ connected: true, done: 1 });
  });

  test('the server checks every batch itself: a record changed to one the store refuses is refused', async () => {
    const { source, p, plan } = await planned(OLD.text);
    await startRestore(fetcher, startBody(p, plan, source, newUserRestoreId(), 'hunter2'));
    const bad = await call('POST', '/api/user-restore/batch?check=1&exported=2026-10-06', '{"part":"store:tags","records":[{"value":{"version":1,"tags":[{"id":"t","name":"x","color":"blue","created_at":"2026-01-01T00:00:00.000Z","later":1}]}}]}');
    expect(bad.status).toBe(400);
    expect(bad.body.problem).toContain('later');
    const day = await call('POST', '/api/user-restore/batch?check=1&exported=2026-10-06', '{"part":"history:net-worth","records":[{"date":"2026-10-07","value":1}]}');
    expect(day.status).toBe(400);
    expect(day.body.problem).toContain('after the download');
  });
});

describe('who may', () => {
  test('a demo account is refused, and told why before being asked to confirm it’s them', async () => {
    const saved = { ...process.env };
    try {
      process.env.NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY = 'pk_test_placeholder';
      process.env.CLERK_SECRET_KEY = 'sk_test_placeholder';
      process.env.CLERK_ALLOWED_USER_IDS = '';
      process.env.VERCEL_ENV = 'preview';
      process.env.DEMO_USER_IDS = 'user_demo:Alex';
      await fake.hset(testKey('owners'), { user_demo: TEST_CTX.container });
      clerk.signedIn = 'user_demo';
      clerk.reverified = false;
      expect((await call('GET', '/api/user-restore')).body).toMatchObject({ enabled: true, demo: true });
      const { source, p, plan } = await planned(OLD.text);
      for (const [method, body] of [
        ['POST', startBody(p, plan, source, newUserRestoreId(), null)],
        ['POST', { action: 'empty', confirm: 'empty my account' }],
        ['DELETE', { restore_id: newUserRestoreId(), confirm: true }],
      ] as const) {
        const res = await call(method, '/api/user-restore', body);
        expect(res.status).toBe(403);
        expect(res.body.error).toContain('demo account');
      }
      expect(await userRestoreStore.get(ctx)).toBeNull();
    } finally {
      process.env = saved;
      clerk.signedIn = null;
      clerk.reverified = true;
    }
  });

  test('with Clerk, a sign-in that isn’t fresh is asked to confirm it’s them first', async () => {
    const saved = { ...process.env };
    try {
      process.env.NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY = 'pk_test_placeholder';
      process.env.CLERK_SECRET_KEY = 'sk_test_placeholder';
      process.env.CLERK_ALLOWED_USER_IDS = 'user_me';
      await fake.hset(testKey('owners'), { user_me: TEST_CTX.container });
      clerk.signedIn = 'user_me';
      clerk.reverified = false;
      const { source, p, plan } = await planned(OLD.text);
      const body = startBody(p, plan, source, newUserRestoreId(), null);
      const stale = await call('POST', '/api/user-restore', body);
      expect(stale.status).toBe(403);
      expect(stale.body.clerk_error).toMatchObject({ type: 'forbidden', reason: 'reverification-error' });
      clerk.reverified = true;
      expect((await call('POST', '/api/user-restore', body)).status).toBe(200);
    } finally {
      process.env = saved;
      clerk.signedIn = null;
      clerk.reverified = true;
    }
  });

  test('the scan says whom the account shares with already, and what: they would see what comes back', async () => {
    const saved = { ...process.env };
    try {
      process.env.NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY = 'pk_test_placeholder';
      process.env.CLERK_SECRET_KEY = 'sk_test_placeholder';
      process.env.CLERK_ALLOWED_USER_IDS = 'user_me,user_pat';
      await fake.hset(testKey('owners'), { user_me: TEST_CTX.container, user_pat: OTHER.container });
      await fake.hset(testKey('containers'), { [OTHER.container]: JSON.stringify({ status: 'active', primary: false, created_at: '2026-01-01T00:00:00.000Z' }) });
      const { createInvite, acceptInvite, saveConnection } = await import('@/lib/sharing');
      const { token } = await createInvite('user_me', { theirLabel: 'Pat' });
      const { id } = await acceptInvite('user_pat', token, 'Me');
      await saveConnection(ctx, 'user_me', id, { views: { net_worth: { detail: 'total', accounts: false } } });
      clerk.signedIn = 'user_me';
      const scan = await call('GET', '/api/user-restore?scan=1');
      expect(scan.status).toBe(200);
      expect(scan.body.sharing).toEqual([{ label: 'Pat', kinds: ['net_worth'], accounts: 0 }]);
      expect(scan.body.scan).toMatchObject({ empty: true });
    } finally {
      process.env = saved;
      clerk.signedIn = null;
    }
  });

  test('a protected file, opened in the page with its passphrase, is brought back; a wrong passphrase opens nothing', async () => {
    const { protectFile } = await import('@/lib/protected-download');
    const { openFile } = await import('@/components/OpenProtectedDownload');
    const { blobSource } = await import('@/lib/user-restore/file');
    const plain = new TextEncoder().encode(OLD.text);
    const file = await protectFile({ filename: 'nya.json', chunks: () => [plain] }, plain.length, 'correct horse battery', { workFactor: 10 });
    const sealed = new Blob([...file.chunks()] as BlobPart[]);
    expect(await openFile(sealed, 'wrong horse', () => {}).catch((err) => err)).toBeInstanceOf(Error);
    const opened = await openFile(sealed, 'correct horse battery', () => {});
    const record = await restoreAll(blobSource(opened, true) as Source);
    expect(record.source).toEqual({ exported_at: EXPORTED.toISOString(), version: 2, bytes: plain.length, protected: true });
  });
});

describe('interrupted', () => {
  test('stopped part way: unfinished, totals held, nothing sent out; resumed with the same file, only what is left is sent; another file is refused', async () => {
    const { source, c, p, plan } = await planned(OLD.text);
    const record = await startRestore(fetcher, startBody(p, plan, source, newUserRestoreId(), 'hunter2'));
    sent.failAfter = 5;
    const stopped = await sendBatches(source, c, record, { fetcher, plan }).catch((err) => err);
    expect(stopped).toBeInstanceOf(RestoreStopped);
    expect(stopped.status).toBeNull();
    const state = (await call('GET', '/api/user-restore')).body.record;
    expect(state).toMatchObject({ status: 'writing', done: 5 });
    expect(await restoreUnfinished(ctx)).toBe(true);
    expect((await hold()).unfinished).toBe(true);
    expect((await call('POST', `/api/user-restore/batch?restore_id=${record.id}&finish=1`)).status).toBe(409);

    // Another file: what it has as the plan has it is written; the first
    // batch that isn't the plan's is refused.
    const changed = OLD.text.replace('"Plumber"', '"Electrician"');
    const other = sourceOf(changed);
    sent.failAfter = Infinity;
    const differs = plan.batches.findIndex((b) => b.part === 'store:manual-transactions');
    expect(differs).toBeGreaterThan(5);
    const refused = await sendBatches(other, await collect(other), state, { fetcher }).catch((err) => err);
    expect(refused).toBeInstanceOf(RestoreStopped);
    expect(refused.answer).toMatchObject({ mismatch: true, done: differs });
    expect(refused.problem).toBe(NOT_THE_FILE);

    // The same file, read again from the start, as a resume does.
    sent.batches = 0;
    const again = sourceOf(OLD.text, 999);
    await sendBatches(again, await collect(again), { ...state, done: differs }, { fetcher });
    expect(sent.batches).toBe(plan.batches.length - differs);
    const finished = await finishRestore(fetcher, record.id);
    expect(finished.status).toBe('finished');
    expect(await restoreUnfinished(ctx)).toBe(false);
    expect(differing(JSON.parse(OLD.text), JSON.parse(await downloadText(new Date())))).toContain('restored-transactions');
  });
});

describe('undo and emptying', () => {
  test('undo empties the account again, keeping the machinery; refused while a bank is connected, and past its days', async () => {
    const record = await restoreAll(OLD.text);
    await saveItem(ctx, { item_id: 'item_new', institution_name: 'Chase', encrypted_access_token: await encrypt(ctx, 'access-sandbox-b') } as never);
    const refused = await call('DELETE', '/api/user-restore', { restore_id: record.id, confirm: true, password: 'hunter2' });
    expect(refused.status).toBe(409);
    expect(refused.body.error).toContain('Disconnect Chase first');
    await fake.hdel(ctxKey('plaid:items'), 'item_new');
    // A connection to Lunch Flow with its API key, named.
    const { secretsStore } = await import('@/lib/connectors/store');
    await secretsStore.set(ctx, 'conn_lf', { connector: 'lunchflow', secret: 'lf-key' });
    const connector = await call('DELETE', '/api/user-restore', { restore_id: record.id, confirm: true, password: 'hunter2' });
    expect(connector.status).toBe(409);
    expect(connector.body.error).toBe('Disconnect your connection to Lunch Flow first (on its card on the Accounts tab), then try again: emptying the account would leave it working at Lunch Flow.');
    await secretsStore.remove(ctx, 'conn_lf');

    const full = await userRestoreStore.get(ctx);
    await userRestoreStore.set(ctx, { ...full!, undo_until: new Date(Date.now() - 1000).toISOString() });
    expect((await call('DELETE', '/api/user-restore', { restore_id: record.id, confirm: true, password: 'hunter2' })).body.error).toContain('can no longer be undone');
    await userRestoreStore.set(ctx, full!);

    // Only after a fresh sign-in: with Clerk, and with the shared password.
    const notFresh = await stale(() => call('DELETE', '/api/user-restore', { restore_id: record.id, confirm: true }));
    expect(notFresh.status).toBe(403);
    expect(notFresh.body.clerk_error).toMatchObject({ type: 'forbidden', reason: 'reverification-error' });
    expect((await withPassword(() => call('DELETE', '/api/user-restore', { restore_id: record.id, confirm: true, password: 'nope' }))).status).toBe(403);
    const undone = await call('DELETE', '/api/user-restore', { restore_id: record.id, confirm: true, password: 'hunter2' });
    expect(undone).toEqual({ status: 200, body: { undone: true } });
    const scan = await scanAccount(ctx);
    expect(scan).toMatchObject({ empty: true, record: false, found: [] });
    // The counters stay (machinery): the start and each undo past the
    // sign-in counted.
    expect((await startsCount.read(ctx)).count).toBe(5);
    expect(await restoreUnfinished(ctx)).toBe(false);
  });

  test('an undo stopped part way stays undoing, refusing batches and holding totals, and running it again finishes it', async () => {
    const { source, c, p, plan } = await planned(OLD.text);
    const record = await startRestore(fetcher, startBody(p, plan, source, newUserRestoreId(), 'hunter2'));
    sent.failAfter = 3;
    await sendBatches(source, c, record, { fetcher, plan }).catch(() => null);
    const { undoRestore } = await import('@/lib/user-restore/undo');
    // A batch that passed its last look at the record as the undo began lands
    // during the pause: the second sweep takes it.
    const landed = await undoRestore(ctx, record.id, {
      userId: null,
      sleep: async () => {
        await fake.hset(ctxKey('txn-vendor-renames'), { late: 'x' });
        throw new Error('stopped');
      },
    }).catch((err) => err);
    expect(landed).toBeInstanceOf(Error);
    expect((await userRestoreStore.get(ctx))!.status).toBe('undoing');
    expect(await restoreUnfinished(ctx)).toBe(true);
    sent.failAfter = Infinity;
    const refused = await sendBatches(source, c, { ...record, done: 3 }, { fetcher, plan }).catch((err) => err);
    expect(refused.status).toBe(409);
    expect(refused.problem).toBe('This restore is being undone.');
    await undoRestore(ctx, record.id, { userId: null, sleep: async () => {} });
    expect(await scanAccount(ctx)).toMatchObject({ empty: true, found: [] });
  });

  test('emptying: the typed words, after a fresh sign-in, refused while a restore is unfinished; everything but the machinery goes', async () => {
    const { source, c, p, plan } = await planned(OLD.text);
    const record = await startRestore(fetcher, startBody(p, plan, source, newUserRestoreId(), 'hunter2'));
    sent.failAfter = 3;
    await sendBatches(source, c, record, { fetcher, plan }).catch(() => null);
    expect((await call('POST', '/api/user-restore', { action: 'empty', confirm: 'empty it', password: 'hunter2' })).status).toBe(400);
    const unfinished = await call('POST', '/api/user-restore', { action: 'empty', confirm: 'empty my account', password: 'hunter2' });
    expect(unfinished.status).toBe(409);
    expect(unfinished.body.error).toContain('undo it instead');

    fake.reset();
    forgetEpochs();
    await registerTestContainer(fake);
    await seedOld(fake, ctx);
    await fake.hdel(ctxKey('plaid:items'), 'item_chase');
    // Only after a fresh sign-in: with Clerk, and with the shared password.
    const notFresh = await stale(() => call('POST', '/api/user-restore', { action: 'empty', confirm: 'empty my account' }));
    expect(notFresh.status).toBe(403);
    expect(notFresh.body.clerk_error).toMatchObject({ type: 'forbidden', reason: 'reverification-error' });
    expect((await withPassword(() => call('POST', '/api/user-restore', { action: 'empty', confirm: 'empty my account', password: 'nope' }))).status).toBe(403);
    expect(await call('POST', '/api/user-restore', { action: 'empty', confirm: 'empty my account', password: 'hunter2' })).toEqual({ status: 200, body: { emptied: true } });
    expect(await scanAccount(ctx)).toMatchObject({ empty: true, found: [], settings: [] });
  });
});

describe('what emptying takes', () => {
  test('keys nothing names any more go too: the Plan’s from before copies, which put the account in use', async () => {
    for (const name of ['fire-plan', 'fire-plan-currency']) await fake.set(ctxKey(name), 'left-by-an-older-version');
    await fake.hset(ctxKey('plan-scenarios'), { sc1: 'left-by-an-older-version' });
    expect(await scanAccount(ctx)).toMatchObject({ empty: false, unseen: true });
    expect(await call('POST', '/api/user-restore', { action: 'empty', confirm: 'empty my account', password: 'hunter2' })).toEqual({ status: 200, body: { emptied: true } });
    expect([await fake.type(ctxKey('fire-plan')), await fake.type(ctxKey('fire-plan-currency')), await fake.type(ctxKey('plan-scenarios'))]).toEqual(['none', 'none', 'none']);
    expect(await scanAccount(ctx)).toMatchObject({ empty: true, unseen: false });
  });

  test('what is derived from the data goes with it: the holdings index and the walk record, so a later restore reads its own', async () => {
    const { recordHoldings, observeHoldings, readHoldingsRange, readHoldingsSpan } = await import('@/lib/holdings-history');
    const { importedRowsChanged } = await import('@/lib/history-import/extend');
    const broker = (account_id: string, day: string) => {
      const accounts = [{ account_id, type: 'investment', balance: 1000 }];
      const holdings = [{ account_id, security_id: 'vti', quantity: 10, institution_price: 100, institution_price_as_of: day, institution_value: 1000, cost_basis: 800, iso_currency_code: 'USD', unofficial_currency_code: null }];
      const securities = [{ security_id: 'vti', ticker_symbol: 'VTI', name: 'vti fund', type: 'etf', is_cash_equivalent: false }];
      return { institution_name: 'Broker', item_id: 'item_b', accounts, holdings: [], holdings_observed: observeHoldings({ accounts, holdings, securities }) ?? undefined, error: null, needs_reauth: false, liabilities: 'unavailable' } as never;
    };
    // The copy the download comes from: January's holdings under its own month.
    await seedOld(fake, OTHER);
    await recordHoldings(OTHER, [broker('acct_brk', '2026-01-15')], Date.parse('2026-01-15T13:00:00.000Z'));
    const text = await downloadText(EXPORTED, OTHER);
    // This account, tried first: January's holdings under another month, and
    // a drawing's record.
    await recordHoldings(ctx, [broker('acct_tried', '2026-01-10')], Date.parse('2026-01-10T13:00:00.000Z'));
    await importedRowsChanged(ctx, { dates: ['2026-01-02'] });
    // When the day's snapshot was taken, beside the cron's own log.
    await fake.hset(ctxKey('snapshot:taken'), { '2026-01-10': '2026-01-10T13:00:00.000Z' });
    await fake.hset(ctxKey('snapshot:runs'), { '2026-01-10': 'x' });
    const inContainer = () => [...Object.keys(snapshot(ctxKey('')))].map((k) => k.slice(ctxKey('').length));
    expect(inContainer()).toEqual(expect.arrayContaining(['holdings:history:index', 'imported-history-walk', 'snapshot:taken']));
    expect(await call('POST', '/api/user-restore', { action: 'empty', confirm: 'empty my account', password: 'hunter2' })).toEqual({ status: 200, body: { emptied: true } });
    expect(inContainer().filter((k) => k.startsWith('holdings:') || k === 'imported-history-walk' || k === 'snapshot:taken')).toEqual([]);
    // Machinery that is independent of the data stays: the counters, the
    // snapshot's own log.
    expect(inContainer()).toEqual(expect.arrayContaining(['user-restore-starts', 'snapshot:runs']));

    await restoreAll(text);
    expect((await readHoldingsRange(ctx, '2026-01-01', '2026-01-31')).map((d) => [d.date, d.accounts.map((a) => a.account_id)])).toEqual([['2026-01-15', ['acct_brk']]]);
    expect((await readHoldingsSpan(ctx, { accountId: 'acct_tried' })).first).toBeNull();
  });
});

describe('isolation', () => {
  test('everything is written in the account’s own container: another one is untouched, and nothing lands outside', async () => {
    await seedOld(fake, OTHER);
    const before = snapshot(ctxKey('', OTHER));
    await restoreAll(OLD.text);
    expect(snapshot(ctxKey('', OTHER))).toEqual(before);
    expect(unscopedDataKeys(fake)).toEqual([]);
  });
});

describe('the home currency and the currencies of manual accounts', () => {
  test('a manual account in euros, the home currency and its own rates come back to the cent; the ECB’s rates are never the account’s', async () => {
    const { currencySettingsStore } = await import('@/lib/fx/settings');
    const { readAccounts } = await import('@/lib/api-read');
    const { ecbHash } = await import('./fx-fixture');
    // Environment-wide, for everyone: never in a download, nor in a container.
    await fake.hset(testKey('fx:ecb'), ecbHash());
    const rates = () => JSON.stringify(Object.fromEntries(fake.hashes.get(testKey('fx:ecb'))!));
    const ratesBefore = rates();
    // The copy the download comes from: dollars at home, a savings account
    // typed in euros, one in pesos priced at the person's own rate.
    await seedOld(fake, OTHER);
    const typed = { institution_name: 'Abroad', type: 'depository' as const, subtype: null, updated_at: '2026-09-30T10:00:00.000Z' };
    await saveManualAccount(OTHER, { ...typed, account_id: 'manual_eur', name: 'Sparkonto', balance: 12345.67, currency: 'EUR' });
    await saveManualAccount(OTHER, { ...typed, account_id: 'manual_ars', name: 'Pesos', balance: 1_000_000, currency: 'ARS' });
    const settings = {
      v: 1 as const,
      home: 'USD',
      own: [{ currency: 'ARS', rate: '0.00071', quote: 'USD', from: null, set_at: '2026-09-01T10:00:00.000Z' }],
      changes: [{ on: '2026-09-01', from: null, to: 'USD' }],
    };
    await currencySettingsStore.set(OTHER, settings);
    const text = await downloadText(EXPORTED, OTHER);
    const typedAccounts = async (c: typeof ctx) =>
      Object.fromEntries((await readAccounts(c, { base: true })).accounts.filter((a) => a.id === 'manual_eur' || a.id === 'manual_ars').map((a) => [a.id, [a.balance, a.currency, a.to_base]]));
    const before = await typedAccounts(OTHER);
    expect(before).toEqual({
      manual_eur: [12345.67, 'EUR', 14260.48], // 12,345.67 × 1.1551
      manual_ars: [1_000_000, 'ARS', 710], // 1,000,000 × 0.00071
    });

    // This account holds nothing of its own beside the rates everyone shares.
    expect((await scanAccount(ctx)).found).toEqual([]);
    const record = await restoreAll(text);
    expect(record.status).toBe('finished');
    expect(await currencySettingsStore.get(ctx)).toEqual(settings);
    expect(await typedAccounts(ctx)).toEqual(before);
    const again = JSON.parse(await downloadText(new Date()));
    const was = JSON.parse(text);
    expect(again['currency-settings']).toEqual(was['currency-settings']);
    const typedIn = (doc: any) => doc.manual_accounts.filter((m: any) => m.account_id === 'manual_eur' || m.account_id === 'manual_ars');
    expect(typedIn(again)).toEqual(typedIn(was));
    expect(rates()).toBe(ratesBefore);

    // Undone, the account is empty again, and the rates are as they were.
    const undone = await call('DELETE', '/api/user-restore', { restore_id: record.id, confirm: true, password: 'hunter2' });
    expect(undone.status).toBe(200);
    expect(await currencySettingsStore.get(ctx)).toBeNull();
    expect(rates()).toBe(ratesBefore);
  });
});

describe('a bank account’s currency', () => {
  test('a dollar bank beside euro accounts converts its past days the same before the restore, after it while unlinked, and once not followed', async () => {
    const { currencySettingsStore, NO_SETTINGS } = await import('@/lib/fx/settings');
    const { readNetWorthAndHistory } = await import('@/lib/api-read');
    const { ecbHash } = await import('./fx-fixture');
    await fake.hset(testKey('fx:ecb'), ecbHash());
    // The copy the download comes from: Chase in dollars, its directory
    // entries with their currency as this release keeps them, three manual
    // accounts in euros, and the home currency in euros.
    await seedOld(fake, OTHER);
    const enc = (v: unknown) => encrypt(OTHER, JSON.stringify(v));
    const dir = { provider: 'plaid', item_id: 'item_old', institution_id: 'ins_3', institution_name: 'Chase', official_name: null, persistent_account_id: null, currency: 'USD' };
    await fake.hset(ctxKey('accounts:directory', OTHER), {
      acc_chk: await enc({ ...dir, name: 'Checking', official_name: 'Total Checking', mask: '1111', type: 'depository', subtype: 'checking', persistent_account_id: 'pers_1', first_seen: '2025-06-01', last_seen: '2026-10-05' }),
      acc_card: await enc({ ...dir, name: 'Sapphire', mask: '2222', type: 'credit', subtype: 'credit card', first_seen: '2025-12-30', last_seen: '2026-10-05' }),
    });
    const typed = { institution_name: 'Sparkasse', type: 'depository' as const, subtype: null, updated_at: '2026-09-30T10:00:00.000Z', currency: 'EUR' };
    await saveManualAccount(OTHER, { ...typed, account_id: 'manual_house', name: 'House', institution_name: 'Zillow estimate', type: 'other', balance: 400000 });
    await saveManualAccount(OTHER, { ...typed, account_id: 'manual_giro', name: 'Giro', balance: 2500 });
    await saveManualAccount(OTHER, { ...typed, account_id: 'manual_tages', name: 'Tagesgeld', balance: 9000 });
    await currencySettingsStore.set(OTHER, { ...NO_SETTINGS, home: 'EUR' });
    const text = await downloadText(EXPORTED, OTHER);
    const past = async (c: typeof ctx) =>
      (await readNetWorthAndHistory(c, { to: '2026-01-04', includeEstimated: true }, { base: true })).history.points.map((p: any) => [p.date, p.to_base]);
    const before = await past(OTHER);
    // 2026-01-01: the checking account's $1,500 at 1.175 dollars a euro.
    expect(before).toContainEqual(['2026-01-01', 1276.6]);

    const downloaded = JSON.parse(text).accounts.find((a: any) => a.account_id === 'acc_chk');
    expect(downloaded.currency).toBe('USD');
    await restoreAll(text);
    // Not linked again: still dollars, from the directory entry it came back with.
    expect(await past(ctx)).toEqual(before);
    // Not followed from the day after the file's last: its end keeps the currency.
    for (const account_id of ['acc_chk', 'acc_card']) {
      const res = await lifecycleRoute.POST(new Request('http://localhost/api/account-lifecycle', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ account_id, state: 'untracked', from: '2026-01-05' }) }));
      expect(res.status).toBe(200);
    }
    expect(await past(ctx)).toEqual(before);
    const { lifecycleStore } = await import('@/lib/lifecycle');
    expect((await lifecycleStore.get(ctx, 'acc_chk'))?.currency).toBe('USD');
    // And the restored copy's own download says the currency, from the directory.
    const again = JSON.parse(await downloadText(new Date()));
    expect(again.accounts.find((a: any) => a.account_id === 'acc_chk').currency).toBe('USD');
  });
});
