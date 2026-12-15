// lib/txn-layers.ts
//
// What is said about each transaction, applied on read in one place and one
// order (lib/activity.ts finishActivity, the read layer the app, the read-only
// API and its MCP server, reports and recurring detection share; the data
// download applies the same function to every stored row, lib/user-export.ts).
// Nothing here is ever written into a stored row, so changing or clearing
// anything below changes every past and future transaction at once, and
// clearing it puts each one back exactly as it was.
//
// THE LAYERS, each over the one before, the person's own last:
//   1. the bank's data, or a manual or imported row's own;
//   2. the rules (lib/rules.ts), in priority order, and for a category,
//      under them a merchant's default (lib/vendor-defaults.ts) and over
//      them what the person approved the transaction as (lib/review-store.ts,
//      applied by lib/review-layer.ts, which also marks what needs review);
//   3. what the person said on an earlier account's row, carried across a
//      re-link (lib/txn-annotations.ts carriedAnnotations), and over it, on a
//      bank row standing for rows imported into its account from files
//      (#52, `stands_for`), what they said about those rows: what a bank row
//      that took an imported row's place takes from it;
//   4. what the person said on the row itself (lib/txn-annotations.ts), and
//      their own category, carried category and merchant name, which the
//      banks' part applies (lib/activity.ts assembleBankRows).
// So a choice made on one transaction always wins: a category chosen for it,
// a rename of its merchant (or a name given an imported or SimpleFIN row, or
// typed on one entered by hand), a tag taken off it, an exclusion set or
// cleared on it.
//
// FIELD BY FIELD:
//   - excluded: the row's own record (true or false), else unknown when that
//     record can't be read (counted, and marked null: lib/spending.ts), else
//     what was said about the imported rows it stands for (any excluded
//     excludes it; else one that can't be read leaves it unknown; else one
//     put back puts it back), else what was carried (an exclusion, already
//     marked on the cached row, or an include), else a rule's hide (marked
//     excluded_by_rule);
//   - tags: each layer takes off the tags it took off and puts on the tags it
//     put on, over the one before; only tags that exist are shown, in the
//     order they were made (lib/tags.ts);
//   - note: on a bank's row, on one SimpleFIN brought (kept as the bank gave
//     it: lib/manual-txns.ts), and on one imported into a linked account
//     (kept as its file gave it: lib/history-import/), the person's own (an
//     empty one is a note cleared), else the one they wrote on the imported
//     rows it stands for (the earliest import's first), else carried, else
//     what the row came with (a file's memo, say); a row entered by hand or
//     imported into a manual account has its own, written with it;
//   - category: a rule's only on a row with none of its own, marked
//     category_by_rule, so an edit of a manual row never writes it into the
//     row as the row's own (components/ManualTxnSheet.tsx); never on one side
//     of a pair worked out between two SimpleFIN accounts (`paired`), whose
//     category is the pair's, so a total never counts half a transfer: a rule
//     filing one side would make it spending while the other stays a
//     transfer (its name, tags and hide still apply);
//   - name: a rule's on a bank's row whose merchant the person hasn't
//     renamed, and on an imported or SimpleFIN row whose name they haven't
//     given it themselves (own_name); never on a row entered by hand, whose
//     name was typed. The name before is kept (name_before_rules): what rules
//     match, so a rule made from the row matches it, and what an edit of the
//     row starts from.
//
// The facts the assembly keeps for this (account_ref, renamed_from, carried,
// own_name, stands_for) go once applied: they are never sent. The read layer
// reads `stands_for` first: the splits and places in groups of the imported
// rows it names are the bank row's too (lib/split-rows.ts).

import type { Txn, OlderTxn } from './transactions';
import type { TxnAnnotation, CarriedRowFacts } from './txn-annotations';
import { orderTagIds, type TagSet } from './tags';
import { categoryById, choiceText, ownCategory, resolveCategory, type CategoryIndex } from './categories';
import { evaluateRules, matchText, sourceKind, type CompiledRules, type RuleOutcome, type RuleSubject } from './rules';
import { isConnectorKind } from './connectors/types';
import { IMPORTED_TXN_PREFIX } from './history-import/view';
import { applyReview, type ReviewLayer } from './review-layer';

/** One side of a pair worked out between two SimpleFIN accounts
 *  (lib/manual-txns.ts connectorTransfers): its category is the pair's. */
const isPaired = (t: Txn | OlderTxn): boolean => 'paired' in t && t.paired !== undefined;

