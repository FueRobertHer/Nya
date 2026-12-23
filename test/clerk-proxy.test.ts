import { describe, expect, test, mock, beforeEach, afterEach } from 'bun:test';
import { clerk } from './clerk-mock';
import type { ClerkKey } from '@/lib/auth-mode';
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

const { config, proxy } = await import('@/proxy');
const { clerkConfigProblem, clerkUserAllowed, clerkUserAccess, forgetClerkConfigReport, forgetEmails, EMAILS_REUSE_MS, EMAILS_STALE_MS } = await import('@/lib/auth-mode');
const { forgetDeployment } = await import('@/lib/deployment');
// A route that reads stored data, for the test that a request without the keys never reaches one.
const tagsRoute = await import('@/app/api/tags/route');
const { default: nextConfig } = await import('@/next.config.js');
const { PHASE_PRODUCTION_BUILD } = await import('next/constants');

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
  forgetClerkConfigReport();
  process.env.NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY = 'pk_test_x';
  process.env.CLERK_SECRET_KEY = 'sk_test_x';
  process.env.CLERK_ALLOWED_USER_IDS = 'user_owner, user_partner';
});
afterEach(() => {
  process.env = { ...saved };
});

const call = (path: string) => proxy(new NextRequest(`https://nya.test${path}`), {} as any);

const PUBLISHABLE: ClerkKey = 'NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY';
const SECRET: ClerkKey = 'CLERK_SECRET_KEY';
/** Each way a deployment can lack Clerk's keys: one, the other, or both. */
const MISSING: (readonly ClerkKey[])[] = [[PUBLISHABLE], [SECRET], [PUBLISHABLE, SECRET]];
/** Both keys set, then these taken away. */
function without(keys: readonly ClerkKey[]): void {
  process.env[PUBLISHABLE] = 'pk_test_x';
  process.env[SECRET] = 'sk_test_x';
  for (const key of keys) delete process.env[key];
}

describe('Clerk’s keys', () => {
  test('which are missing: each one unset or empty, a key of blanks counting as set', () => {
    expect(clerkConfigProblem()).toBeNull();
    for (const keys of MISSING) {
      without(keys);
      expect([keys, clerkConfigProblem()]).toEqual([keys, keys]);
    }
    without([]);
    process.env[PUBLISHABLE] = '';
    expect(clerkConfigProblem()).toEqual([PUBLISHABLE]);
    process.env[SECRET] = '';
    expect(clerkConfigProblem()).toEqual([PUBLISHABLE, SECRET]);
    process.env[PUBLISHABLE] = ' ';
    process.env[SECRET] = ' ';
    expect(clerkConfigProblem()).toBeNull();
  });

  // next.config.js is plain CommonJS and names them again itself.
  test('the build checks the same two, and names the same ones missing', () => {
    for (const keys of MISSING) {
      without(keys);
      let message = '';
      try {
        nextConfig(PHASE_PRODUCTION_BUILD);
      } catch (err) {
        message = (err as Error).message;
      }
      expect([keys, message.match(/\b[A-Z][A-Z0-9]*(?:_[A-Z0-9]+)+\b/g)]).toEqual([keys, [...clerkConfigProblem()!]]);
    }
  });
});

