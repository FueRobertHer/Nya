// lib/bulk-edit.ts
//
// One change made to many transactions at once, and its Undo: what the
// Activity tab's selection does (app/api/transactions/bulk). Five changes,
// each made to every transaction as its own sheet makes it:
//
//   category     the person's own category, chosen by id: on a bank's row an
//                override (lib/overrides.ts), on a manual row the row's own
//                (lib/manual-txns.ts), and an approved row's approval holds it
//                (lib/review-store.ts), as app/api/recategorize does. No
//                merchant votes: one selection never moves a merchant's
//                default on its own.
//   add_tags     tags put on (tags that exist, or one named and made), and
//   remove_tags  taken off, in what is said about each (lib/txn-annotations.ts)
//   exclude      left out of budgets and reports, and
//   include      put back in.
//
// WHICH ROWS. Transactions only: a part of a split, a group's row and an IOU's
// row are refused before anything is read (they are changed in their own
// sheets). Each id is then looked for where it is stored (lib/txn-lookup.ts):
// one that isn't there any more is refused as gone, and a pending one as
// pending (a category set on it lapses when it posts; its sheet waits too).
//
// EACH ROW ON ITS OWN. A row that can't take the change is refused, named,
// and the rest are saved: one holding the most tags a transaction can, the
// most transactions Nya keeps notes, tags and exclusions for, a record that
// can't be read, a manual row deleted or moved meanwhile, and a category
// changed since the list loaded (`expect`, the category words the page
// showed: a row's own category, its override or a manual row's, must still be
// that; a bank row whose override was taken off since can't be told apart
// from one that never had one, so it is changed). A row already as asked is
// left unwritten (`unchanged`): its own category already the one chosen, the
// tags already on, the tags already taken off by hand (`untagged`), an
// exclusion or an include already said. A tag taken off that no rule or
// carried tag puts on is still recorded as taken off, as its sheet records it.
//
// AS ONE STEP WHERE IT CAN BE. Every write is a compare-and-set, so a change
// made at the same moment on another device is read again, never lost: the
// overrides together, each manual account's book once, and what is said about
// the rows, and their approvals, sixteen at a time (MapStore.updateMany).
// Should storage fail part way, what was saved is answered with its Undo, the
// rest marked not reached (`incomplete`), so no saved row is left without one.
//
// THE UNDO. The answer carries what an Undo puts back (`undo`), sealed under
// the container's key (sealUndo), which the page keeps and sends back whole
// (PUT): so an Undo only ever does what a change of the person's wrote, never
// what a page made up or garbled. For a category the words before and after,
// and the approval's category before and after where it changed; for what is
// said, only the fields the change wrote, as they were, and a fingerprint of
// the record as saved (lib/txn-annotations.ts annotationFingerprint), so the
// page never carries a note. Each row goes back only while it is exactly as
// the change left it, in one compare-and-set; a row changed since is left as
// it is and named, never written over, and a row already put back (an Undo
// sent again) is left as it is. What is said is put back field by field, only
// the fields the change wrote. An approval changed since by another device
// (approved again, say) keeps that change: the row's own category is back.

import type { Ctx } from './containers';
import { MANY_AT_ONCE, UnreadableEntriesError } from './repo';
import { changeOverrides } from './overrides';
import { clearTransactionsCache } from './cache';
import { manualTxnStore, MANUAL_TXN_PREFIX } from './manual-txns';
import { findTransactions } from './txn-lookup';
import { approvalStore, type Approval } from './review-store';
import { choiceForId, taxonomyForReading } from './category-store';
import { categoryById, indexTaxonomy } from './categories';
import {
  AnnotationError,
  annotationFingerprint,
  changedRecord,
  MAX_ANNOTATIONS,
  stripTags,
  TooManyAnnotationsError,
  txnAnnotationStore,
  type AnnotationChange,
  type TxnAnnotation,
} from './txn-annotations';
import { liveTagIds, type Tag } from './tags';
import { ensureTag, readTagSet } from './tags-store';
import { finishDeleting } from './tag-delete';
import { MAX_BULK } from './bulk-limit';
import { loggable } from './log-safe';
import { decrypt, DecryptFailedError, encrypt, KeyNotForContainerError, MalformedCiphertextError, UnknownKeyError } from './crypto';

