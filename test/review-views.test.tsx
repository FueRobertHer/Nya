import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { act, isValidElement, useCallback, useState, type ReactElement, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import type { Txn } from '@/components/MonthBreakdown';
import CardMode, { CardCategoryPicker, cardsToDeal } from '@/components/CardMode';
import CategoryPicker from '@/components/CategoryPicker';
import ReviewBar, { ActivityKeysHelp, barAction, listedToReview } from '@/components/ReviewBar';
import ReviewNote from '@/components/ReviewNote';
import ReviewSettingsCard, { nearFull, startChoices } from '@/components/ReviewSettingsCard';
import { FLING, SPEED_WINDOW, STOPPED, swipeEnd, swipeMove, swipeOffset, swipeRelease, swipeSpeed, swipeStart, SLOP, type Point } from '@/components/swipe';
import { activityKey, cardKey, isTyping, pickerKey } from '@/components/review-keys';
import {
  ACTIVITY_KEYS_KEY,
  activityKeysNow,
  forgetActivityKeysForTests,
  readActivityKeys,
  setActivityKeys,
  subscribeActivityKeys,
  writeActivityKeys,
} from '@/components/activity-keys';
import { cardCounts, cardPosition, currentCard, dealSkipped, openCards, pickerOn, undoStep, withoutStep, withStep } from '@/components/card-mode-state';
import { withApproved, withUndone, reviewViewOf, type ReviewControls, type ReviewView } from '@/components/review-state';
import { approvedAsImported, changedSinceWords, changedWords, defaultListWords, defaultWords, doneWords, endWords, suggestionWords, toReviewWords } from '@/components/review-text';
import { merchantOf, recategorizedRow } from '@/components/transaction-edits';
import { searchEntries } from '@/components/txn-search';
import { localDate } from '@/lib/local-date';
import { categoriesFor } from './category-fixture';
import { installDom, trackRoots, click, type FakeElement } from './mini-dom';

// The review queue's views: Card Mode's swipe by pointer, worked out by hand
// (components/swipe.ts), its keys and the Activity tab's (never with a
// modifier, never while typing), its cards dealt, done, undone and ended
// ("All caught up", with a count), the buttons every swipe has, the bar's
// count and filter, a transaction's detail saying what its review is, the
// list approved and undone at once, and the words.

const text = (html: string) =>
  html
    .replace(/<[^>]+>/g, ' ')
    .replace(/&#x27;|&#39;/g, "'")
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/\s+/g, ' ')
    .trim();

/** Every element in a tree a component without hooks returns, to read how
 *  its parts are wired (no DOM here to click them). */
function elementsIn(node: ReactNode): ReactElement[] {
  if (Array.isArray(node)) return node.flatMap(elementsIn);
  if (!isValidElement(node)) return [];
  return [node, ...elementsIn((node.props as { children?: ReactNode }).children)];
}

const { taxonomy } = categoriesFor({}, { words: ['groceries', 'household'] });
const cat = (name: string) => taxonomy.categories.find((c) => c.name === name)!.id;
const today = localDate();

const txn = (id: string, over: Partial<Txn> = {}): Txn => ({
  transaction_id: id,
  date: today,
  name: 'Costco',
  amount: 54.2,
  pending: false,
  account_name: 'Card',
  institution_name: 'Chase',
  category: 'general merchandise',
  category_id: cat('general merchandise'),
  category_name: 'general merchandise',
  category_kind: 'expense',
  iso_currency_code: 'USD',
  vendor_key: 'nm:chase::costco',
  logo_url: null,
  category_icon_url: null,
  subcategory: null,
  category_confidence: null,
  transaction_code: null,
  payment_channel: null,
  datetime: null,
  website: null,
  check_number: null,
  account_owner: null,
  city: null,
  region: null,
  counterparty: null,
  payment_processor: null,
  payment_reference: null,
  ...over,
});

/** The controls as the views see them, doing nothing. */
const controls = (on = true): ReviewControls =>
  ({
    view: { on, since: today, unread: false, unknown: 0 },
    accept: () => {},
    turn: async () => true,
    approve: async () => null,
    undo: async () => true,
    unapprove: async () => true,
    recategorizeAndApprove: async () => null,
    undoRecategorize: async () => true,
    error: null,
    setError: () => {},
    saving: false,
  }) as unknown as ReviewControls;

/** A drag, as pointer events give it, every 16 ms, released as a browser's
 *  pointerup is: where the last move was, a moment later. */
function drag(points: [number, number][], width = 360): 'right' | 'left' | null {
  let s = swipeStart({ x: points[0][0], y: points[0][1], t: 0 });
  points.slice(1).forEach(([x, y], i) => {
    s = swipeMove(s, { x, y, t: (i + 1) * 16 });
  });
  return swipeRelease(s, { ...s.last, t: s.last.t + 8 }, width);
}

describe('the swipe, by pointer', () => {
  test('far enough right approves, far enough left recategorizes, short springs back', () => {
    expect(drag([[100, 300], [130, 302], [170, 303], [230, 305]])).toBe('right');
    expect(drag([[300, 300], [260, 301], [200, 302], [150, 304]])).toBe('left');
    // 60 px of a 360 px card, slowly: back.
    let s = swipeStart({ x: 100, y: 300, t: 0 });
    for (let i = 1; i <= 12; i++) s = swipeMove(s, { x: 100 + i * 5, y: 300, t: i * 100 });
    expect(swipeEnd(s, 360)).toBeNull();
  });

  test('a quick flick decides on its own; one that turns back doesn’t', () => {
    expect(drag([[100, 300], [112, 300], [140, 301]])).toBe('right');
    expect(drag([[100, 300], [140, 300], [120, 300]])).toBeNull();
  });

  test('a flick released where its last move was, as a browser’s pointerup is, still decides by the speed of its last moves', () => {
    // By touch: 60 px in 96 ms on a 358 px card (short of the 107 px a drag needs).
    let s = swipeStart({ x: 100, y: 300, t: 0 });
    for (let i = 1; i <= 6; i++) s = swipeMove(s, { x: 100 + i * 10, y: 300, t: i * 16 });
    expect(swipeRelease(s, { x: 160, y: 300, t: 104 }, 358)).toBe('right');
    // Released later still (events slow to come, as in a driven browser): the same flick.
    expect(swipeRelease(s, { x: 160, y: 300, t: 96 + 49 }, 358)).toBe('right');
    // The speed is the moves' over the last SPEED_WINDOW ms, never the last
    // step alone, which the repeated release point would make one of nothing.
    expect(swipeSpeed(s)).toBeCloseTo(60 / 96, 6);
    expect(swipeSpeed(s)).toBeGreaterThan(FLING);
    // By mouse: 50 px left in 80 ms, released at the same point and time.
    let m = swipeStart({ x: 300, y: 300, t: 0 });
    for (let i = 1; i <= 5; i++) m = swipeMove(m, { x: 300 - i * 10, y: 300, t: i * 16 });
    expect(swipeRelease(m, { x: 250, y: 300, t: 80 }, 358)).toBe('left');
    // Held still before letting go: no flick, so it springs back.
    expect(swipeRelease(s, { x: 160, y: 300, t: 96 + STOPPED + 1 }, 358)).toBeNull();
    // A release where the pointer moved on is one more point of the drag.
    expect(swipeRelease(s, { x: 200, y: 300, t: 112 }, 358)).toBe('right');
    expect([SPEED_WINDOW, STOPPED]).toEqual([100, 100]);
  });

  test('up or down first is the page’s scroll, never a swipe, however far it then goes sideways', () => {
    let s = swipeStart({ x: 100, y: 100, t: 0 });
    s = swipeMove(s, { x: 104, y: 130, t: 16 });
    expect(s.axis).toBe('y');
    s = swipeMove(s, { x: 300, y: 140, t: 32 });
    expect(swipeOffset(s)).toBe(0);
    expect(swipeEnd(s, 360)).toBeNull();
  });

  test('within the slop nothing moves, so a tap is a tap', () => {
    const p: Point = { x: 100, y: 100, t: 0 };
    const s = swipeMove(swipeStart(p), { x: 100 + SLOP, y: 100 + SLOP / 2, t: 16 });
    expect([s.axis, swipeOffset(s), swipeEnd(s, 360)]).toEqual([null, 0, null]);
    const sideways = swipeMove(s, { x: 140, y: 102, t: 32 });
    expect([sideways.axis, swipeOffset(sideways)]).toEqual(['x', 40]);
  });

  test('a narrow card still needs a real distance', () => {
    let s = swipeStart({ x: 0, y: 0, t: 0 });
    for (let i = 1; i <= 10; i++) s = swipeMove(s, { x: i * 5, y: 0, t: i * 100 });
    expect(swipeEnd(s, 120)).toBeNull();
  });
});

describe('the keys', () => {
  const key = (k: string, over: Record<string, unknown> = {}) => ({ key: k, ...over });
  test('in Card Mode: arrows and letters, Enter only on the card, Escape always; never with a modifier or while choosing', () => {
    expect(cardKey(key('ArrowRight'), false)).toBe('approve');
    expect(cardKey(key('a'), false)).toBe('approve');
    expect(cardKey(key('ArrowLeft'), false)).toBe('recategorize');
    expect(cardKey(key('c'), false)).toBe('recategorize');
    expect(cardKey(key('ArrowDown'), false)).toBe('skip');
    expect(cardKey(key('s'), false)).toBe('skip');
    expect(cardKey(key('u'), false)).toBe('undo');
    expect(cardKey(key('?', { shiftKey: true }), false)).toBe('help');
    expect(cardKey(key('Enter'), true)).toBe('approve');
    // Enter on a button presses the button, as always.
    expect(cardKey(key('Enter'), false)).toBeNull();
    expect(cardKey(key('Escape'), false)).toBe('close');
    expect(cardKey(key('Escape', { target: { tagName: 'SELECT' } }), false)).toBe('close');
    for (const mod of ['ctrlKey', 'metaKey', 'altKey']) expect(cardKey(key('a', { [mod]: true }), false)).toBeNull();
    expect(cardKey(key('A', { shiftKey: true }), false)).toBeNull();
    expect(cardKey(key('ArrowRight', { target: { tagName: 'select' } }), false)).toBeNull();
    expect(cardKey(key('a', { target: { tagName: 'INPUT' } }), false)).toBeNull();
    expect(cardKey(key('a', { repeat: true }), false)).toBeNull();
  });

  test('on the Activity tab: R, N, Shift+A, U and ?, never with Ctrl, Alt or Command, never in a field', () => {
    expect(activityKey(key('r'))).toBe('review');
    expect(activityKey(key('n'))).toBe('filter');
    expect(activityKey(key('A', { shiftKey: true }))).toBe('approve-listed');
    expect(activityKey(key('a'))).toBeNull();
    expect(activityKey(key('u'))).toBe('undo');
    expect(activityKey(key('?', { shiftKey: true }))).toBe('help');
    expect(activityKey(key('r', { metaKey: true }))).toBeNull();
    expect(activityKey(key('r', { ctrlKey: true }))).toBeNull();
    expect(activityKey(key('n', { target: { tagName: 'TEXTAREA' } }))).toBeNull();
    expect(activityKey(key('n', { target: { isContentEditable: true } }))).toBeNull();
    expect(isTyping({ tagName: 'BUTTON' })).toBe(false);
  });

  test('in Card Mode’s category list: Enter uses the one shown; its arrows only move through it', () => {
    const list = { target: { tagName: 'SELECT' } };
    expect(pickerKey(key('Enter', list))).toBe('choose');
    expect(pickerKey(key('ArrowDown', list))).toBeNull();
    expect(pickerKey(key('Enter', { target: { tagName: 'BUTTON' } }))).toBeNull();
    expect(pickerKey(key('Enter', { ...list, ctrlKey: true }))).toBeNull();
    expect(pickerKey(key('Enter', { ...list, repeat: true }))).toBeNull();
    // Card Mode's own keys leave the list's to it.
    expect(cardKey(key('ArrowDown', list), false)).toBeNull();
  });

  test('on the Activity tab the keys can be turned off, and Shift+A only ever asks first', () => {
    const bar = { keysOn: true, total: 3, waiting: 2, filtering: false };
    expect(barAction('approve-listed', bar)).toBe('confirm');
    expect(barAction('approve-listed', { ...bar, waiting: 0 })).toBeNull();
    expect(barAction('review', bar)).toBe('review');
    expect(barAction('review', { ...bar, total: 0 })).toBeNull();
    expect(barAction('filter', bar)).toBe('filter-on');
    expect(barAction('filter', { ...bar, filtering: true })).toBe('filter-off');
    expect(barAction('undo', bar)).toBe('undo');
    for (const k of ['approve-listed', 'review', 'filter', 'undo', 'help'] as const) expect(barAction(k, { ...bar, keysOn: false })).toBeNull();
    // Kept on this device, read leniently: on unless it says off.
    const kept = new Map<string, string>();
    const storage = { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => void kept.set(k, v), removeItem: (k: string) => void kept.delete(k) };
    expect(readActivityKeys(storage)).toBe(true);
    writeActivityKeys(false, storage);
    expect([kept.get(ACTIVITY_KEYS_KEY), readActivityKeys(storage)]).toEqual(['off', false]);
    writeActivityKeys(true, storage);
    expect([kept.has(ACTIVITY_KEYS_KEY), readActivityKeys(storage)]).toEqual([false, true]);
    const broken = { getItem: () => { throw new Error('blocked'); }, setItem: () => { throw new Error('blocked'); }, removeItem: () => {} };
    expect(readActivityKeys(broken)).toBe(true);
    expect(() => writeActivityKeys(false, broken)).not.toThrow();
    expect(readActivityKeys(null)).toBe(true);
    // The switch, in their help.
    const on = renderToStaticMarkup(<ActivityKeysHelp on onChange={() => {}} />);
    expect(text(on)).toContain('Use these keys on this device');
    expect(on).toMatch(/<input type="checkbox" checked=""/);
    expect(renderToStaticMarkup(<ActivityKeysHelp on={false} onChange={() => {}} />)).not.toContain('checked');
    expect(text(on)).toContain('Approve what is listed (it asks first)');
  });
});

describe('Card Mode’s cards', () => {
  test('the category list is open only on the card it was opened on: a card dealt back under it never takes what was picked for another', () => {
    // Opened on Blue Bottle and moved to Home improvement; then Costco's
    // approval fails and Costco is dealt again under it.
    const picker = { id: 't_blue', draft: 'c-home' };
    expect(pickerOn(picker, 't_blue')).toBe(picker);
    expect(pickerOn(picker, 't_costco')).toBeNull();
    expect(pickerOn(picker, null)).toBeNull();
    expect(pickerOn(null, 't_blue')).toBeNull();
    // And the view closes it whenever the card's id changes (the effect on it),
    // so Blue Bottle coming back shows its own category, not the old pick.
    const source = readFileSync(join(import.meta.dir, '..', 'components', 'CardMode.tsx'), 'utf8');
    expect(source).toMatch(/useEffect\(\(\) => \{\s*acting\.current = null;[\s\S]*?setPicker\(null\);\s*\}, \[id\]\);/);
    expect(source).toMatch(/const open = pickerOn\(picker, id\);/);
  });

  test('dealt, each done in turn, the last undone, the skipped dealt again, and the end', () => {
    const waiting = new Set(['a', 'b', 'c']);
    const waits = (id: string) => waiting.has(id);
    let c = openCards<string>(['a', 'b', 'c', 'a']);
    expect(c.queue).toEqual(['a', 'b', 'c']);
    expect([currentCard(c, waits), cardPosition(c, 'a')]).toEqual(['a', { at: 1, of: 3 }]);
    c = withStep(c, { id: 'a', kind: 'approved', undo: 'ticket-a' });
    c = withStep(c, { id: 'b', kind: 'skipped' });
    expect([currentCard(c, waits), cardPosition(c, 'c')]).toEqual(['c', { at: 3, of: 3 }]);
    // Undo: the last step comes back with what undoes it.
    const undone = undoStep(c);
    expect(undone.step).toEqual({ id: 'b', kind: 'skipped' });
    expect(currentCard(undone.cards, waits)).toBe('b');
    c = withStep(c, { id: 'c', kind: 'recategorized', undo: 'ticket-c' });
    expect(currentCard(c, waits)).toBeNull();
    expect(cardCounts(c)).toEqual({ approved: 1, recategorized: 1, skipped: 1 });
    expect(endWords(cardCounts(c))).toEqual({ title: 'Done for now', detail: 'You approved 2 transactions, 1 of them with a new category. 1 you skipped still needs review.' });
    // The skipped dealt again, the rest of the session kept: the end card
    // counts all of it, and Undo still reaches back into the first round.
    const again = dealSkipped(c);
    expect(currentCard(again, waits)).toBe('b');
    expect(cardCounts(again)).toEqual({ approved: 1, recategorized: 1, skipped: 0 });
    expect(undoStep(again).step).toEqual({ id: 'c', kind: 'recategorized', undo: 'ticket-c' });
    expect(endWords(cardCounts(withStep(again, { id: 'b', kind: 'approved' })))).toEqual({ title: 'All caught up', detail: 'You approved 3 transactions, 1 of them with a new category.' });
    // A card approved elsewhere meanwhile is passed over.
    waiting.delete('b');
    expect(currentCard(openCards(['b', 'c']), waits)).toBe('c');
    // A step that didn't save is taken out, so the card comes back.
    expect(currentCard(withoutStep(c, 'c'), (id) => id === 'c')).toBe('c');
    expect(undoStep(openCards([])).step).toBeNull();
  });

  test('all caught up, with a count', () => {
    expect(endWords({ approved: 3, recategorized: 0, skipped: 0 })).toEqual({ title: 'All caught up', detail: 'You approved 3 transactions.' });
    expect(endWords({ approved: 0, recategorized: 1, skipped: 0 })).toEqual({ title: 'All caught up', detail: 'You approved 1 transaction, 1 of them with a new category.' });
    expect(endWords({ approved: 0, recategorized: 0, skipped: 0 })).toEqual({ title: 'All caught up', detail: 'Nothing is waiting for review.' });
    expect(doneWords('approved', 'Costco', 2)).toBe('Approved Costco. 2 left.');
    expect(doneWords('skipped', 'Costco', 0)).toBe('Skipped Costco. Nothing left to review.');
  });

  test('the cards dealt are transactions: a split one once, whole; each of a group’s on its own; newest first', () => {
    const parts = [
      txn('split:p1', { split_of: 't_split', split_index: 0, split_count: 2, split_parent: { amount: 100 }, amount: 60, needs_review: true }),
      txn('split:p2', { split_of: 't_split', split_index: 1, split_count: 2, split_parent: { amount: 100 }, amount: 40, needs_review: true }),
    ];
    const group = txn('group:g1', { group_id: 'g1', group_members: [txn('t_a', { group_id: 'g1', needs_review: true }), txn('t_b', { group_id: 'g1' })] });
    const rows = [txn('t_new', { needs_review: true }), ...parts, group, txn('t_done', { reviewed_at: '2026-10-01T00:00:00.000Z' })];
    expect(cardsToDeal(rows)).toEqual(['t_new', 't_split', 't_a']);
    expect(listedToReview(rows).map((t) => t.transaction_id)).toEqual(['t_new', 't_split', 't_a']);
  });

  test('a card shows the merchant, the amount, the day, the account, the category, the note and the tags, with a button for every swipe', () => {
    const rows = [txn('t1', { needs_review: true, note: 'bulk paper towels', tags: ['tag-1'], filed_by_default: { id: 'v1', agree: 2 }, review_changed: { amount: 50, currency: 'USD' } })];
    const html = renderToStaticMarkup(
      <CardMode open txns={rows} taxonomy={taxonomy} tags={[{ id: 'tag-1', name: 'House', color: 'blue', created_at: '' } as any]} currency="USD" review={controls()} onClose={() => {}} onSplit={() => {}} onGroup={() => {}} />
    );
    const t = text(html);
    expect(t).toContain('Costco');
    expect(t).toContain('−$54.20');
    expect(t).toContain('Chase · Card');
    expect(t).toContain('General merchandise');
    expect(t).toContain('bulk paper towels');
    expect(t).toContain('House');
    expect(t).toContain('Filed by your default for Costco (two of your last three)');
    expect(t).toContain('The bank changed the amount since you approved it at $50.00 out.');
    expect(t).toContain('1 of 1');
    // A button for every swipe, and the rest.
    for (const label of ['Recategorize', 'Skip', 'Approve', 'Split', 'Group', 'Undo', 'Close']) expect(html).toContain(label);
    // Undo has nothing to undo yet.
    expect(html).toMatch(/<button[^>]*disabled=""[^>]*>Undo<\/button>/);
    // A dialog a screen reader announces, the card a group it can focus.
    expect(html).toContain('role="dialog"');
    expect(html).toContain('aria-modal="true"');
    expect(html).toContain('aria-roledescription="card"');
    expect(html).toContain('aria-live="polite"');
    expect(html).toContain('tabindex="0"');
    // What Enter approves, said before it is: the merchant, the amount and the category.
    expect(html).toContain('aria-label="Costco, −$54.20, General merchandise. Transaction 1 of 1. Enter approves it."');
  });

  test('its category list chooses only on Use: moving through it changes what it shows, never what is saved', () => {
    const drafts: string[] = [];
    let used = 0;
    const el = CardCategoryPicker({ taxonomy, merchant: 'Costco', value: cat('groceries'), useLabel: 'Groceries', onDraft: (c) => drafts.push(c), onUse: () => used++, onCancel: () => {} });
    const all = elementsIn(el);
    const list = all.find((e) => e.type === CategoryPicker)!;
    (list.props as { onChange: (id: string) => void }).onChange(cat('household'));
    expect([drafts, used]).toEqual([[cat('household')], 0]);
    const use = all.find((e) => e.type === 'button' && text(renderToStaticMarkup(e)) === 'Use Groceries')!;
    (use.props as { onClick: () => void }).onClick();
    expect(used).toBe(1);
    expect(text(renderToStaticMarkup(el))).toContain('Use Groceries');
  });

  test('a group’s transaction is grouped, never split, from its card; a split one shows no offer that files nothing', () => {
    const group = txn('group:g1', { group_id: 'g1', name: 'Dinner', group_members: [txn('t_a', { group_id: 'g1', needs_review: true })] });
    const grouped = renderToStaticMarkup(<CardMode open txns={[group]} taxonomy={taxonomy} tags={[]} currency="USD" review={controls()} onClose={() => {}} onSplit={() => {}} onGroup={() => {}} />);
    expect(grouped).toMatch(/<button[^>]*disabled=""[^>]*>Split<\/button>/);
    expect(grouped).toContain('Edit group');
    const offers = { filed_by_default: { id: 'v1', agree: 2 }, review_suggestion: { category_id: cat('household'), by: 'rule' as const, rule_id: 'r1' }, needs_review: true as const };
    const parts = [
      txn('split:p1', { split_of: 't_split', split_index: 0, split_count: 2, split_parent: { amount: 100 }, amount: 60, category_id: cat('groceries'), category_name: 'groceries', ...offers }),
      txn('split:p2', { split_of: 't_split', split_index: 1, split_count: 2, split_parent: { amount: 100 }, amount: 40, category_id: cat('household'), category_name: 'household', ...offers }),
    ];
    const split = text(renderToStaticMarkup(<CardMode open txns={parts} taxonomy={taxonomy} tags={[]} currency="USD" review={controls()} onClose={() => {}} onSplit={() => {}} onGroup={() => {}} />));
    expect(split).not.toContain('Filed by your default');
    expect(split).not.toContain('Your rule would file it');
    // Unsplit, both are said.
    const whole = text(renderToStaticMarkup(<CardMode open txns={[txn('t1', offers)]} taxonomy={taxonomy} tags={[]} currency="USD" review={controls()} onClose={() => {}} onSplit={() => {}} onGroup={() => {}} />));
    expect(whole).toContain('Filed by your default for Costco (two of your last three)');
    expect(whole).toContain('Your rule would file it under Household.');
  });

  test('a pending one can’t be split or grouped yet; a split one is recategorized by its parts', () => {
    const pending = renderToStaticMarkup(<CardMode open txns={[txn('t1', { needs_review: true, pending: true })]} taxonomy={taxonomy} tags={[]} currency="USD" review={controls()} onClose={() => {}} onSplit={() => {}} onGroup={() => {}} />);
    expect(pending).toMatch(/<button[^>]*disabled=""[^>]*>Split<\/button>/);
    expect(text(pending)).toContain('Once it posts, it can be split or grouped with others.');
    const parts = [
      txn('split:p1', { split_of: 't_split', split_index: 0, split_count: 2, split_parent: { amount: 100, category_id: cat('general merchandise'), category_name: 'general merchandise' }, amount: 60, category_id: cat('groceries'), category_name: 'groceries', needs_review: true }),
      txn('split:p2', { split_of: 't_split', split_index: 1, split_count: 2, split_parent: { amount: 100, category_id: cat('general merchandise'), category_name: 'general merchandise' }, amount: 40, category_id: cat('household'), category_name: 'household', needs_review: true }),
    ];
    const split = renderToStaticMarkup(<CardMode open txns={parts} taxonomy={taxonomy} tags={[]} currency="USD" review={controls()} onClose={() => {}} onSplit={() => {}} onGroup={() => {}} />);
    expect(text(split)).toContain('−$100.00');
    expect(text(split)).toContain('Groceries −$60.00');
    expect(split).toMatch(/<button[^>]*disabled=""[^>]*>Recategorize<\/button>/);
    expect(split).toContain('Edit split');
  });

  test('with nothing to review, the end card at once', () => {
    const html = renderToStaticMarkup(<CardMode open txns={[txn('t1')]} taxonomy={taxonomy} tags={[]} currency="USD" review={controls()} onClose={() => {}} onSplit={() => {}} onGroup={() => {}} />);
    expect(text(html)).toContain('All caught up Nothing is waiting for review.');
    expect(renderToStaticMarkup(<CardMode open={false} txns={[txn('t1')]} taxonomy={taxonomy} tags={[]} currency="USD" review={controls()} onClose={() => {}} onSplit={() => {}} onGroup={() => {}} />)).toBe('');
  });
});

describe('the Activity tab', () => {
  test('the bar counts transactions, offers Card Mode and approving what is listed; nothing while the queue is off', () => {
    const rows = [txn('t1', { needs_review: true }), txn('t2', { needs_review: true }), txn('t3')];
    const html = renderToStaticMarkup(<ReviewBar review={controls()} all={rows} listed={rows.slice(0, 1)} filtering={false} onFilter={() => {}} onReview={() => {}} />);
    expect(text(html)).toContain('2 to review');
    expect(text(html)).toContain('Review one at a time');
    // Its filter is the list's To review chip (test/activity-filters-view.test.tsx).
    expect(html).not.toContain('aria-pressed');
    expect(text(html)).toContain('Approve the 1 listed');
    expect(renderToStaticMarkup(<ReviewBar review={controls(false)} all={rows} listed={rows} filtering={false} onFilter={() => {}} onReview={() => {}} />)).toBe('');
    expect(toReviewWords(0)).toBe('Nothing to review');
    // Where focus comes back when Card Mode closes with nothing left (its way in disabled).
    // A heading, where Home's jump lands too.
    expect(html).toMatch(/<h3 class="review-count"[^>]*tabindex="-1"[^>]*data-review-return=""[^>]*id="review-count"/);
  });

  test('approvals near the most kept: the Review queue card offers to make room, before approving is refused', () => {
    expect(nearFull(null)).toBe(false);
    expect(nearFull({ kept: 39_999, max: 50_000, room: 10_000 })).toBe(false);
    expect(nearFull({ kept: 40_000, max: 50_000, room: 10_000 })).toBe(true);
    expect(nearFull({ kept: 50_000, max: 50_000, room: 10_000 })).toBe(true);
  });

  test('the keys’ switch is on the Review queue card too, always within reach, and both places show one value', () => {
    // On the card while the queue is on, whatever the device: "?" and the
    // help's link aren't there once the keys are off, or on a touch screen.
    const card = renderToStaticMarkup(<ReviewSettingsCard review={controls()} toReview={2} />);
    expect(text(card)).toContain('Keyboard shortcuts on the Activity tab (R review, N filter, Shift+A approve, U undo), on this device');
    expect(card).toMatch(/<label class="check-row review-keys-switch"><input type="checkbox" checked=""/);
    // One value for the page: turned off in one place, every place that shows it hears.
    forgetActivityKeysForTests();
    const heard: boolean[] = [];
    const stop = subscribeActivityKeys(() => heard.push(activityKeysNow()));
    try {
      expect(activityKeysNow()).toBe(true);
      setActivityKeys(false);
      setActivityKeys(true);
      expect(heard).toEqual([false, true]);
    } finally {
      stop();
      forgetActivityKeysForTests();
    }
  });

  test('Card Mode’s live region is left at one pixel, so the page never scrolls sideways', () => {
    const css = readFileSync(join(import.meta.dir, '..', 'app', 'globals.css'), 'utf8');
    expect(css).toContain('.card-mode > :where(:not(.visually-hidden)) {');
    expect(css).not.toMatch(/\.card-mode > \* \{/);
  });

  test('the Needs review filter is one more filter of the list: a split transaction whole, a group by its transactions', () => {
    const rows = [
      txn('t1', { needs_review: true }),
      txn('t2'),
      txn('split:p1', { split_of: 't_s', needs_review: true }),
      txn('split:p2', { split_of: 't_s', needs_review: true }),
      txn('group:g', { group_members: [txn('t_m', { needs_review: true })] }),
    ];
    expect(searchEntries(rows, { query: '', tag: '', review: true }, []).map((t) => t.transaction_id)).toEqual(['t1', 'split:p1', 'split:p2', 'group:g']);
    expect(searchEntries(rows, { query: 'zzz', tag: '', review: true }, []).length).toBe(0);
    expect(searchEntries(rows, { query: '', tag: '' }, []).length).toBe(5);
  });

  test('a transaction’s detail says what its review is, and what can be done', () => {
    const say = (t: Txn) => text(renderToStaticMarkup(<ReviewNote t={t} taxonomy={taxonomy} review={controls()} onChanged={() => {}} />));
    expect(say(txn('t1', { needs_review: true }))).toBe('Waiting for you to approve it as it is. Approve');
    expect(say(txn('t1', { needs_review: true, review_changed: { amount: 50, currency: 'USD' } }))).toContain('The bank changed the amount since you approved it at $50.00 out.');
    const approved = say(txn('t1', { reviewed_at: '2026-10-11T09:00:00.000Z', approved_name: 'COSTCO WHSE', review_suggestion: { category_id: cat('household'), by: 'rule', rule_id: 'r1' } }));
    expect(approved).toContain('as “COSTCO WHSE”. Its category stays as you approved it until you change it. Review again');
    expect(approved).toContain('Your rule would file it under Household. It stays where you approved it until you choose. Use Household');
    expect(say(txn('t1', { filed_by_default: { id: 'v1', agree: 3 } }))).toBe('Filed by your default for Costco (three of your last three). Clear default');
    expect(say(txn('t1', { review_unknown: true }))).toContain('Whether you approved this couldn\'t be read');
    // Back in the queue since the bank changed its amount: still offered what would file it elsewhere.
    const waiting = say(txn('t1', { needs_review: true, review_changed: { amount: 50, currency: 'USD' }, review_suggestion: { category_id: cat('household'), by: 'rule', rule_id: 'r1' } }));
    expect(waiting).toContain('The bank changed the amount since you approved it at $50.00 out. Approve');
    expect(waiting).toContain('Your rule would file it under Household. It stays where you approved it until you choose. Use Household');
    // A split one: what would file the whole files nothing that counts, so it isn't offered.
    const parts = [txn('split:p1', { split_of: 't_s', split_index: 0, split_count: 1, split_parent: { amount: 54.2 } })];
    expect(say({ ...txn('t_s', { reviewed_at: '2026-10-11T09:00:00.000Z', filed_by_default: { id: 'v1', agree: 2 }, review_suggestion: { category_id: cat('household'), by: 'rule', rule_id: 'r1' } }), split_parts: parts } as Txn)).not.toMatch(/Use Household|Filed by/);
    // A default that moved since filed this day under the category it had then.
    expect(say(txn('t1', { filed_by_default: { id: 'v1', agree: 2, earlier: true } }))).toBe('Filed by your default for Costco, in the category it had on this day (it has moved since). Clear default');
    // A row from a file changed by an edit that couldn't carry its approval: never put on the bank.
    expect(changedSinceWords({ amount: 64.5, currency: 'USD' }, { source: 'import:ofx' }, true)).toBe('The amount changed since you approved it at $64.50 out.');
    expect(changedSinceWords({ amount: 64.5, currency: 'USD' }, { source: 'simplefin' }, true)).toBe('The bank changed the amount since you approved it at $64.50 out.');
    expect(say(txn('group:g', { group_members: [txn('t_a', { needs_review: true }), txn('t_b', { needs_review: true })] }))).toBe('2 of its transactions need review. Approve them');
    expect(say(txn('t1'))).toBe('');
  });

  test('a bank row standing for one imported from its file, approved at the file’s amount, says the bank changed it once', () => {
    // As the read layer leaves it once the bank changed its amount (#52's kept pair).
    const twin = txn('b_costco', { amount: 160.5, needs_review: true, review_changed: { amount: 150, currency: 'USD' }, imported_amount: 150 });
    expect(approvedAsImported(twin.review_changed!, twin)).toBe(true);
    // On the Activity tab the row's own note says it (lib/history-import/view.ts
    // importedChangedNote): the detail adds only the approval.
    const detail = text(renderToStaticMarkup(<ReviewNote t={twin} taxonomy={taxonomy} review={controls()} onChanged={() => {}} />));
    expect(detail).toBe('You approved it at the amount it was imported at, before the bank changed it. Approve');
    // Card Mode, without the row's note, says the two in one.
    const card = (t: Txn) => text(renderToStaticMarkup(<CardMode open txns={[t]} taxonomy={taxonomy} tags={[]} currency="USD" review={controls()} onClose={() => {}} onSplit={() => {}} onGroup={() => {}} />));
    const one = card(twin);
    expect(one).toContain('You approved it at $150.00 out, the amount it was imported at. The bank has changed its amount since, so it counts once, at the bank’s amount.');
    expect(one.match(/changed (?:its|the) amount/g)).toHaveLength(1);
    // Approved since at another amount the bank changed again: two things,
    // each with its own figure.
    const again = { ...twin, review_changed: { amount: 158.25, currency: 'USD' } };
    expect(approvedAsImported(again.review_changed, again)).toBe(false);
    expect(changedSinceWords(again.review_changed, again, true)).toBe('The bank changed the amount since you approved it at $158.25 out.');
    const two = card(again);
    expect(two).toContain('The bank changed the amount since you approved it at $158.25 out.');
    expect(two).toContain('This is the transaction you imported from a file at $150.00. The bank has changed its amount since, so it counts once, at the bank’s amount.');
    // Never approved: the card says what the row says; another currency is another amount.
    expect(card({ ...twin, review_changed: undefined })).toContain('This is the transaction you imported from a file at $150.00.');
    expect(approvedAsImported({ amount: 150, currency: 'CAD' }, twin)).toBe(false);
    expect(approvedAsImported({ amount: 150, currency: 'USD' }, { ...twin, imported_amount: undefined })).toBe(false);
    expect(changedSinceWords({ amount: 50, currency: 'USD' }, txn('t1'), false)).toBe(changedWords({ amount: 50, currency: 'USD' }));
  });

  test('approved at once, and undone at once, a split one’s parts and a group’s transactions with it', () => {
    const rows = [
      txn('t1', { needs_review: true, review_changed: { amount: 1, currency: 'USD' } }),
      txn('split:p1', { split_of: 't_s', needs_review: true }),
      txn('group:g', { group_members: [txn('t_m', { needs_review: true })] }),
    ];
    const at = '2026-10-17T10:00:00.000Z';
    const approved = withApproved(rows, new Set(['t1', 't_s', 't_m']), at);
    expect(approved.map((t) => [t.needs_review, t.reviewed_at, t.review_changed])).toEqual([
      [undefined, at, undefined],
      [undefined, at, undefined],
      [undefined, undefined, undefined],
    ]);
    expect(approved[2].group_members![0]).toMatchObject({ reviewed_at: at });
    const undone = withUndone(approved, { items: [{ transaction_id: 't1', approved_at: at, previous: null }, { transaction_id: 't_s', approved_at: at, previous: { version: 1, approved_at: '2026-10-01T00:00:00.000Z', amount: 1, currency: 'USD', category_id: null, name: 'x' } }] });
    expect([undone[0].needs_review, undone[0].reviewed_at]).toEqual([true, undefined]);
    expect(undone[1].reviewed_at).toBe('2026-10-01T00:00:00.000Z');
  });

  test('the queue’s state, as each load sends it', () => {
    expect(reviewViewOf({ on: true, since: '2026-10-01', unread: false, unknown: 2 })).toEqual({ on: true, since: '2026-10-01', unread: false, unknown: 2 });
    expect(reviewViewOf({ on: true, since: '2026-10-01', unread: false })).toEqual({ on: true, since: '2026-10-01', unread: false, unknown: 0 });
    expect(reviewViewOf({ on: 'yes' })).toBeNull();
    expect(reviewViewOf(undefined)).toBeNull();
  });
});

describe('a merchant’s default', () => {
  test('a recategorization says which merchant, when the row has one; an own category clears what a default or an offer said', () => {
    expect(merchantOf(txn('t1'))).toEqual({ vendor_key: 'nm:chase::costco', name: 'Costco', today });
    expect(merchantOf(txn('t1', { vendor_key: '' }))).toEqual({});
    expect(merchantOf(txn('t1', { vendor_key: `nm:${'x'.repeat(300)}` }))).toEqual({});
    expect(merchantOf(txn('t1', { name: 'x'.repeat(150) })).name).toHaveLength(100);
    expect(recategorizedRow(undefined, { category_id: cat('groceries') }, taxonomy)).toMatchObject({ category_name: 'groceries', filed_by_default: undefined, review_suggestion: undefined });
  });

  test('the words', () => {
    expect(defaultWords('Costco', 2)).toBe('Filed by your default for Costco (two of your last three)');
    expect(defaultWords('Costco', 1)).toBe('Filed by your default for Costco (set when two of your last three agreed)');
    expect(defaultListWords({ since: '2026-10-03', agree: 3 }, (d) => d)).toBe('Since 2026-10-03, three of your last three agree');
    expect(suggestionWords({ category_id: 'x', by: 'default' }, 'Groceries', 'Costco')).toBe('Your default for Costco would file it under Groceries. It stays where you approved it until you choose.');
    expect(suggestionWords({ category_id: 'x', by: 'bank' }, 'Shopping', 'Costco')).toBe('Your bank now files it under Shopping. It stays where you approved it until you choose.');
    expect(changedWords({ amount: -20, currency: 'USD' })).toBe('The bank changed the amount since you approved it at $20.00 in.');
  });
});

describe('the settings in Settings, Transactions', () => {
  test('off: where it starts from, never further back than a month; on: since when, and how many wait', () => {
    expect(startChoices('2026-10-17').map((c) => c.value)).toEqual(['2026-10-17', '2026-10-10', '2026-09-17']);
    const off = text(renderToStaticMarkup(<ReviewSettingsCard review={controls(false)} toReview={0} />));
    expect(off).toContain('Approve new transactions as they arrive');
    expect(off).toContain('New transactions from today');
    expect(off).toContain('Skip transfers and loan payments');
    expect(off).toContain('Wait until pending transactions post');
    expect(off).toContain('Turn on');
    const on = text(renderToStaticMarkup(<ReviewSettingsCard review={controls(true)} toReview={3} />));
    expect(on).toContain('3 waiting now');
    expect(on).toContain('Skip transfers and loan payments');
    expect(on).toContain('Wait until pending transactions post');
    expect(on).toContain('Turn off');
    expect(on).toContain('Turning it off keeps your approvals.');
  });

  /** The card, for the queue as `view` has it, saving or not. */
  const card = (view: ReviewView | null, over: Partial<ReviewControls> = {}) =>
    renderToStaticMarkup(<ReviewSettingsCard review={{ ...controls(), view, ...over } as ReviewControls} toReview={0} />);
  const header = (html: string) => html.match(/<div class="card-header">(.*?)<\/div>/)?.[1];

  test('a card titled Review queue, its badge On or Off, and none until the queue’s state is known', () => {
    expect(header(card({ on: true, since: today, unread: false, unknown: 0 }))).toBe('<h2>Review queue</h2><span class="badge accent">On</span>');
    expect(header(card({ on: false, since: null, unread: false, unknown: 0 }))).toBe('<h2>Review queue</h2><span class="badge">Off</span>');
    // Not read yet, or its settings can't be read (a 409 answers on: false): no badge, never "Off".
    expect(header(card(null))).toBe('<h2>Review queue</h2>');
    const unread = card({ on: false, since: null, unread: true, unknown: 0 });
    expect(header(unread)).toBe('<h2>Review queue</h2>');
    expect(unread).toMatch(/<div class="notice caution">.*?Your review queue’s settings couldn’t be read \(a newer version of Nya may have saved them\), so nothing is marked to review until they can be\. They are kept as they are\.<\/div><\/div>/);
    for (const html of [card(null), unread, card({ on: true, since: today, unread: false, unknown: 0 })]) {
      expect(html).toStartWith('<div class="card stack">');
      expect(html).not.toContain('style=');
    }
  });

  test('one line on screen, the rest behind Why; Turn on a primary and Turn off a secondary, each in a row of buttons', () => {
    const on = card({ on: true, since: today, unread: false, unknown: 0 });
    expect(on).toContain('<p class="helper">Transactions from today on wait for you to approve them on the Activity tab: nothing is waiting now.</p><details class="why"><summary>How the review queue works</summary>');
    expect(text(on)).toContain('How the review queue works An approved transaction keeps the category you approved it under until you change it: what a rule, a default or the bank would file it under is offered instead. A new amount from the bank puts it back here, still under that category.');
    expect(on).toContain('<div class="btn-row"><button type="button" class="btn secondary">Turn off</button></div><p class="helper">Turning it off keeps your approvals.</p>');
    const off = card({ on: false, since: null, unread: false, unknown: 0 });
    expect(off).toContain('<p class="helper">Approve new transactions as they arrive, one at a time or all at once.</p><details class="why"><summary>How the review queue works</summary>');
    expect(text(off)).toContain('How the review queue works An approved transaction keeps the category you approved it under until you change it; one approved without a category takes the one a rule or a default gives it later.');
    expect(off).toContain('<div class="btn-row"><button type="button" class="btn">Turn on</button></div>');
    // Turn on waits until the queue's state is known.
    expect(card(null)).toContain('<button type="button" class="btn" disabled="">Turn on</button>');
  });

  test('where it starts from: radio rows under a visible legend, today picked', () => {
    const off = card({ on: false, since: null, unread: false, unknown: 0 });
    expect(off).toContain('<fieldset class="radio-rows"><legend class="section-label">Start from</legend>');
    const radios = [...off.matchAll(/<input type="radio" name="review-since"([^>]*)\/>/g)].map((m) => [m[1].match(/value="([\d-]+)"/)?.[1], m[1].includes('checked=""')]);
    expect(radios).toEqual(startChoices(today).map((c, i) => [c.value, i === 0]));
    for (const c of startChoices(today)) expect(off).toContain(`<span class="radio-row-name">${c.label}</span>`);
    expect(off).not.toContain('review-start');
  });

  test('its options are check rows: waiting while a change is saved when on, drafts when off; the keys’ switch never waits', () => {
    const rows = (html: string) =>
      [...html.matchAll(/<label class="check-row"><input type="checkbox"([^>]*)\/><span class="check-row-text"><span class="check-row-title">([^<]+)<\/span><\/span><\/label>/g)].map((m) => [
        m[2],
        m[1].includes('checked=""'),
        m[1].includes('disabled=""'),
      ]);
    const view = { on: true, since: today, unread: false, unknown: 0, skip_transfers: true, posted_only: false };
    expect(rows(card(view))).toEqual([
      ['Skip transfers and loan payments', true, false],
      ['Wait until pending transactions post', false, false],
    ]);
    const saving = card(view, { saving: true });
    expect(rows(saving)).toEqual([
      ['Skip transfers and loan payments', true, true],
      ['Wait until pending transactions post', false, true],
    ]);
    expect(saving).toContain('<label class="check-row review-keys-switch"><input type="checkbox" checked=""/><span class="check-row-text"><span class="check-row-title">Keyboard shortcuts');
    expect(saving).toContain('<button type="button" class="btn secondary" disabled="">Turn off</button>');
    // Off: both checked to start, never waiting on a save.
    expect(rows(card({ on: false, since: null, unread: false, unknown: 0 }, { saving: true }))).toEqual([
      ['Skip transfers and loan payments', true, false],
      ['Wait until pending transactions post', true, false],
    ]);
    expect(card(view)).toContain('<div class="check-rows">');
  });

  test('the keys the switch names are the Activity tab’s keys, each by what it does', () => {
    const said = text(card({ on: true, since: today, unread: false, unknown: 0 })).match(/Keyboard shortcuts on the Activity tab \((.*?)\), on this device/)![1];
    expect(said).toBe('R review, N filter, Shift+A approve, U undo');
    const keys = said.split(', ').map((k) => k.split(' '));
    const pressed = (k: string) => (k === 'Shift+A' ? { key: 'A', shiftKey: true } : { key: k.toLowerCase() });
    expect(keys.map(([k]) => activityKey(pressed(k)))).toEqual(['review', 'filter', 'approve-listed', 'undo']);
  });

  test('approvals that couldn’t be read and approvals near the most kept are cautions, each with a way to act', () => {
    const html = renderToStaticMarkup(<ReviewSettingsCard review={{ ...controls(), view: { on: true, since: today, unread: false, unknown: 2 } } as ReviewControls} toReview={0} />);
    expect(html).toMatch(/<div class="notice caution">.*?Your approval of 2 transactions couldn’t be read, so whether they need review isn’t known\. Damaged ones can be deleted, which puts those transactions back in the queue; any saved by a newer version of Nya are kept\.<\/div><\/div><div class="btn-row"><button type="button" class="btn secondary">Delete the damaged approvals…<\/button><\/div>/);
    // Nothing asks until it is pressed: no sheet on the page.
    expect(html).not.toContain('role="dialog"');
  });

  test('Card Mode shows Tag / Note and Exclude buttons when wired', () => {
    const html = renderToStaticMarkup(
      <CardMode
        open
        txns={[txn('t1', { needs_review: true })]}
        taxonomy={taxonomy}
        tags={[]}
        currency="USD"
        review={controls()}
        onClose={() => {}}
        onSplit={() => {}}
        onGroup={() => {}}
        onChangeTags={async () => true}
        onSaveNote={async () => true}
        onToggleExcluded={async () => true}
      />
    );
    expect(html).toContain('Tag / Note');
    expect(html).toContain('Exclude');
  });
});

describe('the review queue card’s confirmations, used as a person would', () => {
  // react-dom/client over test/mini-dom.ts, for this describe alone: the
  // rest of the file renders to a string with no document.
  let dom: ReturnType<typeof installDom>;
  let createRoot: ReturnType<typeof trackRoots>['createRoot'];
  const realFetch = globalThis.fetch;
  beforeAll(() => {
    dom = installDom();
    // React's client reads what the document supports once, when it loads.
    for (const k of Object.keys(require.cache)) if (/react-dom[\\/](?:client\.js|cjs[\\/]react-dom-client\.)/.test(k)) delete require.cache[k];
    createRoot = trackRoots(require('react-dom/client') as typeof import('react-dom/client')).createRoot;
  });
  afterAll(() => {
    globalThis.fetch = realFetch;
    dom.uninstall();
  });

  const classOf = (e: FakeElement) => (e.getAttribute('class') ?? '').split(' ');
  const dialog = (title: string) => dom.document.body.findAll((e) => e.getAttribute('role') === 'dialog' && e.getAttribute('aria-label') === title)[0] ?? null;
  const footerOf = (d: FakeElement | null) => d?.findAll((e) => classOf(e).includes('sheet-footer'))[0] ?? null;
  const buttons = (within: FakeElement | null) => (within?.findAll((e) => e.tagName === 'BUTTON') ?? []).map((b) => [b.textContent, b.getAttribute('class')]);
  const button = (within: FakeElement | null, words: string) => within?.findAll((e) => e.tagName === 'BUTTON' && e.textContent.trim() === words)[0] ?? null;
  const focused = () => dom.document.activeElement;
  /** The card itself: its sheets are drawn beside it. */
  const cardOf = (host: FakeElement) => host.findAll((e) => e.getAttribute('class') === 'card stack')[0]!;
  const settle = async () => {
    for (let i = 0; i < 3; i++) await act(async () => void (await new Promise((r) => setTimeout(r, 5))));
  };
  const press = async (el: FakeElement | null | undefined) => {
    if (!el) throw new Error('nothing to press');
    await act(async () => click(el));
    await settle();
  };
  /** Past the sheet's slide-out, when focus is handed back. */
  const slideOut = () => act(async () => void (await new Promise((r) => setTimeout(r, 300))));

  /** The server, as each test sets it: what GET answers, and each POST in turn. */
  let answer: () => Response = () => Response.json({ error: 'Not here.' }, { status: 404 });
  let posts: Response[] = [];
  const sent: unknown[] = [];
  const refreshed: string[] = [];
  function serve() {
    sent.length = 0;
    refreshed.length = 0;
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const path = new URL(String(input), 'http://nya.test').pathname;
      if (path !== '/api/review') return Response.json({ error: 'Not here.' }, { status: 404 });
      if ((init?.method ?? 'GET') === 'GET') return answer();
      sent.push(JSON.parse(String(init!.body)));
      return posts.shift() ?? Response.json({ error: 'Nothing more.' }, { status: 500 });
    }) as typeof fetch;
  }

  /** The card with the queue's state held as the page holds it. */
  function Harness({ initial }: { initial: ReviewView | null }) {
    const [view, setView] = useState<ReviewView | null>(initial);
    const accept = useCallback((v: unknown) => setView(reviewViewOf(v)), []);
    const review = { ...controls(), view, accept, refresh: () => refreshed.push('refresh'), updateOptions: async () => true } as unknown as ReviewControls;
    return <ReviewSettingsCard review={review} toReview={0} />;
  }

  async function mount(initial: ReviewView | null) {
    const host = dom.document.createElement('div');
    dom.document.body.appendChild(host);
    const root = createRoot(host as unknown as HTMLElement);
    await act(async () => root.render(<Harness initial={initial} />));
    await settle();
    return { host, unmount: () => act(async () => root.unmount()) };
  }

  /** The sheet that asks: its question, then Cancel (with focus) and the
   *  danger button that acts. */
  function expectAsking(title: string, question: string, action: string) {
    const ask = dialog(title);
    expect(ask?.getAttribute('data-open')).toBe('true');
    expect(ask!.textContent).toContain(question);
    const footer = footerOf(ask)!;
    expect(buttons(footer)).toEqual([
      ['Cancel', 'btn secondary'],
      [action, 'btn danger'],
    ]);
    expect(focused() === button(footer, 'Cancel')).toBe(true);
    return footer;
  }

  test('settings that can’t be read: Delete asks in a sheet, Cancel goes back, a refusal stays in the sheet, then what was done is said with focus on it', async () => {
    let damaged = true;
    answer = () =>
      damaged
        ? Response.json({ error: 'Your saved review queue settings could not be read, so they were left untouched.', unreadable: true, repairable: true }, { status: 409 })
        : Response.json({ review: { on: false, since: null }, approvals: { kept: 0, max: 50_000, room: 10_000 } });
    posts = [Response.json({ error: 'They couldn’t be deleted just now.' }, { status: 500 }), Response.json({ removed: 0, settings: true, unrecognised: 1 })];
    serve();
    const v = await mount(null);
    // A 409 answers on: false; no badge says Off.
    expect(v.host.findAll((e) => classOf(e).includes('badge'))).toHaveLength(0);
    expect(v.host.textContent).toContain('Your review queue’s settings couldn’t be read, so nothing is marked to review until they can be.');
    const opener = button(v.host, 'Delete the damaged settings…')!;
    expect(opener.getAttribute('class')).toBe('btn secondary');
    await act(async () => opener.focus());
    await press(opener);
    const question = 'Delete your review queue’s settings that can’t be read, and any approval that can’t be read? It can’t be undone. Nothing that can be read is lost.';
    expectAsking('Delete the damaged settings', question, 'Delete what’s damaged');

    // Cancel: nothing sent, focus back on the button.
    await press(button(footerOf(dialog('Delete the damaged settings')), 'Cancel'));
    await slideOut();
    expect(sent).toEqual([]);
    expect(dialog('Delete the damaged settings')).toBeNull();
    expect(focused() === button(v.host, 'Delete the damaged settings…')).toBe(true);

    // Refused: said in the sheet's footer, the sheet still asking.
    await press(button(v.host, 'Delete the damaged settings…'));
    await press(button(footerOf(dialog('Delete the damaged settings')), 'Delete what’s damaged'));
    expect(sent).toEqual([{ action: 'repair', confirm: true }]);
    const footer = footerOf(dialog('Delete the damaged settings'))!;
    const note = footer.findAll((e) => classOf(e).includes('sheet-footer-note'))[0]!;
    expect(note.textContent).toContain('They couldn’t be deleted just now.');
    expect(classOf(note.findAll((e) => classOf(e).includes('notice'))[0])).toEqual(['notice', 'critical']);
    expect(button(footer, 'Delete what’s damaged')!.getAttribute('aria-describedby')).toBe(note.getAttribute('id'));
    expect(cardOf(v.host).textContent).not.toContain('They couldn’t be deleted just now.');

    // Done: the sheet closes, the settings are read again, and what was done
    // is a done notice with focus on it.
    damaged = false;
    await press(button(footer, 'Delete what’s damaged'));
    await slideOut();
    await settle();
    expect(sent).toEqual([
      { action: 'repair', confirm: true },
      { action: 'repair', confirm: true },
    ]);
    expect(dialog('Delete the damaged settings')).toBeNull();
    const done = v.host.findAll((e) => classOf(e).includes('notice') && classOf(e).includes('done'))[0]!;
    expect(done.getAttribute('role')).toBe('status');
    expect(done.textContent).toContain('Deleted what was damaged. One record was saved by a newer version of Nya and kept as they are.');
    expect(focused() === done).toBe(true);
    // Read again: off, its badge said now.
    expect(v.host.findAll((e) => classOf(e).includes('badge')).map((b) => [b.textContent, b.getAttribute('class')])).toEqual([['Off', 'badge']]);
    await v.unmount();
  });

  test('near the most kept: Forget asks in a sheet with what it does, then says what was forgotten, with focus on it', async () => {
    let kept = 40_000;
    answer = () => Response.json({ review: { on: true, since: today }, approvals: { kept, max: 50_000, room: 10_000 } });
    posts = [Response.json({ removed: 10_000, through: `${today}T09:00:00.000Z` })];
    serve();
    const v = await mount({ on: true, since: today, unread: false, unknown: 0 });
    expect(v.host.findAll((e) => classOf(e).includes('badge')).map((b) => [b.textContent, b.getAttribute('class')])).toEqual([['On', 'badge accent']]);
    const caution = v.host.findAll((e) => classOf(e).includes('notice'))[0]!;
    expect(classOf(caution)).toEqual(['notice', 'caution']);
    expect(caution.textContent).toContain('You have 40,000 approvals. Nya keeps up to 50,000, and past that approving is refused until you make room by forgetting the oldest.');
    const opener = button(v.host, 'Forget the 10,000 oldest…')!;
    await act(async () => opener.focus());
    await press(opener);
    expectAsking(
      'Forget the oldest approvals',
      'Forget your 10,000 oldest approvals? Their transactions stay, filed as ones you never approved are, by your rules, your defaults and the bank, so some may show another category, and those from the queue’s first day on wait for review again. It can’t be undone.',
      'Forget them'
    );
    // The question is in the sheet, never on the card.
    expect(cardOf(v.host).textContent).not.toContain('Forget your 10,000 oldest approvals?');

    kept = 30_000;
    await press(button(footerOf(dialog('Forget the oldest approvals')), 'Forget them'));
    await slideOut();
    await settle();
    expect(sent).toEqual([{ action: 'make-room', confirm: true }]);
    expect(refreshed).toEqual(['refresh']);
    expect(dialog('Forget the oldest approvals')).toBeNull();
    // Read again: no longer near the most, so no offer.
    expect(button(v.host, 'Forget the 10,000 oldest…')).toBeNull();
    const done = v.host.findAll((e) => classOf(e).includes('notice') && classOf(e).includes('done'))[0]!;
    expect(done.textContent).toContain('Forgot 10,000 approvals, made up to today. Their transactions stay, filed as ones you never approved are.');
    expect(focused() === done).toBe(true);
    await v.unmount();
  });

  test('approvals that can’t be read: Delete asks in its own sheet, and an unreached server is said there', async () => {
    answer = () => Response.json({ review: { on: true, since: today }, approvals: { kept: 3, max: 50_000, room: 10_000 } });
    posts = [];
    serve();
    const v = await mount({ on: true, since: today, unread: false, unknown: 2 });
    await press(button(v.host, 'Delete the damaged approvals…'));
    expectAsking(
      'Delete the damaged approvals',
      'Delete the approvals that can’t be read? It can’t be undone. Their transactions go back in the queue; any saved by a newer version of Nya are kept.',
      'Delete what’s damaged'
    );
    globalThis.fetch = (async () => {
      throw new TypeError('offline');
    }) as unknown as typeof fetch;
    await press(button(footerOf(dialog('Delete the damaged approvals')), 'Delete what’s damaged'));
    expect(footerOf(dialog('Delete the damaged approvals'))!.textContent).toContain('Could not reach the server.');
    // Cancel takes the failure with it: asked again, the footer starts clean.
    await press(button(footerOf(dialog('Delete the damaged approvals')), 'Cancel'));
    await slideOut();
    await press(button(v.host, 'Delete the damaged approvals…'));
    expect(footerOf(dialog('Delete the damaged approvals'))!.textContent).not.toContain('Could not reach the server.');
    await v.unmount();
  });
});
