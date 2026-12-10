import { NextResponse } from 'next/server';
import { dataCtx } from '@/lib/data-ctx';
import { storeFailure } from '@/lib/store-failure';
import { bulkEdit, BulkError, MAX_BULK, openUndo, sealUndo, undoBulkEdit, type BulkAsk, type BulkRow, type SaidFields, type UndoEntry } from '@/lib/bulk-edit';
import { isTransactionId } from '@/lib/txn-annotations';
import { isSplitOrGroupId } from '@/lib/split-rows';
import { isManualTxnId, MANUAL_TXN_PREFIX } from '@/lib/manual-txns';
import { isManualId } from '@/lib/manual';
import { isApprovalId } from '@/lib/review-store';
import { isTagId, MAX_TAGS_PER_TRANSACTION, TagError } from '@/lib/tags';
import { CategoryError } from '@/lib/categories';
import { LookupUnreadableError } from '@/lib/txn-lookup';
import { loggable } from '@/lib/log-safe';

// One change to many transactions at once, and its Undo: the Activity tab's
// selection. What each change does, and why, is lib/bulk-edit.ts.
//
// POST { action, rows, ... }:
//   rows         up to MAX_BULK of { transaction_id, expect?, review_via? }:
//                a transaction (never a part of a split, a group's row or an
//                IOU's); for a category change only, `expect`, the category
//                words the page showed (null for none), and `review_via`,
//                where its approval is kept, as its row says
//   category     { category_id }
//   add_tags     { tag_ids, new_tag? }   tags that exist, and one named, made
//                                        if there is none
//   remove_tags  { tag_ids }
//   exclude      {}
//   include      {}
// answers { results, undo, created_tag?, incomplete? }: each row saved,
// unchanged (already as asked), refused (why, and for a category changed since
// the list loaded what it is `now`) or not reached (storage failed part way:
// `incomplete`), and what its Undo sends back, sealed (null when nothing was
// saved). Should sealing fail once rows are saved, the answer still says what
// was saved, with `undo: null` and `undo_unavailable`.
//
// PUT { undo }: the `undo` a POST answered, sent back as it came. Answers
// { results, incomplete? }: each row restored, already as it was, refused
// (changed since, gone, unreadable: left as it is) or not reached. What the
// sealed Undo holds is checked again all the same.

const MAX_BODY_CHARS = 512 * 1024;
/** An Undo carries, for each row, two category names and an approval's ids,
 *  or a record's tags as they were and a fingerprint: never a note. Sealed,
 *  it grows by a third. */
const MAX_UNDO_CHARS = 3 * 1024 * 1024;
const ACTIONS = new Set(['category', 'add_tags', 'remove_tags', 'exclude', 'include']);
const FIELDS: Record<string, readonly string[]> = {
  category: ['category_id'],
  add_tags: ['tag_ids', 'new_tag'],
  remove_tags: ['tag_ids'],
  exclude: [],
  include: [],
};
/** Category words as a row may hold them, a bound wider than any store's
 *  (an edit makes 60, a restored download up to 500): the words a page showed,
 *  and what a sealed Undo carries, are checked for their shape, never held to
 *  an edit's limits, so one row never blocks the rest. */
const WORDS_MAX = 10_000;
const FINGERPRINT = /^[0-9a-f]{64}$/;
const ID_MAX = 200;

const bad = (error: string, status = 400) => NextResponse.json({ error }, { status });
const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const only = (v: Record<string, unknown>, keys: readonly string[]) => Object.keys(v).every((k) => keys.includes(k));
const isWords = (v: unknown): v is string => typeof v === 'string' && v.length <= WORDS_MAX;

/** A request's body as an object, or the answer refusing it. */
async function bodyOf(req: Request, max: number): Promise<Record<string, unknown> | NextResponse> {
  const text = await req.text();
  if (text.length > max) return bad('Request too large', 413);
  try {
    const parsed: unknown = JSON.parse(text);
    if (!isRecord(parsed)) throw new Error('not an object');
    return parsed;
  } catch {
    return bad('Invalid request');
  }
}