/** The most transactions one change takes, as the review queue's approve. */
export { MAX_BULK };

export type BulkAction = 'category' | 'add_tags' | 'remove_tags' | 'exclude' | 'include';

/** One selected transaction. `expect` (a category change only): the category
 *  words the page showed for it, null for none. `review_via` (a category
 *  change only): where its approval is kept, as its row says. */
export type BulkRow = { transaction_id: string; expect?: string | null; review_via?: string };

export type BulkAsk =
  | { action: 'category'; category_id: string; rows: BulkRow[] }
  | { action: 'add_tags'; tag_ids: string[]; new_tag?: string; rows: BulkRow[] }
  | { action: 'remove_tags'; tag_ids: string[]; rows: BulkRow[] }
  | { action: 'exclude' | 'include'; rows: BulkRow[] };

export type Refusal = 'pending' | 'gone' | 'changed' | 'unreadable' | 'too_many' | 'full';

export type RowResult =
  | { transaction_id: string; status: 'saved' | 'unchanged' | 'not_reached' }
  | { transaction_id: string; status: 'refused'; reason: Refusal; message: string; now?: string | null };

/** What a category change put back's approval: where it is kept, and its
 *  category before and after. */
export type ApprovalUndo = { id: string; before: string | null; after: string };

/** The fields of what is said that a change wrote (`fields`), as they were. */
export type SaidFields = { excluded?: boolean; tags?: string[]; untagged?: string[]; updated_at: string };

export type UndoEntry =
  | { kind: 'override'; transaction_id: string; before: string | null; after: string; approval?: ApprovalUndo }
  | { kind: 'row'; transaction_id: string; account_id: string; before: string | null; after: string; approval?: ApprovalUndo }
  | { kind: 'said'; transaction_id: string; fields: 'tags' | 'exclusion'; before: SaidFields | null; after: string };

export type BulkDone = { results: RowResult[]; undo: UndoEntry[]; created_tag?: Tag; incomplete?: true };

export type UndoResult =
  | { transaction_id: string; status: 'restored' | 'already' | 'not_reached' }
  | { transaction_id: string; status: 'refused'; reason: 'changed' | 'gone' | 'unreadable'; message: string };

export type UndoDone = { results: UndoResult[]; incomplete?: true };

/** A change refused as a whole, before anything was written. */
export class BulkError extends Error {
  constructor(
    message: string,
    readonly status: 400 | 404 = 400
  ) {
    super(message);
    this.name = 'BulkError';
  }
}

const SAID_FIELDS = { tags: ['tags', 'untagged', 'updated_at'], exclusion: ['excluded', 'updated_at'] } as const;

const PENDING = 'Still pending at the bank, so it was left as it is. Change it once it posts.';
const GONE = 'Deleted or moved since this page loaded, so it was left as it is.';
const RECAT = 'Its category was changed on another device since this list loaded, so it was left as it is there.';
const UNREADABLE = 'What Nya keeps about it couldn’t be read just now, so it was left as it is.';
const CHANGED_SINCE = 'Changed since, on another device or in another tab, so it was left as it is.';
const TAG_GONE = 'That tag no longer exists. Reload to see your tags as they are.';

/** Category words as a row's own category is compared: case and edges aside. */
const norm = (s: string | null | undefined): string | null => (s === null || s === undefined ? null : s.trim().toLowerCase());

const chunks = <T>(xs: readonly T[], n: number): T[][] => {
  const out: T[][] = [];
  for (let i = 0; i < xs.length; i += n) out.push(xs.slice(i, i + n));
  return out;
};

