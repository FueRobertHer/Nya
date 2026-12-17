import { afterEach, describe, expect, test } from 'bun:test';
import { NextResponse } from 'next/server';
import { clerk, TEST_USER } from './clerk-mock';

// The fresh sign-in on its own (lib/fresh-sign-in.ts): a Clerk sign-in
// verified within the last ten minutes. Clerk's answers come from
// test/clerk-mock.ts; each route that asks for it has its own tests of what it
// does with the answer.

const { freshSignIn } = await import('@/lib/fresh-sign-in');

afterEach(() => {
  clerk.signedIn = TEST_USER;
  clerk.reverified = true;
});

describe('freshSignIn', () => {
  test('signed out, it is a 401', async () => {
    clerk.signedIn = null;
    const answer = await freshSignIn();
    expect(answer).toBeInstanceOf(NextResponse);
    const res = answer as NextResponse;
    expect(res.status).toBe(401);
    expect(await res.json()).toEqual({ error: 'Not signed in.' });
  });

  test('signed in but not recently, it is Clerk’s reverification hint', async () => {
    clerk.signedIn = TEST_USER;
    clerk.reverified = false;
    const answer = await freshSignIn();
    expect(answer).toBeInstanceOf(NextResponse);
    const res = answer as NextResponse;
    expect(res.status).toBe(403);
    expect(await res.json()).toEqual({ clerk_error: { type: 'forbidden', reason: 'reverification-error', metadata: { reverification: 'strict' } } });
  });

  test('signed in and recently verified, it is the Clerk account', async () => {
    clerk.signedIn = TEST_USER;
    clerk.reverified = true;
    expect(await freshSignIn()).toEqual({ userId: TEST_USER });
  });
});
