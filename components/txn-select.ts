// Selecting transactions on Activity's list (components/MonthBreakdown.tsx),
// for a change made to many at once (app/api/transactions/bulk). Pure, so the
// tests read the same rules the view does.
//
// What can be selected: a transaction of the person's own, posted, as the
// route takes it. Not a pending one (its tags and exclusion wait until it
// posts, and a category set on it lapses when it does), nor a row the read
// layer makes (a split's part, a group's row and its transactions, an IOU's
// row, a share): each of those is changed from its own sheet. A split
// transaction itself can be: its tags and exclusion are the whole one's.

import { isSplitOrGroupId } from '@/lib/split-rows';
import { MANUAL_TXN_PREFIX } from '@/lib/manual-txn-input';
import { MASK } from '@/lib/format';
import type { Txn } from './MonthBreakdown';

// The route's own checks (app/api/transactions/bulk/route.ts transactionId):
// lib/txn-annotations.ts isTransactionId and lib/manual-txns.ts
// isManualTxnId, kept here since those modules hold server code.
// test/txn-select.test.ts holds them in step.
const TXN_ID = /^[A-Za-z0-9_.:-]{1,200}$/;
const MANUAL_TXN_ID = /^[A-Za-z0-9_.:-]{12,200}$/;

/** Whether a row on the list gets a box. */
export function canSelect(t: Pick<Txn, 'transaction_id' | 'pending' | 'shared_iou' | 'group_members'>): boolean {
  if (t.pending || t.shared_iou || t.group_members) return false;
  const id = t.transaction_id;
  if (!TXN_ID.test(id) || id === '__proto__' || isSplitOrGroupId(id)) return false;
  return !id.startsWith(MANUAL_TXN_PREFIX) || MANUAL_TXN_ID.test(id);
}

/** The rows from `from` to `to` in the list's order, both ends included,
 *  for Shift+click; just `to` when `from` isn't listed. */
export function rangeOf(order: readonly string[], from: string, to: string): string[] {
  const a = order.indexOf(from);
  const b = order.indexOf(to);
  if (a < 0 || b < 0) return [to];
  return order.slice(Math.min(a, b), Math.max(a, b) + 1);
}

/** What Select all is called: how many it takes, said apart from the rows
 *  listed when some can't be selected, and how many are already. */
export function selectAllName(can: number, listed: number, selected: number): string {
  const what = can === listed ? `Select all ${can} listed` : `Select all ${can} that can be`;
  return selected > 0 ? `${what}, ${selected} selected` : what;
}

/** What a row's box is called: which row it is, by its name and day, and
 *  its amount (as lib/format.ts writes it) only while amounts are shown: a
 *  masked one, or none, is left out. */
export function selectRowName(name: string, day: string, amount: string | null): string {
  return `Select ${name}, ${day}${amount && !amount.includes(MASK) ? `, ${amount}` : ''}`;
}

/** What the bar says. */
export function selectedWords(n: number): string {
  return `${n} selected`;
}
