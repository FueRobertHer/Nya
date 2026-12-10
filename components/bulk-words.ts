// What the selection's sheet says (components/BulkSheet.tsx, the bulk
// actions canvas, boards B1 to D2): what is selected, what each action will
// move before it is pressed, what it moved once saved and what its Undo put
// back, and which rows weren't changed and why. Words only, never amounts
// (hide amounts), so a done line reads the same either way.

import { formatDay, formatDaySpan } from '@/lib/format';
import { displayName } from '@/lib/categories';
import { shownName } from '@/lib/merchant-name';
import { MAX_TAGS_PER_TRANSACTION } from '@/lib/tags';
import type { Txn } from './MonthBreakdown';

/** A selected row, as the sheet reads it. */
export type Picked = Pick<Txn, 'transaction_id' | 'name' | 'name_from_bank' | 'date' | 'category' | 'category_name' | 'category_id' | 'tags' | 'excluded' | 'split_parts'>;

export type BulkKind = 'category' | 'add_tags' | 'remove_tags' | 'exclude' | 'include' | 'approve';

const plural = (n: number, one: string, many: string) => (n === 1 ? one : many);

/** "a, b and c": the last two joined by "and". */
export function andList(xs: readonly string[]): string {
  if (xs.length <= 1) return xs.join('');
  return `${xs.slice(0, -1).join(', ')} and ${xs[xs.length - 1]}`;
}

/** "6 transactions", "1 transaction": the sheet's title. */
export function transactionsWord(n: number): string {
  return `${n} ${plural(n, 'transaction', 'transactions')}`;
}

/** A row's category as the list shows it (MonthBreakdown categoryLabel). */
export function categoryOf(t: Pick<Txn, 'category' | 'category_name'>): string {
  const name = t.category_name !== undefined ? t.category_name : t.category;
  return name ? displayName(name) : 'Uncategorized';
}

/** The names the rows have, once each, in the order first met. */
function namesOf(rows: readonly Picked[]): string[] {
  return [...new Set(rows.map((t) => shownName(t)))];
}

/** The rows' days: "Nov 26", "Nov 3 to Nov 26". */
function daysOf(rows: readonly Picked[]): string {
  const days = rows.map((t) => t.date.slice(0, 10)).sort();
  return formatDaySpan(days[0], days[days.length - 1]);
}

/** Under the title: who and when. "All named Starbucks · Nov 3 to Nov 26",
 *  "Starbucks, Shell and 3 others · Oct 2 to Nov 26". */
export function selectionLine(rows: readonly Picked[]): string {
  if (rows.length === 0) return '';
  const names = namesOf(rows);
  const who =
    names.length === 1
      ? rows.length === 1
        ? names[0]
        : `All named ${names[0]}`
      : names.length <= 3
        ? andList(names)
        : `${names.slice(0, 2).join(', ')} and ${names.length - 2} others`;
  return `${who} · ${daysOf(rows)}`;
}

/** "Now: Restaurants (5), Coffee shops (1)": what they file under, the most
 *  first, three named and the rest counted. */
export function nowWords(rows: readonly Picked[]): string {
  const counts = new Map<string, number>();
  for (const t of rows) counts.set(categoryOf(t), (counts.get(categoryOf(t)) ?? 0) + 1);
  const sorted = [...counts].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  const named = sorted.slice(0, 3).map(([name, n]) => `${name} (${n})`);
  const rest = sorted.slice(3);
  if (rest.length > 0) named.push(`${rest.length} others (${rest.reduce((s, [, n]) => s + n, 0)})`);
  return `Now: ${named.join(', ')}`;
}

/** Change category's level, under its title: how many, who, and what they
 *  file under now. "6 transactions, all named Starbucks. Now: ...". */
export function categoryIntro(rows: readonly Picked[]): string {
  const names = namesOf(rows);
  const who = names.length === 1 && rows.length > 1 ? `, all named ${names[0]}` : names.length === 1 ? `, ${names[0]}` : '';
  return `${transactionsWord(rows.length)}${who}. ${nowWords(rows)}.`;
}

/** The split transactions Change category leaves out: their parts hold
 *  their categories, which the split's own sheet changes. */
export function splitsSkipped(splits: readonly Picked[]): string | null {
  if (splits.length === 0) return null;
  if (splits.length === 1) return `Skips ${shownName(splits[0])}: its parts hold its categories.`;
  return `Skips ${splits.length} split transactions: their parts hold their categories.`;
}

/** Change category's footer note and button, for the category chosen (null
 *  before one is). Rows already in it are left as they are. */
