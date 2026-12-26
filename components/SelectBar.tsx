'use client';

// The bar that holds a selection of Activity's transactions
// (components/MonthBreakdown.tsx, docs/design/design-system.md#selection-bar):
// over the tab bar (at the foot of the column on a wide window, which has none),
// in the content column, one line at every width. Clear
// (×), the count, and Edit, which opens the selection's sheet
// (components/BulkSheet.tsx); no total, since a new figure would owe its own
// caveats (currencies, excluded rows, split parts). The list says the count to a
// screen reader, from a status line there before the bar is; the page gets
// room under it in CSS (.wrap:has(.select-bar)).

import type { KeyboardEventHandler } from 'react';
import { selectedWords } from './txn-select';

export default function SelectBar({
  count,
  onClear,
  onKeyDown,
  onFocusWithin,
  onEdit,
}: {
  count: number;
  /** × (Clear selection): the selection goes, and focus to Select all. */
  onClear: () => void;
  /** Escape clears too (the list's own handler). */
  onKeyDown?: KeyboardEventHandler<HTMLDivElement>;
  /** Whether focus is in the bar, so the list can give it somewhere to go
   *  if the bar goes while it is there. */
  onFocusWithin?: (inside: boolean) => void;
  /** Edit: the selection's sheet, opened from this button. Without it, none. */
  onEdit?: (from: HTMLButtonElement) => void;
}) {
  return (
    <div
      className="select-bar"
      role="region"
      aria-label="Selected transactions"
      onKeyDown={onKeyDown}
      onFocus={() => onFocusWithin?.(true)}
      onBlur={(e) => {
        // Only to somewhere else on the page: focus lost as the bar goes
        // still counts as in it (the list looks where focus is before it
        // moves it).
        if (e.relatedTarget && !e.currentTarget.contains(e.relatedTarget as Node)) onFocusWithin?.(false);
      }}
    >
      <button type="button" className="icon-btn" aria-label="Clear selection" title="Clear selection" onClick={onClear}>
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2.2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M18 6 6 18M6 6l12 12" />
        </svg>
      </button>
      <p className="select-bar-count">{selectedWords(count)}</p>
      {onEdit && (
        <button type="button" className="btn" aria-haspopup="dialog" aria-label={`Edit the ${selectedWords(count)}`} onClick={(e) => onEdit(e.currentTarget)}>
          Edit
        </button>
      )}
    </div>
  );
}

/** A box's check, drawn in --on-accent-fill. */
export function BoxCheck() {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={3} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M20 6 9 17l-5-5" />
    </svg>
  );
}

/** Select all's dash, while some are selected. */
export function BoxDash() {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={3} strokeLinecap="round" aria-hidden="true">
      <path d="M6 12h12" />
    </svg>
  );
}
