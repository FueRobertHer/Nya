import { describe, expect, test } from 'bun:test';
import {
  addPreview,
  andList,
  approveSub,
  categoryIntro,
  categoryPreview,
  doneWords,
  exclusionRows,
  failedWords,
  leftWords,
  ruleSavedWords,
  sentence,
  undoFailedWords,
  nowWords,
  refusalWords,
  removePreview,
  rowsNamed,
  selectionLine,
  splitsSkipped,
  tagsOn,
  tagsOnWords,
  undoneWords,
  undoRefusalWords,
  type Picked,
} from '@/components/bulk-words';
import { formatDay } from '@/lib/format';
import { MAX_BULK as LIMIT } from '@/lib/bulk-limit';
import { MAX_BULK } from '@/lib/bulk-edit';

// What the selection's sheet says (components/bulk-words.ts), board by board
// on the bulk actions canvas: B1's lines, each level's footer note before it
// acts, the done and Undo lines after (C1 to C3), and why a row wasn't
// changed (D1). Never an amount.

const year = new Date().getFullYear();
const day = (md: string) => `${year}-${md}`;
let n = 0;
const row = (name: string, md: string, over: Partial<Picked> = {}): Picked => ({
  transaction_id: `t${++n}`,
  name,
  date: day(md),
  category: 'restaurants',
  category_name: 'restaurants',
  category_id: 'c_rest',
  ...over,
});
const coffee = { category: 'coffee shops', category_name: 'coffee shops', category_id: 'c_coffee' };

const SIX = [
  row('Starbucks', '11-26'),
  row('Starbucks', '11-24', { tags: ['g_work'] }),
  row('Starbucks', '11-19', coffee),
  row('Starbucks', '11-12'),
  row('Starbucks', '11-06', { tags: ['g_work'] }),
  row('Starbucks', '11-03'),
];

test('the page and the route take the same most at once', () => {
  expect(LIMIT).toBe(MAX_BULK);
  expect(LIMIT).toBe(500);
});

describe('the first level (B1)', () => {
  test('who and when, and what they file under now, the most first', () => {
    expect(selectionLine(SIX)).toBe(`All named Starbucks · ${formatDay(day('11-03'))} to ${formatDay(day('11-26'))}`);
    expect(nowWords(SIX)).toBe('Now: Restaurants (5), Coffee shops (1)');
    expect(selectionLine([SIX[0]])).toBe(`Starbucks · ${formatDay(day('11-26'))}`);
    const mixed = [row('Starbucks', '11-26'), row('Shell', '11-20'), row('Costco', '11-10'), row('Target', '11-01')];
    expect(selectionLine(mixed)).toBe(`Starbucks, Shell and 2 others · ${formatDay(day('11-01'))} to ${formatDay(day('11-26'))}`);
    expect(selectionLine(mixed.slice(0, 3))).toBe(`Starbucks, Shell and Costco · ${formatDay(day('11-10'))} to ${formatDay(day('11-26'))}`);
  });

  test('past three categories, the rest are counted', () => {
    const many = ['a', 'b', 'c', 'd', 'e'].map((c, i) => row('X', '11-01', { category_name: c, category: c, category_id: c, ...(i === 0 ? {} : {}) }));
    many.push(row('X', '11-01', { category_name: 'a', category: 'a', category_id: 'a' }));
    expect(nowWords(many)).toBe('Now: A (2), B (1), C (1), 2 others (2)');
    expect(nowWords([row('X', '11-01', { category_name: null, category: null, category_id: undefined })])).toBe('Now: Uncategorized (1)');
  });

  test('Remove a tag says which tags are on them, and on how many', () => {
    const on = tagsOn(SIX, ['g_travel', 'g_work']);
    expect(on).toEqual([{ id: 'g_work', n: 2 }]);
    expect(tagsOnWords([{ name: 'Work', n: 2 }], 6)).toBe('Work is on 2');
    expect(tagsOnWords([{ name: 'Work', n: 6 }], 6)).toBe('Work is on all 6');
    expect(tagsOnWords([{ name: 'Work', n: 2 }, { name: 'Travel', n: 1 }], 6)).toBe('2 tags are on them');
    expect(tagsOnWords([], 6)).toBe('None of these has a tag');
  });

  test('Exclude and Include: one row while all go one way, each with its count while both are offered', () => {
    expect(exclusionRows(SIX).map((r) => [r.kind, r.title, r.ids.length])).toEqual([['exclude', 'Exclude from budgets and reports', 6]]);
    expect(exclusionRows(SIX)[0].sub).toBe('For one-offs: they stay in this list, out of totals, budgets, insights, bills and the Plan.');
    const mixed = [...SIX.slice(0, 4), { ...SIX[4], excluded: true }, { ...SIX[5], excluded: true }];
    expect(exclusionRows(mixed).map((r) => [r.kind, r.title, r.ids.length])).toEqual([
      ['exclude', 'Exclude the 4 included', 4],
      ['include', 'Include the 2 excluded', 2],
    ]);
    expect(exclusionRows([{ ...SIX[0], excluded: true }])[0]).toMatchObject({ title: 'Include in budgets and reports', sub: 'Puts it back in totals, budgets, insights, bills and the Plan.' });
  });

  test('Approve says how many leave To review', () => {
    expect(approveSub(1)).toBe('The 1 that needs review leaves To review.');
    expect(approveSub(3)).toBe('The 3 that need review leave To review.');
  });
});

