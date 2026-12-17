import { describe, expect, test, mock, beforeEach, afterEach, afterAll } from 'bun:test';
import { clerk } from './clerk-mock';
import { startRedis, upstashOn, type RealRedis } from './real-redis';
import { FakeRedis, storageMock, registerTestContainer, TEST_CONTAINER, testKey } from './fake-redis';

// Clerk's auth(), reduced to who is signed in.

const fake = new FakeRedis();
// The fake, or a real Redis answering as Upstash does (the last suite).
let client: unknown = fake;
mock.module('@/lib/storage', () => ({ ...storageMock(fake), redis: () => client, rawRedis: () => client }));

const { dataCtx, deploymentCtx, signedInCtx } = await import('@/lib/data-ctx');
const ingest = await import('@/app/api/ingest/balance/route');
const { ownerContainer, ownersKey } = await import('@/lib/owners');
const { forgetDeployment } = await import('@/lib/deployment');
const { registryKey, isContainerId } = await import('@/lib/containers');

const saved = { ...process.env };
beforeEach(async () => {
  fake.reset();
  forgetDeployment();
  clerk.signedIn = null;
  process.env.NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY = 'pk_test_x';
  process.env.CLERK_SECRET_KEY = 'sk_test_x';
  // Nobody owns the container yet: this file is about the claim that maps one.
  await registerTestContainer(fake, 'active', { owner: false });
});
afterEach(() => {
  process.env = { ...saved };
});

const owners = async () => (await fake.hgetall<Record<string, string>>(ownersKey())) ?? {};

describe('which container a Clerk account reaches', () => {
  test('the first sign-in claims the data already here, and keeps it', async () => {
    clerk.signedIn = 'user_owner';
    expect(String((await dataCtx()).container)).toBe(TEST_CONTAINER);
    expect(await owners()).toEqual({ user_owner: TEST_CONTAINER });
    expect(String((await dataCtx()).container)).toBe(TEST_CONTAINER);
  });

  test('anyone after that gets a new, empty container of their own, never the first one', async () => {
    clerk.signedIn = 'user_owner';
    await dataCtx();
    clerk.signedIn = 'user_partner';
    const theirs = String((await dataCtx()).container);
    expect(theirs).not.toBe(TEST_CONTAINER);
    expect(String((await dataCtx()).container)).toBe(theirs); // and keeps it
    const record = JSON.parse((await fake.hget<string>(registryKey(), theirs))!);
    expect(record).toMatchObject({ status: 'active', primary: false });
    expect(await owners()).toEqual({ user_owner: TEST_CONTAINER, user_partner: theirs });
    // The deployment's container is still the first one: jobs without a session use it.
    forgetDeployment();
    expect(String((await deploymentCtx()).container)).toBe(TEST_CONTAINER);
  });

  test('two first sign-ins at once: one claims the data, the other gets its own', async () => {
    const [a, b] = await Promise.all([ownerContainer('user_a'), ownerContainer('user_b')]);
    expect(new Set([String(a), String(b)]).size).toBe(2);
    expect([String(a), String(b)]).toContain(TEST_CONTAINER);
    expect(Object.keys(await owners()).length).toBe(2);
  });

  // Someone cleared the whole map by hand: whoever signs in next must not take
  // the first container, with its owner's banks.
  test('with nothing mapped but several containers, nobody claims anything', async () => {
    await ownerContainer('user_owner');
    const theirs = await ownerContainer('user_partner');
    await fake.del(ownersKey());
    await expect(ownerContainer('user_partner')).rejects.toThrow('several containers exist');
    await expect(ownerContainer('user_owner')).rejects.toThrow('several containers exist');
    expect(await owners()).toEqual({});
    const registry = (await fake.hgetall<Record<string, string>>(registryKey())) ?? {};
    expect(Object.keys(registry).sort()).toEqual([TEST_CONTAINER, String(theirs)].sort());
  });

  test('a new account signing in from two tabs at once gets one container', async () => {
    await ownerContainer('user_owner');
    const [a, b] = await Promise.all([ownerContainer('user_partner'), ownerContainer('user_partner')]);
    expect(String(a)).toBe(String(b));
    const registry = (await fake.hgetall<Record<string, string>>(registryKey())) ?? {};
    expect(Object.keys(registry).length).toBe(2);
  });

  test('the owner in two tabs at once gets the same container both times', async () => {
    const [a, b] = await Promise.all([ownerContainer('user_owner'), ownerContainer('user_owner')]);
    expect([String(a), String(b)]).toEqual([TEST_CONTAINER, TEST_CONTAINER]);
  });

  test('a container that is not active, or gone, is not reached', async () => {
    await ownerContainer('user_owner');
    await fake.hset(registryKey(), { [TEST_CONTAINER]: JSON.stringify({ status: 'restoring', primary: true, created_at: 'x' }) });
    await expect(ownerContainer('user_owner')).rejects.toThrow('restoring');
    await fake.del(registryKey());
    await expect(ownerContainer('user_owner')).rejects.toThrow('not in the registry');
  });

  test('a mapping that is not a container id is refused', async () => {
    await fake.hset(ownersKey(), { user_owner: 'not-a-container' });
    await expect(ownerContainer('user_owner')).rejects.toThrow('not a container');
  });

  test('nothing to claim yet', async () => {
    await fake.del(registryKey());
    forgetDeployment();
    await expect(ownerContainer('user_owner')).rejects.toThrow('No container exists yet');
    expect(await owners()).toEqual({});
    expect(await fake.hgetall(registryKey())).toBeNull(); // nothing made up either
  });

  test('signed out reaches nothing', async () => {
    await expect(dataCtx()).rejects.toThrow('Not signed in');
    await expect(signedInCtx()).rejects.toThrow('Not signed in');
  });
});