/** The fields `fields` writes, as `record` holds them (null: no record). */
function saidFields(record: TxnAnnotation | null, fields: 'tags' | 'exclusion'): SaidFields | null {
  if (record === null) return null;
  const out: Record<string, unknown> = {};
  for (const k of SAID_FIELDS[fields]) if (record[k] !== undefined) out[k] = record[k];
  return out as SaidFields;
}

const sameFields = (a: SaidFields | null, b: SaidFields | null): boolean => annotationFingerprint(a as TxnAnnotation | null) === annotationFingerprint(b as TxnAnnotation | null);

/**
 * Runs the steps of a change in order, each over some rows. A step that
 * throws marks its rows, and every later step's, not reached, unless nothing
 * at all was saved yet: then it throws, and the route answers the failure
 * whole (nothing was written).
 */
async function inSteps(steps: { ids: string[]; run: () => Promise<void> }[], saved: () => boolean, mark: (id: string) => void): Promise<boolean> {
  for (const [i, step] of steps.entries()) {
    if (step.ids.length === 0) continue;
    try {
      await step.run();
    } catch (err) {
      if (!saved()) throw err;
      console.error('bulk edit stopped part way:', loggable(err));
      for (const s of steps.slice(i)) for (const id of s.ids) mark(id);
      return false;
    }
  }
  return true;
}