describe('what a level will move (B2 to B4)', () => {
  test('Change category: how many, from what, and those already there', () => {
    expect(categoryIntro(SIX)).toBe('6 transactions, all named Starbucks. Now: Restaurants (5), Coffee shops (1).');
    expect(categoryPreview(SIX, null)).toEqual({ note: 'Choose where they go.', moving: 0 });
    expect(categoryPreview(SIX, { id: 'c_coffee', name: 'Coffee shops' })).toEqual({
      note: 'Changes 5 from Restaurants (1 already is Coffee shops). Undo puts each back as it was.',
      moving: 5,
    });
    expect(categoryPreview(SIX, { id: 'c_gas', name: 'Gas' }).note).toBe('Changes 6 from Restaurants and Coffee shops. Undo puts each back as it was.');
    expect(categoryPreview(SIX, { id: 'c_rest', name: 'Restaurants' }).note).toBe('Changes 1 from Coffee shops (5 already are Restaurants). Undo puts each back as it was.');
    expect(categoryPreview([SIX[2]], { id: 'c_coffee', name: 'Coffee shops' })).toEqual({ note: 'It already is Coffee shops.', moving: 0 });
  });

  test('a split transaction is skipped, by name or count', () => {
    expect(splitsSkipped([])).toBeNull();
    expect(splitsSkipped([row('Costco', '11-02')])).toBe('Skips Costco: its parts hold its categories.');
    expect(splitsSkipped([row('Costco', '11-02'), row('Target', '11-01')])).toBe('Skips 2 split transactions: their parts hold their categories.');
  });

  test('Add a tag: to all, or to those without it', () => {
    expect(addPreview(SIX, [], [], null)).toEqual({ note: 'Pick a tag, or type a new one.', getting: 0 });
    expect(addPreview(SIX, ['g_travel'], ['Travel'], null)).toEqual({ note: 'Adds Travel to all 6. Undo takes it off again.', getting: 6 });
    expect(addPreview(SIX, ['g_work'], ['Work'], null)).toEqual({ note: 'Adds Work to 4 (2 already have it). Undo takes it off again.', getting: 4 });
    expect(addPreview(SIX, ['g_work'], ['Work'], 'Trip')).toEqual({ note: 'Adds Work and Trip to all 6. Undo takes them off again.', getting: 6 });
    expect(addPreview([SIX[1]], ['g_work'], ['Work'], null)).toEqual({ note: 'It already has it.', getting: 0 });
  });

  test('Remove a tag: from those that have it', () => {
    expect(removePreview(SIX, [], [])).toEqual({ note: 'Pick the tags to take off.', having: 0 });
    expect(removePreview(SIX, ['g_work'], ['Work'])).toEqual({ note: 'Takes Work off the 2 that have it. Undo puts it back.', having: 2 });
    expect(removePreview([SIX[1]], ['g_work'], ['Work'])).toEqual({ note: 'Takes Work off it. Undo puts it back.', having: 1 });
  });
});

