import { describe, expect, test, mock, beforeEach, afterEach } from 'bun:test';
import { FakeRedis, storageMock, testKey, TEST_CTX, ctxKey, registerTestContainer, unscopedDataKeys } from './fake-redis';

const ctx = TEST_CTX;

// Linking an account's history across a reconnect (lib/links.ts). The
// guarantees under test: nothing is linked that wasn't offered, links never
// cross institutions or manual accounts, stored data is never rewritten, and
// hidden accounts stay hidden through a link.

process.env.PLAID_ENCRYPTION_KEY = Buffer.alloc(32, 7).toString('base64');
const fake = new FakeRedis();
// Nothing may be written outside a container (#53).
afterEach(() => expect(unscopedDataKeys(fake)).toEqual([]));
mock.module('@/lib/storage', () => storageMock(fake));

const { encrypt } = await import('@/lib/crypto');
const links = await import('@/lib/links');
const { getAccountHistory, recordSnapshot } = await import('@/lib/history');
const { rememberAccounts: rememberRaw } = await import('@/lib/last-known');
// Accounts count as live only for a stored Item, as they do after a real load.
const rememberAccounts = async (ctx: any, insts: any[]) => {
  for (const i of insts) await fake.hset(ctxKey('plaid:items'), { [i.item_id]: JSON.stringify({ item_id: i.item_id }) });
  await rememberRaw(ctx, insts);
};

const DAY = 86_400_000;
const NOW = Date.UTC(2026, 8, 24, 12);

type Entry = import('@/lib/links').DirectoryEntry;
const entry = (over: Partial<Entry> = {}): Entry => ({
  item_id: 'item_new',
  institution_id: 'ins_1',
  institution_name: 'Capital One',
  name: 'Quicksilver',
  official_name: null,
  mask: '1234',
  type: 'credit',
  subtype: 'credit card',
  persistent_account_id: null,
  first_seen: '2026-07-17',
  last_seen: '2026-09-24',
  ...over,
});
const span = (first: string, last: string, lastBalance = 100) => ({ first, last, firstBalance: lastBalance, lastBalance });
const suggest = (over: Partial<Parameters<typeof links.suggestLinks>[0]> = {}) =>
  links.suggestLinks({
    directory: {
      old: entry({ item_id: 'item_old', first_seen: '2026-01-01', last_seen: '2026-07-16' }),
      new: entry(),
    },
    spans: {},
    liveIds: new Set(['new']),
    links: new Map(),
    dismissed: new Set(),
    ...over,
  });

beforeEach(async () => {
  fake.reset();
  (await import('@/lib/deployment')).forgetDeployment();
  await registerTestContainer(fake);
});

describe('suggestLinks', () => {
  test('pairs an account that stopped with one that started, same institution, type and mask', () => {
    const { suggestions } = suggest();
    expect(suggestions.map((s) => [s.old, s.to])).toEqual([['old', 'new']]);
  });

  test('matches across a re-add on institution_id, whatever the display name', () => {
    const { suggestions } = suggest({
      directory: {
        old: entry({ item_id: 'item_old', institution_name: 'Capital One 360', first_seen: '2026-01-01', last_seen: '2026-07-16' }),
        new: entry(),
      },
    });
    expect(suggestions).toHaveLength(1);
  });

  test('never across institutions, types or masks', () => {
    const old = { item_id: 'item_old', first_seen: '2026-01-01', last_seen: '2026-07-16' };
    expect(suggest({ directory: { old: entry({ ...old, institution_id: 'ins_2', institution_name: 'Chase' }), new: entry() } }).suggestions).toHaveLength(0);
    expect(suggest({ directory: { old: entry({ ...old, subtype: 'checking', type: 'depository' }), new: entry() } }).suggestions).toHaveLength(0);
    expect(suggest({ directory: { old: entry({ ...old, mask: '9999' }), new: entry() } }).suggestions).toHaveLength(0);
    expect(suggest({ directory: { old: entry({ ...old, mask: null }), new: entry({ mask: null }) } }).suggestions).toHaveLength(0);
  });

  // Masks can repeat within an institution: two candidates means no suggestion.
  test('only when the pairing is unique both ways', () => {
    const old = { item_id: 'item_old', first_seen: '2026-01-01', last_seen: '2026-07-16' };
    const twoOld = suggest({ directory: { old: entry(old), old2: entry(old), new: entry() } });
    expect(twoOld.suggestions).toHaveLength(0);
    const twoNew = suggest({ directory: { old: entry(old), new: entry(), new2: entry() }, liveIds: new Set(['new', 'new2']) });
    expect(twoNew.suggestions).toHaveLength(0);
  });

  test('only within the window after the old account was last seen', () => {
    const late = suggest({ directory: { old: entry({ item_id: 'item_old', last_seen: '2026-05-01' }), new: entry() } });
    expect(late.suggestions).toHaveLength(0);
    const before = suggest({ directory: { old: entry({ item_id: 'item_old', last_seen: '2026-08-01' }), new: entry() } });
    expect(before.suggestions).toHaveLength(0);
  });

  test('never a dismissed pair, a live old account, an already-linked one, or a manual one', () => {
    expect(suggest({ dismissed: new Set(['old>new']) }).suggestions).toHaveLength(0);
    expect(suggest({ liveIds: new Set(['new', 'old']) }).suggestions).toHaveLength(0);
    const linked = new Map([['old', { to: 'x', linked_at: '2026-08-01', evidence: {} }]]);
    expect(suggest({ links: linked }).suggestions).toHaveLength(0);
    const manual = suggest({
      directory: { manual_old: entry({ item_id: 'manual', last_seen: '2026-07-16' }), manual_new: entry({ item_id: 'manual' }) },
      liveIds: new Set(['manual_new']),
    });
    expect(manual.suggestions).toHaveLength(0);
  });

  // A deleted manual account's balances must not be offered to a new account:
  // a recreated manual account must not inherit a deleted one's series.
  test('never offers the history of a manual account for assignment', () => {
    const { unclaimed } = suggest({
      directory: { new: entry({ first_seen: '2026-07-17' }) },
      spans: { manual_old: span('2026-07-01', '2026-07-10') },
    });
    expect(unclaimed).toEqual([]);
  });

  test('flags a shared persistent account id as strong evidence', () => {
    const { suggestions } = suggest({
      directory: {
        old: entry({ item_id: 'item_old', last_seen: '2026-07-16', persistent_account_id: 'p1' }),
        new: entry({ persistent_account_id: 'p1' }),
      },
    });
    expect(suggestions[0].evidence.persistent_match).toBe(true);
  });

  // The July relinks: old ids known only from balances, no directory entry.
  test('offers balance-only history for the user to assign, to accounts that appeared after it', () => {
    const { unclaimed, suggestions } = suggest({
      directory: { new: entry({ first_seen: '2026-07-17' }), older: entry({ first_seen: '2026-01-01', mask: '5555' }) },
      spans: { A7: span('2026-07-12', '2026-07-16', 850) },
      liveIds: new Set(['new', 'older']),
    });
    expect(suggestions).toHaveLength(0);
    expect(unclaimed).toEqual([
      { old: 'A7', old_label: null, first: '2026-07-12', last: '2026-07-16', last_balance: 850, candidates: [{ id: 'new', label: 'Capital One Quicksilver ••1234' }] },
    ]);
  });

  test('isOffered accepts only what was offered', () => {
    const offer = suggest({
      directory: { old: entry({ item_id: 'item_old', last_seen: '2026-07-16' }), new: entry() },
      spans: { A7: span('2026-07-12', '2026-07-16') },
    });
    expect(links.isOffered('old', 'new', offer)).toBe(true);
    expect(links.isOffered('A7', 'new', offer)).toBe(true);
    expect(links.isOffered('old', 'somewhere', offer)).toBe(false);
    expect(links.isOffered('anything', 'new', offer)).toBe(false);
  });
});

