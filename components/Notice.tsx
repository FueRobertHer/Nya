// One notice on its own (docs/design/design-system.md, Status and honesty):
// its level's color, its icon and its level word. No client directive and no
// state, so a server page draws one (InfoPage's notice) without sending the
// browser the client module components/TotalCaveats.tsx imports (HideAmounts,
// with lib/format).
// TotalCaveats re-exports it for the components that take it from there.

import type { ReactNode, Ref } from 'react';
import type { Severity } from '@/lib/accounts-status';
import { LevelWord, levelIcon } from './level-icons';

export type CaveatSeverity = Severity | 'info';

/** An information notice's icon, a circled i. */
export const INFO = (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <circle cx="12" cy="12" r="9" />
    <path d="M12 11v5M12 8h.01" />
  </svg>
);

/** A done notice's icon, a check. */
export const DONE = (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M20 6 9 17l-5-5" />
  </svg>
);

/** One notice on its own, in its level's color, with its icon and its
 *  level said first: a caveat in full, an error said where it arose (a
 *  budget's sheet, the month's card), or what an action just did (`done`).
 *  One that appears after an action is announced: `role` "alert" for a
 *  critical one, "status" for the rest. One that takes focus after an
 *  action (where focus would otherwise be lost) gets a `ref` and a
 *  `tabIndex` of -1. */
export function Notice({
  level,
  role,
  ref,
  tabIndex,
  children,
}: {
  level: CaveatSeverity | 'done';
  role?: 'alert' | 'status';
  ref?: Ref<HTMLDivElement>;
  tabIndex?: -1;
  children: ReactNode;
}) {
  return (
    <div className={`notice ${level}`} role={role} ref={ref} tabIndex={tabIndex}>
      {level === 'info' ? INFO : level === 'done' ? DONE : levelIcon(level)}
      <div>
        <LevelWord level={level} />
        {children}
      </div>
    </div>
  );
}