describe('one read on every request', () => {
  test('a mapped account’s container and its record come in one step', async () => {
    await fake.hset(ownersKey(), { user_owner: TEST_CONTAINER });
    const before = fake.ops;
    expect(String(await ownerContainer('user_owner'))).toBe(TEST_CONTAINER);
    expect(fake.ops - before).toBe(1);
  });

  test('what it refuses, it refuses as before, in the same words', async () => {
    const other = '00000000-0000-4000-8000-0000000000aa';
    await fake.hset(ownersKey(), { deleting: `deleted:${TEST_CONTAINER}`, junk: 'not-a-container', unregistered: other });
    await expect(ownerContainer('deleting')).rejects.toThrow('This account is being deleted.');
    await expect(ownerContainer('junk')).rejects.toThrow('This account maps to something that is not a container.');
    await expect(ownerContainer('unregistered')).rejects.toThrow('This account’s container is not in the registry.');
    await registerTestContainer(fake, 'restoring');
    await fake.hset(ownersKey(), { user_owner: TEST_CONTAINER });
    await expect(ownerContainer('user_owner')).rejects.toThrow('This account’s container is restoring.');
    await fake.hset(registryKey(), { [TEST_CONTAINER]: 'not json' });
    await expect(ownerContainer('user_owner')).rejects.toThrow(`The registry entry for ${TEST_CONTAINER} is unreadable.`);
  });
});

describe('what stays as it was', () => {
  test('the balance ingest uses the deployment container', async () => {
    expect(String((await deploymentCtx()).container)).toBe(TEST_CONTAINER);
    expect(await owners()).toEqual({});
  });

  // Never a guess: a deployment container that can't be used refuses the
  // ingest with the reason, and none at all says so.
  test('the balance ingest is refused, with the reason, when the deployment container can’t be used', async () => {
    process.env.CONTAINER_ID = '1c7e6b63-4d2e-4f3a-9b0c-2d3e4f5a6b7c'; // not in the registry
    forgetDeployment();
    await expect(deploymentCtx()).rejects.toThrow('CONTAINER_ID names a container that is not in the registry.');
    process.env.INGEST_SECRET = 'ingest';
    const res = await ingest.POST(
      new Request('http://x/api/ingest/balance', {
        method: 'POST',
        headers: { authorization: 'Bearer ingest', 'content-type': 'application/json' },
        body: JSON.stringify({ account_id: 'manual_nope', balance: 1 }),
      })
    );
    expect([res.status, await res.json()]).toEqual([503, { error: 'CONTAINER_ID names a container that is not in the registry.' }]);
    delete process.env.CONTAINER_ID;
    await fake.del(registryKey());
    forgetDeployment();
    await expect(deploymentCtx()).rejects.toThrow('No container exists yet.');
  });

  test('the owner map is environment-wide, not inside a container', () => {
    expect(ownersKey()).toBe(testKey('owners'));
  });
});

