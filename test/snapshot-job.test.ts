import { describe, expect, test, mock, beforeEach, afterEach, beforeAll, afterAll, setSystemTime } from 'bun:test';
import { FakeRedis, storageMock, unscopedDataKeys } from './fake-redis';
import { startRedis, type RealRedis } from './real-redis';
import { clerk } from './clerk-mock';

process.env.PLAID_ENCRYPTION_KEY = Buffer.alloc(32, 7).toString('base64');

const fake = new FakeRedis({ deserialize: true });
// Nothing may be written outside a container (#53).
afterEach(() => expect(unscopedDataKeys(fake)).toEqual([]));
mock.module('@/lib/storage', () => storageMock(fake));

const { registryKey, ContainerError } = await import('@/lib/containers');
const { kc } = await import('@/lib/storage');
const { runSnapshots, readRegistry, readRuns, readRun, reasonOf, nothingSnapshotted, REGISTRY_RETRY_MS, LOCK_SECONDS, RELEASE_LOCK, RUNS_KEEP_DAYS } = await import('@/lib/snapshot-job');
const { forgetEpochs } = await import('@/lib/sessions');
const runsRoute = await import('@/app/api/snapshot-runs/route');
const { withRateLimitRetry, isRateLimited, RATE_LIMIT_MAX_ELAPSED_MS } = await import('@/lib/rate-limit-retry');

type Id = Parameters<typeof readRuns>[0]['container'];
// The file's own clock, the afternoon of DATE: a run prunes the outcomes older
// than RUNS_KEEP_DAYS by the clock, so against the real one DATE's own record
// would be pruned as soon as it was written, once DATE was that old.
const DATE = '2026-09-25';
beforeAll(() => setSystemTime(new Date(`${DATE}T13:00:00Z`)));
afterAll(() => setSystemTime());
const ids = Array.from({ length: 5 }, () => crypto.randomUUID() as Id);
const [A, B, C] = ids;

async function register(entries: [Id, string][]) {
  for (const [id, status] of entries) {
    await fake.hset(registryKey(), { [id]: JSON.stringify({ status, primary: id === A, created_at: `2026-01-0${ids.indexOf(id) + 1}` }) });
  }
  return readRegistry();
}

const saved = { ...process.env };
const errors = console.error;
beforeEach(() => {
  fake.reset();
  forgetEpochs();
  delete process.env.CONTAINER_ID;
  console.error = () => {};
});
afterEach(() => {
  process.env = { ...saved };
  console.error = errors;
});

describe('the records of showings, pruned in each container’s run', () => {
  test('first, before the snapshot, never failing it, and with the emails still sent after every container', async () => {
    const { accessLogStore, slotOf } = await import('@/lib/access-log');
    const { PRUNE_BUDGET_MS, SIGN_BUDGET_MS, START_BUDGET_MS, MAIL_DEADLINE_MS } = await import('@/lib/snapshot-job');
    const registry = await register([[A, 'active'], [B, 'active']]);
    // Records whose connections have ended (there are none), in both containers.
    const record = { shown: [{ at: slotOf(Date.now()), times: 1, read: { a: 'balance' as const } }] };
    for (const container of [A, B]) await accessLogStore.set({ container }, 'e'.repeat(32), record);
    // B's records can't even be reached: its run goes on as if they weren't there.
    const hgetall = fake.hgetall.bind(fake);
    (fake as any).hgetall = (key: string) => (key === kc({ container: B }, 'sharing-access-log') ? Promise.reject(new Error('down')) : hgetall(key));
    try {
      const report = await runSnapshots(registry, { scheduledFor: DATE });
      expect(report.results.map((r) => [r.container, r.status])).toEqual([
        [A, 'empty'],
        [B, 'empty'],
      ]);
    } finally {
      delete (fake as any).hgetall;
    }
    expect(await accessLogStore.get({ container: A }, 'e'.repeat(32))).toBeNull();
    expect(await accessLogStore.get({ container: B }, 'e'.repeat(32))).toEqual(record);
    // Its time comes off the start budget, as the balance sign jobs' does, so the last container ends when it would without them.
    expect(START_BUDGET_MS + PRUNE_BUDGET_MS + SIGN_BUDGET_MS).toBe(180_000);
    expect(START_BUDGET_MS + PRUNE_BUDGET_MS + SIGN_BUDGET_MS + 101_000).toBeLessThan(MAIL_DEADLINE_MS);
  });
});