describe('following links', () => {
  const L = (pairs: [string, string, string][]) =>
    new Map(pairs.map(([old, to, at]) => [old, { to, linked_at: at, evidence: {} }]));

  test('resolveId follows chains, and a cycle stops', () => {
    expect(links.resolveId('a', L([['a', 'b', '1'], ['b', 'c', '2']]))).toBe('c');
    // A cycle anywhere in the chain ends at a member of it, never loops.
    expect(['a', 'b', 'c']).toContain(links.resolveId('x', L([['x', 'a', '1'], ['a', 'b', '1'], ['b', 'c', '2'], ['c', 'a', '3']])));
    // A long chain resolves all the way.
    const chain = L(Array.from({ length: 8 }, (_, i) => [`c${i}`, `c${i + 1}`, '1'] as [string, string, string]));
    expect(links.resolveId('c0', chain)).toBe('c8');
  });

  test('sameAccountIds lists the current id first, then older ones newest link first', () => {
    expect(links.sameAccountIds('c', L([['a', 'b', '2026-07-01'], ['b', 'c', '2026-08-01']]))).toEqual(['c', 'b', 'a']);
  });

  test('a link whose old id is live again is ignored', () => {
    const live = links.effectiveLinks(L([['a', 'b', '1']]), new Set(['a', 'b']));
    expect(live.size).toBe(0);
  });

  // Hiding one id of an account hides every id it has had, and the client
  // sees one current id per account.
  test('hidden accounts follow links', () => {
    const hidden = new Map([['old', { type: 'credit', hidden_at: 'x' }]]);
    const ls = L([['old', 'new', '1']]);
    expect([...links.expandHidden(hidden, ls).keys()].sort()).toEqual(['new', 'old']);
    expect(links.hiddenForClient(hidden, ls)).toEqual([{ account_id: 'new', type: 'credit' }]);
  });
});

