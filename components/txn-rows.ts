// What code outside the Activity tab needs of its list (components/MonthBreakdown.tsx),
// kept apart from it so the dashboard and the quick-add form can use them
// without loading the tab's code, which comes when the tab first opens
// (components/ActivityTabLoader.tsx). MonthBreakdown re-exports them.

import type { Txn } from './MonthBreakdown';

/** A transaction's row on the list, by its id (`data-txn-row`): for focus
 *  to come back to once the list is drawn anew. None for an id a selector
 *  can't hold as it is. */
export function findTxnRow(id: string): HTMLElement | null {
  if (/["\\\n]/.test(id)) return null;
  return document.querySelectorAll<HTMLElement>(`button[data-txn-row="${id}"]`)[0] ?? null;
}

// Base category options for recategorization, merged with whatever
// categories appear in the data (categoryOptions).
const BASE_CATEGORIES = [
  'food and drink',
  'general merchandise',
  'transportation',
  'travel',
  'rent and utilities',
  'entertainment',
  'personal care',
  'medical',
  'general services',
  'income',
  'transfer in',
  'transfer out',
  'loan payments',
  'other',
];

/** The categories to choose from when the person's own couldn't be loaded:
 *  the base ones and every one in the data, sorted, as before categories had
 *  ids. Shared with the quick-add form (components/ManualTxnSheet.tsx). */
export function categoryOptions(txns: Txn[] | null): string[] {
  const set = new Set(BASE_CATEGORIES);
  (txns ?? []).forEach((t) => {
    if (t.category) set.add(t.category);
  });
  return [...set].sort();
}
