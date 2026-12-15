'use client';

// What the Activity tab and the Accounts tab can change about transactions,
// kept here so the dashboard only mounts it: the quick-add form for a manual
// account (components/ManualTxnSheet.tsx), open on a new transaction or on one
// to edit, the category of any transaction (app/api/recategorize), and the
// exclude flag, the tags and the note on any transaction
// (app/api/transaction-annotations).
//
// A change shows at once. A saved row comes back from the server as the list
// shows it and goes straight in (no spinner, nothing waits on Plaid: the
// server's cache of Plaid's rows stays), and the list is then read again
// quietly in the background, kept only if nothing else changed meanwhile. A
// change that fails puts the list back as the server has it, and says why.
// A vendor's name (app/api/rename) is the exception: its sheet waits for the
// write and shows the name once saved, or says in the sheet why it wasn't.
// So does a change to many at once (app/api/transactions/bulk, the Activity
// tab's selection): its sheet waits for the answer and the list read again,
// then says what moved, so what it says and the list behind it agree.

import { useCallback, useEffect, useRef, useState, type Dispatch, type SetStateAction } from 'react';
import type { Txn } from './MonthBreakdown';
import type { ManualTxnTarget } from './ManualTxnSheet';
import type { Incomplete } from '@/lib/month-coverage';
import { noTransactionsView, type NoTransactionsView } from '@/lib/no-transactions';
import { unreadNotesOf } from '@/lib/fire/unread-notes';
import { categoryById, choiceText, groupOf, indexTaxonomy, type Taxonomy } from '@/lib/categories';
import type { Tag } from '@/lib/tags';
import type { TagChange } from './TxnTagsNote';
import { isVendorKey, MAX_VENDOR_NAME } from '@/lib/vendor-defaults';
import { localDate } from '@/lib/local-date';
import type { ExclusionUndo } from '@/lib/txn-annotations';
import type { BulkAsk, RowResult, UndoResult } from '@/lib/bulk-edit';
import type { Failure } from './bulk-words';

/** An exclusion or an include saved, for its Undo: what the server wrote over
 *  (lib/txn-annotations.ts ExclusionUndo), and how the rows it changed showed
 *  before, put back at once when it is undone. */
export type ExclusionSaved = {
  transaction_id: string;
  undo: ExclusionUndo;
  shown: ReadonlyMap<string, Pick<Txn, 'excluded' | 'excluded_by_rule' | 'split_parent'>>;
};

/** A category chosen for a transaction: one of the person's, by id, or, with
 *  no categories loaded, words (as before categories had ids). */
export type CategoryChoice = { category_id: string } | { category: string };

/**
 * What a row shows at once when a category is chosen for it, as it will be
 * filed: the category's id, name and kind, and the words it is stored as
 * (lib/categories.ts). One side of a pair Nya worked out between two SimpleFIN
 * accounts (`paired`) is a pair no more once it has a category of the
 * person's: its mark goes, with the detail the pair gave it, and its other
 * side is read again from the server (lib/manual-txns.ts).
 */
export function recategorizedRow(t: Pick<Txn, 'paired'> | undefined, choice: CategoryChoice, taxonomy: Taxonomy | null): Partial<Txn> {
  let shown: Partial<Txn> = 'category' in choice ? { category: choice.category, category_id: undefined, category_name: choice.category, category_kind: undefined } : {};
  if ('category_id' in choice && taxonomy) {
    const ix = indexTaxonomy(taxonomy);
    const c = categoryById(ix, choice.category_id);
    if (c) shown = { category: choiceText(c), category_id: c.id, category_name: c.name, category_kind: groupOf(ix, c).kind };
  }
  // The person's own now: a rule's category no longer shows (category_by_rule),
  // so the row's edit form starts from it (components/ManualTxnSheet.tsx); nor
  // does a merchant's default, nor a category offered an approved row
  // (lib/review-layer.ts), which the person's own always beats. Nor Plaid's
  // confidence in its own category, which no longer applies, so the row's
  // "Check category" goes (the server clears it too: lib/category-store.ts
  // fileRows).
  const own = { ...shown, category_by_rule: undefined, filed_by_default: undefined, review_suggestion: undefined, category_confidence: null };
  return t?.paired ? { ...own, paired: undefined, subcategory: null } : own;
}