/** A transaction's id a write may name: one of the person's own. */
function transactionId(v: unknown): string {
  if (!isTransactionId(v)) throw new BulkError('Invalid transaction id');
  if (isSplitOrGroupId(v)) throw new BulkError('That isn’t a transaction of yours but a part of one: open the transaction itself.');
  if (v.startsWith(MANUAL_TXN_PREFIX) && !isManualTxnId(v)) throw new BulkError('Invalid transaction id');
  return v;
}

function rowsOf(v: unknown, category: boolean): BulkRow[] {
  if (!Array.isArray(v) || v.length === 0) throw new BulkError('Say which transactions to change');
  if (v.length > MAX_BULK) throw new BulkError(`At most ${MAX_BULK} transactions can be changed at once.`);
  return v.map((r) => {
    if (!isRecord(r) || !only(r, category ? ['transaction_id', 'expect', 'review_via'] : ['transaction_id'])) throw new BulkError('Invalid transaction');
    const row: BulkRow = { transaction_id: transactionId(r.transaction_id) };
    if (r.expect !== undefined) {
      if (r.expect !== null && !isWords(r.expect)) throw new BulkError('Invalid category');
      row.expect = r.expect;
    }
    if (r.review_via !== undefined) {
      if (!isApprovalId(r.review_via)) throw new BulkError('Invalid approval');
      row.review_via = r.review_via;
    }
    return row;
  });
}

function tagIdsOf(v: unknown, mayBeEmpty: boolean): string[] {
  if (v === undefined && mayBeEmpty) return [];
  if (!Array.isArray(v) || v.length > MAX_TAGS_PER_TRANSACTION || !v.every(isTagId) || (v.length === 0 && !mayBeEmpty)) throw new BulkError('Invalid tags');
  return [...new Set(v)];
}

function askOf(body: Record<string, unknown>): BulkAsk {
  const action = body.action;
  if (typeof action !== 'string' || !ACTIONS.has(action)) throw new BulkError('Unknown action');
  const extra = Object.keys(body).find((k) => k !== 'action' && k !== 'rows' && !FIELDS[action].includes(k));
  if (extra !== undefined) throw new BulkError(`${extra.slice(0, 40)} isn’t part of ${action}`);
  const rows = rowsOf(body.rows, action === 'category');
  if (action === 'category') {
    if (typeof body.category_id !== 'string') throw new BulkError('Invalid category');
    return { action, category_id: body.category_id, rows };
  }
  if (action === 'add_tags') {
    if (body.new_tag !== undefined && typeof body.new_tag !== 'string') throw new BulkError('Invalid tag name');
    const tag_ids = tagIdsOf(body.tag_ids, body.new_tag !== undefined);
    if (tag_ids.length === 0 && body.new_tag === undefined) throw new BulkError('Say which tags to put on');
    return { action, tag_ids, rows, ...(body.new_tag !== undefined ? { new_tag: body.new_tag as string } : {}) };
  }
  if (action === 'remove_tags') return { action, tag_ids: tagIdsOf(body.tag_ids, false), rows };
  return { action: action as 'exclude' | 'include', rows };
}

export async function POST(req: Request) {
  try {
    const ctx = await dataCtx();
    const body = await bodyOf(req, MAX_BODY_CHARS);
    if (body instanceof NextResponse) return body;
    const done = await bulkEdit(ctx, askOf(body));
    if (done.undo.length === 0) return NextResponse.json({ ...done, undo: null });
    try {
      return NextResponse.json({ ...done, undo: await sealUndo(ctx, done.undo) });
    } catch (err) {
      // The rows are saved: say which, and that they have no Undo.
      console.error('bulk edit: the Undo could not be sealed', loggable(err));
      return NextResponse.json({ ...done, undo: null, undo_unavailable: true });
    }
  } catch (err) {
    return failure(err, 'Failed to change those transactions');
  }
}

// ---- The Undo ----

const isTagList = (v: unknown) => v === undefined || (Array.isArray(v) && v.length <= 200 && v.every(isTagId));
// As a stored record may hold it (isTxnAnnotation): any length that parses.
const isInstant = (v: unknown) => typeof v === 'string' && !Number.isNaN(Date.parse(v));