export function categoryPreview(rows: readonly Picked[], target: { id: string; name: string } | null): { note: string; moving: number } {
  if (!target) return { note: 'Choose where they go.', moving: 0 };
  const already = rows.filter((t) => t.category_id === target.id).length;
  const moving = rows.filter((t) => t.category_id !== target.id);
  if (moving.length === 0) return { note: `${rows.length === 1 ? 'It already is' : `All ${rows.length} already are`} ${target.name}.`, moving: 0 };
  const from = [...new Set(moving.map(categoryOf))];
  const fromWords = from.length === 1 ? from[0] : from.length === 2 ? andList(from) : `${from.length} categories`;
  const kept = already > 0 ? ` (${already} already ${plural(already, 'is', 'are')} ${target.name})` : '';
  return { note: `Changes ${moving.length} from ${fromWords}${kept}. Undo puts each back as it was.`, moving: moving.length };
}

/** The tags on the rows, with how many carry each, in `order` (the tags'
 *  own order). */
export function tagsOn(rows: readonly Picked[], order: readonly string[]): { id: string; n: number }[] {
  const counts = new Map<string, number>();
  for (const t of rows) for (const id of new Set(t.tags ?? [])) counts.set(id, (counts.get(id) ?? 0) + 1);
  return order.filter((id) => counts.has(id)).map((id) => ({ id, n: counts.get(id)! }));
}

/** Remove a tag's line on the first level: "Work is on 2". */
export function tagsOnWords(on: readonly { name: string; n: number }[], total: number): string {
  if (on.length === 0) return 'None of these has a tag';
  if (on.length === 1) return `${on[0].name} is on ${on[0].n === total && total > 1 ? `all ${total}` : on[0].n}`;
  return `${on.length} tags are on them`;
}

/** Add a tag's footer note and button: the rows missing any tag picked get
 *  them; the rest already have them. */
export function addPreview(rows: readonly Picked[], picked: readonly string[], names: readonly string[], typed: string | null): { note: string; getting: number } {
  const all = [...names, ...(typed ? [typed] : [])];
  if (all.length === 0) return { note: 'Pick a tag, or type a new one.', getting: 0 };
  const getting = typed ? rows.length : rows.filter((t) => picked.some((id) => !(t.tags ?? []).includes(id))).length;
  const it = plural(all.length, 'it', 'them');
  if (getting === 0) return { note: `${rows.length === 1 ? 'It already has' : `All ${rows.length} already have`} ${it}.`, getting };
  const already = rows.length - getting;
  const to = getting === rows.length ? (rows.length === 1 ? 'it' : `all ${rows.length}`) : `${getting} (${already} already ${plural(already, 'has', 'have')} ${it})`;
  return { note: `Adds ${andList(all)} to ${to}. Undo takes ${it} off again.`, getting };
}

/** Remove a tag's footer note and button: the rows with any tag picked. */
export function removePreview(rows: readonly Picked[], picked: readonly string[], names: readonly string[]): { note: string; having: number } {
  if (picked.length === 0) return { note: 'Pick the tags to take off.', having: 0 };
  const having = rows.filter((t) => picked.some((id) => (t.tags ?? []).includes(id))).length;
  const it = plural(names.length, 'it', 'them');
  const whom = having === rows.length ? (rows.length === 1 ? 'it' : `all ${rows.length}`) : `the ${having} that ${plural(having, 'has', 'have')} ${it}`;
  return { note: `Takes ${andList(names)} off ${whom}. Undo puts ${it} back.`, having };
}

/** What an exclusion moves, in its sheet's words (TransactionSheet). */
const OUT = 'out of totals, budgets, insights, bills and the Plan';
const IN = 'totals, budgets, insights, bills and the Plan';

/** Exclude's and Include's rows on the first level: one for each way the
 *  selection can go, each with its count while the other is offered too. */
export function exclusionRows(rows: readonly Picked[]): { kind: 'exclude' | 'include'; ids: string[]; title: string; sub: string }[] {
  const out = rows.filter((t) => t.excluded === true).map((t) => t.transaction_id);
  const inn = rows.filter((t) => t.excluded !== true).map((t) => t.transaction_id);
  const both = out.length > 0 && inn.length > 0;
  return [
    ...(inn.length > 0
      ? [
          {
            kind: 'exclude' as const,
            ids: inn,
            title: both ? `Exclude the ${inn.length} included` : 'Exclude from budgets and reports',
            sub: `For one-offs: ${plural(inn.length, 'it stays', 'they stay')} in this list, ${OUT}.`,
          },
        ]
      : []),
    ...(out.length > 0
      ? [
          {
            kind: 'include' as const,
            ids: out,
            title: both ? `Include the ${out.length} excluded` : 'Include in budgets and reports',
            sub: `Puts ${plural(out.length, 'it', 'them')} back in ${IN}.`,
          },
        ]
      : []),
  ];
}

