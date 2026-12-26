// components/wide.ts
//
// Whether the window has the wide layout (docs/design/design-system.md
// "Wide screens"): the tabs down the side and Home in two columns, from
// 1024px. app/globals.css lays it out under the same query; this is for the
// two things CSS can't do, putting the tabs before the page in the order the
// keyboard goes (components/Dashboard.tsx), and drawing Home's chart taller
// (components/NetWorthChart.tsx).
//
// False on the server and as the page hydrates, so both draw the same; what
// reads it is only drawn once the browser has the accounts.

import { useSyncExternalStore } from 'react';

/** The same words as the @media in app/globals.css (test/wide-view.test.tsx). */
export const WIDE = 'screen and (min-width: 1024px)';

const query = () => (typeof window !== 'undefined' && typeof window.matchMedia === 'function' ? window.matchMedia(WIDE) : null);

function subscribe(onChange: () => void): () => void {
  const q = query();
  q?.addEventListener('change', onChange);
  return () => q?.removeEventListener('change', onChange);
}

export function useWide(): boolean {
  return useSyncExternalStore(
    subscribe,
    () => query()?.matches ?? false,
    () => false
  );
}