describe('the fan-out', () => {
  test('one container failing costs the others nothing, and each outcome is kept', async () => {
    const registry = await register([[A, 'active'], [B, 'active'], [C, 'active']]);
    const report = await runSnapshots(registry, {
      scheduledFor: DATE,
      work: async (ctx) => {
        if (ctx.container === A) throw new Error('Plaid is down');
        return ctx.container === B ? { status: 'recorded' } : { status: 'unclean', reason: 'Not every account could be read.' };
      },
    });
    expect(report.failed).toBe(1);
    expect(report.results.map((r) => [r.container, r.status])).toEqual([
      [A, 'failed'],
      [B, 'recorded'],
      [C, 'unclean'],
    ]);
    expect((report.results[0] as any).reason).toBe('Error: Plaid is down');
    expect((await readRun({ container: A }, DATE))?.status).toBe('failed');
    expect((await readRun({ container: B }, DATE))?.status).toBe('recorded');
    expect((await readRun({ container: C }, DATE))?.reason).toBe('Not every account could be read.');
  });

  test('a container recorded for the date is not run again; the others are', async () => {
    const registry = await register([[A, 'active'], [B, 'active']]);
    const ran: string[] = [];
    const work = async (ctx: { container: Id }) => {
      ran.push(ctx.container);
      return ctx.container === A ? ({ status: 'recorded' } as const) : ({ status: 'failed', reason: 'x' } as const);
    };
    await runSnapshots(registry, { scheduledFor: DATE, work });
    const again = await runSnapshots(registry, { scheduledFor: DATE, work });
    expect(again.results.map((r) => r.status)).toEqual(['already', 'failed']);
    // A and B run side by side the first time, so either may start first;
    // the second time B alone runs.
    expect(ran.slice(0, 2).sort()).toEqual([A, B].sort());
    expect(ran.slice(2)).toEqual([B]);
    expect((await readRun({ container: B }, DATE))?.attempts).toBe(2);
    // Another date is its own run.
    await runSnapshots(registry, { scheduledFor: '2026-09-26', work });
    expect(ran.slice(3).sort()).toEqual([A, B].sort());
  });

  test('containers that are not active are filtered out before anything is read or written', async () => {
    const registry = await register([[A, 'restoring'], [B, 'archived'], [C, 'active']]);
    const ran: string[] = [];
    const report = await runSnapshots(registry, {
      scheduledFor: DATE,
      work: async (ctx) => (ran.push(ctx.container), { status: 'recorded' }),
    });
    expect(ran).toEqual([C]);
    expect(report.results.slice(0, 2)).toEqual([
      { container: A, status: 'skipped', reason: 'The container is restoring.' },
      { container: B, status: 'skipped', reason: 'The container is archived.' },
    ]);
    expect(await readRuns({ container: A })).toEqual([]);
    expect(await readRuns({ container: B })).toEqual([]);
  });

  test('at most `concurrency` run at once, and every container still runs', async () => {
    const registry = await register(ids.map((id) => [id, 'active'] as [Id, string]));
    let now = 0;
    let max = 0;
    const done: string[] = [];
    await runSnapshots(registry, {
      scheduledFor: DATE,
      concurrency: 2,
      work: async (ctx) => {
        now++;
        max = Math.max(max, now);
        await new Promise((r) => setTimeout(r, 5));
        now--;
        done.push(ctx.container);
        return { status: 'recorded' };
      },
    });
    expect(max).toBe(2);
    expect(done.sort()).toEqual([...ids].sort());
  });

  test('containers not started within the budget are deferred, and recorded as such', async () => {
    const registry = await register([[A, 'active'], [B, 'active'], [C, 'active']]);
    let t = 0;
    const report = await runSnapshots(registry, {
      scheduledFor: DATE,
      concurrency: 1,
      budgetMs: 10,
      clock: () => t,
      work: async () => ((t += 20), { status: 'recorded' }),
    });
    expect(report.results.map((r) => r.status)).toEqual(['recorded', 'deferred', 'deferred']);
    // Recorded as deferred, so the day shows why it has no snapshot.
    expect(await readRun({ container: B }, DATE)).toMatchObject({ status: 'deferred', attempts: 0 });
    // The catch-up run does them.
    const later = await runSnapshots(registry, { scheduledFor: DATE, work: async () => ({ status: 'recorded' }) });
    expect(later.results.map((r) => r.status)).toEqual(['already', 'recorded', 'recorded']);
  });

  test('a deferral does not replace an earlier outcome, whose reason says more', async () => {
    const registry = await register([[A, 'active']]);
    await runSnapshots(registry, { scheduledFor: DATE, work: async () => ({ status: 'failed', reason: 'Plaid: INSTITUTION_DOWN' }) });
    const report = await runSnapshots(registry, { scheduledFor: DATE, budgetMs: -1, work: async () => ({ status: 'recorded' }) });
    expect(report.results[0].status).toBe('deferred');
    expect(await readRun({ container: A }, DATE)).toMatchObject({ status: 'failed', reason: 'Plaid: INSTITUTION_DOWN', attempts: 1 });
  });

  test('outcomes older than the keep window are pruned when a run starts', async () => {
    const registry = await register([[A, 'active']]);
    const old = new Date(Date.parse(`${DATE}T00:00:00Z`) - (RUNS_KEEP_DAYS + 1) * 86_400_000).toISOString().slice(0, 10);
    const kept = new Date(Date.parse(`${DATE}T00:00:00Z`) - (RUNS_KEEP_DAYS - 1) * 86_400_000).toISOString().slice(0, 10);
    const rec = JSON.stringify({ status: 'recorded', at: 'x', attempts: 1 });
    await fake.hset(kc({ container: A }, 'snapshot:runs'), { [old]: rec, [kept]: rec });
    await runSnapshots(registry, { scheduledFor: DATE, clock: () => Date.parse(`${DATE}T13:00:00Z`), work: async () => ({ status: 'recorded' }) });
    expect((await readRuns({ container: A })).map((r) => r.date)).toEqual([DATE, kept]);
  });

  test('an outcome that cannot be recorded still reports the run', async () => {
    const registry = await register([[A, 'active']]);
    fake.failNext('hset', 2); // the "running" mark and the outcome
    const report = await runSnapshots(registry, { scheduledFor: DATE, work: async () => ({ status: 'recorded' }) });
    expect(report.results[0].status).toBe('recorded');
    expect(await readRun({ container: A }, DATE)).toBeNull();
  });

  test('a failed read of the outcome fails that container alone', async () => {
    const registry = await register([[A, 'active'], [B, 'active']]);
    fake.failNext('hget');
    const report = await runSnapshots(registry, {
      scheduledFor: DATE,
      concurrency: 1,
      work: async () => ({ status: 'recorded' }),
    });
    expect(report.results.map((r) => r.status)).toEqual(['failed', 'recorded']);
  });
});