describe('recordDirectory', () => {
  const inst = (accounts: any[], over: any = {}) => ({ item_id: 'item1', institution_name: 'Vanguard', institution_id: 'ins_v', error: null, accounts, ...over });
  const read = async () => {
    const raw = (await fake.hgetall<Record<string, string>>(ctxKey('accounts:directory'))) ?? {};
    const { decrypt } = await import('@/lib/crypto');
    return Object.fromEntries(await Promise.all(Object.entries(raw).map(async ([k, v]) => [k, JSON.parse(await decrypt(TEST_CTX, v))])));
  };

  // Otherwise every existing account would look newly opened the day this
  // shipped, and nothing could ever be matched.
  test('dates a new entry from the account’s earliest recorded balance', async () => {
    await fake.hset(ctxKey('history:accounts'), { '2026-07-15': await encrypt(TEST_CTX, JSON.stringify({ ira: 10 })) });
    await links.recordDirectory(ctx, [inst([{ account_id: 'ira', name: 'IRA', mask: '1', type: 'investment', subtype: 'ira' }])], NOW);
    expect((await read()).ira.first_seen).toBe('2026-07-15');
  });

  test('never rewrites an entry it could not read', async () => {
    await fake.hset(ctxKey('accounts:directory'), { ira: 'not-a-ciphertext' });
    await links.recordDirectory(ctx, [inst([{ account_id: 'ira', type: 'investment' }])], NOW);
    expect(await fake.hget<string>(ctxKey('accounts:directory'), 'ira')).toBe('not-a-ciphertext');
  });

  test('skips failed institutions and manual accounts', async () => {
    await links.recordDirectory(ctx, [inst([{ account_id: 'x' }], { error: 'down' }), inst([{ account_id: 'manual_1' }], { manual: true })], NOW);
    expect(await read()).toEqual({});
  });

  test('writes nothing more on a second load the same day', async () => {
    await links.recordDirectory(ctx, [inst([{ account_id: 'ira', type: 'investment' }])], NOW);
    fake.ops = 0;
    await links.recordDirectory(ctx, [inst([{ account_id: 'ira', type: 'investment' }])], NOW + 1000);
    expect(fake.ops).toBe(1); // the read, no write
  });

  // Kept for good, so someone coming back months later (a lapsed
  // subscription, a new owner re-linking) sees what each earlier account was.
  test('keeps the entries of a removed Item, linked or not, long after it was last seen', async () => {
    await links.recordDirectory(ctx, [inst([{ account_id: 'gone' }, { account_id: 'kept' }], { item_id: 'old' })], NOW);
    await links.linkAccounts(ctx, 'kept', 'new', {});
    await links.recordDirectory(ctx, [inst([{ account_id: 'new' }])], NOW + 400 * DAY);
    const dir = await read();
    expect(dir.gone).toBeDefined();
    expect(dir.kept).toBeDefined();
  });

  // What prices a disconnected account in net worth's history
  // (lib/fx/known-accounts.ts): kept from this release on.
  test('keeps the account’s currency, and keeps it when a later load says none', async () => {
    await links.recordDirectory(ctx, [inst([{ account_id: 'ira', type: 'investment', currency: 'EUR' }])], NOW);
    expect((await read()).ira.currency).toBe('EUR');
    await links.recordDirectory(ctx, [inst([{ account_id: 'ira', type: 'investment', currency: null }])], NOW + DAY);
    expect((await read()).ira.currency).toBe('EUR');
    expect(await links.directoryCurrencies(ctx)).toEqual([{ account_id: 'ira', currency: 'EUR', type: 'investment' }]);
  });

  test('an entry from before currencies were kept says none, and one that can’t be read is left out', async () => {
    await fake.hset(ctxKey('accounts:directory'), { old: await encrypt(TEST_CTX, JSON.stringify(entry())), bad: 'not-a-ciphertext' });
    expect(await links.directoryCurrencies(ctx)).toEqual([{ account_id: 'old', currency: null, type: 'credit' }]);
  });

  test('records the provider', async () => {
    await links.recordDirectory(ctx, [inst([{ account_id: 'ira', type: 'investment' }])], NOW);
    expect((await read()).ira.provider).toBe('plaid');
  });

  test('keeps an entry of a stored Item, and one inside the window', async () => {
    await fake.hset(ctxKey('plaid:items'), { stored: JSON.stringify({ item_id: 'stored' }) });
    await links.recordDirectory(ctx, [inst([{ account_id: 'erroring' }], { item_id: 'stored' })], NOW);
    await links.recordDirectory(ctx, [inst([{ account_id: 'recent' }], { item_id: 'old' })], NOW + 10 * DAY);
    // An earlier account offered by hand (90 days) still needs its entry.
    await links.recordDirectory(ctx, [inst([{ account_id: 'new' }])], NOW + 91 * DAY);
    const dir = await read();
    expect(dir.erroring).toBeDefined();
    expect(dir.recent).toBeDefined();
  });
});

describe('per-account history across a link', () => {
  test('joins the old id’s history onto the current account', async () => {
    await fake.hset(ctxKey('history:accounts'), {
      '2026-07-15': await encrypt(TEST_CTX, JSON.stringify({ old: 800 })),
      '2026-07-16': await encrypt(TEST_CTX, JSON.stringify({ old: 850 })),
      '2026-07-17': await encrypt(TEST_CTX, JSON.stringify({ new: 900 })),
    });
    const points = await getAccountHistory(ctx, 'new', ['old']);
    expect(points.map((p) => [p.date, p.value])).toEqual([
      ['2026-07-15', 800],
      ['2026-07-16', 850],
      ['2026-07-17', 900],
    ]);
    expect(await getAccountHistory(ctx, 'new')).toHaveLength(1); // unlinked: split, as before
  });

  test('the current id wins on a date both have', async () => {
    await fake.hset(ctxKey('history:accounts'), { '2026-07-17': await encrypt(TEST_CTX, JSON.stringify({ old: 1, new: 2 })) });
    expect((await getAccountHistory(ctx, 'new', ['old']))[0].value).toBe(2);
  });
});

