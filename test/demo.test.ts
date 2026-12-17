import { describe, expect, test, mock, beforeEach, afterEach } from 'bun:test';
import { clerk } from './clerk-mock';
import { mockForFile } from './scoped-mock';
import { FakeRedis, storageMock, registerTestContainer, testKey } from './fake-redis';

// Tickets, mocked at our own module, not Clerk's.
const tickets: string[] = [];
let ticketFails = false;
await mockForFile('@/lib/clerk-tickets', () => ({
  signInTicket: async (id: string) => {
    if (ticketFails) throw new Error('clerk down');
    tickets.push(id);
    return `ticket-for-${id}`;
  },
}));

const fake = new FakeRedis();
mock.module('@/lib/storage', () => storageMock(fake));

const { demoUsers, isDemoUser, demoEnvironment, DEMO_SIGN_INS_PER_WINDOW, DEMO_UNAVAILABLE, DEMO_WINDOW_SECONDS } = await import('@/lib/demo');
const { clerkUserAllowed } = await import('@/lib/auth-mode');
const { deletionCheck } = await import('@/lib/account-deletion');
const { POST } = await import('@/app/api/demo/sign-in/route');
const demoMe = await import('@/app/api/demo/me/route');
const { config } = await import('@/proxy');

const saved = { ...process.env };
beforeEach(async () => {
  fake.reset();
  tickets.length = 0;
  ticketFails = false;
  clerk.signedIn = null;
  await registerTestContainer(fake);
  process.env.NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY = 'pk_test_x';
  process.env.CLERK_SECRET_KEY = 'sk_test_x';
  process.env.CLERK_ALLOWED_USER_IDS = 'user_owner';
  process.env.DEMO_USER_IDS = 'user_sam:Sam, user_alex:alex, not-an-id, user_third, user_jordan:Jordan, user_other:Alex, user_alex:Sam';
  (process.env as any).VERCEL_ENV = 'preview';
});
afterEach(() => {
  process.env = { ...saved };
});

const signIn = (user: string, ip = '1.2.3.4', accept?: string) => {
  const form = new FormData();
  form.set('user', user);
  const headers: Record<string, string> = { 'x-forwarded-for': ip };
  if (accept) headers.accept = accept;
  return POST(new Request('https://nya.test/api/demo/sign-in', { method: 'POST', body: form, headers }));
};

describe('demo accounts', () => {
  test('only Alex and Sam, in that order, whatever else is listed', () => {
    // Unlabelled, other names, a second Alex and Sam given Alex's id are all
    // skipped, as is anything that isn't a user id.
    expect(demoUsers()).toEqual([
      { id: 'user_alex', label: 'Alex' },
      { id: 'user_sam', label: 'Sam' },
    ]);
    for (const id of ['user_third', 'user_jordan', 'user_other']) expect(isDemoUser(id)).toBe(false);
  });

  test('on every environment but production', () => {
    for (const env of ['preview', 'development']) {
      (process.env as any).VERCEL_ENV = env;
      expect([env, demoEnvironment()]).toEqual([env, true]);
    }
    // Off Vercel, a local `next dev` has them and a self-hosted `next start` doesn't.
    delete process.env.VERCEL_ENV;
    (process.env as any).NODE_ENV = 'development';
    expect(demoEnvironment()).toBe(true);
    (process.env as any).NODE_ENV = 'production';
    expect(demoEnvironment()).toBe(false);
    expect(demoUsers()).toEqual([]);
  });

  test('on Production the variable does nothing', async () => {
    (process.env as any).VERCEL_ENV = 'production';
    expect(demoEnvironment()).toBe(false);
    expect(demoUsers()).toEqual([]);
    expect(isDemoUser('user_alex')).toBe(false);
    expect(await clerkUserAllowed('user_alex')).toBe(false);
    expect((await signIn('user_alex')).status).toBe(404);
    expect(tickets).toEqual([]);
  });

  test('nothing without both of Clerk’s keys: the demo sign-in skips the proxy', () => {
    for (const key of ['NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY', 'CLERK_SECRET_KEY'] as const) {
      process.env.NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY = 'pk_test_x';
      process.env.CLERK_SECRET_KEY = 'sk_test_x';
      delete process.env[key];
      expect([key, demoUsers()]).toEqual([key, []]);
    }
  });

  test('let in without being on the allowlist', async () => {
    expect(await clerkUserAllowed('user_alex')).toBe(true);
    expect(await clerkUserAllowed('user_stranger')).toBe(false);
  });

  test('can’t be deleted', async () => {
    // An account that owns nothing yet, as user_owner did before the first
    // sign-in claimed the primary container (registerTestContainer maps it).
    fake.hashes.delete(testKey('owners'));
    expect(await deletionCheck('user_alex')).toMatchObject({ allowed: false, reason: expect.stringContaining('demo account') });
    expect(await deletionCheck('user_owner')).toEqual({ allowed: true });
  });
});