/** Makes one change to many transactions (see the header). */
export async function bulkEdit(ctx: Ctx, ask: BulkAsk, now: Date = new Date()): Promise<BulkDone> {
  const rows = new Map<string, BulkRow>();
  for (const r of ask.rows) if (!rows.has(r.transaction_id)) rows.set(r.transaction_id, r);
  if (rows.size === 0) throw new BulkError('Say which transactions to change');
  if (rows.size > MAX_BULK) throw new BulkError(`At most ${MAX_BULK} transactions can be changed at once.`);
  const results = new Map<string, RowResult>();
  const undo: UndoEntry[] = [];
  const refuse = (id: string, reason: Refusal, message: string, extra: { now?: string | null } = {}) =>
    results.set(id, { transaction_id: id, status: 'refused', reason, message, ...extra });

  // What is changed to, checked before anything is written.
  let words = '';
  let chosen: string | null = null;
  if (ask.action === 'category') {
    words = norm(await choiceForId(ctx, ask.category_id))!;
    if (words.length > 60) throw new BulkError('Invalid category');
    chosen = categoryById(indexTaxonomy((await taxonomyForReading(ctx)).taxonomy), ask.category_id)?.id ?? null;
  }

  // Which of them are still stored, and posted.
  const found = await findTransactions(ctx, [...rows.keys()]);
  const live: string[] = [];
  for (const id of rows.keys()) {
    const f = found.get(id);
    if (!f) refuse(id, 'gone', GONE);
    else if (f.pending) refuse(id, 'pending', PENDING);
    else live.push(id);
  }

  let created: Tag | undefined;
  let complete = true;
  const anySaved = () => [...results.values()].some((r) => r.status === 'saved');
  const notReached = (id: string) => {
    if (!results.has(id)) results.set(id, { transaction_id: id, status: 'not_reached' });
  };

  if (ask.action === 'category') {
    const bank = live.filter((id) => !id.startsWith(MANUAL_TXN_PREFIX));
    const manual = live.filter((id) => id.startsWith(MANUAL_TXN_PREFIX));
    const books = new Map<string, string[]>();
    for (const id of manual) {
      const account = found.get(id)!.account_id;
      books.set(account, [...(books.get(account) ?? []), id]);
    }
    const entries = new Map<string, Extract<UndoEntry, { kind: 'override' | 'row' }>>();
    // A row's own category as read: still what the page showed?
    const stale = (id: string, own: string | null) => {
      const e = rows.get(id)!.expect;
      if (e === undefined) return false;
      return own !== null ? norm(own) !== norm(e) : false;
    };
    const steps = [
      {
        ids: bank,
        run: async () => {
          const done = await changeOverrides(ctx, bank, (current) => {
            const next = new Map<string, string | null>();
            for (const [id, own] of current) {
              if (norm(own) === words || stale(id, own)) continue;
              next.set(id, words);
            }
            return next;
          });
          for (const id of done.unreadable) refuse(id, 'unreadable', UNREADABLE);
          for (const [id, own] of done.before) {
            if (done.written.has(id)) {
              results.set(id, { transaction_id: id, status: 'saved' });
              entries.set(id, { kind: 'override', transaction_id: id, before: own, after: words });
            } else if (norm(own) === words) results.set(id, { transaction_id: id, status: 'unchanged' });
            else refuse(id, 'changed', RECAT, { now: own });
          }
          // Once each row's Undo is kept: the cached payload has the old categories.
          if (done.written.size > 0) await clearTransactionsCache(ctx);
        },
      },
      ...[...books].map(([account, ids]) => ({
        ids,
        run: async () => {
          const wanted = new Set(ids);
          const at = now.toISOString();
          let before = new Map<string, string | null>();
          let written = new Set<string>();
          await manualTxnStore.updateMany(ctx, [account], (read) => {
            before = new Map(); // this may run more than once
            written = new Set();
            const book = read.get(account) ?? null;
            if (!book) return new Map();
            const next = book.rows.map((r) => {
              if (!wanted.has(r.id)) return r;
              before.set(r.id, r.category);
              if (norm(r.category) === words || stale(r.id, r.category)) return r;
              written.add(r.id);
              return { ...r, category: words, updated_at: at };
            });
            return written.size > 0 ? new Map([[account, { ...book, rows: next }]]) : new Map();
          });
          for (const id of ids) {
            if (!before.has(id)) refuse(id, 'gone', GONE);
            else if (written.has(id)) {
              results.set(id, { transaction_id: id, status: 'saved' });
              entries.set(id, { kind: 'row', transaction_id: id, account_id: account, before: before.get(id) ?? null, after: words });
            } else if (norm(before.get(id)) === words) results.set(id, { transaction_id: id, status: 'unchanged' });
            else refuse(id, 'changed', RECAT, { now: before.get(id) ?? null });
          }
        },
      })),
    ];
    complete = await inSteps(steps, anySaved, notReached);
    // Each approval holds the category chosen, best effort as in
    // app/api/recategorize: an approval left as it was is undone by putting
    // the category back alone.
    if (chosen !== null && entries.size > 0) await noteApprovals(ctx, entries, rows, chosen);
    for (const id of rows.keys()) {
      const e = entries.get(id);
      if (e) undo.push(e);
    }
  } else {
    const fields = ask.action === 'exclude' || ask.action === 'include' ? 'exclusion' : 'tags';
    let change: AnnotationChange;
    let add: string[] = [];
    if (ask.action === 'exclude' || ask.action === 'include') change = { excluded: ask.action === 'exclude' };
    else {
      // The tags as they are, once for every row (lib/annotate.ts does this
      // for one): a tag put on must exist, a tag being deleted is dropped.
      await finishDeleting(ctx);
      add = ask.action === 'add_tags' ? [...ask.tag_ids] : [];
      if (ask.action === 'add_tags' && ask.new_tag !== undefined) {
        const made = await ensureTag(ctx, { name: ask.new_tag });
        if (made.created) created = made.tag;
        if (!add.includes(made.tag.id)) add.push(made.tag.id);
      }
      const tagSet = await readTagSet(ctx);
      const liveTags = liveTagIds(tagSet);
      const gone = new Set(tagSet?.deleting ?? []);
      if (add.some((id) => !liveTags.has(id))) throw new BulkError(TAG_GONE, 404);
      // Taking off a tag that no longer exists changes nothing.
      const off = ask.action === 'remove_tags' ? ask.tag_ids.filter((id) => liveTags.has(id)) : [];
      change = { ...(add.length > 0 ? { add } : {}), ...(off.length > 0 ? { remove: off } : {}), ...(gone.size > 0 ? { gone } : {}) };
    }
    const asAsked = (r: TxnAnnotation | null): boolean => {
      if (change.excluded !== undefined) return r?.excluded === change.excluded;
      if (change.add) return change.add.every((t) => r?.tags?.includes(t));
      return (change.remove ?? []).every((t) => r?.untagged?.includes(t));
    };
    const saved = new Map<string, TxnAnnotation>();
    const before = new Map<string, TxnAnnotation | null>();
    let count = await txnAnnotationStore.count(ctx);
    const steps = chunks(live, MANY_AT_ONCE).map((chunk) => ({
      ids: chunk,
      run: async () => {
        let ids = chunk;
        while (ids.length > 0) {
          let outcome = new Map<string, { saved: TxnAnnotation; before: TxnAnnotation | null } | 'unchanged' | 'full' | { tooMany: string }>();
          let fresh = 0;
          try {
            const these = ids;
            await txnAnnotationStore.updateMany(ctx, these, (current) => {
              outcome = new Map(); // this may run more than once
              fresh = 0;
              const next = new Map<string, TxnAnnotation | null>();
              for (const id of these) {
                const cur = current.get(id) ?? null;
                if (asAsked(cur)) {
                  outcome.set(id, 'unchanged');
                  continue;
                }
                if (cur === null && count + fresh >= MAX_ANNOTATIONS) {
                  outcome.set(id, 'full');
                  continue;
                }
                let rec: TxnAnnotation;
                try {
                  rec = changedRecord(cur, change, now);
                } catch (err) {
                  if (!(err instanceof AnnotationError)) throw err;
                  outcome.set(id, { tooMany: err.message });
                  continue;
                }
                if (cur === null) fresh++;
                next.set(id, rec);
                outcome.set(id, { saved: rec, before: cur });
              }
              return next;
            });
          } catch (err) {
            // A record that can't be read fails its own row, not its fifteen
            // neighbours: the rest are tried again without it.
            if (!(err instanceof UnreadableEntriesError)) throw err;
            const bad = new Set([...err.unreadable, ...err.unrecognised].filter((id) => ids.includes(id)));
            if (bad.size === 0) throw err;
            for (const id of bad) refuse(id, 'unreadable', UNREADABLE);
            ids = ids.filter((id) => !bad.has(id));
            continue;
          }
          count += fresh;
          for (const [id, o] of outcome) {
            if (o === 'unchanged') results.set(id, { transaction_id: id, status: 'unchanged' });
            else if (o === 'full') refuse(id, 'full', new TooManyAnnotationsError().message);
            else if ('tooMany' in o) refuse(id, 'too_many', o.tooMany);
            else {
              results.set(id, { transaction_id: id, status: 'saved' });
              saved.set(id, o.saved);
              before.set(id, o.before);
            }
          }
          ids = [];
        }
      },
    }));
    complete = await inSteps(steps, anySaved, notReached);
    // A tag deleted while this put it on: taken back off, as lib/annotate.ts
    // does for one row, so no record ends holding it.
    if (add.length > 0 && saved.size > 0) {
      try {
        const nowLive = liveTagIds(await readTagSet(ctx));
        const dropped = add.filter((id) => !nowLive.has(id));
        if (dropped.length > 0) {
          for (const id of saved.keys()) {
            const stripped = await stripTags(ctx, id, dropped);
            if (stripped) saved.set(id, stripped);
            else saved.delete(id); // nothing left to say: an Undo has nothing to put back
          }
        }
      } catch (err) {
        console.warn('bulk edit: a deleted tag was not taken back off', loggable(err));
      }
    }
    for (const id of rows.keys()) {
      const rec = saved.get(id);
      if (rec) undo.push({ kind: 'said', transaction_id: id, fields, before: saidFields(before.get(id) ?? null, fields), after: annotationFingerprint(rec) });
    }
  }

  return {
    results: [...rows.keys()].map((id) => results.get(id) ?? { transaction_id: id, status: 'not_reached' as const }),
    undo,
    ...(created ? { created_tag: created } : {}),
    ...(complete ? {} : { incomplete: true as const }),
  };
}

