import { describe, expect, test, mock, beforeEach, afterEach } from 'bun:test';
import { clerk, usePasswordMode } from './clerk-mock';
import { mockForFile } from './scoped-mock';
import { NextRequest } from 'next/server';
import { FakeRedis, storageMock, registerTestContainer, testKey, TEST_CONTAINER } from './fake-redis';

// Who may sign in is the `sign-in` feature switch: its variable while set,
// else the deployment's owners and the stored list, read from this file's own
// store, as is the CSP mode the proxy reads with CSP_MODE unset.
const fake = new FakeRedis({ deserialize: true });
mock.module('@/lib/storage', () => storageMock(fake));

// An account's verified emails, mocked at our own module, not Clerk's, for
// this file only (test/scoped-mock.ts): other files ask the real one, which
// can't reach Clerk here.
const emailsOf: Record<string, string[]> = {};
const unverifiedOf: Record<string, string[]> = {};
let lookups = 0;
let lookupFails = false;
await mockForFile('@/lib/clerk-emails', () => ({
  emailAddresses: async (id: string) => {
    lookups++;
    if (lookupFails) throw new Error('clerk down');
    return [
      ...(emailsOf[id] ?? []).map((address) => ({ address, verified: true })),
      ...(unverifiedOf[id] ?? []).map((address) => ({ address, verified: false })),
    ];
  },
}));

const { proxy } = await import('@/proxy');
const { clerkEnabled, clerkUserAllowed, clerkUserAccess, forgetEmails, EMAILS_REUSE_MS, EMAILS_STALE_MS } = await import('@/lib/auth-mode');
const { forgetDeployment } = await import('@/lib/deployment');

const saved = { ...process.env };
beforeEach(() => {
  fake.reset();
  forgetDeployment();
  clerk.signedIn = null;
  for (const k of Object.keys(emailsOf)) delete emailsOf[k];
  for (const k of Object.keys(unverifiedOf)) delete unverifiedOf[k];
  lookups = 0;
  lookupFails = false;
  forgetEmails();
  process.env.NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY = 'pk_test_x';
  process.env.CLERK_SECRET_KEY = 'sk_test_x';
  process.env.CLERK_ALLOWED_USER_IDS = 'user_owner, user_partner';
});
afterEach(() => {
  process.env = { ...saved };
});

const call = (path: string) => proxy(new NextRequest(`https://nya.test${path}`), {} as any);

describe('which sign-in is used', () => {
  test('Clerk only when both keys are set', () => {
    expect(clerkEnabled()).toBe(true);
    // The publishable key alone.
    usePasswordMode();
    process.env.NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY = 'pk_test_x';
    expect(clerkEnabled()).toBe(false);
    // The secret key alone.
    usePasswordMode();
    process.env.CLERK_SECRET_KEY = 'sk';
    expect(clerkEnabled()).toBe(false);
  });

  test('without Clerk keys, the shared password still guards everything', async () => {
    usePasswordMode();
    clerk.signedIn = 'user_owner'; // a Clerk session means nothing then
    expect((await call('/api/net-worth')).status).toBe(401);
    expect((await call('/')).headers.get('location')).toBe('https://nya.test/login');
  });
});