describe('/api/account-links', () => {
  const call = async (method: string, body?: unknown) => {
    const route = await import('@/app/api/account-links/route');
    const handler = (route as any)[method];
    const res = await handler(new Request('http://x/api/account-links', { method, body: body ? JSON.stringify(body) : undefined }));
    return { status: res.status, body: await res.json() };
  };

  const setup = async () => {
    // A live account remembered for its Item, an old one only in history.
    await rememberAccounts(ctx, [{ item_id: 'item_new', institution_name: 'Capital One', error: null, accounts: [{ account_id: 'new', name: 'Quicksilver', mask: '1234', type: 'credit', subtype: 'credit card' }] } as any]);
    await fake.hset(ctxKey('accounts:directory'), { new: await encrypt(TEST_CTX, JSON.stringify(entry())) });
    await fake.hset(ctxKey('history:accounts'), { '2026-07-16': await encrypt(TEST_CTX, JSON.stringify({ A7: 850 })) });
  };

  test('refuses to link a pair it does not offer', async () => {
    await setup();
    expect((await call('POST', { action: 'link', old: 'A7', to: 'elsewhere' })).status).toBe(409);
    expect((await call('POST', { action: 'link', old: 'made-up', to: 'new' })).status).toBe(409);
    expect((await call('POST', { action: 'link', old: 1, to: 'new' })).status).toBe(400);
  });

  test('links an offered pair, lists it, and unlinks it', async () => {
    await setup();
    const offer = await call('GET');
    expect(offer.body.unclaimed.map((u: any) => u.old)).toEqual(['A7']);
    expect((await call('POST', { action: 'link', old: 'A7', to: 'new' })).body).toEqual({ linked: true });
    const after = await call('GET');
    expect(after.body.links.map((l: any) => [l.old, l.to])).toEqual([['A7', 'new']]);
    expect(after.body.unclaimed).toEqual([]);
    await call('DELETE', { old: 'A7' });
    expect((await call('GET')).body.links).toEqual([]);
  });

  test('a dismissed pair is not offered again', async () => {
    await setup();
    await call('POST', { action: 'dismiss', old: 'A7', to: 'new' });
    expect((await call('GET')).body.unclaimed).toEqual([]);
  });
});

describe('linking by hand', () => {
  const hand = (over: Partial<Parameters<typeof links.manualChoices>[0]> = {}) =>
    links.manualChoices({
      directory: {
        old: entry({ item_id: 'item_old', first_seen: '2025-01-01', last_seen: '2025-06-30' }),
        new: entry({ first_seen: '2026-09-01' }),
      },
      spans: {},
      liveIds: new Set(['new']),
      links: new Map(),
      ...over,
    });

  // A lapsed subscription: back more than a year later.
  test('has no time limit', () => {
    expect(hand().map((c) => [c.old, c.candidates.map((x) => x.id)])).toEqual([['old', ['new']]]);
    // The card itself stops offering it after the window.
    const far = { old: entry({ item_id: 'item_old', last_seen: '2025-06-30' }), new: entry({ first_seen: '2026-09-01' }) };
    expect(suggest({ directory: far }).unclaimed).toEqual([]);
  });

  // A declined or missed match must stay fixable.
  test('still lists an account after "Not the same" and "None of these"', () => {
    const d = new Set(['old>new', links.dismissAllKey('old')]);
    expect(suggest({ dismissed: d }).suggestions).toEqual([]);
    expect(hand().map((c) => c.old)).toEqual(['old']); // dismissals don't apply
  });

  test('keeps the rules that protect a series: kind, overlap, live, linked and manual accounts', () => {
    // Debt to asset: never.
    expect(hand({ directory: { old: entry({ item_id: 'item_old', last_seen: '2025-06-30' }), new: entry({ type: 'depository', subtype: 'checking', first_seen: '2026-09-01' }) } })).toEqual([]);
    // The target's history starts before the earlier one stopped: never.
    expect(hand({ directory: { old: entry({ item_id: 'item_old', last_seen: '2026-09-10' }), new: entry({ first_seen: '2026-09-01' }) } })).toEqual([]);
    // A live earlier account, one already linked, a manual one: never listed.
    expect(hand({ liveIds: new Set(['new', 'old']) })).toEqual([]);
    expect(hand({ links: new Map([['old', { to: 'other', linked_at: '2026-01-01', evidence: {} }]]) })).toEqual([]);
    expect(hand({ directory: { manual_x: entry({ last_seen: '2025-06-30' }), new: entry({ first_seen: '2026-09-01' }) } })).toEqual([]);
    // Nor as a target: a manual account, or one linked to something else.
    expect(hand({ liveIds: new Set(['manual_y']) })).toEqual([]);
    expect(hand({ links: new Map([['new', { to: 'other', linked_at: '2026-01-01', evidence: {} }]]) }).flatMap((c) => c.candidates)).toEqual([]);
  });

  // Something already linked onto the target starts its history earlier.
  test('not to an account whose linked history already overlaps', () => {
    const got = hand({
      directory: {
        old: entry({ item_id: 'item_old', last_seen: '2025-06-30' }),
        joined: entry({ item_id: 'item_j', mask: '7', first_seen: '2025-01-01', last_seen: '2026-08-31' }),
        new: entry({ first_seen: '2026-09-01' }),
      },
      links: new Map([['joined', { to: 'new', linked_at: '2026-09-01', evidence: {} }]]),
    });
    expect(got).toEqual([]);
  });

  test('lists the most recently stopped first', () => {
    const got = hand({
      directory: {
        older: entry({ item_id: 'a', last_seen: '2024-01-01' }),
        newer: entry({ item_id: 'b', mask: '9', last_seen: '2025-06-30' }),
        new: entry({ first_seen: '2026-09-01' }),
      },
    });
    expect(got.map((c) => c.old)).toEqual(['newer', 'older']);
  });

  test('the route links a pair listed by hand, and still refuses anything else', async () => {
    await rememberAccounts(ctx, [{ item_id: 'item_new', institution_name: 'Capital One', error: null, accounts: [{ account_id: 'new', name: 'Quicksilver', mask: '1234', type: 'credit', subtype: 'credit card' }] } as any]);
    await fake.hset(ctxKey('accounts:directory'), {
      new: await encrypt(TEST_CTX, JSON.stringify(entry({ first_seen: '2026-09-01' }))),
      old: await encrypt(TEST_CTX, JSON.stringify(entry({ item_id: 'item_old', last_seen: '2025-06-30' }))),
    });
    await links.dismissAll(ctx, 'old');
    const route = await import('@/app/api/account-links/route');
    const call = async (method: string, body?: unknown) => {
      const res = await (route as any)[method](new Request('http://x/api/account-links', { method, body: body ? JSON.stringify(body) : undefined }));
      return { status: res.status, body: await res.json() };
    };
    const listed = await call('GET');
    expect(listed.body.unclaimed).toEqual([]);
    expect(listed.body.manual.map((m: any) => m.old)).toEqual(['old']);
    expect((await call('POST', { action: 'dismiss', old: 'old', to: 'new' })).status).toBe(409); // by hand is link only
    expect((await call('POST', { action: 'link', old: 'old', to: 'made-up' })).status).toBe(409);
    expect((await call('POST', { action: 'link', old: 'old', to: 'new' })).status).toBe(200);
    const saved = (await links.getLinks(ctx)).get('old')!;
    expect(saved.to).toBe('new');
    expect(saved.evidence).toMatchObject({ basis: 'by_hand', old_provider: 'plaid', to_provider: 'plaid', old_last: '2025-06-30' });
  });
});