// A day's positions can't be fetched later (lib/holdings-history.ts), so a
// day recorded while its holdings write failed is the catch-up's to finish.
describe('a day recorded with positions that could not be written', () => {
  const failedOnce = async () => {
    const registry = await register([[A, 'active']]);
    await runSnapshots(registry, { scheduledFor: DATE, work: async () => ({ status: 'recorded', holdings_failed: 2 }) });
    expect(await readRun({ container: A }, DATE)).toMatchObject({ status: 'recorded', holdings_failed: 2, attempts: 1 });
    return registry;
  };

  test('is run again by the catch-up, and a clean run clears the count', async () => {
    const registry = await failedOnce();
    let ran = 0;
    const report = await runSnapshots(registry, { scheduledFor: DATE, work: async () => (ran++, { status: 'recorded' }) });
    expect(ran).toBe(1);
    expect(report.results).toEqual([{ container: A, status: 'recorded', ms: expect.any(Number) }]);
    const run = await readRun({ container: A }, DATE);
    expect(run).toMatchObject({ status: 'recorded', attempts: 1 });
    expect(run).not.toHaveProperty('holdings_failed');
    // Done: not run a third time.
    const third = await runSnapshots(registry, { scheduledFor: DATE, work: async () => (ran++, { status: 'recorded' }) });
    expect([ran, third.results[0].status]).toEqual([1, 'already']);
  });

  test('a run again that still fails some is counted again', async () => {
    const registry = await failedOnce();
    const report = await runSnapshots(registry, { scheduledFor: DATE, work: async () => ({ status: 'recorded', holdings_failed: 1 }) });
    expect(report.results).toEqual([{ container: A, status: 'recorded', holdings_failed: 1, ms: expect.any(Number) }]);
    expect(await readRun({ container: A }, DATE)).toMatchObject({ status: 'recorded', holdings_failed: 1 });
  });

  test('a run again that comes back worse keeps the day as recorded, and says so', async () => {
    for (const work of [async () => ({ status: 'unclean', reason: 'Not every account could be read.' }) as const, async () => Promise.reject(new Error('Plaid is down'))]) {
      fake.reset();
      const registry = await failedOnce();
      const report = await runSnapshots(registry, { scheduledFor: DATE, work });
      expect(report.results).toEqual([{ container: A, status: 'already', holdings_failed: 2 }]);
      expect(report.failed).toBe(0);
      expect(nothingSnapshotted(report)).toBe(false);
      expect(await readRun({ container: A }, DATE)).toMatchObject({ status: 'recorded', holdings_failed: 2, attempts: 1 });
      expect(await fake.get(kc({ container: A }, 'snapshot:lock'))).toBeNull();
    }
  });

  test('past the start budget it waits for the next run, and is reported as recorded', async () => {
    const registry = await failedOnce();
    let ran = 0;
    const report = await runSnapshots(registry, { scheduledFor: DATE, budgetMs: -1, work: async () => (ran++, { status: 'recorded' }) });
    expect(ran).toBe(0);
    expect(report.results).toEqual([{ container: A, status: 'already', holdings_failed: 2 }]);
    expect(await readRun({ container: A }, DATE)).toMatchObject({ status: 'recorded', holdings_failed: 2 });
  });
});