describe('the balance ingest', () => {
  // It authenticates with its own secret and has no Clerk session: it must
  // still reach the deployment's container rather than be refused.
  test('does not ask Clerk who is signed in', async () => {
    process.env.INGEST_SECRET = 'ingest';
    const res = await ingest.POST(
      new Request('http://x/api/ingest/balance', {
        method: 'POST',
        headers: { authorization: 'Bearer ingest', 'content-type': 'application/json' },
        body: JSON.stringify({ account_id: 'manual_nope', balance: 1 }),
      })
    );
    expect(res.status).not.toBe(503);
  });
});

const hasRedis = Bun.which('redis-server') !== null;
describe.skipIf(!hasRedis && !process.env.CI)('the owner claim, on a real Redis', () => {
  let real: RealRedis | null = null;
  afterAll(() => real?.stop());

  test('claims the data once, then gives each new account its own container', async () => {
    real = await startRedis();
    const r = real.client;
    const { CLAIM_OR_CREATE } = await import('@/lib/owners');
    const run = (user: string, existing: string, fresh: string) =>
      r.send('EVAL', [CLAIM_OR_CREATE, '2', 'owners', 'registry', user, existing, fresh, '{"new":true}']);
    expect(await run('user_a', '', 'x0')).toBe(''); // nothing to claim: nothing written
    expect(await r.send('EXISTS', ['owners'])).toBe(0);
    expect(await run('user_a', 'c1', 'x1')).toBe('c1'); // claims
    expect(await r.send('HEXISTS', ['registry', 'x1'])).toBe(0);
    expect(await run('user_a', 'c1', 'x2')).toBe('c1'); // already mapped
    expect(await run('user_b', 'c1', 'c2')).toBe('c2'); // a new one
    expect(await r.send('HGET', ['registry', 'c2'])).toBe('{"new":true}');
    expect(await run('user_b', 'c1', 'c3')).toBe('c2');
    await expect(run('user_c', 'c1', 'c2')).rejects.toThrow('already registered'); // never two accounts in one
    expect(await r.send('HGETALL', ['owners'])).toEqual({ user_a: 'c1', user_b: 'c2' });
    await r.send('DEL', ['owners']);
    await r.send('HSET', ['registry', 'c1', '{}']);
    await expect(run('user_b', 'c1', 'c9')).rejects.toThrow('NOCLAIM'); // cleared with several: no claim
    expect(await r.send('EXISTS', ['owners'])).toBe(0);
  });

  // The birth key (lib/container-key-lua.ts): written in the step that
  // registers the container, or not at all, leaving it to the migration pass.
  test('a new account gets its data key in the same step, unless one cannot be claimed', async () => {
    real ??= await startRedis();
    const r = real.client;
    await r.send('FLUSHALL', []);
    const { CLAIM_OR_CREATE } = await import('@/lib/owners');
    const keys = ['owners', 'registry', 'map', 'keys', 'rotation', 'lock', 'master'];
    const run = (user: string, fresh: string, id: string, master = 'M') =>
      r.send('EVAL', [CLAIM_OR_CREATE, String(keys.length), ...keys, user, 'c1', fresh, '{"new":true}', id, `{"rec":"${id}"}`, `{"key":"${id}"}`, master]);
    await r.send('HSET', ['owners', 'first', 'c1']);
    await r.send('HSET', ['registry', 'c1', '{}']);
    expect(await run('user_a', 'c2', 'k2-aaaaaaaa')).toBe('c2');
    expect(await r.send('HGET', ['keys', 'k2-aaaaaaaa'])).toBe('{"rec":"k2-aaaaaaaa"}');
    expect(await r.send('HGET', ['map', 'c2'])).toBe('{"key":"k2-aaaaaaaa"}');
    expect(await r.send('GET', ['master'])).toBe('M'); // recorded, as none was
    // Another master recorded: the container is registered, without a key.
    expect(await run('user_b', 'c3', 'k3-bbbbbbbb', 'OTHER')).toBe('c3');
    expect(await r.send('HGET', ['owners', 'user_b'])).toBe('c3');
    expect(await r.send('HEXISTS', ['keys', 'k3-bbbbbbbb'])).toBe(0);
    expect(await r.send('HEXISTS', ['map', 'c3'])).toBe(0);
    // A master rotation prepared, or a rotation step holding the lock: the same.
    await r.send('SET', ['rotation', '{}']);
    expect(await run('user_c', 'c4', 'k4-cccccccc')).toBe('c4');
    expect(await r.send('HEXISTS', ['map', 'c4'])).toBe(0);
    await r.send('DEL', ['rotation']);
    await r.send('SET', ['lock', 'x']);
    expect(await run('user_d', 'c5', 'k5-dddddddd')).toBe('c5');
    expect(await r.send('HEXISTS', ['map', 'c5'])).toBe(0);
    await r.send('DEL', ['lock']);
    // A key id already taken is never overwritten.
    expect(await run('user_e', 'c6', 'k2-aaaaaaaa')).toBe('c6');
    expect(await r.send('HGET', ['keys', 'k2-aaaaaaaa'])).toBe('{"rec":"k2-aaaaaaaa"}');
    expect(await r.send('HEXISTS', ['map', 'c6'])).toBe(0);
    // Claiming the data already here makes no key: that container is the pass's.
    await r.send('DEL', ['owners', 'registry']);
    await r.send('HSET', ['registry', 'c1', '{}']);
    expect(await run('user_f', 'c7', 'k7-ffffffff')).toBe('c1');
    expect(await r.send('HEXISTS', ['map', 'c1'])).toBe(0);
    expect(await r.send('HEXISTS', ['keys', 'k7-ffffffff'])).toBe(0);
  });
});

