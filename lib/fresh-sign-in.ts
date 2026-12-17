// lib/fresh-sign-in.ts
//
// A fresh sign-in, on top of the session the proxy already checked, for the
// actions that hand over or change more than a page does: downloading
// everything (app/api/my-data) or the receipts and documents
// (app/api/attachments/download), bringing a download back, undoing that or
// emptying the account (app/api/user-restore), making an API token
// (app/api/api-tokens), which keeps reading the data after every session has
// ended, and changing a feature switch (app/api/admin/flags, everywhere but
// Preview and a local next dev). So a stolen session cookie can do none of
// them on its own.
//
// It is a Clerk sign-in (lib/auth-mode.ts) verified within the last ten
// minutes (Clerk's "strict" reverification: the second factor if the account
// has one, the first otherwise). Without it the answer is Clerk's
// reverification hint, a 403 its useReverification hook knows: it asks the
// person to confirm it is them, then sends the request again.

import { NextResponse } from 'next/server';

/** How recent a Clerk sign-in must be (see the header). */
export const FRESH = 'strict' as const;

/** The fresh sign-in's Clerk account, or the response to send instead. */
export async function freshSignIn(): Promise<{ userId: string } | NextResponse> {
  const { auth, reverificationError } = await import('@clerk/nextjs/server');
  const { userId, has } = await auth();
  if (!userId) return NextResponse.json({ error: 'Not signed in.' }, { status: 401 });
  if (!has({ reverification: FRESH })) return NextResponse.json(reverificationError(FRESH), { status: 403 });
  return { userId };
}