describe('the demo sign-in', () => {
  test('sends a demo account to Clerk’s sign-in with a ticket', async () => {
    const res = await signIn('user_sam');
    expect(res.status).toBe(303);
    expect(res.headers.get('location')).toBe('https://nya.test/sign-in?__clerk_ticket=ticket-for-user_sam&demo=ticket');
    expect(tickets).toEqual(['user_sam']);
  });

  test('only ever as Alex or Sam', async () => {
    for (const user of ['user_owner', 'user_stranger', 'user_third', 'user_jordan', '']) {
      expect((await signIn(user)).status).toBe(400);
    }
    expect(tickets).toEqual([]);
  });

  test('limited per address', async () => {
    for (let i = 0; i < 20; i++) expect((await signIn('user_alex')).status).toBe(303);
    expect((await signIn('user_alex')).status).toBe(429);
    expect((await signIn('user_alex', '5.6.7.8')).status).toBe(303);
  });

  test('counted with its window’s end in one step, so a sign-in that dies part way never shuts the address out for good', async () => {
    const key = testKey('ratelimit:demo:1.2.3.4');
    // Where a count sent as INCR and then EXPIRE lost its end: the second
    // request failing after the first had counted.
    fake.failNext('expire');
    expect((await signIn('user_alex')).status).toBe(303);
    expect(fake.ttls.get(key)).toBe(DEMO_WINDOW_SECONDS);
    // A count already left without one is given one, refused or not.
    await fake.set(key, String(DEMO_SIGN_INS_PER_WINDOW));
    expect((await signIn('user_alex')).status).toBe(429);
    expect(fake.ttls.get(key)).toBe(DEMO_WINDOW_SECONDS);
  });

  test('Clerk failing sends them back to sign in, saying so', async () => {
    ticketFails = true;
    const errors = console.error;
    console.error = () => {};
    try {
      const res = await signIn('user_alex');
      expect(res.status).toBe(303);
      expect(res.headers.get('location')).toBe('https://nya.test/sign-in?demo=unavailable');
    } finally {
      console.error = errors;
    }
  });

  // The page's own buttons (components/demo-sign-in.ts) sign in in place.
  test('asked for JSON: the ticket itself, never kept by a cache', async () => {
    const res = await signIn('user_sam', '1.2.3.4', 'application/json');
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ticket: 'ticket-for-user_sam' });
    expect(res.headers.get('cache-control')).toBe('no-store');
    expect(tickets).toEqual(['user_sam']);
  });

  test('asked for JSON: the same limits, and Clerk failing said in words', async () => {
    expect((await signIn('user_owner', '1.2.3.4', 'application/json')).status).toBe(400);
    ticketFails = true;
    const errors = console.error;
    console.error = () => {};
    try {
      const res = await signIn('user_alex', '1.2.3.4', 'application/json');
      expect(res.status).toBe(503);
      expect(await res.json()).toEqual({ error: DEMO_UNAVAILABLE });
    } finally {
      console.error = errors;
    }
    ticketFails = false;
    for (let i = 0; i < 19; i++) expect((await signIn('user_alex', '1.2.3.4', 'application/json')).status).toBe(200);
    expect((await signIn('user_alex', '1.2.3.4', 'application/json')).status).toBe(429);
  });
});

// Whether the signed-in account is a demo (app/api/demo/me), which the
// account menu asks before it draws Clerk's button (components/ClerkAccount.tsx).
describe('whether the signed-in account is a demo', () => {
  const ask = async () => {
    const res = await demoMe.GET();
    return { status: res.status, cache: res.headers.get('cache-control'), body: await res.json() };
  };

  test('the server says, from DEMO_USER_IDS, naming the account it answers for', async () => {
    clerk.signedIn = 'user_alex';
    expect(await ask()).toEqual({ status: 200, cache: 'no-store', body: { user: 'user_alex', demo: true } });
    clerk.signedIn = 'user_owner';
    expect(await ask()).toEqual({ status: 200, cache: 'no-store', body: { user: 'user_owner', demo: false } });
    // Listed but not as Alex or Sam: no demo.
    clerk.signedIn = 'user_jordan';
    expect((await ask()).body).toEqual({ user: 'user_jordan', demo: false });
  });

  test('on Production nobody is a demo', async () => {
    (process.env as any).VERCEL_ENV = 'production';
    clerk.signedIn = 'user_alex';
    expect((await ask()).body).toEqual({ user: 'user_alex', demo: false });
  });

  test('signed out, no answer; and the proxy asks for a session first', async () => {
    clerk.signedIn = null;
    expect((await ask()).status).toBe(401);
    const gated = (path: string) => new RegExp(`^${config.matcher[0]}$`).test(path);
    expect(gated('/api/demo/me')).toBe(true);
  });
});