/** The fields of what is said a change wrote, as they were: only those. */
function saidOf(v: unknown, fields: 'tags' | 'exclusion'): SaidFields | null {
  if (v === null) return null;
  const keys = fields === 'tags' ? ['tags', 'untagged', 'updated_at'] : ['excluded', 'updated_at'];
  if (!isRecord(v) || !only(v, keys) || !isInstant(v.updated_at)) throw new BulkError('Say what to undo');
  if (fields === 'tags' && !(isTagList(v.tags) && isTagList(v.untagged))) throw new BulkError('Say what to undo');
  if (fields === 'exclusion' && v.excluded !== undefined && typeof v.excluded !== 'boolean') throw new BulkError('Say what to undo');
  return v as SaidFields;
}

function approvalOf(v: unknown) {
  if (v === undefined) return undefined;
  if (!isRecord(v) || !only(v, ['id', 'before', 'after']) || !isApprovalId(v.id)) throw new BulkError('Say what to undo');
  if (!(v.before === null || (typeof v.before === 'string' && v.before.length <= ID_MAX)) || typeof v.after !== 'string' || v.after.length > ID_MAX) {
    throw new BulkError('Say what to undo');
  }
  return { id: v.id, before: v.before as string | null, after: v.after };
}

function undoOf(v: unknown): UndoEntry[] {
  if (!Array.isArray(v) || v.length === 0 || v.length > MAX_BULK) throw new BulkError('Say what to undo');
  return v.map((e): UndoEntry => {
    if (!isRecord(e)) throw new BulkError('Say what to undo');
    const transaction_id = transactionId(e.transaction_id);
    if (e.kind === 'override' || e.kind === 'row') {
      const keys = ['kind', 'transaction_id', 'before', 'after', 'approval', ...(e.kind === 'row' ? ['account_id'] : [])];
      if (!only(e, keys) || !(e.before === null || isWords(e.before)) || !isWords(e.after)) throw new BulkError('Say what to undo');
      const approval = approvalOf(e.approval);
      const common = { transaction_id, before: e.before as string | null, after: e.after, ...(approval ? { approval } : {}) };
      if (e.kind === 'override') {
        if (transaction_id.startsWith(MANUAL_TXN_PREFIX)) throw new BulkError('Say what to undo');
        return { kind: 'override', ...common };
      }
      if (!transaction_id.startsWith(MANUAL_TXN_PREFIX) || typeof e.account_id !== 'string' || e.account_id.length > 80 || !isManualId(e.account_id)) {
        throw new BulkError('Say what to undo');
      }
      return { kind: 'row', account_id: e.account_id, ...common };
    }
    if (e.kind === 'said') {
      if (!only(e, ['kind', 'transaction_id', 'fields', 'before', 'after']) || (e.fields !== 'tags' && e.fields !== 'exclusion')) throw new BulkError('Say what to undo');
      if (typeof e.after !== 'string' || !FINGERPRINT.test(e.after)) throw new BulkError('Say what to undo');
      return { kind: 'said', transaction_id, fields: e.fields, before: saidOf(e.before, e.fields), after: e.after };
    }
    throw new BulkError('Say what to undo');
  });
}

export async function PUT(req: Request) {
  try {
    const ctx = await dataCtx();
    const body = await bodyOf(req, MAX_UNDO_CHARS);
    if (body instanceof NextResponse) return body;
    if (!only(body, ['undo']) || typeof body.undo !== 'string') return bad('Say what to undo');
    return NextResponse.json(await undoBulkEdit(ctx, undoOf(await openUndo(ctx, body.undo))));
  } catch (err) {
    return failure(err, 'Failed to undo that');
  }
}

function failure(err: unknown, fallback: string): NextResponse {
  if (err instanceof BulkError) return bad(err.message, err.status);
  if (err instanceof CategoryError || err instanceof TagError) return bad(err.message, err.status);
  if (err instanceof LookupUnreadableError) return bad(err.message, err.status);
  return storeFailure(err, fallback);
}