describe('each container on its own', () => {
  test('every active container runs, whatever CONTAINER_ID names', async () => {
    const registry = await register([[A, 'active'], [B, 'active'], [C, 'archived']]);
    process.env.CONTAINER_ID = B;
    const ran: string[] = [];
    await runSnapshots(registry, { scheduledFor: DATE, work: async (ctx) => (ran.push(ctx.container), { status: 'recorded' }) });
    expect(ran.sort()).toEqual([A, B].sort());
  });

  test('a sole container that is not active: nothing is snapshotted, and nothing written', async () => {
    const registry = await register([[A, 'restoring']]);
    const report = await runSnapshots(registry, { scheduledFor: DATE, work: async () => ({ status: 'recorded' }) });
    expect(report.results).toEqual([{ container: A, status: 'skipped', reason: 'The container is restoring.' }]);
    expect(nothingSnapshotted(report)).toBe(true);
    expect(await readRuns({ container: A })).toEqual([]);
  });

  test('a restore of another container does not stop this one', async () => {
    const registry = await register([[A, 'active'], [B, 'active']]);
    await fake.hset(registryKey(), { [B]: JSON.stringify({ status: 'restoring', primary: false, created_at: 'y' }) });
    const ran: string[] = [];
    const report = await runSnapshots(registry, { scheduledFor: DATE, work: async (ctx) => (ran.push(ctx.container), { status: 'recorded' }) });
    expect(ran).toEqual([A]);
    expect(report.results[1]).toMatchObject({ container: B, status: 'failed', reason: 'The container is restoring.' });
  });

  test('a refusal before the lock does not overwrite a run another invocation has going', async () => {
    const registry = await register([[A, 'active']]);
    const running = JSON.stringify({ status: 'running', at: 'x', attempts: 1 });
    await fake.hset(kc({ container: A }, 'snapshot:runs'), { [DATE]: running });
    fake.failNext('set'); // the lock cannot be taken
    const report = await runSnapshots(registry, { scheduledFor: DATE, work: async () => ({ status: 'recorded' }) });
    expect(report.results[0].status).toBe('failed');
    expect(await readRun({ container: A }, DATE)).toMatchObject({ status: 'running', attempts: 1 });
  });

  test('a container that is only ever refused is still pruned', async () => {
    const registry = await register([[A, 'active']]);
    await fake.hset(registryKey(), { [A]: JSON.stringify({ status: 'restoring', primary: true, created_at: 'x' }) });
    const old = new Date(Date.parse(`${DATE}T00:00:00Z`) - (RUNS_KEEP_DAYS + 1) * 86_400_000).toISOString().slice(0, 10);
    await fake.hset(kc({ container: A }, 'snapshot:runs'), { [old]: JSON.stringify({ status: 'failed', at: 'x', attempts: 0 }) });
    await runSnapshots(registry, { scheduledFor: DATE, clock: () => Date.parse(`${DATE}T13:00:00Z`), work: async () => ({ status: 'recorded' }) });
    expect((await readRuns({ container: A })).map((r) => r.date)).toEqual([DATE]);
  });

  test('no containers: nothing to do', async () => {
    const report = await runSnapshots(await readRegistry(), { scheduledFor: DATE, work: async () => ({ status: 'recorded' }) });
    expect(report).toEqual({ scheduled_for: DATE, results: [], failed: 0 });
  });
});