describe('recordSnapshot is untouched by links', () => {
  // Stored data is never rewritten: links are resolved on read only.
  test('a snapshot still records raw ids', async () => {
    await links.linkAccounts(ctx, 'old', 'new', {});
    await recordSnapshot(ctx, 100, { new: 100 });
    const today = new Date().toISOString().slice(0, 10);
    const { decrypt } = await import('@/lib/crypto');
    const raw = await fake.hget<string>(ctxKey('history:accounts'), today);
    expect(JSON.parse(await decrypt(TEST_CTX, raw!))).toEqual({ new: 100 });
  });
});

describe('readers that follow links', () => {
  // An earlier id left hidden would keep hiding the account through the link.
  test('Unhide clears every id the account has had', async () => {
    const { setAccountHidden, getHiddenAccounts } = await import('@/lib/hidden');
    await setAccountHidden(ctx, 'old', 'credit', true);
    await links.linkAccounts(ctx, 'old', 'new', {});
    const { POST } = await import('@/app/api/hidden-accounts/route');
    await POST(new Request('http://x', { method: 'POST', body: JSON.stringify({ account_id: 'new', hidden: false }) }));
    expect([...(await getHiddenAccounts(ctx)).keys()]).toEqual([]);
  });

  // A linked earlier id whose account is present is not missing: without this
  // a partial rotation would pause every snapshot for three days.
  test('the vanished check counts a linked id as present', async () => {
    const { checkVanishedAll } = await import('@/lib/vanished');
    await rememberAccounts(ctx, [{ item_id: 'i', institution_name: 'Bank', error: null, accounts: [{ account_id: 'old', type: 'credit' }, { account_id: 'keep', type: 'credit' }] } as any]);
    await links.linkAccounts(ctx, 'old', 'new', {});
    const result = await checkVanishedAll(ctx, [{ item_id: 'i', accounts: [{ account_id: 'new' }, { account_id: 'keep' }] }], NOW);
    expect(result).toEqual({});
  });

  // A failing bank's account known now by a new id is found in a snapshot
  // taken while it still had its old one.
  test('last-known recovery finds a balance under a linked earlier id', async () => {
    const { fillFromLastKnown } = await import('@/lib/last-known');
    const recent = new Date(Date.now() - 2 * DAY).toISOString().slice(0, 10);
    await rememberAccounts(ctx, [{ item_id: 'i', institution_name: 'Bank', error: null, accounts: [{ account_id: 'new', name: 'Card', type: 'credit' }] } as any]);
    await fake.hset(ctxKey('history:accounts'), { [recent]: await encrypt(TEST_CTX, JSON.stringify({ old: 420 })) });
    await links.linkAccounts(ctx, 'old', 'new', {});
    const inst: any = { item_id: 'i', institution_name: 'Bank', error: 'down', accounts: [], holdings: [] };
    await fillFromLastKnown(ctx, [inst]);
    expect(inst.accounts.map((a: any) => [a.account_id, a.balance])).toEqual([['new', 420]]);
  });
});

describe('review follow-ups: what is offered by hand', () => {
  // An account the strict matching can't pair (no mask here) still gets a
  // manual path, instead of none for 45 days.
  test('a known account that fails strict matching can be attached by hand', () => {
    const { suggestions, unclaimed } = suggest({
      directory: { old: entry({ item_id: 'item_old', mask: null, last_seen: '2026-07-16' }), new: entry({ mask: null }) },
    });
    expect(suggestions).toHaveLength(0);
    expect(unclaimed.map((u) => [u.old, u.old_label, u.candidates.map((c) => c.id)])).toEqual([
      ['old', 'Capital One Quicksilver', ['new']],
    ]);
  });

  test('a same-day handoff is offered', () => {
    const { unclaimed } = suggest({
      directory: { new: entry({ first_seen: '2026-07-16' }) },
      spans: { A7: span('2026-07-01', '2026-07-16') },
    });
    expect(unclaimed.map((u) => u.old)).toEqual(['A7']);
  });

  // A closed account's history is not offered to every account opened later.
  test('only to accounts that appeared within the window after it stopped', () => {
    const { unclaimed } = suggest({
      directory: { new: entry({ first_seen: '2026-07-17' }) },
      spans: { A7: span('2026-01-01', '2026-03-01') },
    });
    expect(unclaimed).toEqual([]);
  });

  test('"None of these" stops an account being offered at all', () => {
    const { unclaimed } = suggest({
      directory: { new: entry({ first_seen: '2026-07-17' }) },
      spans: { A7: span('2026-07-01', '2026-07-16') },
      dismissed: new Set([links.dismissAllKey('A7')]),
    });
    expect(unclaimed).toEqual([]);
  });

  // A debt linked to an asset would be subtracted with the wrong sign.
  test('never across debt and asset when the earlier account is known', () => {
    const { unclaimed } = suggest({
      directory: {
        old: entry({ item_id: 'item_old', type: 'depository', subtype: 'checking', mask: null, last_seen: '2026-07-16' }),
        new: entry(), // a credit card
      },
    });
    expect(unclaimed).toEqual([]);
  });

  // X would overlap history already joined onto the account from A.
  test('not to an account whose linked history already covers those dates', () => {
    const { unclaimed } = suggest({
      directory: { new: entry({ first_seen: '2026-07-17' }) },
      spans: { A: span('2026-07-01', '2026-07-16'), X: span('2026-07-05', '2026-07-14') },
      links: new Map([['A', { to: 'new', linked_at: '2026-08-01', evidence: { old_last: '2026-07-16' } }]]),
    });
    expect(unclaimed.map((u) => u.old)).toEqual([]);
  });
});

