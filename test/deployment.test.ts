import { describe, expect, test, mock, beforeEach, afterEach } from 'bun:test';
import { FakeRedis, storageMock, testKey, unscopedDataKeys } from './fake-redis';
import type { ContainerStatus } from '@/lib/containers';

// Which container is this deployment's own (lib/deployment.ts): the rule, over
// a registry already read, and the few seconds an instance reuses its answer.

const fake = new FakeRedis({ deserialize: true });
// Nothing may be written outside a container (#53).
afterEach(() => expect(unscopedDataKeys(fake)).toEqual([]));
mock.module('@/lib/storage', () => storageMock(fake));

const { pickDeployment, deploymentContainer, forgetDeployment, DEPLOYMENT_REUSE_MS } = await import('@/lib/deployment');
const { asContainerId, ContainerError } = await import('@/lib/containers');

const A = asContainerId('0b6f5a52-3c1d-4e2f-8a9b-1c2d3e4f5a6b');
const B = asContainerId('1c7e6b63-4d2e-4f3a-9b0c-2d3e4f5a6b7c');
const C = asContainerId('2d8f7c74-5e3f-4a4b-8c1d-3e4f5a6b7c8d');

/** A registry entry, created in the order the ids are listed. */
const entry = (id: typeof A, status: ContainerStatus, primary = false, n = 0) => ({
  id,
  status,
  primary,
  created_at: `2026-01-0${n + 1}T00:00:00.000Z`,
});

const saved = process.env.CONTAINER_ID;
beforeEach(() => {
  fake.reset();
  forgetDeployment();
  delete process.env.CONTAINER_ID;
});
afterEach(() => {
  if (saved === undefined) delete process.env.CONTAINER_ID;
  else process.env.CONTAINER_ID = saved;
});

describe('the rule (pickDeployment)', () => {
  describe('with CONTAINER_ID set, the container it names, and only that one', () => {
    test('an active one is the deployment’s, even when another is the primary', () => {
      const all = [entry(A, 'active', true, 0), entry(B, 'active', false, 1)];
      expect(pickDeployment(all, B)).toEqual({ kind: 'container', container: B });
    });

    test('a value that is not a container id is unusable', () => {
      expect(pickDeployment([entry(A, 'active', true)], 'not-a-uuid')).toEqual({
        kind: 'unusable',
        reason: 'CONTAINER_ID is not a container id.',
      });
    });

    test('a container the registry doesn’t hold is unusable, and no other stands in', () => {
      expect(pickDeployment([entry(A, 'active', true)], B)).toEqual({
        kind: 'unusable',
        reason: 'CONTAINER_ID names a container that is not in the registry.',
      });
      expect(pickDeployment([], B)).toEqual({
        kind: 'unusable',
        reason: 'CONTAINER_ID names a container that is not in the registry.',
      });
    });

    test('one that is not active is unusable, and names its status', () => {
      const all = [entry(A, 'active', true, 0), entry(B, 'restoring', false, 1), entry(C, 'archived', false, 2)];
      expect(pickDeployment(all, B)).toEqual({ kind: 'unusable', reason: 'CONTAINER_ID names a container that is restoring.' });
      expect(pickDeployment(all, C)).toEqual({ kind: 'unusable', reason: 'CONTAINER_ID names a container that is archived.' });
    });
  });

  describe('with CONTAINER_ID unset', () => {
    test('no container anywhere is a fresh setup', () => {
      expect(pickDeployment([], '')).toEqual({ kind: 'none' });
    });

    test('the primary container, when it is active, whatever else is', () => {
      const all = [entry(A, 'active', false, 0), entry(B, 'active', true, 1), entry(C, 'active', false, 2)];
      expect(pickDeployment(all, '')).toEqual({ kind: 'container', container: B });
    });

    test('a primary that is not active is never replaced by another', () => {
      const all = [entry(A, 'restoring', true, 0), entry(B, 'active', false, 1)];
      expect(pickDeployment(all, '')).toEqual({ kind: 'unusable', reason: 'The primary container is restoring.' });
      expect(pickDeployment([entry(A, 'archived', true)], '')).toEqual({ kind: 'unusable', reason: 'The primary container is archived.' });
    });

    test('two marked primary: no rule picks one, so none is picked', () => {
      const all = [entry(A, 'active', true, 0), entry(B, 'active', true, 1)];
      expect(pickDeployment(all, '')).toEqual({ kind: 'unusable', reason: 'More than one container is marked primary.' });
    });

    test('with none marked primary, the only active one', () => {
      const all = [entry(A, 'archived', false, 0), entry(B, 'active', false, 1), entry(C, 'restoring', false, 2)];
      expect(pickDeployment(all, '')).toEqual({ kind: 'container', container: B });
    });

    test('with none marked primary, none active or several active is unusable', () => {
      expect(pickDeployment([entry(A, 'archived', false, 0), entry(B, 'restoring', false, 1)], '')).toEqual({
        kind: 'unusable',
        reason: 'No container is active.',
      });
      expect(pickDeployment([entry(A, 'active', false, 0), entry(B, 'active', false, 1)], '')).toEqual({
        kind: 'unusable',
        reason: 'More than one container is active.',
      });
    });
  });
});