/** What a recategorization says of the merchant, for its default
 *  (lib/vendor-defaults.ts, app/api/recategorize): its vendor key and its
 *  name as shown, when the row has a merchant (a bank's row, or one imported
 *  into a linked account), and today, the day a new default files from. */
export function merchantOf(t: Pick<Txn, 'vendor_key' | 'name'> | undefined): { vendor_key?: string; name?: string; today?: string } {
  if (!t || !isVendorKey(t.vendor_key)) return {};
  return { vendor_key: t.vendor_key, name: t.name.slice(0, MAX_VENDOR_NAME), today: localDate() };
}

/** Where the approval a row holds is kept when it isn't under the row's own
 *  id (`review_via`: the pending transaction it replaced, or the row imported
 *  from a file it stands for), so the category chosen is the one it holds. */
export function approvalViaOf(t: Pick<Txn, 'review_via'> | undefined): { review_via?: string } {
  return t?.review_via ? { review_via: t.review_via } : {};
}

/** Newest first, as /api/transactions orders them; the sort is stable. */
function newestFirst(a: Txn, b: Txn): number {
  if (a.date !== b.date) return a.date < b.date ? 1 : -1;
  const at = a.datetime ?? '';
  const bt = b.datetime ?? '';
  return at < bt ? 1 : at > bt ? -1 : 0;
}

/**
 * A manual row as the form's save answered it, shown until the list is read
 * again: the answer is the row as stored, without what the read layer puts on
 * it (lib/txn-layers.ts), so that is kept from the row it replaces: its tags,
 * the rules that match it, its exclusion, whether it has receipts (#47), and
 * a rule's category or name where the save left the row without one of its
 * own.
 */
export function withLayersOf(saved: Txn, prev: Txn): Txn {
  const row: Txn = { ...saved, excluded: prev.excluded, excluded_by_rule: prev.excluded_by_rule, tags: prev.tags, rule_ids: prev.rule_ids, attached: prev.attached, attached_on: prev.attached_on };
  if (prev.category_by_rule && (saved.category ?? null) === null) {
    Object.assign(row, {
      category: prev.category,
      category_id: prev.category_id,
      category_name: prev.category_name,
      category_kind: prev.category_kind,
      category_by_rule: true,
    });
  }
  if (prev.name_before_rules !== undefined && saved.name === prev.name_before_rules) {
    row.name = prev.name;
    row.name_before_rules = prev.name_before_rules;
  }
  for (const k of ['excluded', 'excluded_by_rule', 'tags', 'rule_ids', 'attached', 'attached_on'] as const) if (row[k] === undefined) delete row[k];
  return row;
}

/** What a save or delete in the quick-add form did. */
/** A change to many (app/api/transactions/bulk) as answered: each row's
 *  result and the sealed Undo to send back as it is (null when nothing was
 *  saved, or when it couldn't be kept: `undo_unavailable`); or not gone
 *  through (`Failure`: refused whole with the server's words, nothing
 *  written; not reached; or answered unreadably). */
export type BulkAnswer = { ok: true; results: RowResult[]; undo: string | null; undo_unavailable?: true; incomplete?: true } | ({ ok: false } & Failure);
/** Its Undo as answered: each row's result; or not gone through. */
export type BulkUndoAnswer = { ok: true; results: UndoResult[]; incomplete?: true } | ({ ok: false } & Failure);

export type TxnSaved = {
  /** The balance moved too. */
  balanceChanged: boolean;
  /** The row as saved, as the list shows it. */
  transaction?: Txn;
  /** The id of a row deleted. */
  removed?: string;
};