describe('review follow-ups: following links', () => {
  // The account's own timeline decides who wins a shared date, not the order
  // the user happened to link in, so the preview matches the result.
  test('earlier ids are ordered by when they last reported', () => {
    const ls = new Map([
      ['A', { to: 'B', linked_at: '2026-09-01T00:00:00Z', evidence: { old_last: '2026-06-01' } }],
      ['X', { to: 'B', linked_at: '2026-08-01T00:00:00Z', evidence: { old_last: '2026-07-01' } }],
    ]);
    expect(links.sameAccountIds('B', ls)).toEqual(['B', 'X', 'A']);
  });

  test('a hidden account’s earlier id is subtracted with its own recorded kind', () => {
    const hidden = new Map([['new', { type: 'credit', hidden_at: 'x' }]]);
    const ls = new Map([['old', { to: 'new', linked_at: '1', evidence: { old_type: 'depository' } }]]);
    expect(links.expandHidden(hidden, ls).get('old')?.type).toBe('depository');
  });

  test('getEffectiveHidden fails closed on an unreadable link when something is hidden', async () => {
    const { setAccountHidden } = await import('@/lib/hidden');
    await setAccountHidden(ctx, 'new', 'credit', true);
    await fake.hset(ctxKey('account-links'), { old: 'not-a-ciphertext' });
    await expect(links.getEffectiveHidden(ctx)).rejects.toThrow();
  });

  // Nothing to hide, so a bad link must not take down the dashboard.
  test('getEffectiveHidden ignores an unreadable link when nothing is hidden', async () => {
    await fake.hset(ctxKey('account-links'), { old: 'not-a-ciphertext' });
    expect((await links.getEffectiveHidden(ctx)).hidden.size).toBe(0);
  });

  // An unreadable live set would make a paused link look active, and Unhide
  // would clear the other account's hidden flag for good.
  test('Unhide fails rather than guess when the live accounts cannot be read', async () => {
    const { setAccountHidden, getHiddenAccounts } = await import('@/lib/hidden');
    await rememberAccounts(ctx, [{ item_id: 'i', institution_name: 'Bank', error: null, accounts: [{ account_id: 'old', type: 'credit' }, { account_id: 'new', type: 'credit' }] } as any]);
    await links.linkAccounts(ctx, 'old', 'new', {});
    await setAccountHidden(ctx, 'old', 'credit', true);
    await setAccountHidden(ctx, 'new', 'credit', true);
    await fake.hset(ctxKey('accounts:meta'), { i: 'not-a-ciphertext' });
    const { POST } = await import('@/app/api/hidden-accounts/route');
    const res = await POST(new Request('http://x', { method: 'POST', body: JSON.stringify({ account_id: 'new', hidden: false }) }));
    expect(res.status).toBe(500);
    expect([...(await getHiddenAccounts(ctx)).keys()].sort()).toEqual(['new', 'old']);
  });

  // A load in flight during a disconnect can write the Item's record back.
  test('an Item no longer stored is not live', async () => {
    await rememberAccounts(ctx, [{ item_id: 'i', institution_name: 'Bank', error: null, accounts: [{ account_id: 'a', type: 'credit' }] } as any]);
    await rememberRaw(ctx, [{ item_id: 'removed', institution_name: 'Bank', error: null, accounts: [{ account_id: 'b', type: 'credit' }] } as any]);
    expect([...(await links.liveAccountIds(ctx))]).toEqual(['a']);
  });

  // Paused (the old id is live again): the two are separate accounts, each
  // hidden or not on its own.
  test('a paused link neither hides nor unhides the other account', async () => {
    const { setAccountHidden, getHiddenAccounts } = await import('@/lib/hidden');
    await rememberAccounts(ctx, [{ item_id: 'i', institution_name: 'Bank', error: null, accounts: [{ account_id: 'old', type: 'credit' }, { account_id: 'new', type: 'credit' }] } as any]);
    await links.linkAccounts(ctx, 'old', 'new', {});
    await setAccountHidden(ctx, 'old', 'credit', true);
    expect([...(await links.getEffectiveHidden(ctx)).hidden.keys()]).toEqual(['old']);
    await setAccountHidden(ctx, 'new', 'credit', true);
    const { POST } = await import('@/app/api/hidden-accounts/route');
    await POST(new Request('http://x', { method: 'POST', body: JSON.stringify({ account_id: 'new', hidden: false }) }));
    expect([...(await getHiddenAccounts(ctx)).keys()]).toEqual(['old']);
  });

  test('last-known recovery ignores a paused link', async () => {
    const { fillFromLastKnown } = await import('@/lib/last-known');
    const recent = new Date(Date.now() - 2 * DAY).toISOString().slice(0, 10);
    await rememberAccounts(ctx, [{ item_id: 'i', institution_name: 'Bank', error: null, accounts: [{ account_id: 'old', name: 'A', type: 'credit' }, { account_id: 'new', name: 'B', type: 'credit' }] } as any]);
    await fake.hset(ctxKey('history:accounts'), { [recent]: await encrypt(TEST_CTX, JSON.stringify({ old: 100, new: 200 })) });
    await links.linkAccounts(ctx, 'old', 'new', {});
    const inst: any = { item_id: 'i', institution_name: 'Bank', error: 'down', accounts: [], holdings: [] };
    await fillFromLastKnown(ctx, [inst]);
    expect(inst.accounts.map((a: any) => [a.account_id, a.balance]).sort()).toEqual([['new', 200], ['old', 100]]);
  });

  // The subtraction itself, through the expanded set, on a real date keyed by
  // the old id and an estimated date keyed by the new one.
  test('getHistory subtracts a hidden account under every id it has had', async () => {
    const { getHistory, replaceEstimated, replaceEstimatedAccounts, replaceEstimatedFlat } = await import('@/lib/history');
    await fake.hset(ctxKey('history:net-worth'), { '2026-07-15': await encrypt(TEST_CTX, '1000') });
    await fake.hset(ctxKey('history:accounts'), { '2026-07-15': await encrypt(TEST_CTX, JSON.stringify({ old: 300, cash: 700 })) });
    await replaceEstimated(ctx, [{ date: '2026-07-10', value: 900 }]);
    await replaceEstimatedAccounts(ctx, [{ date: '2026-07-10', balances: { old: 250, cash: 650 } }]);
    await replaceEstimatedFlat(ctx, [{ date: '2026-07-10', balances: {} }]);
    const hidden = links.expandHidden(
      new Map([['new', { type: 'depository', hidden_at: 'x' }]]),
      new Map([['old', { to: 'new', linked_at: '1', evidence: {} }]])
    );
    const byDate = Object.fromEntries((await getHistory(ctx, hidden)).map((p) => [p.date, p.value]));
    expect(byDate['2026-07-15']).toBe(700);
    expect(byDate['2026-07-10']).toBe(650);
  });

  // Suggestions, like manual choices, start from where the account's joined
  // history starts, so they never overlap history linked on before.
  test('no suggestion overlaps history already linked to the account', () => {
    const { suggestions } = suggest({
      spans: { A: span('2026-07-01', '2026-07-20') },
      links: new Map([['A', { to: 'new', linked_at: '2026-08-01', evidence: { old_last: '2026-07-20' } }]]),
    });
    expect(suggestions).toEqual([]);
  });
});

