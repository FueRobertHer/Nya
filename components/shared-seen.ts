// What this device remembers of what others share with the person signed in
// (components/SharedWithMe.tsx), apart from the cards so the dashboard's
// stand-in for them (components/SharedWithMeLoader.tsx) can read it before
// their code has arrived. SharedWithMe re-exports it.

import { cacheKeyFor } from './device-cache';

export type DeviceStorage = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

/** This device's storage, or null where there is none (the server). Even
 *  reaching it can throw, where site data is blocked. */
export function deviceStorage(): DeviceStorage | null {
  try {
    return typeof window === 'undefined' ? null : window.localStorage;
  } catch {
    return null;
  }
}

/** Where this device remembers whether the last good read of what is shared
 *  with `viewer` had anything in it: beside the dashboard's snapshot for the
 *  same account (components/device-cache.ts), so signing out forgets it with
 *  the snapshot (components/ForgetDevice.tsx). */
export const sharedSeenKey = (viewer: string) => `${cacheKeyFor(viewer)}:shared`;

/** REMEMBERED ON THIS DEVICE, a viewer's own convenience and never relied
 *  on: whether the last good read had anything shared, so a read that fails
 *  before anything is on screen (offline, say) can say so to someone who
 *  has shares, and to nobody else. Quietly nothing where it can't be kept. */
export function rememberShares(viewer: string | undefined, had: boolean, storage: DeviceStorage | null = deviceStorage()): void {
  if (!viewer || !storage) return;
  try {
    if (had) storage.setItem(sharedSeenKey(viewer), '1');
    else storage.removeItem(sharedSeenKey(viewer));
  } catch {
    // Not kept: a failed read then says nothing, as before anything was.
  }
}

/** LENIENT: whether the last good read on this device had anything shared;
 *  false when it can't say. */
export function rememberedShares(viewer: string | undefined, storage: DeviceStorage | null = deviceStorage()): boolean {
  if (!viewer || !storage) return false;
  try {
    return storage.getItem(sharedSeenKey(viewer)) === '1';
  } catch {
    return false;
  }
}