// Without both keys nobody can sign in: every request the proxy sees is a 503,
// a Clerk session or not, never let through and never sent to sign in.
describe('without both of Clerk’s keys', () => {
  const errors = console.error;
  let logged: string[] = [];
  beforeEach(() => {
    logged = [];
    console.error = (...args: unknown[]) => {
      logged.push(args.join(' '));
    };
    clerk.signedIn = 'user_owner'; // allowed in: a session means nothing without the keys
  });
  afterEach(() => {
    console.error = errors;
  });

  test('every page is a short page of its own, with no way in and no sign-in to be sent to', async () => {
    for (const keys of MISSING) {
      without(keys);
      for (const path of ['/', '/settings', '/connect/abc', '/admin', '/security', '/privacy', '/developers', '/sign-in', '/not-allowed']) {
        for (const signedIn of ['user_owner', null]) {
          clerk.signedIn = signedIn;
          const res = await call(path);
          expect([keys, path, signedIn, res.status]).toEqual([keys, path, signedIn, 503]);
          expect(res.headers.get('location')).toBeNull();
          expect(res.headers.get('x-middleware-next')).toBeNull();
          expect(res.headers.get('x-middleware-rewrite')).toBeNull();
          expect(res.headers.get('content-type')).toBe('text/html; charset=utf-8');
          expect(res.headers.get('cache-control')).toBe('no-store');
          // Its own policy, allowing nothing: never the app's, with its nonce.
          expect(res.headers.get('content-security-policy')).toBe("default-src 'none'");
          expect(res.headers.get('content-security-policy-report-only')).toBeNull();
          expect(res.headers.get('x-middleware-request-x-nonce')).toBeNull();
          const page = await res.text();
          expect(page).toStartWith('<!DOCTYPE html>');
          expect(page).toContain('<meta name="color-scheme" content="light dark">');
          expect(page).toContain('<title>Sign-in isn’t set up</title>');
          expect(page).toContain('<p>Nya can’t sign anyone in on this server just now, because its sign-in isn’t set up. If you run this copy of Nya, its log says what is missing.</p>');
          expect(page).not.toMatch(/<script|<style|<link|<img|style=|src=|href=/i);
          expect(page).not.toMatch(/CLERK|_KEY/);
        }
      }
    }
  });

  test('every API call is a 503 in JSON, whatever it asks for', async () => {
    for (const keys of MISSING) {
      without(keys);
      for (const path of ['/api/net-worth', '/api/tags', '/api/weekly-summary', '/api/nope']) {
        for (const accept of ['application/json', 'text/html']) {
          const res = await proxy(new NextRequest(`https://nya.test${path}`, { headers: { accept } }), {} as any);
          expect([keys, path, accept, res.status]).toEqual([keys, path, accept, 503]);
          const body = await res.text();
          expect(JSON.parse(body)).toEqual({ error: 'Sign-in isn’t set up on this server.' });
          expect(body).not.toMatch(/CLERK|_KEY/);
          expect(res.headers.get('cache-control')).toBe('no-store');
          expect(res.headers.get('x-middleware-next')).toBeNull();
          expect(res.headers.get('content-security-policy-report-only')).toBeNull();
        }
      }
    }
  });

  // What Next does with the proxy's answer: one that lets a request through
  // (NextResponse.next) goes on to its route, here the tags' own.
  test('a request for data never reaches its route', async () => {
    await registerTestContainer(fake);
    expect(new RegExp(`^${config.matcher[0]}$`).test('/api/tags')).toBe(true);
    let reached = 0;
    const through = async (): Promise<Response> => {
      const res = await call('/api/tags');
      if (res.headers.get('x-middleware-next') !== '1') return res;
      reached++;
      return await tagsRoute.GET();
    };
    // With both keys, signed in, it does: so the check below can fail.
    without([]);
    expect([(await through()).status, reached]).toEqual([200, 1]);
    for (const keys of MISSING) {
      without(keys);
      const res = await through();
      expect([keys, res.status, reached]).toEqual([keys, 503, 1]);
    }
  });

  test('a path under /api/v1 that is no endpoint is still the API’s own 404, before the keys are checked', async () => {
    without([PUBLISHABLE, SECRET]);
    const res = await call('/api/v1/acounts');
    expect(res.status).toBe(404);
    expect((await res.json()).error.code).toBe('not_found');
    expect(logged).toEqual([]);
  });

  test('the log says which keys are missing, once per instance for each set', async () => {
    const one = "Sign-in isn't set up: CLERK_SECRET_KEY is not set, so every request is answered 503 until it is (docs/authentication.md).";
    const both = "Sign-in isn't set up: NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY and CLERK_SECRET_KEY are not set, so every request is answered 503 until it is (docs/authentication.md).";
    without([SECRET]);
    await call('/');
    await call('/api/net-worth');
    expect(logged).toEqual([one]);
    without([PUBLISHABLE, SECRET]);
    await call('/');
    await call('/');
    expect(logged).toEqual([one, both]);
    without([PUBLISHABLE]);
    await call('/');
    expect(logged[2]).toBe("Sign-in isn't set up: NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY is not set, so every request is answered 503 until it is (docs/authentication.md).");
    // A set already said is not said again, until the test reset.
    without([SECRET]);
    await call('/');
    expect(logged).toHaveLength(3);
    forgetClerkConfigReport();
    await call('/');
    expect(logged).toEqual([one, both, logged[2], one]);
    // With both keys, nothing.
    without([]);
    await call('/');
    expect(logged).toHaveLength(4);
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

  test('so do the security, privacy, developer and protected-download pages', async () => {
    for (const path of ['/security', '/privacy', '/developers', '/open-download']) {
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
    const navPolicy = nav.headers.get('content-security-policy-report-only') ?? '';
    expect(navPolicy).toContain("'strict-dynamic'");
    // The page is rendered with the nonce its policy names.
    const nonce = /'nonce-([^']+)'/.exec(navPolicy)?.[1];
    expect(nonce).toBeTruthy();
    expect(nav.headers.get('x-middleware-request-x-nonce')).toBe(nonce!);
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

// The site's address (SITE_URL) beside the app's own (APP_URL): a page asked for
// at the first is answered at the second (lib/app-url.ts movedToApp).
describe('with the app at an address of its own', () => {
  const at = (host: string, path: string, init: { method?: string; headers?: Record<string, string> } = {}) =>
    proxy(new NextRequest(`https://${host}${path}`, init), {} as any);
  beforeEach(() => {
    process.env.SITE_URL = 'https://nya.example';
    process.env.APP_URL = 'https://app.nya.example';
  });

  test('a page at the site’s address goes to the same place at the app’s, signed in or not', async () => {
    for (const signedIn of [null, 'user_owner', 'user_stranger']) {
      clerk.signedIn = signedIn;
      for (const path of ['/', '/?view=connections', '/connect/abc?x=1&y=%2F', '/security', '/sign-in?redirect_url=%2Fsettings', '/admin', '/no-such-page']) {
        const res = await at('nya.example', path);
        // A 307: a browser keeps a 308, and this address will show a page of its own.
        expect([path, res.status, res.headers.get('location')]).toEqual([path, 307, `https://app.nya.example${path}`]);
      }
      expect((await at('nya.example', '/', { method: 'HEAD' })).status).toBe(307);
    }
  });

  // Clerk's middleware sends a page load at an address with no session of its
  // own to Clerk's host first, so this can't be left to its callback.
  test('before Clerk’s middleware, which the app’s own address still runs', async () => {
    const before = clerk.middlewareRuns;
    await at('nya.example', '/');
    expect(clerk.middlewareRuns).toBe(before);
    await at('app.nya.example', '/');
    expect(clerk.middlewareRuns).toBe(before + 1);
  });

  test('never to another site, however the path is written', async () => {
    for (const path of ['//evil.example/x', '/\\evil.example/x', '///evil.example', '/@evil.example', '/.evil.example', '/https://evil.example']) {
      const to = (await at('nya.example', path)).headers.get('location');
      expect([path, new URL(to!).origin]).toEqual([path, 'https://app.nya.example']);
    }
  });

  test('the host is the one the request names, as a server behind a proxy of its own sees it', async () => {
    const res = await at('localhost:3000', '/security', { headers: { host: 'NYA.example' } });
    expect(res.headers.get('location')).toBe('https://app.nya.example/security');
    expect((await at('nya.example', '/security', { headers: { host: 'app.nya.example' } })).headers.get('location')).toBeNull();
  });

  test('API calls, and anything posted to a page, are answered at both', async () => {
    expect((await at('nya.example', '/api/tags')).status).toBe(401);
    expect((await at('nya.example', '/api/v1/nope')).status).toBe(404);
    clerk.signedIn = 'user_owner';
    for (const res of [await at('nya.example', '/api/tags'), await at('nya.example', '/', { method: 'POST' })]) {
      expect(res.headers.get('location')).toBeNull();
      expect(res.headers.get('x-middleware-next')).toBe('1');
    }
  });

  test('the app’s own address, and any other, answer as they always have', async () => {
    for (const host of ['app.nya.example', 'demo.nya.example', 'www.nya.example', 'nya.example:8443', 'nya-git-x.vercel.app']) {
      clerk.signedIn = null;
      expect((await at(host, '/')).headers.get('location')).toBe(`https://${host}/sign-in`);
      expect((await at(host, '/security')).headers.get('location')).toBeNull();
      clerk.signedIn = 'user_owner';
      expect((await at(host, '/')).headers.get('location')).toBeNull();
    }
  });

  test('with one address, or one that can’t be used, nothing is sent anywhere', async () => {
    const cases: [string | undefined, string | undefined][] = [
      ['https://nya.example', undefined],
      [undefined, 'https://app.nya.example'],
      ['https://nya.example', 'https://nya.example'],
      ['https://nya.example/', 'https://NYA.example'],
      ['https://nya.example', 'http://app.nya.example'],
      ['http://nya.example', 'https://app.nya.example'],
      ['nya.example', 'https://app.nya.example'],
      ['', 'https://app.nya.example'],
    ];
    for (const [site, app] of cases) {
      delete process.env.SITE_URL;
      delete process.env.APP_URL;
      if (site !== undefined) process.env.SITE_URL = site;
      if (app !== undefined) process.env.APP_URL = app;
      expect([site, app, (await at('nya.example', '/security')).headers.get('location')]).toEqual([site, app, null]);
    }
  });

  test('without Clerk’s keys it is the 503 there too', async () => {
    without([SECRET]);
    const errors = console.error;
    console.error = () => {};
    try {
      expect((await at('nya.example', '/')).status).toBe(503);
    } finally {
      console.error = errors;
    }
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