/** Approve's line: "The 1 that needs review leaves To review." */
export function approveSub(n: number): string {
  return n === 1 ? 'The 1 that needs review leaves To review.' : `The ${n} that need review leave To review.`;
}

/** What a change saved says, by how many were saved and how many were
 *  already as asked. Null when none was either: only the refusals speak. */
export function doneWords(kind: BulkKind, saved: number, unchanged: number, what: string, things = 1): string | null {
  if (saved === 0 && unchanged === 0) return null;
  const already = (verb: string) => (unchanged > 0 ? ` ${unchanged} already ${verb}.` : '');
  const it = plural(things, 'it', 'them');
  const was = plural(things, 'was', 'were');
  switch (kind) {
    case 'category':
      if (saved === 0) return `${unchanged === 1 ? 'It already was' : `All ${unchanged} already were`} ${what}.`;
      return `Changed ${saved} to ${what}.${already(plural(unchanged, 'was', 'were'))}`;
    case 'add_tags':
      if (saved === 0) return `${unchanged === 1 ? 'It already had' : `All ${unchanged} already had`} ${what}.`;
      return `Added ${what} to ${saved}.${already(`had ${it}`)}`;
    case 'remove_tags':
      if (saved === 0) return `${what} ${was} already off ${unchanged === 1 ? 'it' : `all ${unchanged}`}.`;
      return `Took ${what} off ${saved}.${unchanged > 0 ? ` ${what} ${was} already off ${unchanged}.` : ''}`;
    case 'exclude':
      if (saved === 0) return `${unchanged === 1 ? 'It already was' : `All ${unchanged} already were`} excluded.`;
      return `Excluded ${saved}: ${plural(saved, 'it stays', 'they stay')} in this list, ${OUT}.${already(plural(unchanged, 'was', 'were'))}`;
    case 'include':
      if (saved === 0) return `${unchanged === 1 ? 'It already counts' : `All ${unchanged} already count`} in ${IN}.`;
      return `Included ${saved} again: ${plural(saved, 'it counts', 'they count')} in ${IN}.${already('counted')}`;
    case 'approve':
      return saved === 1 ? 'Approved 1 transaction.' : `Approved ${saved} transactions.`;
  }
}

/** What an Undo says once done, by how many it put back. `before`, for a
 *  category: the one name they all had, if they had one. */
export function undoneWords(kind: BulkKind, back: number, what: string, before: string | null = null): string {
  const them = back === 1 ? 'it’s' : `the ${back} are`;
  switch (kind) {
    case 'category':
      return before ? `Undone: ${them} back in ${before}, as before.` : `Undone: ${them} back as ${back === 1 ? 'it was' : 'they were'}.`;
    case 'add_tags':
      return `Undone: ${what} ${what.includes(' and ') ? 'are' : 'is'} off ${back === 1 ? 'it' : `the ${back}`} again.`;
    case 'remove_tags':
      return `Undone: ${what} ${what.includes(' and ') ? 'are' : 'is'} back on ${back === 1 ? 'it' : `the ${back}`}.`;
    case 'exclude':
      return `Undone: ${back === 1 ? 'it counts' : `the ${back} count`} in ${IN}, as before.`;
    case 'include':
      return `Undone: ${them} out of budgets and reports again, as before.`;
    case 'approve':
      return `Undone: ${them} back in To review.`;
  }
}

/** A row named where it wasn't changed: "Starbucks, Nov 24". */
export function rowWords(t: Pick<Txn, 'name' | 'name_from_bank' | 'date'>): string {
  return `${shownName(t)}, ${formatDay(t.date)}`;
}

/** Rows named, five at most, then how many more. */
export function rowsNamed(named: readonly string[]): string {
  const shown = named.slice(0, 5);
  const more = named.length - shown.length;
  return more > 0 ? `${shown.join('; ')}; and ${more} more` : shown.join('; ');
}

/** Why rows weren't changed, by the route's reason (lib/bulk-edit.ts
 *  Refusal), for `n` of them; `now`, for one category changed since, the
 *  words it has now; `message`, the route's own sentence, for any other. */