describe('with Clerk on', () => {
  test('signed out: pages go to sign-in, the API answers 401', async () => {
    expect((await call('/')).headers.get('location')).toBe('https://nya.test/sign-in');
    // Anywhere else, they come back there once signed in (an invite link).
    expect((await call('/connect/abc')).headers.get('location')).toBe('https://nya.test/sign-in?redirect_url=%2Fconnect%2Fabc');
    expect((await call('/api/net-worth')).status).toBe(401);
    // Under /api/v1, a path that is no endpoint is the API's own 404, not a sign-in's 401.
    const res = await call('/api/v1/acounts');
    expect(res.status).toBe(404);
    expect((await res.json()).error.code).toBe('not_found');
  });

  // Review should-fix 1: a notice email's link, opened signed out, still ends
  // on the Connection health card once signed in.
  test('signed out, where they were going comes back once signed in, query and all', async () => {
    expect((await call('/?view=connections')).headers.get('location')).toBe('https://nya.test/sign-in?redirect_url=%2F%3Fview%3Dconnections');
    expect((await call('/connect/abc?x=1')).headers.get('location')).toBe('https://nya.test/sign-in?redirect_url=%2Fconnect%2Fabc%3Fx%3D1');
    // Never a path that could be read as another site.
    expect((await call('//evil.example/x')).headers.get('location')).toBe('https://nya.test/sign-in');
  });

  test('sign-in and the not-allowed page stay open', async () => {
    for (const path of ['/sign-in', '/sign-in/factor-one', '/not-allowed']) {
      const res = await call(path);
      expect(res.status).toBe(200);
      expect(res.headers.get('location')).toBeNull();
    }
  });

  test('so do the security, privacy, developer and protected-download pages, and the password login (which sends people to sign-in)', async () => {
    for (const path of ['/security', '/privacy', '/developers', '/open-download', '/login']) {
      const res = await call(path);
      expect(res.status).toBe(200);
      expect(res.headers.get('location')).toBeNull();
    }
    expect((await call('/security/x')).headers.get('location')).toBe('https://nya.test/sign-in?redirect_url=%2Fsecurity%2Fx');
    expect((await call('/developers/x')).headers.get('location')).toBe('https://nya.test/sign-in?redirect_url=%2Fdevelopers%2Fx');
  });

  test("pages get the policy, with Clerk's host from the publishable key; the API gets none", async () => {
    process.env.NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY = `pk_live_${btoa('clerk.nya.example.com$').replace(/=+$/, '')}`;
    for (const path of ['/sign-in', '/security']) {
      const policy = (await call(path)).headers.get('content-security-policy-report-only');
      expect(policy).toContain('https://clerk.nya.example.com');
      expect(policy).toContain('https://challenges.cloudflare.com');
    }
    clerk.signedIn = 'user_owner';
    const page = await call('/');
    expect(page.status).toBe(200);
    const policy = page.headers.get('content-security-policy-report-only')!;
    expect(page.headers.get('x-middleware-request-x-nonce')).toBe(/'nonce-([^']+)'/.exec(policy)![1]);
    const api = await call('/api/net-worth');
    expect(api.status).toBe(200);
    expect(api.headers.get('content-security-policy-report-only')).toBeNull();
    expect(api.headers.get('content-security-policy')).toBeNull();
    // A browser sent to an /api/ path that does not exist gets the HTML 404 page, so the policy too.
    const nav = await proxy(new NextRequest('https://nya.test/api/nope', { headers: { accept: 'text/html' } }), {} as any);
    expect(nav.headers.get('content-security-policy-report-only')).toContain("'strict-dynamic'");
  });

  test('an allowed account gets in', async () => {
    clerk.signedIn = 'user_partner';
    expect((await call('/')).status).toBe(200);
    expect((await call('/api/net-worth')).status).toBe(200);
  });

  test('a signed-in account not on the list is turned away', async () => {
    clerk.signedIn = 'user_stranger';
    expect((await call('/')).headers.get('location')).toBe('https://nya.test/not-allowed');
    expect((await call('/api/net-worth')).status).toBe(403);
  });

  test('a list of nothing but commas lets nobody in, the owner included', async () => {
    await registerTestContainer(fake);
    await fake.hset(testKey('owners'), { user_owner: TEST_CONTAINER });
    process.env.CLERK_ALLOWED_USER_IDS = ' , ';
    clerk.signedIn = 'user_owner';
    expect(await clerkUserAllowed('')).toBe(false);
    expect((await call('/api/net-worth')).status).toBe(403);
  });

  test('with no allowlist, the deployment’s owners and the stored list get in, and nobody else', async () => {
    delete process.env.CLERK_ALLOWED_USER_IDS;
    clerk.signedIn = 'user_owner';
    // No container, so no owners, and nothing stored: nobody.
    expect(await clerkUserAccess('user_owner')).toBe('denied');
    expect((await call('/api/net-worth')).status).toBe(403);
    await registerTestContainer(fake);
    await fake.hset(testKey('owners'), { user_owner: TEST_CONTAINER });
    await fake.hset(testKey('flags:values'), { 'sign-in': JSON.stringify({ ids: ['user_partner'], emails: ['friend@example.com'], updatedAt: '2026-11-01T12:00:00.000Z' }) });
    const { flagCache } = await import('@/lib/flag-cache');
    flagCache.forget();
    forgetDeployment();
    expect((await call('/api/net-worth')).status).toBe(200);
    expect(await clerkUserAccess('user_partner')).toBe('allowed');
    emailsOf.user_friend = ['Friend@example.com'];
    expect(await clerkUserAccess('user_friend')).toBe('allowed');
    expect(await clerkUserAccess('user_stranger')).toBe('denied');
  });

  test('with no allowlist and the switches not read yet, whether an account may come in can’t be told', async () => {
    delete process.env.CLERK_ALLOWED_USER_IDS;
    fake.failNext('hgetall', 10);
    expect(await clerkUserAccess('user_stranger')).toBe('unknown');
    clerk.signedIn = 'user_stranger';
    expect((await call('/api/net-worth')).status).toBe(403);
  });

  test('a lookalike id is not a match', async () => {
    expect(await clerkUserAllowed('user_own')).toBe(false);
    expect(await clerkUserAllowed('user_owner,user_partner')).toBe(false);
  });
});

