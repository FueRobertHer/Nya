// lib/home-gate.ts
//
// Who the home page (app/welcome) is shown to: the `home-page` feature switch,
// asked by proxy.ts through its copy of the switches, so a change on the admin
// page holds within 30 seconds. Reads only, and never makes a container.

import { flagOnCached, flagWho } from './flag-read';
import { ownedContainer } from './owners';

/**
 * Whether the home page is open to this Clerk account, or with null, to a
 * visitor nobody knows: only once the switch is on for everyone. Any doubt
 * about the account (no container yet, an unreadable registry or mapping) is
 * no.
 */
export async function homeOpen(userId: string | null): Promise<boolean> {
  try {
    const container = userId === null ? null : await ownedContainer(userId);
    return await flagOnCached('home-page', flagWho(container, userId));
  } catch {
    return false;
  }
}
