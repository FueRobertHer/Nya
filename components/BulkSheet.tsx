'use client';

// The selection's sheet (the bulk actions canvas, boards B1 to D2): Edit in
// the selection bar opens it on what is selected on Activity's Transactions
// (components/MonthBreakdown.tsx). Its actions are rows, as a transaction's
// sheet's are. Change category, Add a tag and Remove a tag open a level of
// it, whose footer says what the action will move before Cancel and the
// action; Exclude, Include and Approve act at once, each row saying what it
// does. One request takes up to 500 (lib/bulk-limit.ts); past that the
// actions wait for a narrower list.
//
// Once saved, the sheet is back on its first level: a done notice first,
// focused, saying what moved, with an Undo under it that puts each row back
// exactly as it was (app/api/transactions/bulk), and the rows it couldn't
// change named, with why (D1). The selection stays, so another action can
// follow; a row the change took out of the list leaves the selection too,
// and the sheet says so (C4). After Change category, when every row changed
// has the same name for rules, the transaction sheet's offer to make a rule
// of it; once one is saved, Undo goes, since with the rule in place it could
// no longer put the rows back as they showed (canvas question 4). Approve is
// the review queue's own (components/review-state.ts), with its Undo.
//
// What it waits on: each action and Undo waits for its answer and the list
// read again (components/transaction-edits.ts bulkEdit), so what it says and
// the list behind it agree. A request refused whole stays where it was made
// and says why there, focus on the action (D2). No merchant votes: one
// selection never moves a merchant's default (canvas question 3).