/** Each saved row's approval, where it has one in another category, made to
 *  hold the one chosen; what changed is kept on its row's Undo. */
async function noteApprovals(ctx: Ctx, entries: Map<string, Extract<UndoEntry, { kind: 'override' | 'row' }>>, rows: Map<string, BulkRow>, chosen: string): Promise<void> {
  const byApproval = new Map<string, string>();
  for (const id of entries.keys()) byApproval.set(rows.get(id)!.review_via ?? id, id);
  // An approval that can't be read is left as it is, alone, as recategorize
  // leaves one row's.
  let ids = [...byApproval.keys()];
  let held = new Map<string, Approval>();
  try {
    for (;;) {
      try {
        held = await approvalStore.getMany(ctx, ids);
        break;
      } catch (err) {
        if (!(err instanceof UnreadableEntriesError)) throw err;
        const bad = new Set([...err.unreadable, ...err.unrecognised]);
        if (!ids.some((id) => bad.has(id))) throw err;
        ids = ids.filter((id) => !bad.has(id));
      }
    }
  } catch (err) {
    console.warn('bulk edit: the approvals were left as they were', loggable(err));
    return;
  }
  const moving = [...held].filter(([, a]) => a.category_id !== chosen).map(([id]) => id);
  for (const chunk of chunks(moving, MANY_AT_ONCE)) {
    try {
      let was = new Map<string, string | null>();
      await approvalStore.updateMany(ctx, chunk, (current) => {
        was = new Map(); // this may run more than once
        const next = new Map<string, Approval | null>();
        for (const [id, a] of current) {
          if (!a || a.category_id === chosen) continue;
          was.set(id, a.category_id);
          next.set(id, { ...a, category_id: chosen });
        }
        return next;
      });
      for (const [id, before] of was) entries.get(byApproval.get(id)!)!.approval = { id, before, after: chosen };
    } catch (err) {
      console.warn('bulk edit: some approvals were left as they were', loggable(err));
    }
  }
}

