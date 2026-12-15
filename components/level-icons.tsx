// A notice's level, shown and said: its icon (never color alone) and the word
// a screen reader hears first (design-system.md, Status and honesty). No
// client directive and no state, so a server page (InfoPage's notice, through
// components/TotalCaveats.tsx) can draw a notice without sending the browser
// components/ConnectionStatus.tsx and everything it imports.

import type { ReactNode } from 'react';
import type { Severity } from '@/lib/accounts-status';

/** A critical notice's icon: never color alone. */
export const ALERT = (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M12 9v4M12 17h.01M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z" />
  </svg>
);

/** A caution notice's icon, the clock Needs attention's rows use: in light,
 *  red and amber are too close to tell apart by color, so the shape does. */
export const CAUTION = (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M12 7v5l3 2M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0z" />
  </svg>
);

/** What a screen reader says first, for what a notice's color and icon
 *  show: its level, visually hidden (design-system.md, Status and honesty). */
export function LevelWord({ level }: { level: Severity | 'info' | 'done' }) {
  return <span className="visually-hidden">{level === 'critical' ? 'Critical: ' : level === 'caution' ? 'Caution: ' : level === 'done' ? 'Done: ' : 'Note: '}</span>;
}

/** The icon for a notice whose level is decided at run time. */
export function levelIcon(level: Severity): ReactNode {
  return level === 'critical' ? ALERT : CAUTION;
}