describe('runs in progress', () => {
  test('are marked running before the work, so a killed run is visible', async () => {
    const registry = await register([[A, 'active']]);
    let during: unknown = null;
    await runSnapshots(registry, {
      scheduledFor: DATE,
      work: async (ctx) => ((during = await readRun(ctx, DATE)), { status: 'recorded' }),
    });
    expect(during).toMatchObject({ status: 'running', attempts: 1 });
    expect(await readRun({ container: A }, DATE)).toMatchObject({ status: 'recorded', attempts: 1 });
  });

  test('a container another invocation is running is left to it, and its lock is released after', async () => {
    const registry = await register([[A, 'active'], [B, 'active']]);
    const lock = kc({ container: A }, 'snapshot:lock');
    await fake.set(lock, DATE, { nx: true, ex: LOCK_SECONDS });
    const ran: string[] = [];
    const work = async (ctx: { container: Id }) => (ran.push(ctx.container), { status: 'recorded' } as const);
    const report = await runSnapshots(registry, { scheduledFor: DATE, work });
    expect(report.results.map((r) => r.status)).toEqual(['running', 'recorded']);
    expect(ran).toEqual([B]);
    expect(await fake.get<string>(lock)).toBe(DATE); // not ours to release
    expect(await fake.get(kc({ container: B }, 'snapshot:lock'))).toBeNull();
    expect(await fake.ttl(lock)).toBe(LOCK_SECONDS);
  });

  test('a container whose restore began after the registry was read is not run', async () => {
    const registry = await register([[A, 'active']]);
    await fake.hset(registryKey(), { [A]: JSON.stringify({ status: 'restoring', primary: true, created_at: 'x' }) });
    const ran: string[] = [];
    const report = await runSnapshots(registry, { scheduledFor: DATE, work: async (ctx) => (ran.push(ctx.container), { status: 'recorded' }) });
    expect(ran).toEqual([]);
    expect(report.results[0]).toMatchObject({ status: 'failed', reason: 'The container is restoring.' });
    expect(await fake.get(kc({ container: A }, 'snapshot:lock'))).toBeNull();
  });

  test('a run that finished while this one was taking the lock is not run again, or overwritten', async () => {
    const registry = await register([[A, 'active']]);
    const set = fake.set.bind(fake);
    // Another invocation finishes between this one's first check and its lock.
    fake.set = (async (key: string, value: string, opts?: any) => {
      if (key === kc({ container: A }, 'snapshot:lock')) {
        await fake.hset(kc({ container: A }, 'snapshot:runs'), { [DATE]: JSON.stringify({ status: 'recorded', at: 'x', attempts: 1 }) });
      }
      return set(key, value, opts);
    }) as typeof fake.set;
    const ran: string[] = [];
    try {
      const report = await runSnapshots(registry, { scheduledFor: DATE, work: async (ctx) => (ran.push(ctx.container), { status: 'unclean' }) });
      expect(report.results[0].status).toBe('already');
    } finally {
      fake.set = set;
    }
    expect(ran).toEqual([]);
    expect(await readRun({ container: A }, DATE)).toMatchObject({ status: 'recorded', attempts: 1 });
    expect(await fake.get(kc({ container: A }, 'snapshot:lock'))).toBeNull();
  });

  test('a day recorded by another run while this one ran is not overwritten', async () => {
    const registry = await register([[A, 'active']]);
    await runSnapshots(registry, {
      scheduledFor: DATE,
      work: async (ctx) => {
        await fake.hset(kc(ctx, 'snapshot:runs'), { [DATE]: JSON.stringify({ status: 'recorded', at: 'x', attempts: 2 }) });
        return { status: 'unclean', reason: 'Not every account could be read.' };
      },
    });
    expect(await readRun({ container: A }, DATE)).toMatchObject({ status: 'recorded', attempts: 2 });
  });

  test('a lock that expired mid-run and was taken by another run is not released', async () => {
    const registry = await register([[A, 'active']]);
    const lock = kc({ container: A }, 'snapshot:lock');
    await runSnapshots(registry, {
      scheduledFor: DATE,
      work: async () => {
        await fake.del(lock); // expired
        await fake.set(lock, 'another-run', { nx: true, ex: LOCK_SECONDS });
        return { status: 'recorded' };
      },
    });
    expect(await fake.get<string>(lock)).toBe('another-run');
  });

  test('the start budget counts from when the request began', async () => {
    const registry = await register([[A, 'active']]);
    const report = await runSnapshots(registry, {
      scheduledFor: DATE,
      startedAt: 0,
      clock: () => 11,
      budgetMs: 10,
      work: async () => ({ status: 'recorded' }),
    });
    expect(report.results[0].status).toBe('deferred');
  });
});