describe('review follow-ups: routes', () => {
  // The preview shows exactly the chart linking will produce.
  test('the account-history preview matches the linked result', async () => {
    await rememberAccounts(ctx, [{ item_id: 'i', institution_name: 'Bank', error: null, accounts: [{ account_id: 'B', type: 'credit' }] } as any]);
    await fake.hset(ctxKey('history:accounts'), {
      '2026-06-01': await encrypt(TEST_CTX, JSON.stringify({ A: 1, X: 2 })),
      '2026-07-01': await encrypt(TEST_CTX, JSON.stringify({ X: 3 })),
      '2026-08-01': await encrypt(TEST_CTX, JSON.stringify({ B: 4 })),
    });
    await links.linkAccounts(ctx, 'A', 'B', { old_last: '2026-06-01' });
    const { GET } = await import('@/app/api/account-history/route');
    const preview = await (await GET(new Request('http://x/api/account-history?id=B&with=X'))).json();
    await links.linkAccounts(ctx, 'X', 'B', { old_last: '2026-07-01' });
    const linked = await (await GET(new Request('http://x/api/account-history?id=B'))).json();
    expect(preview.points).toEqual(linked.points);
    expect(linked.points[0]).toEqual({ date: '2026-06-01', value: 2 }); // X reported later, so it wins
  });

  // The directory stamp can run past the last balance; the link records the
  // later of the two, so the preview must too.
  test('the preview orders by the date the link will record', async () => {
    await rememberAccounts(ctx, [{ item_id: 'i', institution_name: 'Bank', error: null, accounts: [{ account_id: 'B', type: 'credit' }] } as any]);
    await fake.hset(ctxKey('history:accounts'), {
      '2026-06-01': await encrypt(TEST_CTX, JSON.stringify({ A: 1, X: 2 })),
      '2026-08-01': await encrypt(TEST_CTX, JSON.stringify({ B: 4 })),
    });
    await fake.hset(ctxKey('accounts:directory'), {
      A: await encrypt(TEST_CTX, JSON.stringify(entry({ item_id: 'gone', last_seen: '2026-07-10' }))),
    });
    // A's link records the directory stamp; X has only its balances.
    await links.linkAccounts(ctx, 'X', 'B', { old_last: '2026-06-01' });
    const { GET } = await import('@/app/api/account-history/route');
    const preview = await (await GET(new Request('http://x/api/account-history?id=B&with=A'))).json();
    expect(preview.points[0]).toEqual({ date: '2026-06-01', value: 1 }); // A was seen later, so it wins
  });

  // Accounts > Investments reads every investment account in one request; each
  // comes back joined through its own links, as the one-id form answers it.
  test('several ids answer each account as one id does', async () => {
    await rememberAccounts(ctx, [{ item_id: 'i', institution_name: 'Bank', error: null, accounts: [{ account_id: 'B', type: 'investment' }, { account_id: 'C', type: 'investment' }] } as any]);
    await fake.hset(ctxKey('history:accounts'), {
      '2026-06-01': await encrypt(TEST_CTX, JSON.stringify({ A: 1, C: 5 })),
      '2026-08-01': await encrypt(TEST_CTX, JSON.stringify({ B: 4, C: 6 })),
    });
    await links.linkAccounts(ctx, 'A', 'B', { old_last: '2026-06-01' });
    const { GET } = await import('@/app/api/account-history/route');
    const one = async (id: string) => (await (await GET(new Request(`http://x/api/account-history?id=${id}`))).json()).points;

    const res = await GET(new Request('http://x/api/account-history?ids=B,C,B,nobody'));
    expect(res.status).toBe(200);
    const { histories } = await res.json();
    expect(Object.keys(histories)).toEqual(['B', 'C', 'nobody']);
    expect(histories.B).toEqual(await one('B'));
    expect(histories.B[0]).toEqual({ date: '2026-06-01', value: 1 }); // through the link
    expect(histories.C).toEqual(await one('C'));
    expect(histories.nobody).toEqual([]);
  });

  // Links that can't be read leave each account unjoined, its own history
  // as it was before links, one id or several.
  test('links that can’t be read leave the history unjoined, one id or several', async () => {
    await rememberAccounts(ctx, [{ item_id: 'i', institution_name: 'Bank', error: null, accounts: [{ account_id: 'B', type: 'investment' }] } as any]);
    await fake.hset(ctxKey('history:accounts'), {
      '2026-06-01': await encrypt(TEST_CTX, JSON.stringify({ A: 1 })),
      '2026-08-01': await encrypt(TEST_CTX, JSON.stringify({ B: 4 })),
    });
    await links.linkAccounts(ctx, 'A', 'B', { old_last: '2026-06-01' });
    const { GET } = await import('@/app/api/account-history/route');
    const one = async () => (await (await GET(new Request('http://x/api/account-history?id=B'))).json()).points;
    const several = async () => (await (await GET(new Request('http://x/api/account-history?ids=B'))).json()).histories.B;
    expect(await one()).toEqual([{ date: '2026-06-01', value: 1 }, { date: '2026-08-01', value: 4 }]);
    await fake.hset(ctxKey('account-links'), { A: 'not-a-ciphertext' });
    expect(await one()).toEqual([{ date: '2026-08-01', value: 4 }]);
    expect(await several()).toEqual([{ date: '2026-08-01', value: 4 }]);
  });

  test('several ids refuse an empty list, too many, and an overlong id', async () => {
    const { GET } = await import('@/app/api/account-history/route');
    const status = async (ids: string) => (await GET(new Request(`http://x/api/account-history?ids=${ids}`))).status;
    const list = (n: number) => Array.from({ length: n }, (_, i) => `a${i}`).join(',');
    expect(await status(',')).toBe(400);
    expect(await status(list(51))).toBe(400);
    expect(await status('x'.repeat(101))).toBe(400);
    expect(await status(list(50))).toBe(200);
  });

  test('goals follow a link to the current account', async () => {
    const { setGoals } = await import('@/lib/goals');
    await setGoals(ctx, [{ id: 'g', name: 'Pay off', target: 1000, account_id: 'old', created_at: '2026-01-01' } as any]);
    await links.linkAccounts(ctx, 'old', 'new', {});
    const { GET } = await import('@/app/api/goals/route');
    const body = await (await GET()).json();
    expect(body.goals[0].account_id).toBe('new');
  });

  test('"None of these" is accepted only for an offered account', async () => {
    await rememberAccounts(ctx, [{ item_id: 'item_new', institution_name: 'Capital One', error: null, accounts: [{ account_id: 'new', type: 'credit' }] } as any]);
    await fake.hset(ctxKey('accounts:directory'), { new: await encrypt(TEST_CTX, JSON.stringify(entry())) });
    await fake.hset(ctxKey('history:accounts'), { '2026-07-16': await encrypt(TEST_CTX, JSON.stringify({ A7: 850 })) });
    const route = await import('@/app/api/account-links/route');
    const post = (body: unknown) => route.POST(new Request('http://x', { method: 'POST', body: JSON.stringify(body) }));
    expect((await post({ action: 'dismiss_all', old: 'made-up' })).status).toBe(409);
    expect((await post({ action: 'dismiss_all', old: 'A7' })).status).toBe(200);
    expect((await (await route.GET()).json()).unclaimed).toEqual([]);
  });

  test('lists an unreadable link so it can be removed, and never offers its old id', async () => {
    await rememberAccounts(ctx, [{ item_id: 'item_new', institution_name: 'Capital One', error: null, accounts: [{ account_id: 'new', type: 'credit' }] } as any]);
    await fake.hset(ctxKey('accounts:directory'), { new: await encrypt(TEST_CTX, JSON.stringify(entry())) });
    await fake.hset(ctxKey('history:accounts'), { '2026-07-16': await encrypt(TEST_CTX, JSON.stringify({ A7: 850 })) });
    await fake.hset(ctxKey('account-links'), { A7: 'not-a-ciphertext' });
    const route = await import('@/app/api/account-links/route');
    const body = await (await route.GET()).json();
    expect(body.broken).toEqual(['A7']);
    expect(body.unclaimed).toEqual([]);
    await route.DELETE(new Request('http://x', { method: 'DELETE', body: JSON.stringify({ old: 'A7' }) }));
    expect((await (await route.GET()).json()).broken).toEqual([]);
  });
});

describe('the account-links lock', () => {
  test('outlives any request that holds it', async () => {
    const { LINKS_LOCK_REQUEST_SECONDS } = await import('@/lib/links');
    for (const path of ['account-links', 'hidden-accounts', 'user-restore/forget']) {
      const route: any = await import(`@/app/api/${path}/route`);
      expect(route.maxDuration).toBe(LINKS_LOCK_REQUEST_SECONDS);
    }
  });
});
