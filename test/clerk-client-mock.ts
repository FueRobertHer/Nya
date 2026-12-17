// test/clerk-client-mock.ts
//
// Clerk's client module (@clerk/nextjs) for one view test file, through
// mockForFile (test/scoped-mock.ts), so no later file sees it. A card that
// asks for a fresh sign-in wraps its request in useReverification, whose real
// hook needs the ClerkProvider a page has; here it passes the request
// straight through, and counts each call made through it in `reverified`, so
// a test can show a card's request went through Clerk's hook rather than
// around it.
//
// Await it at the top of the file, before importing anything that imports
// Clerk's client: a module is evaluated once per process, so a side-effect
// import would mock only the first file that loaded it. `more` adds or
// replaces names (a component that takes another hook from Clerk).

import { mockForFile } from './scoped-mock';

/** How many requests went through useReverification. Reset it in a test. */
export const reverified = { calls: 0 };

// One wrapper per fetcher, so a card that passes a stable fetcher gets a
// stable function back. Clerk's real hook goes further: it returns one
// function for the component's whole life and calls the latest fetcher, so a
// card that passes an inline fetcher gets a new function on each render here
// but not in a page. No card puts that function in an effect's dependencies.
const wrapped = new WeakMap<(...args: never[]) => unknown, (...args: never[]) => unknown>();

function passThrough<F extends (...args: never[]) => unknown>(fetcher: F): F {
  let w = wrapped.get(fetcher);
  if (!w) {
    w = (...args: never[]) => {
      reverified.calls += 1;
      return fetcher(...args);
    };
    wrapped.set(fetcher, w);
  }
  return w as F;
}

export async function mockClerkClient(more: Record<string, unknown> = {}): Promise<void> {
  await mockForFile('@clerk/nextjs', () => ({
    useClerk: () => ({ signOut: async () => {} }),
    useReverification: passThrough,
    ...more,
  }));
}