/** What the layers read besides the rows. */
export type LayerInputs = {
  /** Each transaction's own record (lib/txn-annotations.ts readAnnotations). */
  records: ReadonlyMap<string, TxnAnnotation>;
  /** The ids whose own record couldn't be read or isn't recognised. */
  unknown: ReadonlySet<string>;
  /** The tags that exist; null when none were ever saved or they couldn't
   *  be read, and then no transaction shows any. */
  tags: TagSet | null;
  /** The rules, ready to apply (lib/rules.ts compileRules); none when absent. */
  rules?: CompiledRules;
  /** The categories rows are filed into, which rules' categories are read
   *  against: without them no rule's category applies. */
  ix?: CategoryIndex | null;
  /** How an account's id is known now, following links (lib/link-core.ts). */
  account?: (id: string) => string;
  /** When given, each row's subject (what rules read of it) is put here by
   *  id, for a rule's preview (app/api/rules/preview). */
  subjects?: Map<string, RuleSubject>;
  /** The review queue's approvals and the merchants' defaults
   *  (lib/review-layer.ts); none applied when absent. */
  review?: ReviewLayer;
};

type Row = Txn | OlderTxn;

/** A row of the year, as the Activity tab lists it, rather than one from
 *  before it kept for recurring detection (OlderTxn), which needs no tags or
 *  notes. */
const isListed = (t: Row): t is Txn => 'pending' in t;

/** Whether a rule may give the row its name: never over the person's own
 *  (a rename of a bank's merchant, a name given an imported, SimpleFIN or
 *  Lunch Flow row in the app, the name typed on a row entered by hand), nor on
 *  a row from a source this release doesn't know. */
function renamable(t: Row): boolean {
  if (t.renamed_from !== undefined || t.own_name) return false;
  const kind = sourceKind(t.source);
  return kind === 'plaid' || kind === 'import' || isConnectorKind(kind);
}

/** A row imported into a linked account from its bank's files (#52), which
 *  stays as the file gave it: what the person says about it is kept beside
 *  it, as on a bank's row (lib/txn-annotations.ts). */
const isImportedIntoLinked = (t: Row): boolean => t.transaction_id.startsWith(IMPORTED_TXN_PREFIX);

/** What was said about the rows imported into its account that a posted bank
 *  row stands for (`stands_for`, earlier imports first): their records, and
 *  whether that leaves it excluded (any excluded), unknown (one that can't be
 *  read), put back (one put back), or says nothing of it (undefined). */
function importedSaid(t: Row, inputs: LayerInputs): { records: TxnAnnotation[]; excluded: boolean | null | undefined } {
  const ids = ('pending' in t && t.pending) || !t.stands_for ? [] : t.stands_for;
  const records = ids.map((id) => inputs.records.get(id)).filter((r): r is TxnAnnotation => r !== undefined);
  const excluded = records.some((r) => r.excluded === true)
    ? true
    : ids.some((id) => inputs.unknown.has(id))
      ? null
      : records.some((r) => r.excluded === false)
        ? false
        : undefined;
  return { records, excluded };
}

/** Takes off what a layer took off, then puts on what it put on. */
function layer(set: Set<string>, l: { tags?: readonly string[]; untagged?: readonly string[] } | null | undefined): void {
  if (!l) return;
  for (const id of l.untagged ?? []) set.delete(id);
  for (const id of l.tags ?? []) set.add(id);
}

const NOTHING: RuleOutcome = { tags: [], matched: [] };

/**
 * What a rule's conditions read of a row, before any rule runs: its names
 * (the one shown, which may be the person's for its merchant, the bank's
 * under it, and the merchant behind a payment processor), its amount, the
 * account it is on as known now, its institution, the category it is filed
 * under (the person's choice, else the bank's) and where it came from.
 */
export function subjectOf(
  t: Row,
  ix: CategoryIndex | null,
  account: (id: string) => string = (id) => id,
  /** matchText, or the same with a memo (applyLayers). */
  text: (s: string) => string = matchText,
  /** Whether to say what a preview reads (keeps_category, keeps_name), which
   *  no rule's conditions do. */
  preview = true
): RuleSubject {
  const names = new Set<string>();
  for (const n of [t.name, t.renamed_from, 'counterparty' in t ? t.counterparty : null]) if (n) names.add(text(n));
  const on = t.account_ref ?? ('account_id' in t ? t.account_id : undefined);
  const subject: RuleSubject = {
    names: [...names],
    amount: t.amount,
    account: on ? account(on) : null,
    institution: text(t.institution_name),
    category: ix ? resolveCategory(ix, t).category.id : null,
    source: sourceKind(t.source),
  };
  if (preview) {
    subject.keeps_category = isPaired(t) || (!!ix && !!ownCategory(ix, t));
    subject.keeps_name = !renamable(t);
  }
  return subject;
}