describe('what it did, and its Undo (C1 to C3)', () => {
  test('done lines, in the boards’ words', () => {
    expect(doneWords('category', 5, 1, 'Coffee shops')).toBe('Changed 5 to Coffee shops. 1 already was.');
    expect(doneWords('category', 5, 0, 'Coffee shops')).toBe('Changed 5 to Coffee shops.');
    expect(doneWords('category', 0, 2, 'Coffee shops')).toBe('All 2 already were Coffee shops.');
    expect(doneWords('category', 0, 0, 'Coffee shops')).toBeNull();
    expect(doneWords('add_tags', 6, 0, 'Travel')).toBe('Added Travel to 6.');
    expect(doneWords('add_tags', 4, 2, 'Work')).toBe('Added Work to 4. 2 already had it.');
    expect(doneWords('add_tags', 4, 2, 'Work and Travel', 2)).toBe('Added Work and Travel to 4. 2 already had them.');
    expect(doneWords('remove_tags', 2, 0, 'Work')).toBe('Took Work off 2.');
    expect(doneWords('remove_tags', 2, 1, 'Work and Travel', 2)).toBe('Took Work and Travel off 2. Work and Travel were already off 1.');
    expect(doneWords('remove_tags', 0, 1, 'Work')).toBe('Work was already off it.');
    expect(doneWords('exclude', 6, 0, '')).toBe('Excluded 6: they stay in this list, out of totals, budgets, insights, bills and the Plan.');
    expect(doneWords('exclude', 1, 0, '')).toBe('Excluded 1: it stays in this list, out of totals, budgets, insights, bills and the Plan.');
    expect(doneWords('include', 2, 0, '')).toBe('Included 2 again: they count in totals, budgets, insights, bills and the Plan.');
    expect(doneWords('approve', 1, 0, '')).toBe('Approved 1 transaction.');
    expect(doneWords('approve', 3, 0, '')).toBe('Approved 3 transactions.');
  });

  test('undone lines', () => {
    expect(undoneWords('category', 5, 'Coffee shops', 'Restaurants')).toBe('Undone: the 5 are back in Restaurants, as before.');
    expect(undoneWords('category', 5, 'Coffee shops', null)).toBe('Undone: the 5 are back as they were.');
    expect(undoneWords('category', 1, 'Coffee shops', 'Restaurants')).toBe('Undone: it’s back in Restaurants, as before.');
    expect(undoneWords('add_tags', 6, 'Travel')).toBe('Undone: Travel is off the 6 again.');
    expect(undoneWords('add_tags', 6, 'Travel and Work')).toBe('Undone: Travel and Work are off the 6 again.');
    expect(undoneWords('remove_tags', 2, 'Work')).toBe('Undone: Work is back on the 2.');
    expect(undoneWords('exclude', 6, '')).toBe('Undone: the 6 count in totals, budgets, insights, bills and the Plan, as before.');
    expect(undoneWords('include', 2, '')).toBe('Undone: the 2 are out of budgets and reports again, as before.');
    expect(undoneWords('approve', 1, '')).toBe('Undone: it’s back in To review.');
  });

  test('once a rule is saved, why Undo has gone, for one or many', () => {
    expect(ruleSavedWords(1)).toBe(
      'The 1 you changed keeps the category you gave it, so a later change to the rule won’t move it. Undo has gone: with the rule in place it could no longer put it back as it was.'
    );
    expect(ruleSavedWords(5)).toBe(
      'The 5 you changed keep the category you gave them, so a later change to the rule won’t move them. Undo has gone: with the rule in place it could no longer put them back as they were.'
    );
  });

  test('rows that left the list, and the selection', () => {
    expect(leftWords(5, 5)).toBe('They’ve left the list, which no longer matches them, and the selection with them. Undo brings them back to both.');
    expect(leftWords(2, 5)).toBe('2 of them left the list, which no longer matches them, and the selection with them. Undo brings them back to both.');
  });
});