describe('deploymentContainer', () => {
  /** Puts these entries in the registry, as the app stores them. */
  const register = (...entries: ReturnType<typeof entry>[]) =>
    fake.hset(
      testKey('containers'),
      Object.fromEntries(entries.map(({ id, ...rec }) => [id, JSON.stringify(rec)]))
    );

  /** How many times the registry is read while fn runs. */
  async function registryReads(fn: () => Promise<unknown>): Promise<number> {
    let reads = 0;
    fake.guard = (command) => void (command === 'hgetall' && reads++);
    try {
      await fn();
    } finally {
      fake.guard = null;
    }
    return reads;
  }

  test('applies the rule to the registry as stored', async () => {
    await register(entry(A, 'active', true, 0), entry(B, 'active', false, 1));
    expect(await deploymentContainer()).toEqual({ kind: 'container', container: A });
    process.env.CONTAINER_ID = B;
    expect(await deploymentContainer()).toEqual({ kind: 'container', container: B });
  });

  test('an empty registry is a fresh setup', async () => {
    expect(await deploymentContainer()).toEqual({ kind: 'none' });
  });

  test('a primary container that is not active is never replaced by another', async () => {
    await register(entry(B, 'active', false, 1), entry(A, 'restoring', true, 0));
    expect(await deploymentContainer()).toEqual({ kind: 'unusable', reason: 'The primary container is restoring.' });
  });

  test('reuses what it read for DEPLOYMENT_REUSE_MS, then reads again', async () => {
    const t0 = 1_800_000_000_000;
    await register(entry(A, 'active', true));
    expect(await registryReads(() => deploymentContainer(t0))).toBe(1);
    await register(entry(A, 'restoring', true));

    let answer: unknown;
    expect(await registryReads(async () => (answer = await deploymentContainer(t0 + DEPLOYMENT_REUSE_MS - 1)))).toBe(0);
    expect(answer).toEqual({ kind: 'container', container: A });

    expect(await registryReads(async () => (answer = await deploymentContainer(t0 + DEPLOYMENT_REUSE_MS)))).toBe(1);
    expect(answer).toEqual({ kind: 'unusable', reason: 'The primary container is restoring.' });
  });

  test('a clock that has gone back reads again rather than trusting the old answer', async () => {
    const t0 = 1_800_000_000_000;
    await register(entry(A, 'active', true));
    await deploymentContainer(t0);
    await register(entry(A, 'archived', true));
    expect(await deploymentContainer(t0 - 1)).toEqual({ kind: 'unusable', reason: 'The primary container is archived.' });
  });

  test('a new CONTAINER_ID is never answered from what was read under the old one', async () => {
    const t0 = 1_800_000_000_000;
    await register(entry(A, 'active', true, 0), entry(B, 'active', false, 1));
    expect(await deploymentContainer(t0)).toEqual({ kind: 'container', container: A });
    process.env.CONTAINER_ID = B;
    expect(await deploymentContainer(t0 + 1)).toEqual({ kind: 'container', container: B });
  });

  test('forgetDeployment drops what was read', async () => {
    const t0 = 1_800_000_000_000;
    await register(entry(A, 'active', true));
    await deploymentContainer(t0);
    await register(entry(A, 'restoring', true));
    forgetDeployment();
    expect(await deploymentContainer(t0 + 1)).toEqual({ kind: 'unusable', reason: 'The primary container is restoring.' });
  });

  test('a registry entry that can’t be read throws, and leaves nothing kept to answer later', async () => {
    const t0 = 1_800_000_000_000;
    await fake.hset(testKey('containers'), { [A]: 'not json' });
    await expect(deploymentContainer(t0)).rejects.toBeInstanceOf(ContainerError);
    await register(entry(A, 'active', true));
    expect(await deploymentContainer(t0 + 1)).toEqual({ kind: 'container', container: A });
  });

  test('storage that fails throws, never an answer of no container', async () => {
    const t0 = 1_800_000_000_000;
    await register(entry(A, 'active', true));
    fake.failNext('hgetall');
    await expect(deploymentContainer(t0)).rejects.toThrow();
    expect(await deploymentContainer(t0 + 1)).toEqual({ kind: 'container', container: A });
  });
});
