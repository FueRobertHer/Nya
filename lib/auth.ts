// lib/auth.ts
//
// The shared password, APP_PASSWORD: all that is left of the password
// sign-in, now that signing in is Clerk's alone (lib/auth-mode.ts). Only
// lib/fresh-sign-in.ts asks for it, again, in its branch for a deployment
// without Clerk, which the proxy no longer lets a request reach. This file
// goes with that branch.

import { secretsMatch } from './secrets-match';

/** Compares against APP_PASSWORD via fixed-length hash comparison, so timing doesn't leak the real password's length. */
export async function verifyPassword(candidate: string): Promise<boolean> {
  const expected = process.env.APP_PASSWORD;
  if (!expected) {
    throw new Error('APP_PASSWORD is not set.');
  }
  return secretsMatch(candidate, expected);
}