export function refusalWords(kind: BulkKind, reason: string, n: number, now: string | null | undefined, message: string): string {
  const one = n === 1;
  const it = one ? 'it' : 'them';
  const itWas = one ? 'it was' : 'they were';
  const ItWas = one ? 'It was' : 'They were';
  switch (reason) {
    case 'changed':
      if (kind === 'category') {
        if (one && now) return `It was moved to ${displayName(now)} on another device since this list loaded, so Nya left it there. Change category again to set it too.`;
        return one
          ? 'Its category was changed on another device since this list loaded, so Nya left it there. Change category again to set it too.'
          : 'Their categories were changed on another device since this list loaded, so Nya left them there. Change category again to set them too.';
      }
      return `${ItWas} changed on another device or in another tab since this list loaded, so Nya left ${it} as ${itWas}. Try again to change ${it} too.`;
    case 'pending':
      return `${one ? 'It’s' : 'They’re'} still pending at the bank. Change ${it} once ${one ? 'it posts' : 'they post'}.`;
    case 'gone':
      return `${ItWas} deleted or moved since this list loaded.`;
    case 'unreadable':
      return `What Nya keeps about ${it} couldn’t be read just now, so Nya left ${it} as ${itWas}. Try again in a moment.`;
    case 'too_many':
      if (kind !== 'add_tags') return message;
      return `${one ? 'It' : 'They'} would have more than ${MAX_TAGS_PER_TRANSACTION} tags, the most a transaction can hold.`;
    default:
      return message;
  }
}

/** Rows a change stopped short of (storage failed part way). */
export function notReachedWords(n: number): string {
  const it = n === 1 ? 'it' : 'them';
  return `Nya stopped part way through and left ${it} as ${n === 1 ? 'it was' : 'they were'}. Try again to change ${it} too.`;
}

/** Why an Undo left rows as they are (lib/bulk-edit.ts UndoResult). */
export function undoRefusalWords(reason: string, n: number, message: string): string {
  const one = n === 1;
  const it = one ? 'it' : 'them';
  switch (reason) {
    case 'changed':
      return `${one ? 'It was' : 'They were'} changed again since, on another device or in another tab, so Nya left ${it} as ${one ? 'it is' : 'they are'}.`;
    case 'gone':
      return `${one ? 'It was' : 'They were'} deleted or moved since.`;
    case 'unreadable':
      return `What Nya keeps about ${it} couldn’t be read just now. Press Undo again in a moment.`;
    default:
      return message;
  }
}

/** Rows an Undo stopped short of. */
export function undoNotReachedWords(n: number): string {
  return `Nya stopped part way through. Press Undo again to put ${n === 1 ? 'it' : 'them'} back too.`;
}

/** A sentence as given, with a full stop if it has none. */
export function sentence(said: string): string {
  const t = said.trim();
  return /[.!?”’)]$/.test(t) ? t : `${t}.`;
}

/** How a request that didn't go through failed: refused by Nya in its own
 *  words (nothing written), not reached, or answered in a way that can't be
 *  read. The last two may have saved: the list is read again, and the
 *  action can be pressed again, since a row already as asked is left as it
 *  is. */
export type Failure = { error: string | null; unread?: true };

/** An action that didn't go through, said where it was made: `verb` what
 *  it would have done ("add Travel"). */
export function failedWords(verb: string, { error, unread }: Failure): string {
  // No transaction: a tag typed may have been made before the refusal.
  if (error !== null) return `Couldn’t ${verb}. ${sentence(error)} No transaction was changed.`;
  if (unread) return `Couldn’t ${verb}: Nya’s answer couldn’t be read, so some may have saved. Try again for the rest.`;
  return `Couldn’t ${verb}: Nya could not be reached. Check your connection and try again.`;
}

/** An Undo that didn't go through, said under it. */
export function undoFailedWords({ error, unread }: Failure): string {
  if (error !== null) return `Couldn’t undo. ${sentence(error)}`;
  if (unread) return 'Couldn’t undo: Nya’s answer couldn’t be read, so some may be back. Press Undo again for the rest.';
  return 'Couldn’t undo: Nya could not be reached. Check your connection and press Undo again.';
}

/** Once a rule is saved from the done line: why Undo has gone. */
export function ruleSavedWords(n: number): string {
  const one = n === 1;
  return `The ${n} you changed ${one ? 'keeps the category you gave it' : 'keep the category you gave them'}, so a later change to the rule won’t move ${one ? 'it' : 'them'}. Undo has gone: with the rule in place it could no longer put ${one ? 'it back as it was' : 'them back as they were'}.`;
}

/** What a change that left rows says about them leaving the list. */
export function leftWords(left: number, saved: number): string {
  const all = left === saved;
  return all
    ? `${saved === 1 ? 'It’s' : 'They’ve'} left the list, which no longer matches ${saved === 1 ? 'it' : 'them'}, and the selection with ${saved === 1 ? 'it' : 'them'}. Undo brings ${saved === 1 ? 'it' : 'them'} back to both.`
    : `${left} of them left the list, which no longer matches them, and the selection with them. Undo brings them back to both.`;
}