describe('a run where nothing was snapshotted', () => {
  const r = (status: string) => ({ container: A, status }) as any;
  const report = (...s: string[]) => ({ scheduled_for: DATE, failed: 0, results: s.map(r) });
  test('is one where no container was recorded, is already, or is being run', () => {
    for (const none of [['failed'], ['unclean'], ['deferred'], ['skipped'], ['failed', 'skipped', 'deferred', 'unclean']]) {
      expect(nothingSnapshotted(report(...none))).toBe(true);
    }
    for (const ok of ['recorded', 'already', 'running']) {
      expect(nothingSnapshotted(report('failed', ok))).toBe(false);
    }
  });

  test('nothing linked is neutral: a quiet day alone, but it hides no failure', () => {
    expect(nothingSnapshotted(report('empty'))).toBe(false);
    expect(nothingSnapshotted(report('empty', 'empty'))).toBe(false);
    expect(nothingSnapshotted(report('empty', 'failed'))).toBe(true);
    expect(nothingSnapshotted(report('empty', 'skipped'))).toBe(true);
  });
});

const hasRedis = Bun.which('redis-server') !== null;
describe.skipIf(!hasRedis && !process.env.CI)('the lock release script, on a real Redis', () => {
  // Started by test/real-redis.ts, before the test rather than inside it: it
  // tries another port when one is taken and bounds every wait, so a server
  // that won't start fails here rather than hanging the test.
  let real: RealRedis | null = null;
  beforeEach(async () => {
    real ??= await startRedis();
    await real.client.send('FLUSHALL', []);
  });
  afterAll(() => {
    real?.stop();
    real = null;
  });

  test("deletes the lock only while it holds the caller's token", async () => {
    const client = real!.client;
    const release = (token: string) => client.send('EVAL', [RELEASE_LOCK, '1', 'lock', token]);
    await client.send('SET', ['lock', 'mine']);
    expect(await release('theirs')).toBe(0);
    expect(await client.send('GET', ['lock'])).toBe('mine');
    expect(await release('mine')).toBe(1);
    expect(await client.send('GET', ['lock'])).toBeNull();
    expect(await release('mine')).toBe(0);
  });
});