/** What sealUndo writes first, so a value sealed for anything else, or for
 *  another container (a value under the deployment's own key opens in any),
 *  never reads as this container's Undo. */
const ticketHead = (ctx: Ctx) => `nya:bulk-undo:1 ${ctx.container}\n`;
const TICKET_UNREADABLE = 'That Undo can’t be read, so nothing was changed. Change the transactions back from their rows.';

/** An Undo sealed for the page to keep (see the header): only this container
 *  takes it, and nothing but this module makes one. */
export function sealUndo(ctx: Ctx, entries: UndoEntry[]): Promise<string> {
  return encrypt(ctx, ticketHead(ctx) + JSON.stringify(entries));
}

/** What sealUndo sealed, parsed, for the route to check: BulkError when it
 *  isn't one (made up, garbled, or another container's). */
export async function openUndo(ctx: Ctx, ticket: string): Promise<unknown> {
  let text: string;
  try {
    text = await decrypt(ctx, ticket);
  } catch (err) {
    if (err instanceof DecryptFailedError || err instanceof MalformedCiphertextError || err instanceof UnknownKeyError || err instanceof KeyNotForContainerError) {
      throw new BulkError(TICKET_UNREADABLE);
    }
    throw err;
  }
  const head = ticketHead(ctx);
  if (!text.startsWith(head)) throw new BulkError(TICKET_UNREADABLE);
  try {
    return JSON.parse(text.slice(head.length));
  } catch {
    throw new BulkError(TICKET_UNREADABLE);
  }
}

