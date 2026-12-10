'use client';

// An object's actions in its sheet, one to a row: a card of list rows, each
// a button, as the Add account sheet's options and Settings' sections are
// (the screen review found the transaction sheet's Split, Group with others,
// Share the cost and Exclude from budgets as tonal buttons of four widths,
// wrapping raggedly). A row that opens another sheet, or a level of its own
// sheet (the transaction sheet's Split), ends in a chevron and says so to a
// screen reader; one that acts in place has none. A
// destructive row (`neg`, Delete) is an object's last, its title in --neg
// and a sub saying it asks first; it opens a confirm level, so a screen
// reader hears that, but has no chevron (docs/design/design-system.md,
// Destructive action row).

import type { Ref } from 'react';
import { chevron, RIGHT } from './MonthStepper';

export type SheetAction = {
  /** The row's key: stable when its title changes (the exclusion row's
   *  flips between Exclude and Include), so it stays the same button. */
  key: string;
  title: string;
  /** One line under the title, for what the action does when that isn't
   *  plain from its name. */
  sub?: string;
  /** It opens another sheet, or a level of its own. */
  opens?: boolean;
  /** It destroys something (after a confirm level): last, in --neg. */
  neg?: boolean;
  /** For focus to come back to it after its level. */
  ref?: Ref<HTMLButtonElement>;
  /** It can't act now (a note beside the rows says why). */
  disabled?: boolean;
  onSelect: () => void;
};

export default function ActionRows({ rows, label }: { rows: readonly SheetAction[]; /** The list's name, where the sheet's title alone wouldn't say whose actions they are. */ label?: string }) {
  if (rows.length === 0) return null;
  return (
    <ul className="card list-rows" aria-label={label}>
      {rows.map((r) => (
        <li key={r.key}>
          <button type="button" ref={r.ref} className={r.neg ? 'list-row neg' : 'list-row'} aria-haspopup={r.opens ? 'dialog' : undefined} disabled={r.disabled} onClick={r.onSelect}>
            <span className="list-row-text">
              <span className="list-row-title">{r.title}</span>
              {r.sub && <span className="list-row-sub">{r.sub}</span>}
            </span>
            {r.opens && !r.neg && chevron(RIGHT)}
          </button>
        </li>
      ))}
    </ul>
  );
}