export function useTransactionEdits({
  txns,
  setTxns,
  setTxnNotes,
  setTxnAside,
  setTxnUnread,
  setTxnIncomplete,
  setTxnWithout,
  loadTransactions,
  loadNetWorth,
  requestBackfill,
  taxonomy = null,
  onTagMade,
  onAnswer,
}: {
  txns: Txn[] | null;
  setTxns: Dispatch<SetStateAction<Txn[] | null>>;
  setTxnNotes: Dispatch<SetStateAction<string[]>>;
  /** What only the list says, beside the notes (the answer's `aside_notes`). */
  setTxnAside?: Dispatch<SetStateAction<string[]>>;
  /** Of the notes, those that say transactions couldn't all be read (the
   *  answer's `unread_notes`, lib/fire/unread-notes.ts unreadNotesOf). */
  setTxnUnread?: Dispatch<SetStateAction<string[]>>;
  /** The institutions whose rows aren't all in the list (/api/transactions). */
  setTxnIncomplete: Dispatch<SetStateAction<Incomplete[]>>;
  /** The connections that bring in no transactions, as the same answer says
   *  (lib/no-transactions.ts). */
  setTxnWithout?: (view: NoTransactionsView) => void;
  loadTransactions: () => unknown;
  loadNetWorth: (force?: boolean) => Promise<unknown>;
  requestBackfill: (reload: () => void) => void;
  /** The person's categories, for a choice to show at once as it will be
   *  filed (components/categories-state.ts). */
  taxonomy?: Taxonomy | null;
  /** A tag made on a transaction as it was typed, for the list of tags
   *  (components/tags-state.ts). */
  onTagMade?: (tag: Tag) => void;
  /** Each answer of /api/transactions read quietly, for what else it says
   *  (shared expenses' `shared_expenses`, components/SharedExpensesCard.tsx). */
  onAnswer?: (data: Record<string, unknown>) => void;
}) {
  const [sheet, setSheet] = useState<ManualTxnTarget | null>(null);
  // Why the last change didn't save, shown on the Activity tab until the next
  // one does.
  const [error, setError] = useState<string | null>(null);
  // Counts every change made here, so a background read that started before
  // one isn't kept over it.
  const changes = useRef(0);
  // The list as last rendered, for the account a manual row is on.
  const current = useRef(txns);
  useEffect(() => {
    current.current = txns;
  }, [txns]);

  /** The form on a new transaction, on `account_id` when it is opened from an
   *  account's card. */
  const openAdd = useCallback((account_id: string | null = null) => setSheet({ mode: 'add', account_id }), []);
  const openEdit = useCallback((txn: Txn) => setSheet({ mode: 'edit', txn }), []);
  const closeSheet = useCallback(() => setSheet(null), []);

  /** The list read again without a spinner, kept only if nothing changed here
   *  meanwhile (else the newer change, already shown, stands). Resolves
   *  whether it was kept. */
  const readQuietly = useCallback(async (): Promise<boolean> => {
    const at = changes.current;
    try {
      const res = await fetch('/api/transactions');
      if (!res.ok) return false;
      const data = await res.json();
      if (changes.current !== at || !Array.isArray(data?.transactions)) return false;
      setTxns(data.transactions);
      setTxnNotes(Array.isArray(data.notes) ? data.notes : []);
      setTxnAside?.(Array.isArray(data.aside_notes) ? data.aside_notes : []);
      setTxnUnread?.(unreadNotesOf(data));
      setTxnIncomplete(Array.isArray(data.incomplete) ? data.incomplete : []);
      setTxnWithout?.(noTransactionsView(data));
      onAnswer?.(data);
      return true;
    } catch {
      // The list shown is the server's answer to the save; the next load reads it again.
      return false;
    }
  }, [setTxns, setTxnNotes, setTxnAside, setTxnUnread, setTxnIncomplete, setTxnWithout, onAnswer]);
  const refreshQuietly = useCallback(async () => {
    await readQuietly();
  }, [readQuietly]);

  /** After a save or delete: the row in the list, or out of it, at once, and
   *  when the balance moved too, net worth as after the account's Update form:
   *  a forced load records today's balance in the real history, then the
   *  estimate the save marked stale is rebuilt. */
  const onSaved = useCallback(
    async ({ balanceChanged, transaction, removed }: TxnSaved) => {
      changes.current++;
      if (transaction) {
        setTxns((prev) => {
          if (!prev) return prev;
          const i = prev.findIndex((x) => x.transaction_id === transaction.transaction_id);
          // What the read layer put on the row is the list's: the form's
          // answer doesn't carry it (withLayersOf).
          const row = i >= 0 ? withLayersOf(transaction, prev[i]) : transaction;
          const next = i >= 0 ? prev.map((x, j) => (j === i ? row : x)) : [...prev, row];
          return next.sort(newestFirst);
        });
      }
      if (removed) setTxns((prev) => (prev ? prev.filter((x) => x.transaction_id !== removed) : prev));
      if (!transaction && !removed) loadTransactions();
      else void refreshQuietly();
      if (balanceChanged) {
        await loadNetWorth(true);
        requestBackfill(() => loadNetWorth());
      }
    },
    [setTxns, loadTransactions, refreshQuietly, loadNetWorth, requestBackfill]
  );

  /** A tag or a note refused, with nothing left on screen of it: why, and the
   *  list read again quietly as the server has it, so the sheet it was made
   *  in stays open to say so. */
  const refused = useCallback(
    async (res: Response | null, fallback: string) => {
      const data = res ? await res.json().catch(() => null) : null;
      setError(res ? (data?.error ?? fallback) : 'Could not reach the server.');
      if (res) void refreshQuietly();
    },
    [refreshQuietly]
  );

  /** A change shown at once that the server refused or never got: the list as
   *  the server has it, and why. */
  const undo = useCallback(
    async (res: Response | null, fallback: string) => {
      const data = res ? await res.json().catch(() => null) : null;
      setError(res ? (data?.error ?? fallback) : 'Could not reach the server.');
      loadTransactions();
    },
    [loadTransactions]
  );

  /** A new category for one transaction: Plaid's is overridden, a manual
   *  row's is changed on the row (sent with its account, so the server reads
   *  only that book). Shown at once as it will be filed: the category's id,
   *  name and kind, and the words it is stored as (lib/categories.ts).
   *  Resolves true once the server has it, so a sheet says it was kept only
   *  then. */
  const recategorize = useCallback(
    async (transaction_id: string, choice: CategoryChoice): Promise<boolean> => {
      setError(null);
      changes.current++;
      const t = current.current?.find((x) => x.transaction_id === transaction_id);
      const shown = recategorizedRow(t, choice, taxonomy);
      setTxns((prev) => (prev ? prev.map((x) => (x.transaction_id === transaction_id ? { ...x, ...shown } : x)) : prev));
      let res: Response | null = null;
      try {
        res = await fetch('/api/recategorize', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          // With its merchant, a category chosen by id counts toward the merchant's default.
          body: JSON.stringify({
            transaction_id,
            ...choice,
            ...(t?.source && t.account_id ? { account_id: t.account_id } : {}),
            ...('category_id' in choice ? { ...merchantOf(t), ...approvalViaOf(t) } : {}),
          }),
        });
        if (res.ok) {
          // Its other side, a pair no more, as the server now shows it.
          if (t?.paired) void refreshQuietly();
          return true;
        }
      } catch {
        res = null;
      }
      await undo(res, 'Could not change the category. Please try again.');
      return false;
    },
    [setTxns, undo, taxonomy, refreshQuietly]
  );

  /** Leaves a transaction out of budgets and reports, or puts it back: shown at
   *  once, so every total follows (lib/spending.ts). Resolves once the server
   *  has it: with what its Undo needs (undoExcluded), or true when it changed
   *  nothing to undo; false when refused. */
  const toggleExcluded = useCallback(
    async (t: Txn, excluded: boolean): Promise<ExclusionSaved | boolean> => {
      setError(null);
      changes.current++;
      // How the rows it changes show now, for its Undo.
      const shown = new Map<string, Pick<Txn, 'excluded' | 'excluded_by_rule' | 'split_parent'>>();
      for (const x of current.current ?? []) {
        if (x.transaction_id === t.transaction_id || (x.split_of === t.transaction_id && x.split_parent)) {
          shown.set(x.transaction_id, { excluded: x.excluded, excluded_by_rule: x.excluded_by_rule, split_parent: x.split_parent });
        }
      }
      // The person's choice now decides, over a rule's hide either way; on a
      // split transaction, every part (one left out on its own stays out).
      setTxns((prev) =>
        prev
          ? prev.map((x) =>
              x.transaction_id === t.transaction_id
                ? { ...x, excluded: excluded ? true : undefined, excluded_by_rule: undefined }
                : x.split_of === t.transaction_id && x.split_parent
                  ? {
                      ...x,
                      excluded: excluded || x.split_excluded ? true : undefined,
                      excluded_by_rule: undefined,
                      split_parent: { ...x.split_parent, excluded: excluded ? true : undefined, excluded_by_rule: undefined },
                    }
                  : x
            )
          : prev
      );
      let res: Response | null = null;
      try {
        res = await fetch('/api/transaction-annotations', {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ transaction_id: t.transaction_id, excluded }),
        });
        if (res.ok) {
          const data = await res.json().catch(() => null);
          const u = data?.undo;
          return u && typeof u === 'object' && 'after' in u && 'before' in u ? { transaction_id: t.transaction_id, undo: u as ExclusionUndo, shown } : true;
        }
      } catch {
        res = null;
      }
      await undo(res, 'Could not save that. Please try again.');
      return false;
    },
    [setTxns, undo]
  );

  /** Undoes an exclusion or an include exactly (app/api/transaction-annotations,
   *  PUT). Once the server has it, its rows show as they did before (unless
   *  another change was made to the list meanwhile), and the list is read
   *  again, where a rule's hide applies once more; it resolves null then.
   *  Refused, it resolves what went wrong, for the sheet to say beside its
   *  Undo, which nothing on screen changed for: the list is read again
   *  quietly as the server has it, never with the spinner that would close
   *  the sheet. */
  const undoExcluded = useCallback(
    async (saved: ExclusionSaved): Promise<string | null> => {
      setError(null);
      const at = ++changes.current;
      let res: Response | null = null;
      try {
        res = await fetch('/api/transaction-annotations', {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ transaction_id: saved.transaction_id, undo: saved.undo }),
        });
        if (res.ok) {
          // A change made meanwhile shows as it is; the read below has both.
          if (changes.current === at) {
            changes.current++;
            setTxns((prev) =>
              prev
                ? prev.map((x) => {
                    const was = saved.shown.get(x.transaction_id);
                    if (!was) return x;
                    const row: Txn = { ...x, ...was };
                    for (const k of ['excluded', 'excluded_by_rule', 'split_parent'] as const) if (row[k] === undefined) delete row[k];
                    return row;
                  })
                : prev
            );
          }
          void refreshQuietly();
          return null;
        }
      } catch {
        res = null;
      }
      if (!res) return 'Could not reach the server. Check your connection and press Undo again.';
      const data = await res.json().catch(() => null);
      void refreshQuietly();
      return typeof data?.error === 'string' ? data.error : 'Could not undo that. Please try again.';
    },
    [setTxns, refreshQuietly]
  );

  /** What a change to a row's record sends: a manual row's account, so the
   *  server reads only that book when the note is the row's own. */
  const target = (t: Txn) => ({ transaction_id: t.transaction_id, ...(t.source && t.account_id ? { account_id: t.account_id } : {}) });

  /** Puts tags on a transaction or takes them off (by id), or one typed by
   *  name, made if no tag has it: shown at once, a new tag once the server
   *  has made it. Resolves true once the server has it. */
  const changeTags = useCallback(
    async (t: Txn, change: TagChange): Promise<boolean> => {
      setError(null);
      changes.current++;
      const add = change.add ?? [];
      const remove = change.remove ?? [];
      setTxns((prev) =>
        prev
          ? prev.map((x) => {
              // A split transaction's parts carry its tags.
              if (x.transaction_id !== t.transaction_id && x.split_of !== t.transaction_id) return x;
              const tags = [...(x.tags ?? []).filter((id) => !remove.includes(id)), ...add.filter((id) => !(x.tags ?? []).includes(id))];
              return { ...x, tags: tags.length > 0 ? tags : undefined };
            })
          : prev
      );
      // Which of them each row had, to take back exactly this change if refused.
      const had = new Map((current.current ?? []).filter((x) => x.transaction_id === t.transaction_id || x.split_of === t.transaction_id).map((x) => [x.transaction_id, new Set(x.tags ?? [])]));
      let res: Response | null = null;
      try {
        res = await fetch('/api/transaction-annotations', {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            ...target(t),
            ...(add.length ? { add_tags: add } : {}),
            ...(remove.length ? { remove_tags: remove } : {}),
            ...(change.newTag ? { new_tag: change.newTag } : {}),
          }),
        });
        if (res.ok) {
          const data = await res.json().catch(() => null);
          const made: Tag | undefined = data?.created_tag;
          // The tag typed: made now, or found under that name in any case.
          const put = change.newTag && Array.isArray(data?.tags) ? (data.tags as string[]).filter((id) => !add.includes(id)) : [];
          if (made) onTagMade?.(made);
          if (put.length > 0) {
            setTxns((prev) =>
              prev
                ? prev.map((x) =>
                    x.transaction_id === t.transaction_id || x.split_of === t.transaction_id ? { ...x, tags: [...new Set([...(x.tags ?? []), ...put])] } : x
                  )
                : prev
            );
          }
          return true;
        }
      } catch {
        res = null;
      }
      // Refused: this change taken back, row by row (one made since stays),
      // and the list read again quietly, so the sheet stays open to say why
      // with the field as it was (a read with the spinner closes it).
      setTxns((prev) =>
        prev
          ? prev.map((x) => {
              const before = had.get(x.transaction_id);
              if (!before) return x;
              const tags = [...(x.tags ?? []).filter((id) => !add.includes(id) || before.has(id)), ...remove.filter((id) => before.has(id) && !(x.tags ?? []).includes(id))];
              return { ...x, tags: tags.length > 0 ? tags : undefined };
            })
          : prev
      );
      await refused(res, 'Could not change its tags. Please try again.');
      return false;
    },
    [setTxns, refused, onTagMade]
  );

  /** Saves a transaction's note, or clears it: one entered by hand or
   *  imported into a manual account, on the row itself; any other (a bank's,
   *  one SimpleFIN brought, one imported into a linked account), beside it.
   *  Shown at once. Resolves true once the server has it. */
  const saveNote = useCallback(
    async (t: Txn, note: string): Promise<boolean> => {
      setError(null);
      changes.current++;
      let res: Response | null = null;
      try {
        res = await fetch('/api/transaction-annotations', {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ ...target(t), note }),
        });
        if (res.ok) {
          // Shown once the server has it, so a refusal has nothing to put
          // back and the editor keeps what was typed. A split transaction's
          // note is its own, kept beside its parts' (split_parent).
          setTxns((prev) =>
            prev
              ? prev.map((x) =>
                  x.transaction_id === t.transaction_id
                    ? { ...x, note: note || (x.source ? null : undefined) }
                    : x.split_of === t.transaction_id && x.split_parent
                      ? { ...x, split_parent: { ...x.split_parent, note: note || (x.source ? null : undefined) } }
                      : x
                )
              : prev
          );
          return true;
        }
      } catch {
        res = null;
      }
      await refused(res, 'Could not save the note. Please try again.');
      return false;
    },
    [setTxns, refused]
  );

  /** Renames a vendor on every transaction from it (app/api/rename), or with
   *  an empty name clears the rename back to the bank's. Shown only once the
   *  server has it, so a refusal leaves nothing to put back. Resolves null once
   *  saved, else what went wrong, for the Rename vendor sheet to say while it
   *  is still open (docs/design/guidelines.md#after-save). */
  const rename = useCallback(
    async (vendor_key: string, name: string): Promise<string | null> => {
      let res: Response;
      try {
        res = await fetch('/api/rename', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ vendor_key, name }),
        });
      } catch {
        return 'Could not reach the server.';
      }
      if (!res.ok) {
        // A store that can't be reached says why (lib/data-ctx.ts); the rest are Nya's.
        const data = res.status === 503 ? await res.json().catch(() => null) : null;
        return typeof data?.error === 'string' ? data.error : 'Could not rename this vendor. Please try again.';
      }
      changes.current++;
      // The person's name is shown as typed, never reworded as the bank's text
      // would be. A rename cleared: the bank's names, which only the server has.
      if (name) setTxns((prev) => (prev ? prev.map((t) => (t.vendor_key === vendor_key ? { ...t, name, name_from_bank: undefined } : t)) : prev));
      else loadTransactions();
      return null;
    },
    [setTxns, loadTransactions]
  );

  /** After a change to many: the list as the server now has it, read
   *  quietly, or with the spinner if that read wasn't kept, so what the
   *  sheet says next (what they file under now, which have left the list)
   *  is read from the rows as saved. */
  const settleBulk = useCallback(async () => {
    changes.current++;
    if (!(await readQuietly())) await Promise.resolve(loadTransactions());
  }, [readQuietly, loadTransactions]);

  /** One change to many transactions (app/api/transactions/bulk): sent,
   *  then the list read again, then answered. A tag made as typed joins the
   *  list of tags. Refused whole by the route, nothing was written; not
   *  reached, it may have been, so the list is read again. */
  const bulkEdit = useCallback(
    async (ask: BulkAsk): Promise<BulkAnswer> => {
      setError(null);
      changes.current++;
      let res: Response;
      try {
        res = await fetch('/api/transactions/bulk', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(ask) });
      } catch {
        await settleBulk();
        return { ok: false, error: null };
      }
      const data = await res.json().catch(() => null);
      // Refused by the route, in its words: nothing was written. Any other
      // failure (a timeout on the way, an answer that can't be read) may
      // have come after a write, so the list is read again.
      if (!res.ok && typeof data?.error === 'string') return { ok: false, error: data.error };
      if (!res.ok || !data || !Array.isArray(data.results)) {
        await settleBulk();
        return { ok: false, error: null, unread: true };
      }
      if (data.created_tag) onTagMade?.(data.created_tag as Tag);
      await settleBulk();
      return {
        ok: true,
        results: data.results as RowResult[],
        undo: typeof data.undo === 'string' ? data.undo : null,
        ...(data.undo_unavailable === true ? { undo_unavailable: true as const } : {}),
        ...(data.incomplete === true ? { incomplete: true as const } : {}),
      };
    },
    [settleBulk, onTagMade]
  );

  /** A change to many undone, by the Undo its answer carried, sent back as
   *  it came: then the list read again, then answered. */
  const undoBulk = useCallback(
    async (undo: string): Promise<BulkUndoAnswer> => {
      setError(null);
      changes.current++;
      let res: Response;
      try {
        res = await fetch('/api/transactions/bulk', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ undo }) });
      } catch {
        await settleBulk();
        return { ok: false, error: null };
      }
      const data = await res.json().catch(() => null);
      if (!res.ok && typeof data?.error === 'string') return { ok: false, error: data.error };
      await settleBulk();
      if (!res.ok || !data || !Array.isArray(data.results)) return { ok: false, error: null, unread: true };
      return { ok: true, results: data.results as UndoResult[], ...(data.incomplete === true ? { incomplete: true as const } : {}) };
    },
    [settleBulk]
  );

  return { sheet, openAdd, openEdit, closeSheet, onSaved, recategorize, toggleExcluded, undoExcluded, changeTags, saveNote, rename, bulkEdit, undoBulk, error, refresh: refreshQuietly };
}