import { useCallback, useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { Sheet, type SheetLevel } from './Sheet';
import { Notice } from './TotalCaveats';
import { ALERT, LevelWord } from './ConnectionStatus';
import CategoryPicker from './CategoryPicker';
import ActionRows, { type SheetAction } from './ActionRows';
import { draftFromTxn, type RuleDraft } from './rules-state';
import type { ApprovalTicket, ReviewControls } from './review-state';
import type { BulkAnswer, BulkUndoAnswer } from './transaction-edits';
import type { Txn } from './MonthBreakdown';
import { nameForRules } from './txn-words';
import {
  addPreview,
  approveSub,
  categoryIntro,
  categoryOf,
  categoryPreview,
  doneWords,
  exclusionRows,
  failedWords,
  leftWords,
  notReachedWords,
  nowWords,
  removePreview,
  rowsNamed,
  rowWords,
  refusalWords,
  ruleSavedWords,
  selectionLine,
  splitsSkipped,
  tagsOn,
  tagsOnWords,
  transactionsWord,
  undoneWords,
  undoFailedWords,
  undoNotReachedWords,
  undoRefusalWords,
  andList,
  type BulkKind,
} from './bulk-words';
import { MAX_BULK } from '@/lib/bulk-limit';
import { needsReview } from '@/lib/review-layer';
import { displayName, type Taxonomy } from '@/lib/categories';
import { cleanTagName, tagNameKey, TAG_NAME_MAX, type Tag } from '@/lib/tags';
import type { BulkAsk, BulkRow } from '@/lib/bulk-edit';

/** A level of the sheet: an action's form, or a rule from what it did. */
type Level = 'category' | 'add' | 'remove' | { rule: RuleDraft };

/** How Undo stands: what it sends, or that it has gone and why. */
type UndoOf = { kind: 'bulk'; ticket: string } | { kind: 'approval'; ticket: ApprovalTicket };

/** What the first level says after an action, until the next one starts. */
type Done = {
  kind: BulkKind;
  /** The action's name: the sheet's title once none is selected. */
  title: string;
  /** The done line; null when nothing was saved (the refusals say why). */
  text: string | null;
  /** The category's or tags' names, for its Undo's words. */
  what: string;
  /** The rows it saved, to say which have left the list. */
  saved: string[];
  undo: UndoOf | null;
  /** The change was saved but its Undo couldn't be kept. */
  noUndo?: boolean;
  /** For a category: the one category every row saved had before, if one. */
  before?: string | null;
  /** The rows it couldn't change, a paragraph for each reason. */
  refusals: string[];
  /** Each row sent, in words, for what its Undo couldn't put back (a row
   *  may have left the list by then). */
  names: Record<string, string>;
  /** The offer to make a rule of it (Change category only). */
  offer?: { from: Txn; category_id: string } | null;
  ruleSaved?: boolean;
};

/** Where focus goes once the answer is in: the done line (or, with none,
 *  the notice saying what wasn't done), Undo, or the action refused. */
type FocusTo = 'done' | 'undo' | 'action' | null;

export type BulkSheetProps = {
  open: boolean;
  onClose: () => void;
  /** The rows selected, as the list has them now, in its order. */
  rows: readonly Txn[];
  /** How many are selected (rows found or not): none left is this at 0. */
  count: number;
  /** The list is being read again with its spinner: the actions wait. */
  loading: boolean;
  taxonomy: Taxonomy | null;
  tags: readonly Tag[];
  review?: ReviewControls;
  /** The review queue's words for what went wrong, said where this sheet's
   *  Approve or its Undo failed (each clears them as it starts). */
  reviewError?: string | null;
  /** A rule's form (components/RuleSheet.tsx) as a level of this sheet. */
  ruleLevel?: (draft: RuleDraft, level: SheetLevel) => ReactNode;
  onBulk: (ask: BulkAsk) => Promise<BulkAnswer>;
  onUndo: (undo: string) => Promise<BulkUndoAnswer>;
  /** Rows an Undo put back, selected again where the list shows them. */
  onReselect: (ids: string[]) => void;
};

/** Whether focus is nowhere a person put it: off the page, on nothing, on a
 *  control that went disabled, or on the sheet's own panel (where a change
 *  of level puts it). */
function focusLost(): boolean {
  const at = document.activeElement;
  return !at || at === document.body || !at.isConnected || at.getAttribute('disabled') !== null || at.getAttribute('role') === 'dialog';
}

export default function BulkSheet({ open, onClose, rows, count, loading, taxonomy, tags, review, reviewError = null, ruleLevel, onBulk, onUndo, onReselect }: BulkSheetProps) {
  const [level, setLevel] = useState<Level | null>(null);
  const [ruleShown, setRuleShown] = useState({ title: 'New rule', busy: false });
  const onRuleState = useCallback((title: string, busy: boolean) => setRuleShown((s) => (s.title === title && s.busy === busy ? s : { title, busy })), []);
  const [busy, setBusy] = useState<BulkKind | 'undo' | null>(null);
  const [done, setDone] = useState<Done | null>(null);
  // An action refused whole: said where it was made (its level's footer, or
  // above the actions), the action still there to press again. `review`:
  // the review queue's own words, when it has some, say it.
  const [failed, setFailed] = useState<{ at: Level | 'top'; text: string; review?: true } | null>(null);
  // Undo refused whole; null text: the review queue's words (`reviewError`).
  const [undoFailed, setUndoFailed] = useState<{ text: string | null } | null>(null);
  // The level's choices: a category, tags to put on (and one typed), tags to take off.
  const [category, setCategory] = useState('');
  const [adding, setAdding] = useState<string[]>([]);
  const [typedTag, setTypedTag] = useState<string | null>(null);
  const [draftTag, setDraftTag] = useState('');
  const [removing, setRemoving] = useState<string[]>([]);
  // Changes counted, so an answer to one overtaken by another says nothing.
  const changes = useRef(0);

  const failedId = useId();
  const noteId = useId();
  const undoFailedId = useId();
  const doneRef = useRef<HTMLDivElement>(null);
  const refusedRef = useRef<HTMLDivElement>(null);
  const failedRef = useRef<HTMLDivElement>(null);
  const undoRef = useRef<HTMLButtonElement>(null);
  const actionRef = useRef<HTMLButtonElement>(null);
  const categoryRef = useRef<HTMLSelectElement>(null);
  const openers = useRef<Record<string, HTMLButtonElement | null>>({});
  const opener = (key: string) => (el: HTMLButtonElement | null) => {
    openers.current[key] = el;
  };
  const returning = useRef<string | null>(null);
  const focusTo = useRef<FocusTo>(null);
  // What was pressed: focus still on it once the answer is in (a row that
  // waited disabled and is back) moves on to what the answer says.
  const pressed = useRef<Element | null>(null);

  // After the sheet's own focus on its panel (a change of level moves it):
  // back on what opened a level, into a level's first field, or to what an
  // answer says.
  useEffect(() => {
    if (level === 'category') categoryRef.current?.focus();
    if (level !== null || !returning.current) return;
    const to = openers.current[returning.current];
    returning.current = null;
    to?.focus();
  }, [level]);
  useEffect(() => {
    const to = focusTo.current;
    if (!to) return;
    focusTo.current = null;
    if (!focusLost() && document.activeElement !== pressed.current) return;
    if (to === 'done') (doneRef.current ?? refusedRef.current)?.focus();
    else if (to === 'undo') undoRef.current?.focus();
    else {
      // The action, unless the list read again took it away or left it
      // with nothing to do (it all saved after all): then what was said.
      const action = actionRef.current;
      if (action?.isConnected && action.getAttribute('disabled') === null) action.focus();
      else failedRef.current?.focus();
    }
  }, [done, failed, undoFailed]);

  const tagName = (id: string) => tags.find((g) => g.id === id)?.name ?? null;
  const categoryName = (id: string) => displayName(taxonomy?.categories.find((c) => c.id === id)?.name ?? 'uncategorized');
  const eligible = rows.filter((t) => !t.split_parts);
  const splits = rows.filter((t) => t.split_parts);
  const onTags = tagsOn(
    rows,
    tags.map((g) => g.id)
  );
  const toReview = review?.view?.on ? rows.filter(needsReview) : [];
  const tooMany = count > MAX_BULK;
  const waiting = busy !== null || loading;

  const back = () => {
    if (busy) return;
    if (level && typeof level === 'object' && ruleShown.busy) return;
    returning.current = level === null ? null : typeof level === 'object' ? 'offer' : level;
    setFailed(null);
    setLevel(null);
  };
  const openLevel = (to: Level) => {
    setFailed(null);
    if (to === 'category') setCategory('');
    if (to === 'add') {
      setAdding([]);
      setTypedTag(null);
      setDraftTag('');
    }
    if (to === 'remove') setRemoving([]);
    setLevel(to);
  };

  /** Sends one change and says what it did: on the first level, or, refused
   *  whole, where it was made. */
  const act = async (kind: Exclude<BulkKind, 'approve'>, ask: BulkAsk, title: string, what: string, verb: string, from: Level | 'top', already = 0) => {
    if (waiting) return;
    const n = ++changes.current;
    // What the last action said, and its Undo, come back if this one doesn't go through.
    const earlier = done;
    const named = new Map(ask.rows.map((r) => [r.transaction_id, rows.find((t) => t.transaction_id === r.transaction_id)]));
    const beforeNames = new Map(ask.rows.map((r) => [r.transaction_id, named.get(r.transaction_id) ? categoryOf(named.get(r.transaction_id)!) : null]));
    pressed.current = document.activeElement;
    setBusy(kind);
    setFailed(null);
    setUndoFailed(null);
    setDone(null);
    const answer = await onBulk(ask);
    if (n !== changes.current) return;
    setBusy(null);
    if (!answer.ok) {
      focusTo.current = 'action';
      setDone(earlier);
      setFailed({ at: from, text: failedWords(verb, answer) });
      return;
    }
    const savedIds = answer.results.filter((r) => r.status === 'saved').map((r) => r.transaction_id);
    const unchanged = already + answer.results.filter((r) => r.status === 'unchanged').length;
    const refusals: string[] = [];
    const byReason = new Map<string, { ids: string[]; message: string; now?: string | null }>();
    for (const r of answer.results) {
      if (r.status !== 'refused') continue;
      const g = byReason.get(r.reason) ?? { ids: [], message: r.message, now: r.now };
      g.ids.push(r.transaction_id);
      byReason.set(r.reason, g);
    }
    const nameOf = (id: string) => {
      const t = named.get(id);
      return t ? rowWords(t) : 'A transaction';
    };
    for (const [reason, g] of byReason) refusals.push(`Not changed: ${rowsNamed(g.ids.map(nameOf))}. ${refusalWords(kind, reason, g.ids.length, g.now, g.message)}`);
    const unreached = answer.results.filter((r) => r.status === 'not_reached').map((r) => r.transaction_id);
    if (unreached.length > 0) refusals.push(`Not changed: ${rowsNamed(unreached.map(nameOf))}. ${notReachedWords(unreached.length)}`);
    const befores = new Set(savedIds.map((id) => beforeNames.get(id)));
    const first = savedIds.length > 0 ? named.get(savedIds[0]) : undefined;
    const sameName = first && savedIds.every((id) => { const t = named.get(id); return t && nameForRules(t) === nameForRules(first); });
    focusTo.current = 'done';
    returning.current = null;
    setLevel(null);
    setDone({
      kind,
      title,
      text: doneWords(kind, savedIds.length, unchanged, what, ask.action === 'add_tags' ? ask.tag_ids.length + (ask.new_tag ? 1 : 0) : ask.action === 'remove_tags' ? ask.tag_ids.length : 1),
      what,
      saved: savedIds,
      undo: answer.undo ? { kind: 'bulk', ticket: answer.undo } : null,
      ...(answer.undo_unavailable ? { noUndo: true } : {}),
      before: befores.size === 1 ? [...befores][0] : null,
      refusals,
      names: Object.fromEntries(ask.rows.map((r) => [r.transaction_id, nameOf(r.transaction_id)])),
      offer: kind === 'category' && ask.action === 'category' && sameName && ruleLevel && first ? { from: first, category_id: ask.category_id } : null,
    });
  };

  /** The review queue's approve, with its ticket for Undo. */
  const approve = async () => {
    if (waiting || !review) return;
    const n = ++changes.current;
    const these = toReview;
    const earlier = done;
    pressed.current = document.activeElement;
    setBusy('approve');
    setFailed(null);
    setUndoFailed(null);
    setDone(null);
    // Shown approved once saved: a refusal leaves the rows, and the
    // selection, as they were.
    const ticket = await review.approve(these, { untilSaved: true });
    if (n !== changes.current) return;
    setBusy(null);
    if (!ticket || ticket.items.length === 0) {
      // Why is the queue's own words, said at the top (review.error).
      focusTo.current = 'action';
      setDone(earlier);
      setFailed({ at: 'top', text: `Couldn’t approve ${these.length === 1 ? 'it' : 'them'}. Try again.`, review: true });
      return;
    }
    focusTo.current = 'done';
    setDone({
      kind: 'approve',
      title: 'Approve',
      text: doneWords('approve', ticket.items.length, 0, ''),
      what: '',
      saved: ticket.items.map((i) => i.transaction_id),
      undo: { kind: 'approval', ticket },
      refusals: [],
      names: {},
    });
  };

  /** Puts back what the last change did, where each row is still as it left it. */
  const undo = async () => {
    const was = done;
    if (!was?.undo || busy) return;
    const n = ++changes.current;
    pressed.current = document.activeElement;
    setBusy('undo');
    setFailed(null);
    setUndoFailed(null);
    if (was.undo.kind === 'approval') {
      const ok = review ? await review.undo(was.undo.ticket) : false;
      if (n !== changes.current) return;
      setBusy(null);
      if (!ok) {
        focusTo.current = 'undo';
        setUndoFailed({ text: null });
        return;
      }
      onReselect(was.saved);
      focusTo.current = 'done';
      setDone({ ...was, text: undoneWords('approve', was.saved.length, ''), undo: null, refusals: [], offer: null });
      return;
    }
    const answer = await onUndo(was.undo.ticket);
    if (n !== changes.current) return;
    setBusy(null);
    if (!answer.ok) {
      focusTo.current = 'undo';
      setUndoFailed({ text: undoFailedWords(answer) });
      return;
    }
    const back = answer.results.filter((r) => r.status === 'restored' || r.status === 'already').map((r) => r.transaction_id);
    const unreached = answer.results.filter((r) => r.status === 'not_reached').map((r) => r.transaction_id);
    const refusals: string[] = [];
    const byReason = new Map<string, { ids: string[]; message: string }>();
    for (const r of answer.results) {
      if (r.status !== 'refused') continue;
      const g = byReason.get(r.reason) ?? { ids: [], message: r.message };
      g.ids.push(r.transaction_id);
      byReason.set(r.reason, g);
    }
    const names = (ids: string[]) => rowsNamed(ids.map((id) => was.names[id] ?? 'A transaction'));
    for (const [reason, g] of byReason) refusals.push(`Not undone: ${names(g.ids)}. ${undoRefusalWords(reason, g.ids.length, g.message)}`);
    if (unreached.length > 0) refusals.push(`Not undone yet: ${names(unreached)}. ${undoNotReachedWords(unreached.length)}`);
    // Undo stays while pressing it again can still help: rows it didn't
    // reach, or couldn't read.
    const again = unreached.length > 0 || byReason.has('unreadable');
    onReselect(back);
    focusTo.current = 'done';
    setDone({
      ...was,
      text: back.length > 0 ? undoneWords(was.kind, back.length, was.what, was.before ?? null) : null,
      undo: again ? was.undo : null,
      refusals,
      offer: null,
    });
  };

  // A rule from the done line, as a level: saved, Undo goes and the line
  // says why; Cancel or back, focus on Make a rule again.
  const ruleEnds: SheetLevel = {
    onBack: back,
    onDone: () => {
      focusTo.current = 'done';
      returning.current = null;
      setUndoFailed(null);
      setLevel(null);
      setDone((d) => (d ? { ...d, text: 'Rule saved.', undo: null, offer: null, ruleSaved: true } : d));
    },
    onState: onRuleState,
  };

  if (level && typeof level === 'object') {
    return (
      <Sheet open={open} title={ruleShown.title} level="rule" onBack={back} onClose={() => !ruleShown.busy && onClose()}>
        {ruleLevel?.(level.rule, ruleEnds)}
      </Sheet>
    );
  }

  const footerNote = (note: string) =>
    failed && failed.at === level ? (
      <div className="sheet-footer-note" id={failedId}>
        <Notice level="critical" role="alert" ref={failedRef} tabIndex={-1}>
          {failed.text}
        </Notice>
      </div>
    ) : (
      <p className="helper sheet-footer-note" id={noteId}>
        {note}
      </p>
    );
  const footer = (note: string, label: string, busyLabel: string, can: boolean, go: () => void) => {
    const by = failed && failed.at === level ? failedId : noteId;
    return (
      <>
        {footerNote(note)}
        <button type="button" className="btn secondary" aria-describedby={by} disabled={busy !== null} onClick={back}>
          Cancel
        </button>
        <button type="button" className="btn" ref={actionRef} aria-describedby={by} disabled={!can || waiting} onClick={go}>
          {busy !== null && busy !== 'undo' ? busyLabel : label}
        </button>
      </>
    );
  };

  if (level === 'category' && taxonomy) {
    const target = category ? { id: category, name: categoryName(category) } : null;
    const preview = categoryPreview(eligible, target);
    const skipped = splitsSkipped(splits);
    const go = () => {
      if (!target) return;
      // Only the rows that move: one already shown in it is left as it is
      // (as the note says), not pinned there by a category of its own.
      const moving = eligible.filter((t) => t.category_id !== target.id);
      const send: BulkRow[] = moving.map((t) => ({ transaction_id: t.transaction_id, expect: t.category ?? null, ...(t.review_via ? { review_via: t.review_via } : {}) }));
      if (moving.length === 0) return;
      void act('category', { action: 'category', category_id: target.id, rows: send }, 'Change category', target.name, 'change the category', 'category', eligible.length - moving.length);
    };
    return (
      <Sheet
        open={open}
        title="Change category"
        level="category"
        onBack={back}
        onClose={() => !busy && onClose()}
        footer={footer(preview.note, `Change ${preview.moving}`, 'Changing…', preview.moving > 0, go)}
      >
        <div className="stack">
          <p className="helper">
            {categoryIntro(eligible)}
            {skipped && ` ${skipped}`}
          </p>
          <label className="field">
            Category
            <CategoryPicker ref={categoryRef} taxonomy={taxonomy} value={category} none="Choose a category" onChange={setCategory} disabled={busy !== null} />
          </label>
        </div>
      </Sheet>
    );
  }

  if (level === 'add') {
    const names = adding.flatMap((id) => tagName(id) ?? []);
    const preview = addPreview(rows, adding, names, typedTag);
    const typed = cleanTagName(draftTag);
    const putIn = () => {
      if (!typed) return;
      const there = tags.find((g) => tagNameKey(g.name) === tagNameKey(typed));
      if (there) setAdding((a) => (a.includes(there.id) ? a : [...a, there.id]));
      else setTypedTag(typed);
      setDraftTag('');
    };
    const all = andList([...names, ...(typedTag ? [typedTag] : [])]);
    // Only the rows missing a tag picked: one that shows them all (a rule's
    // among them) is left as it is, as the note says.
    const getting = typedTag ? rows : rows.filter((t) => adding.some((id) => !(t.tags ?? []).includes(id)));
    const go = () =>
      void act(
        'add_tags',
        { action: 'add_tags', tag_ids: adding, ...(typedTag ? { new_tag: typedTag } : {}), rows: getting.map((t) => ({ transaction_id: t.transaction_id })) },
        'Add a tag',
        all,
        `add ${all}`,
        'add',
        rows.length - getting.length
      );
    return (
      <Sheet open={open} title="Add a tag" level="add" onBack={back} onClose={() => !busy && onClose()} footer={footer(preview.note, `Add to ${preview.getting}`, 'Adding…', preview.getting > 0, go)}>
        <div className="stack">
          <p className="helper">Pick any of your tags, or type a new one.</p>
          {(tags.length > 0 || typedTag) && (
            <div className="chip-row" role="group" aria-label="Your tags">
              {tags.map((g) => (
                <button
                  key={g.id}
                  type="button"
                  className="chip"
                  aria-pressed={adding.includes(g.id)}
                  disabled={busy !== null}
                  onClick={() => setAdding((a) => (a.includes(g.id) ? a.filter((x) => x !== g.id) : [...a, g.id]))}
                >
                  {g.name}
                </button>
              ))}
              {typedTag && (
                <button type="button" className="chip" aria-pressed disabled={busy !== null} onClick={() => setTypedTag(null)}>
                  {typedTag}
                </button>
              )}
            </div>
          )}
          <div className="rename-row">
            <input
              className="text-input"
              aria-label="New tag"
              placeholder="New tag"
              value={draftTag}
              maxLength={TAG_NAME_MAX}
              disabled={busy !== null}
              onChange={(e) => setDraftTag(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  putIn();
                }
              }}
            />
            <button type="button" className="btn secondary" disabled={!typed || busy !== null} onClick={putIn}>
              Add
            </button>
          </div>
        </div>
      </Sheet>
    );
  }

  if (level === 'remove') {
    const names = removing.flatMap((id) => tagName(id) ?? []);
    const preview = removePreview(rows, removing, names);
    const go = () =>
      void act(
        'remove_tags',
        {
          action: 'remove_tags',
          tag_ids: removing,
          rows: rows.filter((t) => removing.some((id) => (t.tags ?? []).includes(id))).map((t) => ({ transaction_id: t.transaction_id })),
        },
        'Remove a tag',
        andList(names),
        `take ${andList(names)} off`,
        'remove'
      );
    return (
      <Sheet
        open={open}
        title="Remove a tag"
        level="remove"
        onBack={back}
        onClose={() => !busy && onClose()}
        footer={footer(preview.note, `Remove from ${preview.having}`, 'Removing…', preview.having > 0, go)}
      >
        <div className="stack">
          <p className="helper">The tags on these {rows.length}. Pick any to take off.</p>
          <div className="chip-row" role="group" aria-label={`Tags on the ${rows.length} selected`}>
            {onTags.map(({ id, n }) => (
              <button
                key={id}
                type="button"
                className="chip"
                aria-pressed={removing.includes(id)}
                disabled={busy !== null}
                onClick={() => setRemoving((r) => (r.includes(id) ? r.filter((x) => x !== id) : [...r, id]))}
              >
                {tagName(id)} ({n})
              </button>
            ))}
          </div>
        </div>
      </Sheet>
    );
  }

  // The first level: what is selected and its actions, after what the last
  // action did.
  const exclusions = exclusionRows(rows);
  const tagsLine = tagsOnWords(
    onTags.flatMap(({ id, n }) => {
      const name = tagName(id);
      return name ? [{ name, n }] : [];
    }),
    rows.length
  );
  const actions: SheetAction[] =
    count === 0
      ? []
      : [
          {
            key: 'category',
            title: 'Change category',
            sub: !taxonomy ? 'Your categories are loading.' : eligible.length === 0 ? 'Split transactions: their parts hold their categories.' : nowWords(eligible),
            opens: true,
            disabled: tooMany || waiting || !taxonomy || eligible.length === 0,
            onSelect: () => openLevel('category'),
          },
          { key: 'add', title: 'Add a tag', opens: true, disabled: tooMany || waiting, onSelect: () => openLevel('add') },
          { key: 'remove', title: 'Remove a tag', sub: tagsLine, opens: true, disabled: tooMany || waiting || onTags.length === 0, onSelect: () => openLevel('remove') },
          ...exclusions.map((x) => ({
            key: x.kind,
            title: x.title,
            sub: x.sub,
            disabled: tooMany || waiting,
            onSelect: () => {
              actionRef.current = openers.current[x.kind];
              const verb = x.kind === 'exclude' ? `exclude ${x.ids.length === 1 ? 'it' : 'them'}` : `include ${x.ids.length === 1 ? 'it' : 'them'}`;
              void act(x.kind, { action: x.kind, rows: x.ids.map((transaction_id) => ({ transaction_id })) }, x.kind === 'exclude' ? 'Exclude' : 'Include', '', verb, 'top');
            },
          })),
          ...(toReview.length > 0
            ? [
                {
                  key: 'approve',
                  title: 'Approve',
                  sub: approveSub(toReview.length),
                  disabled: tooMany || waiting,
                  onSelect: () => {
                    actionRef.current = openers.current.approve;
                    void approve();
                  },
                },
              ]
            : []),
        ].map((r) => ({ ...r, ref: opener(r.key) }));

  const left = done ? done.saved.filter((id) => !rows.some((t) => t.transaction_id === id)).length : 0;
  const title = count > 0 ? transactionsWord(count) : (done?.title ?? 'Selected transactions');
  const topFailure = failed?.at === 'top' ? ((failed.review && reviewError) || failed.text) : null;
  const undoFailedText = undoFailed ? (undoFailed.text ?? reviewError ?? 'Couldn’t undo that. Press Undo again.') : null;
  const from = done?.offer?.from;

  return (
    <Sheet open={open} title={title} onClose={() => !busy && onClose()}>
      <div className="stack">
        {(done || busy) && (
          <div className="stack tight">
            {/* What the last action did, said where focus is: a live region
                kept while the sheet is on this level. */}
            <div role="status">
              {busy && busy !== 'undo' ? (
                <p className="helper">Saving…</p>
              ) : (
                done?.text && (
                  <Notice level="done" ref={doneRef} tabIndex={-1}>
                    {done.text}
                  </Notice>
                )
              )}
            </div>
            {done?.undo && !busy && (
              <div>
                <button type="button" className="btn ghost" ref={undoRef} aria-describedby={undoFailed ? undoFailedId : undefined} onClick={() => void undo()}>
                  Undo
                </button>
              </div>
            )}
            {busy === 'undo' && (
              <div>
                <button type="button" className="btn ghost" disabled>
                  Undoing…
                </button>
              </div>
            )}
            {undoFailedText && (
              <div id={undoFailedId}>
                <Notice level="critical" role="alert">
                  {undoFailedText}
                </Notice>
              </div>
            )}
            {done && done.refusals.length > 0 && !busy && (
              <div className="notice critical" role="alert" ref={refusedRef} tabIndex={-1}>
                {ALERT}
                <div className="stack tight">
                  {done.refusals.map((r, i) => (
                    <p key={i}>
                      {i === 0 && <LevelWord level="critical" />}
                      {r}
                    </p>
                  ))}
                </div>
              </div>
            )}
            {done?.noUndo && !busy && <p className="helper">This change can’t be undone from here: Nya couldn’t keep what Undo needs. Change them back the same way.</p>}
            {done && left > 0 && done.undo && !busy && <p className="helper">{leftWords(left, done.saved.length)}</p>}
            {done?.ruleSaved && (
              <p className="helper">{ruleSavedWords(done.saved.length)}</p>
            )}
            {from && done?.offer && ruleLevel && !busy && (
              <div className="rule-offer stack tight">
                <p className="helper">
                  Do the same for every transaction named “{nameForRules(from)}”
                  {from.name_before_rules !== undefined && ` (shown as “${from.name}”)`}, past and future? A rule does it, and you can change or turn it off later.
                </p>
                <div className="btn-row">
                  <button
                    type="button"
                    className="btn secondary"
                    ref={opener('offer')}
                    onClick={() => {
                      setRuleShown({ title: 'New rule', busy: false });
                      setLevel({ rule: draftFromTxn(from, done.offer!.category_id) });
                    }}
                  >
                    Make a rule
                  </button>
                  <button
                    type="button"
                    className="btn ghost"
                    onClick={() => {
                      setDone((d) => (d ? { ...d, offer: null } : d));
                      // The button goes with the offer: focus to Change category,
                      // or, with none left to change, the done line.
                      (openers.current.category ?? doneRef.current)?.focus();
                    }}
                  >
                    No thanks
                  </button>
                </div>
              </div>
            )}
          </div>
        )}
        {topFailure && (
          <Notice level="critical" role="alert" ref={failedRef} tabIndex={-1}>
            {topFailure}
          </Notice>
        )}
        {count > 0 && rows.length > 0 && <p className="helper">{selectionLine(rows)}</p>}
        {tooMany && (
          <p className="helper">
            {count} are selected, and one change takes {MAX_BULK} at most. Narrow the list to {MAX_BULK} or fewer.
          </p>
        )}
        {count === 0 && !done && <p className="helper">None of the selected transactions is listed now.</p>}
        <ActionRows rows={actions} label={`Actions for the ${count} selected`} />
      </div>
    </Sheet>
  );
}
