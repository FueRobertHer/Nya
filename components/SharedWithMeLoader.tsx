'use client';

// What others share with me (components/SharedWithMe.tsx), its code loaded
// when it is first drawn or once Home has its figures
// (components/lazy-part.tsx), not with Home: most people have nothing shared
// with them. Until the code arrives the section's place is held as the cards
// hold it until their read answers: with its skeleton where this device's last
// good read had something shared (shared-seen.ts), with nothing elsewhere. If the
// code can't be loaded, or the cards stop while they run, that is said only
// where this device's last good read had something shared, as the cards say
// it when none of it could be shown: critical, "What is shared with you
// couldn’t be shown just now." (SharedWithMeView), then why, with Try again.
// The rest of the app works as before.

import { useEffect, useState, type ComponentProps } from 'react';
import { SharedWithMeSkeleton } from './LoadingSkeletons';
import { PartBoundary, lazyPart, useLazyPart } from './lazy-part';
import { rememberedShares } from './shared-seen';
import { Notice } from './TotalCaveats';

type SharedWithMeProps = ComponentProps<typeof import('./SharedWithMe').SharedWithMe>;

export const sharedWithMePart = lazyPart(() => import('./SharedWithMe'));

/** Where shares were remembered and none can be shown: the cards' own
 *  critical words (SharedWithMeView), then why, in the words every part
 *  uses (PartUnavailable), with how to try again. */
function SharedUnavailable({ reason, onRetry }: { reason: 'load' | 'crash'; onRetry: () => void }) {
  const why = reason === 'load' ? 'Shared with me needs a connection the first time it opens after an update.' : 'Shared with me ran into a problem and stopped.';
  return (
    <div className="incoming-spot stack">
      <Notice level="critical" role="alert">{`What is shared with you couldn’t be shown just now. ${why}`}</Notice>
      <div className="btn-row">
        <button type="button" className="btn secondary" onClick={onRetry}>
          Try again
        </button>
        <button type="button" className="btn secondary" onClick={() => window.location.reload()}>
          Reload the page
        </button>
      </div>
    </div>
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
