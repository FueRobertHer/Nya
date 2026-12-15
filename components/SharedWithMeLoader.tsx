'use client';

// What others share with me (components/SharedWithMe.tsx), its code loaded
// when it is first drawn or once Home has its figures
// (components/lazy-part.tsx), not with Home: most people have nothing shared
// with them. Until the code arrives the section's place is held as the cards
// hold it until their read answers: with its skeleton where this device's last
// good read had something shared (shared-seen.ts), with nothing elsewhere. If the
// code can't be loaded, or the cards stop while they run, that is said only
// where this device's last good read had something shared (shared-seen.ts),
// and the rest of the app works as before.

import { useEffect, useState, type ComponentProps } from 'react';
import { SharedWithMeSkeleton } from './LoadingSkeletons';
import { PartBoundary, PartUnavailable, lazyPart, useLazyPart } from './lazy-part';
import { rememberedShares } from './shared-seen';

type SharedWithMeProps = ComponentProps<typeof import('./SharedWithMe').SharedWithMe>;

export const sharedWithMePart = lazyPart(() => import('./SharedWithMe'));

function SharedUnavailable({ reason, onRetry }: { reason: 'load' | 'crash'; onRetry: () => void }) {
  return (
    <section className="card">
      <PartUnavailable what="Shared with me" after="The rest of the app works as before." reason={reason} onRetry={onRetry} />
    </section>
  );
}

export function SharedWithMe(props: SharedWithMeProps) {
  const { mod, failed, retry } = useLazyPart(sharedWithMePart);
  // Read after the first render, which the server's must match, as the cards
  // read it.
  const [expected, setExpected] = useState(false);
  useEffect(() => setExpected(rememberedShares(props.viewer)), [props.viewer]);
  if (mod) {
    const Real = mod.SharedWithMe;
    return (
      <PartBoundary name="Shared with me" fallback={(again) => (rememberedShares(props.viewer) ? <SharedUnavailable reason="crash" onRetry={again} /> : null)}>
        <Real {...props} />
      </PartBoundary>
    );
  }
  if (!expected) return null;
  if (failed) return <SharedUnavailable reason="load" onRetry={retry} />;
  return (
    <div className="incoming-spot">
      <SharedWithMeSkeleton />
    </div>
  );
}