/** Applies every layer to the rows, in place (see the header). */
export function applyLayers(rows: Row[], inputs: LayerInputs): void {
  const rules = inputs.rules?.rules.length ? inputs.rules : null;
  const ix = inputs.ix ?? null;
  // The same names and institutions come back row after row: each is put in
  // the form conditions compare once for this call, and the memo goes with it.
  const matched = new Map<string, string>();
  const text = (s: string) => {
    let v = matched.get(s);
    if (v === undefined) matched.set(s, (v = matchText(s)));
    return v;
  };
  for (const t of rows) {
    const id = t.transaction_id;
    const own = inputs.records.get(id);
    const unknown = inputs.unknown.has(id);
    const carried: CarriedRowFacts | undefined = t.carried;
    const imported = importedSaid(t, inputs);

    // The rules, read against the row as it is before any of them.
    let outcome = NOTHING;
    if (rules || inputs.subjects) {
      const subject = subjectOf(t, ix, inputs.account, text, !!inputs.subjects);
      inputs.subjects?.set(id, subject);
      if (rules) outcome = evaluateRules(rules, subject, ix);
    }
    if (outcome.matched.length > 0) t.rule_ids = outcome.matched;
    else delete t.rule_ids;
    const listed = isListed(t);
    if (listed) {
      delete t.category_by_rule;
      delete t.name_before_rules;
    }
    // A rule's category, unless the person chose one for the row (or wrote
    // one on a row they entered or imported): filed by id, and carrying its
    // words, as a category chosen does, for the rules that read words.
    const mine = ix ? ownCategory(ix, t) : null;
    let ruleId: string | null = null;
    if (outcome.category && ix && !isPaired(t) && !mine) {
      const c = categoryById(ix, outcome.category.id);
      if (c) {
        t.rule_category = c.id;
        t.category = choiceText(c);
        ruleId = outcome.category.rule;
        if (listed) t.category_by_rule = true;
      }
    }
    // A rule's name, over the name the row came with, never the person's own.
    if (outcome.name && renamable(t)) {
      if (listed) t.name_before_rules = t.name;
      t.name = outcome.name.value;
      delete t.name_from_bank;
    }
    // A merchant's default, under the person's own and a rule's, and what the
    // person approved, which nothing but the person moves (lib/review-layer.ts).
    if (inputs.review) applyReview(t, inputs.review, { ix, own: mine, ruleId, listed, paired: isPaired(t) });

    // Excluded. A carried exclusion is already on the cached row, and what
    // was said about the imported rows a bank row stands for is over it; a
    // rule's hide is under everything the person said.
    delete t.excluded_by_rule;
    if (own?.excluded === true) t.excluded = true;
    else if (own?.excluded === false) delete t.excluded;
    else if (unknown) t.excluded = null;
    else if (imported.excluded === true) t.excluded = true;
    else if (imported.excluded === false) delete t.excluded;
    else if (imported.excluded === null) {
      if (t.excluded !== true) t.excluded = null;
    } else if (carried?.excluded === false) delete t.excluded;
    else if (t.excluded !== true && outcome.hide) {
      t.excluded = true;
      t.excluded_by_rule = true;
    }

    if (isListed(t)) {
      // Tags, layer over layer: the rules', then carried, then what was said
      // about the imported rows it stands for, then the row's own.
      const tags = new Set<string>(outcome.tags);
      layer(tags, carried);
      for (const r of imported.records) layer(tags, r);
      layer(tags, own);
      const shown = orderTagIds(inputs.tags, tags);
      if (shown.length > 0) t.tags = shown;
      else delete t.tags;

      // A note on a bank's row, on one SimpleFIN brought, or on one imported
      // into a linked account: the person's own (an empty one cleared it),
      // else theirs on the imported rows it stands for, else carried, else
      // the row's. None is absent on a bank's row and null on a book's or an
      // imported one's, as each always was.
      if (t.source === undefined || isConnectorKind(t.source) || isImportedIntoLinked(t)) {
        const said = imported.records.find((r) => r.note !== undefined)?.note;
        const note = own?.note !== undefined ? own.note : said !== undefined ? said : (carried?.note ?? t.note);
        if (note) t.note = note;
        else if (t.source === undefined) delete t.note;
        else t.note = null;
      }
    }

    delete t.carried;
    delete t.account_ref;
    delete t.renamed_from;
    delete t.own_name;
    delete t.stands_for;
    if ('content_key' in t) delete t.content_key;
    if ('pending_from' in t) delete t.pending_from;
  }
}