/** Undoes a change to many transactions (see the header). */
export async function undoBulkEdit(ctx: Ctx, entries: UndoEntry[], now: Date = new Date()): Promise<UndoDone> {
  const order: string[] = [];
  const byId = new Map<string, UndoEntry>();
  for (const e of entries) {
    if (byId.has(e.transaction_id)) continue;
    byId.set(e.transaction_id, e);
    order.push(e.transaction_id);
  }
  if (order.length === 0) throw new BulkError('Say what to undo');
  if (order.length > MAX_BULK) throw new BulkError(`At most ${MAX_BULK} transactions can be undone at once.`);
  const results = new Map<string, UndoResult>();
  const changed = (id: string) => results.set(id, { transaction_id: id, status: 'refused', reason: 'changed', message: CHANGED_SINCE });
  const anyDone = () => [...results.values()].some((r) => r.status === 'restored');
  const notReached = (id: string) => {
    if (!results.has(id)) results.set(id, { transaction_id: id, status: 'not_reached' });
  };

  const overrides = order.flatMap((id) => {
    const e = byId.get(id)!;
    return e.kind === 'override' ? [e] : [];
  });
  const books = new Map<string, Extract<UndoEntry, { kind: 'row' }>[]>();
  const said: Extract<UndoEntry, { kind: 'said' }>[] = [];
  for (const id of order) {
    const e = byId.get(id)!;
    if (e.kind === 'row') books.set(e.account_id, [...(books.get(e.account_id) ?? []), e]);
    if (e.kind === 'said') said.push(e);
  }

  const steps = [
    {
      ids: overrides.map((e) => e.transaction_id),
      run: async () => {
        const want = new Map(overrides.map((e) => [e.transaction_id, e]));
        const done = await changeOverrides(ctx, [...want.keys()], (current) => {
          const next = new Map<string, string | null>();
          for (const [id, own] of current) {
            const e = want.get(id)!;
            if (own === e.after && own !== e.before) next.set(id, e.before);
          }
          return next;
        });
        for (const id of done.unreadable) results.set(id, { transaction_id: id, status: 'refused', reason: 'unreadable', message: UNREADABLE });
        for (const [id, own] of done.before) {
          if (done.written.has(id)) results.set(id, { transaction_id: id, status: 'restored' });
          else if (own === want.get(id)!.before) results.set(id, { transaction_id: id, status: 'already' });
          else changed(id);
        }
        if (done.written.size > 0) await clearTransactionsCache(ctx);
      },
    },
    ...[...books].map(([account, list]) => ({
      ids: list.map((e) => e.transaction_id),
      run: async () => {
        const want = new Map(list.map((e) => [e.transaction_id, e]));
        const at = now.toISOString();
        let seen = new Map<string, string | null>();
        let written = new Set<string>();
        await manualTxnStore.updateMany(ctx, [account], (read) => {
          seen = new Map(); // this may run more than once
          written = new Set();
          const book = read.get(account) ?? null;
          if (!book) return new Map();
          const next = book.rows.map((r) => {
            const e = want.get(r.id);
            if (!e) return r;
            seen.set(r.id, r.category);
            if (r.category !== e.after || r.category === e.before) return r;
            written.add(r.id);
            return { ...r, category: e.before, updated_at: at };
          });
          return written.size > 0 ? new Map([[account, { ...book, rows: next }]]) : new Map();
        });
        for (const [id, e] of want) {
          if (!seen.has(id)) results.set(id, { transaction_id: id, status: 'refused', reason: 'gone', message: GONE });
          else if (written.has(id)) results.set(id, { transaction_id: id, status: 'restored' });
          else if (seen.get(id) === e.before) results.set(id, { transaction_id: id, status: 'already' });
          else changed(id);
        }
      },
    })),
    ...chunks(said, MANY_AT_ONCE).map((chunk) => ({
      ids: chunk.map((e) => e.transaction_id),
      run: async () => {
        let list = chunk;
        while (list.length > 0) {
          let outcome = new Map<string, 'restored' | 'already' | 'changed'>();
          try {
            const these = list;
            await txnAnnotationStore.updateMany(
              ctx,
              these.map((e) => e.transaction_id),
              (current) => {
                outcome = new Map(); // this may run more than once
                const next = new Map<string, TxnAnnotation | null>();
                for (const e of these) {
                  const cur = current.get(e.transaction_id) ?? null;
                  if (annotationFingerprint(cur) === e.after) {
                    next.set(e.transaction_id, restored(cur, e));
                    outcome.set(e.transaction_id, 'restored');
                  } else outcome.set(e.transaction_id, sameFields(saidFields(cur, e.fields), e.before) ? 'already' : 'changed');
                }
                return next;
              }
            );
          } catch (err) {
            if (!(err instanceof UnreadableEntriesError)) throw err;
            const bad = new Set([...err.unreadable, ...err.unrecognised].filter((id) => list.some((e) => e.transaction_id === id)));
            if (bad.size === 0) throw err;
            for (const id of bad) results.set(id, { transaction_id: id, status: 'refused', reason: 'unreadable', message: UNREADABLE });
            list = list.filter((e) => !bad.has(e.transaction_id));
            continue;
          }
          for (const [id, o] of outcome) {
            if (o === 'changed') changed(id);
            else results.set(id, { transaction_id: id, status: o });
          }
          list = [];
        }
      },
    })),
  ];
  let complete = await inSteps(steps, anyDone, notReached);

  // The approvals, once their rows' categories are back: each only while it
  // still holds what the change wrote.
  const approvals = order.flatMap((id) => {
    const e = byId.get(id)!;
    const r = results.get(id);
    return e.kind !== 'said' && e.approval && (r?.status === 'restored' || r?.status === 'already') ? [{ row: id, ...e.approval }] : [];
  });
  // Whether this Undo has written anything, counted before the approvals
  // mark any row not reached: a failure after a write answers what it did.
  let wroteAny = anyDone();
  for (const chunk of chunks(approvals, MANY_AT_ONCE)) {
    let left = chunk;
    try {
      while (left.length > 0) {
        const these = left;
        try {
          let wrote = false;
          await approvalStore.updateMany(
            ctx,
            these.map((a) => a.id),
            (current) => {
              const next = new Map<string, Approval | null>();
              for (const a of these) {
                const cur = current.get(a.id) ?? null;
                // Forgotten since (Make room), already back, or changed since on
                // another device (approved again): nothing of this change's to put back.
                if (cur && cur.category_id === a.after) next.set(a.id, { ...cur, category_id: a.before });
              }
              wrote = next.size > 0; // this may run more than once
              return next;
            }
          );
          if (wrote) wroteAny = true;
          break;
        } catch (err) {
          // An approval that can't be read is left as it is, alone, as the
          // change left one; its row's category is back.
          if (!(err instanceof UnreadableEntriesError)) throw err;
          const bad = new Set([...err.unreadable, ...err.unrecognised]);
          if (!these.some((a) => bad.has(a.id))) throw err;
          console.warn('bulk undo: an approval that can’t be read was left as it is', loggable(err));
          left = these.filter((a) => !bad.has(a.id));
        }
      }
    } catch (err) {
      if (!wroteAny) throw err;
      console.error('bulk undo: approvals not put back', loggable(err));
      // Their rows' categories are back; sent again, the Undo puts these back too.
      for (const a of left) results.set(a.row, { transaction_id: a.row, status: 'not_reached' });
      complete = false;
    }
  }

  return {
    results: order.map((id) => results.get(id) ?? { transaction_id: id, status: 'not_reached' as const }),
    ...(complete ? {} : { incomplete: true as const }),
  };
}

/** The record an Undo puts back: what the change found (null: nothing was
 *  said), its own fields as they were and everything else as it is. */
function restored(current: TxnAnnotation | null, e: Extract<UndoEntry, { kind: 'said' }>): TxnAnnotation | null {
  if (e.before === null) return null;
  const rest: Record<string, unknown> = { ...(current ?? {}) };
  for (const k of SAID_FIELDS[e.fields]) delete rest[k];
  return { ...rest, ...e.before } as TxnAnnotation;
}
