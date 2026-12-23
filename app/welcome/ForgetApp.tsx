'use client';

// At the site's address, the home page clears what the app left there before
// it had an address of its own: its service worker, the pages and balances
// kept for offline use, and the device's settings. Nobody can sign out there
// any more, which is what clears them in the app (components/ClerkAccount.tsx).
// Never at the app's address, where they are in use (app/welcome/page.tsx).
//
// The worker may keep this page's own files once more before it is gone.

import { useEffect } from 'react';
import { THEME_COOKIE } from '@/lib/theme';

export async function forgetApp(): Promise<void> {
  // Each apart: a browser may refuse any of them, and the rest still go.
  const each = [
    async () => {
      for (const worker of await navigator.serviceWorker.getRegistrations()) await worker.unregister();
    },
    async () => {
      for (const name of await caches.keys()) await caches.delete(name);
    },
    () => localStorage.clear(),
    () => sessionStorage.clear(),
    () => {
      document.cookie = `${THEME_COOKIE}=; Path=/; Max-Age=0; SameSite=Lax`;
    },
  ];
  for (const forget of each) {
    try {
      await forget();
    } catch {
      // Off, or refused: nothing is kept there, or nothing can be done.
    }
  }
}

export function ForgetApp() {
  useEffect(() => {
    void forgetApp();
  }, []);
  return null;
}
