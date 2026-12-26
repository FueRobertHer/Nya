// The tick across a goal's meter that says where its fill would be on a straight
// line to its target date (components/GoalsCard.tsx). The track takes `marked`,
// and its label says the pace in words.

import type { CSSProperties } from 'react';

/** `at` is how far along the track, 0 to 1. */
export default function MeterMarker({ at }: { at: number }) {
  return <span className="meter-marker" style={{ '--at': `${at * 100}%` } as CSSProperties} />;
}