describe('when it goes wrong (D1, D2)', () => {
  test('a row changed since, named with what it has now', () => {
    expect(refusalWords('category', 'changed', 1, 'groceries', 'x')).toBe(
      'It was moved to Groceries on another device since this list loaded, so Nya left it there. Change category again to set it too.'
    );
    expect(refusalWords('category', 'changed', 2, null, 'x')).toBe(
      'Their categories were changed on another device since this list loaded, so Nya left them there. Change category again to set them too.'
    );
    expect(refusalWords('add_tags', 'too_many', 1, undefined, 'x')).toBe('It would have more than 20 tags, the most a transaction can hold.');
    // Remove's cap (tags kept off) is the route's to say.
    expect(refusalWords('remove_tags', 'too_many', 1, undefined, 'At most 100 tags can be kept off a transaction.')).toBe('At most 100 tags can be kept off a transaction.');
    expect(refusalWords('exclude', 'gone', 2, undefined, 'x')).toBe('They were deleted or moved since this list loaded.');
    // A reason the page has no words of its own for: the route's sentence.
    expect(refusalWords('add_tags', 'full', 1, undefined, 'At most 20,000 transactions can be excluded, tagged or noted by hand. Clear some first.')).toBe(
      'At most 20,000 transactions can be excluded, tagged or noted by hand. Clear some first.'
    );
    expect(undoRefusalWords('changed', 1, 'x')).toBe('It was changed again since, on another device or in another tab, so Nya left it as it is.');
  });

  test('rows named five at most', () => {
    expect(rowsNamed(['a', 'b'])).toBe('a; b');
    expect(rowsNamed(['a', 'b', 'c', 'd', 'e', 'f', 'g'])).toBe('a; b; c; d; e; and 2 more');
    expect(andList(['a', 'b', 'c'])).toBe('a, b and c');
  });

  test('refused whole: in the server’s words; not reached, or answered unreadably, which may have saved', () => {
    expect(failedWords('add Travel', { error: null })).toBe('Couldn’t add Travel: Nya could not be reached. Check your connection and try again.');
    expect(failedWords('add Travel', { error: null, unread: true })).toBe('Couldn’t add Travel: Nya’s answer couldn’t be read, so some may have saved. Try again for the rest.');
    expect(failedWords('add Travel', { error: 'That tag no longer exists. Reload to see your tags as they are.' })).toBe(
      'Couldn’t add Travel. That tag no longer exists. Reload to see your tags as they are. No transaction was changed.'
    );
    // A sentence of the route's without its full stop gets one.
    expect(failedWords('change the category', { error: 'Failed to change those transactions' })).toBe(
      'Couldn’t change the category. Failed to change those transactions. No transaction was changed.'
    );
    expect(sentence('Invalid tags')).toBe('Invalid tags.');
    expect(sentence('Done!')).toBe('Done!');
  });

  test('an Undo that didn’t go through', () => {
    expect(undoFailedWords({ error: 'That Undo can’t be read' })).toBe('Couldn’t undo. That Undo can’t be read.');
    expect(undoFailedWords({ error: null })).toBe('Couldn’t undo: Nya could not be reached. Check your connection and press Undo again.');
    expect(undoFailedWords({ error: null, unread: true })).toBe('Couldn’t undo: Nya’s answer couldn’t be read, so some may be back. Press Undo again for the rest.');
  });
});
