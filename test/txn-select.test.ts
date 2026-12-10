import { describe, expect, test } from 'bun:test';
import { canSelect, rangeOf, selectAllName, selectRowName, selectedWords } from '@/components/txn-select';
import { isTyping, activityKey } from '@/components/review-keys';
import { isTransactionId } from '@/lib/txn-annotations';
import { isManualTxnId } from '@/lib/manual-txns';
import { MANUAL_TXN_PREFIX } from '@/lib/manual-txn-input';
import { GROUP_PREFIX, IOU_PREFIX, isSplitOrGroupId, PART_PREFIX, REMAINDER_PREFIX, SETTLED_PREFIX, SHARE_PREFIX } from '@/lib/split-rows';
import { IMPORTED_TXN_PREFIX } from '@/lib/history-import/store';

// Selecting transactions on Activity's list (components/txn-select.ts): which
// rows get a box, and the words for them.

/** What the bulk route takes as a transaction's id
 *  (app/api/transactions/bulk/route.ts transactionId). */
const routeTakes = (id: string) => isTransactionId(id) && !isSplitOrGroupId(id) && (!id.startsWith(MANUAL_TXN_PREFIX) || isManualTxnId(id));

const posted = (transaction_id: string) => ({ transaction_id, pending: false });

describe('which rows get a box', () => {
  test('exactly the ids the bulk route takes: a box never offers a row the change would refuse whole', () => {
    const ids = [
      'plaid_txn_123',
      'Ab9.x:y-z_1',
      `${MANUAL_TXN_PREFIX}0123456789abcdef`,
      `${MANUAL_TXN_PREFIX}short`,
      `${IMPORTED_TXN_PREFIX}abc123def456`,
      `${PART_PREFIX}plaid_txn_123:0`,
      `${REMAINDER_PREFIX}plaid_txn_123`,
      `${GROUP_PREFIX}g1`,
      `${SHARE_PREFIX}s1`,
      `${SETTLED_PREFIX}s1`,
      `${IOU_PREFIX}i1`,
      '__proto__',
      'has a space',
      'x'.repeat(200),
      'x'.repeat(201),
      '',
    ];
    for (const id of ids) expect([id, canSelect(posted(id))]).toEqual([id, routeTakes(id)]);
    // Both kinds of answer are among them.
    expect(ids.filter((id) => canSelect(posted(id))).length).toBeGreaterThan(2);
    expect(ids.filter((id) => !canSelect(posted(id))).length).toBeGreaterThan(5);
  });

  test('a pending row, an IOU’s row and a group’s row get none, whatever their id', () => {
    expect(canSelect({ transaction_id: 'plaid_txn_1', pending: true })).toBe(false);
    expect(canSelect({ transaction_id: 'plaid_txn_1', pending: false, shared_iou: {} as never })).toBe(false);
    expect(canSelect({ transaction_id: 'plaid_txn_1', pending: false, group_members: [] })).toBe(false);
    expect(canSelect(posted('plaid_txn_1'))).toBe(true);
  });
});

describe('Shift+click', () => {
  const order = ['a', 'b', 'c', 'd', 'e'];
  test('takes every row between the last one clicked and this one, either way', () => {
    expect(rangeOf(order, 'b', 'd')).toEqual(['b', 'c', 'd']);
    expect(rangeOf(order, 'd', 'b')).toEqual(['b', 'c', 'd']);
    expect(rangeOf(order, 'c', 'c')).toEqual(['c']);
  });
  test('just this one when the last one clicked has left the list', () => {
    expect(rangeOf(order, 'gone', 'c')).toEqual(['c']);
  });
});

describe('the words', () => {
  test('Select all says how many it takes, apart from the rows listed when some can’t be, and how many are selected', () => {
    expect(selectAllName(6, 6, 0)).toBe('Select all 6 listed');
    expect(selectAllName(6, 6, 3)).toBe('Select all 6 listed, 3 selected');
    expect(selectAllName(3, 6, 1)).toBe('Select all 3 that can be, 1 selected');
  });

  test('a box says which row, and its amount only while amounts show', () => {
    expect(selectRowName('Starbucks', 'Nov 26', '−$6.45')).toBe('Select Starbucks, Nov 26, −$6.45');
    expect(selectRowName('Starbucks', 'Nov 26', '−$••••')).toBe('Select Starbucks, Nov 26');
    expect(selectRowName('Starbucks', 'Nov 26', null)).toBe('Select Starbucks, Nov 26');
  });

  test('the bar counts them', () => {
    expect(selectedWords(1)).toBe('1 selected');
    expect(selectedWords(500)).toBe('500 selected');
  });
});

describe('Activity’s keys with focus on a box', () => {
  const input = (type: string, attrs: string[] = []) => ({ tagName: 'INPUT', type, hasAttribute: (n: string) => attrs.includes(n) });
  test('a box on the list is not typing, so the review keys still work there; any other checkbox and a text field still are', () => {
    const box = input('checkbox', ['data-select-box']);
    expect(isTyping(box)).toBe(false);
    expect(activityKey({ key: 'n', target: box })).toBe('filter');
    // The keys' own switch: ? there would close the help it is in.
    expect(isTyping(input('checkbox'))).toBe(true);
    expect(activityKey({ key: '?', target: input('checkbox') })).toBeNull();
    expect(isTyping(input('search', ['data-select-box']))).toBe(true);
    expect(isTyping({ tagName: 'INPUT', type: 'search' })).toBe(true);
    expect(isTyping({ tagName: 'INPUT' })).toBe(true);
    expect(isTyping({ tagName: 'SELECT' })).toBe(true);
  });
});