describe('emails on the allowlist', () => {
  beforeEach(() => {
    process.env.CLERK_ALLOWED_USER_IDS = 'user_owner, Partner@Example.com';
  });

  test('an account with that verified email gets in, in any case', async () => {
    emailsOf.user_partner = ['partner@example.COM'];
    clerk.signedIn = 'user_partner';
    expect((await call('/')).status).toBe(200);
    expect((await call('/api/net-worth')).status).toBe(200);
  });

  test('an unverified address is not enough', async () => {
    unverifiedOf.user_stranger = ['partner@example.com'];
    clerk.signedIn = 'user_stranger';
    expect((await call('/api/net-worth')).status).toBe(403);
  });

  test('an account without it is turned away', async () => {
    emailsOf.user_stranger = ['stranger@example.com', 'partner@example.com.evil'];
    clerk.signedIn = 'user_stranger';
    expect((await call('/api/net-worth')).status).toBe(403);
  });

  test('a listed id needs no lookup, and matching both an id and an email is fine', async () => {
    emailsOf.user_owner = ['partner@example.com'];
    expect(await clerkUserAllowed('user_owner')).toBe(true);
    expect(lookups).toBe(0);
    process.env.CLERK_ALLOWED_USER_IDS = 'user_partner, partner@example.com';
    emailsOf.user_partner = ['partner@example.com'];
    expect(await clerkUserAllowed('user_partner')).toBe(true);
  });

  test('without email entries, nobody is looked up', async () => {
    process.env.CLERK_ALLOWED_USER_IDS = 'user_owner';
    expect(await clerkUserAllowed('user_stranger')).toBe(false);
    expect(lookups).toBe(0);
  });

  test('a lookup is reused for a minute, then asked again', async () => {
    emailsOf.user_partner = ['partner@example.com'];
    expect(await clerkUserAllowed('user_partner', 1_000)).toBe(true);
    expect(await clerkUserAllowed('user_partner', 1_000 + EMAILS_REUSE_MS - 1)).toBe(true);
    expect(lookups).toBe(1);
    // The email is removed from the account: gone once the minute is up.
    emailsOf.user_partner = [];
    expect(await clerkUserAllowed('user_partner', 1_000 + EMAILS_REUSE_MS)).toBe(false);
    expect(lookups).toBe(2);
  });

  test('requests asking at once share one lookup', async () => {
    emailsOf.user_partner = ['partner@example.com'];
    const answers = await Promise.all([1, 2, 3].map(() => clerkUserAllowed('user_partner', 1_000)));
    expect(answers).toEqual([true, true, true]);
    expect(lookups).toBe(1);
  });

  test('while Clerk is down, an answer up to ten minutes old still counts', async () => {
    emailsOf.user_partner = ['partner@example.com'];
    expect(await clerkUserAllowed('user_partner', 1_000)).toBe(true);
    lookupFails = true;
    const errors = console.error;
    console.error = () => {};
    try {
      expect(await clerkUserAllowed('user_partner', 1_000 + EMAILS_STALE_MS - 1)).toBe(true);
      expect(await clerkUserAllowed('user_partner', 1_000 + EMAILS_STALE_MS)).toBe(false);
    } finally {
      console.error = errors;
    }
  });

  test('a failed lookup turns them away, and is not remembered', async () => {
    emailsOf.user_partner = ['partner@example.com'];
    lookupFails = true;
    const errors = console.error;
    console.error = () => {};
    try {
      expect(await clerkUserAllowed('user_partner')).toBe(false);
    } finally {
      console.error = errors;
    }
    lookupFails = false;
    expect(await clerkUserAllowed('user_partner')).toBe(true);
  });
});