describe('reading the registry', () => {
  test('an outage is retried once, after a pause', async () => {
    await register([[A, 'active']]);
    const slept: number[] = [];
    fake.failNext('hgetall');
    expect((await readRegistry(async (ms) => void slept.push(ms))).map((c) => c.id)).toEqual([A]);
    expect(slept).toEqual([REGISTRY_RETRY_MS]);

    fake.failNext('hgetall', 2);
    await expect(readRegistry(async () => {})).rejects.toThrow();
  });

  test('a damaged registry is not retried', async () => {
    await fake.hset(registryKey(), { [A]: 'not json' });
    const slept: number[] = [];
    await expect(readRegistry(async (ms) => void slept.push(ms))).rejects.toThrow(ContainerError);
    expect(slept).toEqual([]);
  });
});

describe('the recorded outcomes', () => {
  test('are listed newest first, skipping an unreadable entry, and served for this deployment', async () => {
    await register([[A, 'active']]);
    const key = kc({ container: A }, 'snapshot:runs');
    await fake.hset(key, {
      '2026-09-23': JSON.stringify({ status: 'recorded', at: 'a', attempts: 1 }),
      '2026-09-25': JSON.stringify({ status: 'failed', reason: 'r', at: 'c', attempts: 2 }),
      '2026-09-24': 'junk',
    });
    const want: Awaited<ReturnType<typeof readRuns>> = [
      { date: '2026-09-25', status: 'failed', reason: 'r', at: 'c', attempts: 2 },
      { date: '2026-09-23', status: 'recorded', at: 'a', attempts: 1 },
    ];
    expect(await readRuns({ container: A })).toEqual(want);
    expect(await readRuns({ container: A }, 1)).toEqual(want.slice(0, 1));

    // Password mode, whose rule this is (lib/data-ctx.ts): with Clerk the
    // route serves the signed-in account's own container, whatever
    // CONTAINER_ID names.
    delete process.env.NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY;
    delete process.env.CLERK_SECRET_KEY;
    clerk.signedIn = null;
    // The container sessions and the job use: here the single active one.
    const res = await runsRoute.GET();
    expect(await res.json()).toEqual({ runs: want });

    process.env.CONTAINER_ID = B; // not in the registry
    forgetEpochs();
    const bad = await runsRoute.GET();
    expect(bad.status).toBe(503);
    expect((await bad.json()).error).toContain('not in the registry');
  });
});

describe('failure reasons', () => {
  test('carry no command arguments', () => {
    expect(reasonOf(new Error('ERR wrong type, command was: ["hget","k","secret"]'))).toBe('Error: ERR wrong type');
    expect(reasonOf(new ContainerError('No container is active.'))).toBe('No container is active.');
    expect(reasonOf({ response: { status: 500 } })).toBe('object');
    expect(reasonOf({ response: { data: { error_code: 'INSTITUTION_DOWN', error_message: 'secret detail' } } })).toBe('Plaid: INSTITUTION_DOWN');
    expect(reasonOf(new Error('x'.repeat(500))).length).toBeLessThan(200);
  });
});