describe.skipIf(!hasRedis && !process.env.CI)('the one-step read, on a real Redis', () => {
  let real: RealRedis | null = null;
  let upstash: ReturnType<typeof upstashOn>;
  beforeEach(async () => {
    real ??= await startRedis();
    await real.client.send('FLUSHALL', []);
    upstash = upstashOn(real.client);
    client = upstash;
  });
  afterAll(() => {
    real?.stop();
    real = null;
    client = fake;
  });

  test('a mapped account’s container, in one read-only command', async () => {
    const send = (command: string, args: string[]) => real!.client.send(command, args);
    await send('HSET', [ownersKey(), 'user_owner', TEST_CONTAINER]);
    await send('HSET', [registryKey(), TEST_CONTAINER, JSON.stringify({ status: 'active', primary: true, created_at: '2026-01-01T00:00:00.000Z' })]);
    upstash.sent.length = 0;
    expect(String(await ownerContainer('user_owner'))).toBe(TEST_CONTAINER);
    expect(upstash.sent).toEqual(['eval_ro']);
  });

  // An entry that decodes to nothing (stored as "null") is no entry, as the
  // read before it took it: on to the claim step, which finds the entry there
  // and so has nothing to give, rather than refusing it as not a container.
  test('an entry that decodes to nothing is taken as none', async () => {
    const send = (command: string, args: string[]) => real!.client.send(command, args);
    await send('HSET', [ownersKey(), 'user', 'null']);
    await send('HSET', [registryKey(), TEST_CONTAINER, JSON.stringify({ status: 'active', primary: true, created_at: '2026-01-01T00:00:00.000Z' })]);
    forgetDeployment();
    await expect(ownerContainer('user')).rejects.toThrow('No container to claim.');
  });

  // What the two reads it replaces would have handed the same checks: the
  // owners entry, and the registry entry for it, each decoded as Upstash
  // decodes it, whatever was stored.
  test('decodes as the two reads did, whatever is stored', async () => {
    const send = (command: string, args: string[]) => real!.client.send(command, args);
    const { OWNED_WITH_RECORD } = await import('@/lib/owners');
    const entries = [TEST_CONTAINER, 'null', '123', '1e400', 'true', '""', '{"a":1}', '[1,2]', `deleted:${TEST_CONTAINER}`, ' 7 '];
    const records = ['{"status":"active","primary":true,"created_at":"x"}', 'null', '42', '9007199254740993', 'not json', null];
    for (const entry of entries) {
      for (const record of records) {
        await send('FLUSHALL', []);
        await send('HSET', [ownersKey(), 'user', entry]);
        if (record !== null) await send('HSET', [registryKey(), entry, record]);
        const first: unknown = await upstash.hget(ownersKey(), 'user');
        const answer = (await upstash.evalRo(OWNED_WITH_RECORD, [ownersKey(), registryKey()], ['user'])) as unknown[] | null;
        expect(answer?.[0] ?? null).toEqual(first as object | null);
        // The record is read only for an entry that names a container: any
        // other is refused before it, either way.
        if (typeof first === 'string' && isContainerId(first)) expect(answer?.[1] ?? null).toEqual((await upstash.hget(registryKey(), first)) as object | null);
      }
    }
    // No entry at all.
    await send('FLUSHALL', []);
    expect(await upstash.evalRo(OWNED_WITH_RECORD, [ownersKey(), registryKey()], ['user'])).toBeNull();
  });
});
