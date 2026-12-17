import { describe, expect, test, beforeEach, afterEach } from 'bun:test';
import { watchSignOut } from '@/components/sign-out-watch';

const g = globalThis as any;
beforeEach(() => {
  g.window = { location: { href: 'https://nya.test/', origin: 'https://nya.test' } };
});
afterEach(() => {
  delete g.window;
  delete g.Clerk;
});

// A server that answers from a queue of statuses, recording each call.
const server = (...statuses: number[]) => {
  const calls: string[] = [];
  const call = async (input: RequestInfo | URL) => {
    calls.push(String(input));
    return new Response(null, { status: statuses.shift() ?? 200 });
  };
  return { call, calls };
};

describe('noticing a session has ended', () => {
  test('other 401s are not a sign-out: other sites, and this site outside the API', async () => {
    const { call } = server(401, 401);
    let out = 0;
    const watched = watchSignOut(call, { onSignedOut: () => out++ });
    await watched('https://elsewhere.test/api/x');
    await watched('/reports');
    expect(out).toBe(0);
  });

  test('an expired session cookie is renewed and the call tried once more', async () => {
    let renewed = 0;
    g.Clerk = { session: { getToken: async () => (renewed++, 'token') } };
    const { call, calls } = server(401, 200);
    let out = 0;
    const res = await watchSignOut(call, { onSignedOut: () => out++ })('/api/net-worth');
    expect(res.status).toBe(200);
    expect(renewed).toBe(1);
    expect(calls.length).toBe(2);
    expect(out).toBe(0);
  });

  test('still 401 after renewing, or no session to renew, is a sign-out', async () => {
    g.Clerk = { session: { getToken: async () => 'token' } };
    let out = 0;
    await watchSignOut(server(401, 401).call, { onSignedOut: () => out++ })('/api/net-worth');
    expect(out).toBe(1);
    g.Clerk = { session: null };
    const none = server(401);
    const res = await watchSignOut(none.call, { onSignedOut: () => out++ })('/api/net-worth');
    expect(res.status).toBe(401);
    expect(none.calls.length).toBe(1);
    expect(out).toBe(2);
    g.Clerk = { session: { getToken: async () => { throw new Error('offline'); } } };
    await watchSignOut(server(401).call, { onSignedOut: () => out++ })('/api/net-worth');
    expect(out).toBe(3);
  });

  test('a Request body is never sent twice', async () => {
    g.Clerk = { session: { getToken: async () => 'token' } };
    const { call, calls } = server(401, 200);
    let out = 0;
    await watchSignOut(call, { onSignedOut: () => out++ })(new Request('https://nya.test/api/budgets', { method: 'POST', body: '{}' }));
    expect(calls.length).toBe(1);
    expect(out).toBe(1);
  });
});