describe('rate limits', () => {
  const limited = { response: { status: 429, data: { error_type: 'RATE_LIMIT_EXCEEDED' } } };

  test('are waited out, twice at most', async () => {
    const slept: number[] = [];
    let calls = 0;
    const call = async () => {
      if (++calls < 3) throw limited;
      return 'ok';
    };
    expect(await withRateLimitRetry(call, [10, 20], async (ms) => void slept.push(ms))).toBe('ok');
    expect(slept).toEqual([10, 20]);

    calls = -10;
    await expect(withRateLimitRetry(call, [10, 20], async () => {})).rejects.toBe(limited);
  });

  test('one that took long to arrive is not waited out again', async () => {
    let t = 0;
    let calls = 0;
    const slow = async () => {
      calls++;
      t += RATE_LIMIT_MAX_ELAPSED_MS + 1; // the 429 came back late
      throw limited;
    };
    await expect(withRateLimitRetry(slow, [10, 20], async () => {}, () => t)).rejects.toBe(limited);
    expect(calls).toBe(1);
  });

  test('anything else is thrown at once', async () => {
    const other = { response: { status: 400, data: { error_code: 'ITEM_LOGIN_REQUIRED' } } };
    let calls = 0;
    await expect(
      withRateLimitRetry(
        async () => {
          calls++;
          throw other;
        },
        [10],
        async () => {}
      )
    ).rejects.toBe(other);
    expect(calls).toBe(1);
  });

  test('are recognized by status or by Plaid code', () => {
    expect(isRateLimited({ response: { status: 429 } })).toBe(true);
    expect(isRateLimited({ response: { status: 400, data: { error_code: 'RATE_LIMIT_EXCEEDED' } } })).toBe(true);
    expect(isRateLimited({ response: { status: 400, data: { error_type: 'RATE_LIMIT_EXCEEDED' } } })).toBe(true);
    expect(isRateLimited({ code: 'ECONNABORTED' })).toBe(false);
    expect(isRateLimited(undefined)).toBe(false);
  });
});

// A data key per container (docs/architecture.md, "Per-container data keys"):
// each container's run opens its own key first, so one that can't be opened
// fails that container alone, before anything reads leniently.
describe('each container’s run, under its own key', () => {
  test('a container whose key can’t be opened fails alone, saying so without the key; the others write under theirs', async () => {
    const c = await import('@/lib/crypto');
    const { accessLogStore, slotOf } = await import('@/lib/access-log');
    process.env.MASTER_KEY = Buffer.alloc(32, 97).toString('base64');
    c.forgetActiveKey();
    const registry = await register([[A, 'active'], [B, 'active'], [C, 'active']]);
    const keyOf: Record<string, string> = {};
    for (const id of [A, B, C]) {
      const p = (await c.prepareContainerKey(id, { born: true }))!;
      await c.claimContainerKey(p);
      keyOf[id] = p.id;
    }
    await fake.hdel(c.keysHashKey(), keyOf[C]);
    c.forgetActiveKey();
    const record = { shown: [{ at: slotOf(Date.now()), times: 1, read: { a: 'balance' as const } }] };
    try {
      const report = await runSnapshots(registry, {
        scheduledFor: DATE,
        work: async (ctx) => {
          await accessLogStore.set(ctx, 'f'.repeat(32), record);
          return { status: 'recorded' };
        },
      });
      expect(report.results.map((r) => [r.container, r.status])).toEqual([
        [A, 'recorded'],
        [B, 'recorded'],
        [C, 'failed'],
      ]);
      const failed = report.results.find((r) => r.container === C) as any;
      expect(failed.reason).toBe('The container’s data key can’t be used just now.');
      expect(JSON.stringify(report)).not.toContain(keyOf[C]);
      for (const id of [A, B]) {
        const stored = fake.hashes.get(kc({ container: id }, 'sharing-access-log'))!.get('f'.repeat(32))!;
        expect(c.formatOf(stored).keyId).toBe(keyOf[id]);
      }
      expect(fake.hashes.get(kc({ container: C }, 'sharing-access-log'))).toBeUndefined();
    } finally {
      c.forgetActiveKey();
    }
  });
});
