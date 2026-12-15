"use client";

// Activity tab: month-by-month breakdown of the last ~12 months of
// transactions. A scrollable "Net by month" column row selects the month:
// each column's height is that month's net magnitude and its color the sign
// (green positive, red negative). Below it, a two-line chart traces cumulative
// income vs spend across the days of the selected month. Money in / money
// out / net heads the panel, said once (components/MonthFigures.tsx;
// transfers and loan payments excluded, so credit-card payments don't
// double-count as both spending and income, and so is anything the person
// excluded; every total is in one currency and says what it left out in
// others: lib/spending.ts); top spending, rolled up to
// your category groups (components/CategoryRollup.tsx), draws as single-hue
// horizontal bars (magnitude lives in length, not color); and finally the
// searchable transaction list, each row a button that opens its sheet
// (components/TransactionSheet.tsx), where a manual row can be edited, any
// row given another of your categories, and any row excluded from budgets
// and reports. Each row shows the name of the category it is filed under
// (lib/categories.ts), so renaming a category renames it here at once.

import { Fragment, useEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent, type MouseEvent, type ReactNode } from "react";
import ActivityBar, { ACTIVITY_PANEL, segmentTabId, type ActivityMonth, type ActivitySegment } from "./ActivityBar";
import { Menu } from "./Menu";
import { focusInsteadOf } from "./Sheet";
import { Segmented } from "./Segmented";
import ReportsEntry, { ReportsQuickLink } from "./ReportsEntry";
import { ActivityListSkeleton } from "./LoadingSkeletons";
import MonthFlowChart from "./MonthFlowChart";
import MonthFigures from "./MonthFigures";
import { formatDay, formatInstantDay, formatMoney, signedCompactMoney, signedMoney, spoken } from "@/lib/format";
import { textWidth } from "@/lib/sankey";
import { Masked } from "./HideAmounts";
import { countsInTotals, countTransactions, currencyOf, historyCount, isExcluded, isTransfer, leftOutByCurrency, leftOutText, pairedPlaidLoanIds, uncategorizedFrom, uncategorizedFromConnector, uncategorizedNote } from "@/lib/spending";
import { conversionIn, convertedText, leftOutWhy, totalsIn } from "@/lib/fx/totals";
import type { FxTable } from "@/lib/fx/rates";
import { localDate, localMonth } from "@/lib/local-date";
import { monthGapNotes, type Incomplete, type Stopped } from "@/lib/month-coverage";
import { missingEmptyNotes, missingMonthNotes, noSpending, withoutNote, NO_CONNECTIONS_WITHOUT, type NoTransactionsView } from "@/lib/no-transactions";
import { importedRowsNote } from "@/lib/history-import/view";
import { displayName, filedId, indexTaxonomy, type CategoryKind, type Taxonomy } from "@/lib/categories";
import CategoryRollup from "./CategoryRollup";
import type { BulkAnswer, BulkUndoAnswer, CategoryChoice, ExclusionSaved } from "./transaction-edits";
import type { BulkAsk } from "@/lib/bulk-edit";
import type { Tag } from "@/lib/tags";
import TagChips from "./TagChips";
import TagFilter from "./TagFilter";
import ChipSelect from "./ChipSelect";
import SpendByTag from "./SpendByTag";
import type { TagChange } from "./TxnTagsNote";
import { accountFilterKey, categoryFilterKey, searchEntries } from "./txn-search";
import CashFlowSankey, { FlowShown } from "./CashFlowSankey";
import { inPeriod, isLoanPaymentOut, periodCaption, periodEnding, periodGapNotes, pickedRows, SPANS, type FlowPick, type PeriodKey } from "@/lib/cash-flow";
import { bankRows, type GroupAway, type GroupOutside, type SplitParent } from "@/lib/split-rows";
import type { SettlesMark, SettlesUnapplied, SharedIou, SharedMark, SharedPart, SharedUnapplied } from "@/lib/shared-expenses/rows";
import SplitSheet from "./SplitSheet";
import GroupSheet from "./GroupSheet";
import { entryLabel, MemberRows, PartRows, wholeSplits } from "./SplitRows";
import { needsReview, type ReviewMarks } from "@/lib/review-layer";
import type { ReviewControls } from "./review-state";
import ReviewBar from "./ReviewBar";
import CardMode from "./CardMode";
import type { SharedRowHooks } from "./SharedRows";
import TransactionSheet, { findTarget, TxnNotes, type SheetTarget } from "./TransactionSheet";
import type { SheetLevel } from "./Sheet";
import BulkSheet from "./BulkSheet";
import type { RuleDraft } from "./rules-state";
import { provenanceWords, rowAccountNames, unsureCategory } from "./txn-words";
import { shownName } from "@/lib/merchant-name";
import { receiptRows, unknownNote, type ReceiptChoice } from "./receipt-filter";
import { activityMonth, activityOpensOn, writeMonth, type ViewMonth } from "./view-month-state";
import { Notice } from './TotalCaveats';
import SelectBar, { BoxCheck, BoxDash } from "./SelectBar";
import { canSelect, rangeOf, selectAllName, selectedWords, selectRowName } from "./txn-select";
import { useAmountsHidden } from "./hide-amounts";

// What a row and its sheet say of a transaction (components/txn-words.ts),
// re-exported for code that imported them from here.
export { exclusionOffer, nameForRules, pairedWords } from "./txn-words";

// Stable empty defaults, as in Insights: a fresh literal per render would be
// a new identity each time.
const NO_GAPS: Incomplete[] = [];
const NO_STOPPED: Stopped[] = [];
const NO_TAGS: Tag[] = [];
const NO_NOTES: string[] = [];
const NO_CHOSEN: ReadonlySet<string> = new Set();

export type Txn = {
  transaction_id: string;
  date: string;
  name: string;
  // The bank's own text, shown readably (lib/merchant-name.ts, lib/transactions.ts).
  name_from_bank?: true;
  amount: number;
  pending: boolean;
  account_name: string;
  // As in lib/transactions.ts: the account's type, for the cash forecast.
  account_type?: string | null;
  institution_name: string;
  // As in lib/transactions.ts: the category words the rules read, and, once
  // filed into the person's categories, the category's id, the name to show
  // (null for a row that says nothing) and the kind it counts as.
  category: string | null;
  category_id?: string;
  category_name?: string | null;
  category_kind?: CategoryKind;
  iso_currency_code: string | null;
  unofficial_currency_code?: string | null;
  vendor_key: string;
  logo_url: string | null;
  category_icon_url: string | null;
  subcategory: string | null;
  category_confidence: string | null;
  transaction_code: string | null;
  payment_channel: string | null;
  datetime: string | null;
  website: string | null;
  check_number: string | null;
  account_owner: string | null;
  city: string | null;
  region: string | null;
  counterparty: string | null;
  payment_processor: string | null;
  payment_reference: string | null;
  // As in lib/transactions.ts: on manual rows, and on rows the person excluded.
  source?: string;
  // As in lib/transactions.ts (#52): on a bank row standing for a row
  // imported from the bank's file at another amount, that row's amount.
  imported_amount?: number;
  account_id?: string;
  note?: string | null;
  excluded?: boolean | null;
  // As in lib/transactions.ts: the ids of the tags it carries (lib/tags.ts),
  // the rules that match it (lib/rules.ts), whether a rule hid it, whether
  // its category is a rule's, and the name it had before a rule named it.
  tags?: string[];
  rule_ids?: string[];
  excluded_by_rule?: true;
  category_by_rule?: true;
  name_before_rules?: string;
  // As in lib/transactions.ts: one side of a pair Nya worked out between two
  // SimpleFIN accounts.
  paired?: "card" | "loan" | "transfer";
  // As in lib/transactions.ts (#39, lib/split-rows.ts): a part of a split
  // transaction, in its place; a transaction whose split couldn't be read or
  // no longer fits; a group's row, its transactions inside it. And, on a
  // split transaction put back whole for the list (bankRows), its parts. A
  // bank row standing for a row imported from a file is split or grouped as
  // that row was, its parts or its place in the group naming that row, where
  // an edit is made (split_carried_from, group_carried_from).
  split_of?: string;
  split_index?: number;
  split_count?: number;
  split_excluded?: true;
  split_remainder?: { was: number };
  split_parent?: SplitParent;
  split_updated_at?: string;
  split_carried_from?: string;
  split_unread?: true;
  split_unapplied?: "currency";
  split_parts?: Txn[];
  group_id?: string;
  group_members?: Txn[];
  group_missing?: number;
  group_removed?: number;
  group_unapplied?: { id: string; name: string };
  group_outside?: GroupOutside;
  group_carried_from?: string;
  // Why its transactions that aren't counted in it aren't, where known.
  group_away?: GroupAway[];
  // As in lib/transactions.ts (#49, lib/shared-expenses/rows.ts): a shared
  // transaction's own row and its amount before your part, a payment's, the
  // rows that layer adds (another's part, a paid-back part, an IOU's row,
  // on no account), their transaction (shared_of), and, on a transaction
  // put back whole for the list (bankRows), its rows.
  shared?: SharedMark;
  shared_was?: number;
  shared_of?: string;
  shared_part?: SharedPart;
  shared_iou?: SharedIou;
  shared_parts?: Txn[];
  shared_carried_from?: string;
  shared_unapplied?: SharedUnapplied;
  shared_twice?: string[];
  settles?: SettlesMark;
  settles_unapplied?: SettlesUnapplied;
  // As in lib/transactions.ts (#47): whether it has receipts or documents
  // (null when that couldn't be read), and the ids whose files it shows.
  attached?: true | null;
  attached_on?: string[];
  // And, as in lib/transactions.ts, the review queue's marks
  // (lib/review-layer.ts ReviewMarks): whether it needs review, when it was
  // approved, what changed since, and the merchant's default that filed it.
} & ReviewMarks;

/**
 * What an empty list says, from what narrows it: one filter on says what it
 * looked for; the search, or more than one, says nothing matches them; none,
 * that the month (or the cash flow's pick) has nothing.
 */
/** A transaction's row on the list, by its id (`data-txn-row`): for focus
 *  to come back to once the list is drawn anew. None for an id a selector
 *  can't hold as it is. */
export function findTxnRow(id: string): HTMLElement | null {
  if (/["\\\n]/.test(id)) return null;
  return document.querySelectorAll<HTMLElement>(`button[data-txn-row="${id}"]`)[0] ?? null;
}

export function emptyListWords(on: { query: boolean; tag: boolean; account?: boolean; category?: boolean; review: boolean; unsure?: boolean; receipt: ReceiptChoice; pick: boolean; unloaded?: boolean }): string {
  const count = [on.query, on.tag, !!on.account, !!on.category, on.review, !!on.unsure, on.receipt !== ""].filter(Boolean).length;
  if (count === 0) return on.pick ? "Nothing to list." : on.unloaded ? "No transactions loaded." : "No transactions this month.";
  if (count > 1) return on.query ? "No transactions match your search and filters." : "No transactions match these filters.";
  if (on.review) return "Nothing listed needs review.";
  if (on.unsure) return "No category listed is one Plaid was unsure of.";
  if (on.receipt === "with") return "No transaction listed has a receipt or document.";
  if (on.receipt === "without") return "Nothing listed over that amount is missing a receipt.";
  if (on.tag) return "No transaction listed has that tag.";
  if (on.account) return "No transaction listed is on that account.";
  if (on.category) return "No transaction listed is in that category.";
  return "No transactions match your search.";
}

// Amounts in their currency (lib/format.ts), never assumed to be dollars.

// Signed and compact (+$8.9K / −$1.2K / +$609 / $0), for the narrow Net by
// month bar labels; aria-label carries the full cent-accurate amount.
function fmtNetSigned(n: number, currency: string | null): string {
  return signedCompactMoney(n, currency, { always: true, wholeUnderThousand: true });
}

// How wide Net by month's columns are, in px: the widest label drawn at its
// 12px, so every column is as wide as the widest, and never under a finger's
// 42. What is drawn: while amounts are hidden every label is the same mask,
// so the columns say nothing of how large a hidden figure is.
function trendColumn(nets: readonly number[], currency: string | null): number {
  const widest = Math.max(0, ...nets.map((n) => textWidth(fmtNetSigned(n, currency), 12)));
  return Math.max(42, Math.ceil(widest) + 4);
}

// Plaid's convention: positive amounts are money leaving the account, so the
// displayed value flips sign (positive = money in).
function fmtTxnAmount(amount: number, currency: string | null): string {
  return signedMoney(-amount, currency, { always: true });
}

// The per-day net, in display terms (positive = net money in), one figure per
// currency the day's counted rows are in, the totals' first: never added across
// currencies. Zero renders without a sign; empty (transfers/excluded only) is "--".
function fmtDayNet(nets: Map<string | null, number>, currency: string | null): string {
  if (nets.size === 0) return "--";
  return [...nets.keys()]
    .sort((a, b) => (a === currency ? -1 : b === currency ? 1 : String(a) < String(b) ? -1 : 1))
    .map((c) => {
      const n = nets.get(c)!;
      return signedMoney(Math.abs(n) < 0.005 ? 0 : n, c);
    })
    .join(" · ");
}

// A day's heading: "Today", "Yesterday", "Aug 7", "Aug 7, 2025" (lib/format.ts formatDay).
function fmtTxnDate(iso: string): string {
  return formatDay(iso);
}

// Full date with month and year for cross-month search results ("Apr 3, 2026").
function fmtAllMonthsDate(iso: string): string {
  return new Date(`${iso}T12:00:00Z`).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });
}

/** The bar's month, in full: "October 2026". */
function monthName(ym: string): string {
  return new Date(`${ym}-01T00:00:00`).toLocaleDateString(undefined, { month: "long", year: "numeric" });
}

function monthLabel(ym: string): string {
  const d = new Date(`${ym}-01T00:00:00`);
  const now = new Date();
  const sameYear = d.getFullYear() === now.getFullYear();
  return d.toLocaleDateString(
    undefined,
    sameYear ? { month: "short" } : { month: "short", year: "2-digit" },
  );
}

// Money moving between your own accounts isn't income or spending, and a
// transaction the person excluded counts in no total: both decided in
// lib/spending.ts, which every total uses. isTransfer is re-exported for code
// that imported it from here.
export { isTransfer } from "@/lib/spending";

// Base category options for recategorization, merged with whatever
// categories appear in the data (categoryOptions).
const BASE_CATEGORIES = [
  "food and drink",
  "general merchandise",
  "transportation",
  "travel",
  "rent and utilities",
  "entertainment",
  "personal care",
  "medical",
  "general services",
  "income",
  "transfer in",
  "transfer out",
  "loan payments",
  "other",
];

/** A row's category as the list shows it: the name of the category it is
 *  filed under, or, on a row not filed (no categories loaded), its words. */
export function categoryLabel(t: Pick<Txn, "category" | "category_name">): string | null {
  const name = t.category_name !== undefined ? t.category_name : t.category;
  return name ? displayName(name) : null;
}

/** The categories to choose from when the person's own couldn't be loaded:
 *  the base ones and every one in the data, sorted, as before categories had
 *  ids. Shared with the quick-add form (components/ManualTxnSheet.tsx). */
export function categoryOptions(txns: Txn[] | null): string[] {
  const set = new Set(BASE_CATEGORIES);
  (txns ?? []).forEach((t) => {
    if (t.category) set.add(t.category);
  });
  return [...set].sort();
}

export default function MonthBreakdown({
  txns,
  fx = null,
  notes,
  asideNotes = NO_NOTES,
  loading,
  taxonomy = null,
  onRecategorize,
  onRename,
  onAddTransaction,
  addMakesAccount = false,
  onImport,
  onEditTransaction,
  onToggleExcluded,
  onUndoExcluded,
  onBulkEdit,
  onBulkUndo,
  actionError = null,
  incomplete = NO_GAPS,
  stopped = NO_STOPPED,
  withoutTransactions = NO_CONNECTIONS_WITHOUT,
  tags = NO_TAGS,
  onChangeTags,
  onSaveNote,
  ruleLevel,
  ruleSentenceOf,
  onSplitsChanged,
  review,
  shared,
  onAttachmentsChanged,
  onManageTags,
  segment: segmentShown,
  onSegment,
  sharedSegment = null,
  viewMonth,
  onViewMonth,
  onOpenConnections,
  openTxnRequest = null,
  onOpenTxnHandled,
  accountRequest = null,
}: {
  txns: Txn[] | null;
  /** What the totals convert with, once a home currency is chosen
   *  (app/api/transactions `fx`); null without one. */
  fx?: FxTable | null;
  /** What the load couldn't read, or couldn't apply as it says: said under
   *  the list and beside the chart, whose figures it bears on. */
  notes: string[];
  /** What only the list says, after those: what no figure reads (tags, the
   *  review queue's settings), so never beside the chart. */
  asideNotes?: string[];
  loading: boolean;
  /** Your categories (components/categories-state.ts): the list to choose
   *  one from, and the groups top spending rolls up to. Null until loaded. */
  taxonomy?: Taxonomy | null;
  /** May return a promise that resolves true once the change is saved, so
   *  the sheet says it was kept only then. */
  onRecategorize: (transaction_id: string, choice: CategoryChoice) => unknown;
  /** May return a promise that resolves null once the rename is saved, or
   *  to what went wrong, which the Rename vendor sheet says while it stays
   *  open (components/transaction-edits.ts rename). */
  onRename: (vendor_key: string, name: string) => unknown;
  /** Opens the quick-add form (components/ManualTxnSheet.tsx); with no
   *  manual account to add to, it adds one first. */
  onAddTransaction?: () => void;
  /** There is no manual account to add to yet: the empty card says the
   *  transaction goes on one added first. */
  addMakesAccount?: boolean;
  /** Opens the import sheet (components/ImportSheet.tsx); left out when there
   *  is no manual account to import into. */
  onImport?: () => void;
  /** Opens a manual row's edit form. */
  onEditTransaction?: (t: Txn) => void;
  /** Leaves a transaction out of budgets and reports, or puts it back. */
  onToggleExcluded?: (t: Txn, excluded: boolean) => unknown;
  /** Undoes an exclusion or an include exactly, as it stood before. */
  onUndoExcluded?: (saved: ExclusionSaved) => Promise<string | null>;
  /** One change to every row selected (components/transaction-edits.ts
   *  bulkEdit), and its Undo: the selection's sheet (components/BulkSheet.tsx),
   *  opened by Edit in the selection bar. Without them, no Edit. */
  onBulkEdit?: (ask: BulkAsk) => Promise<BulkAnswer>;
  onBulkUndo?: (undo: string) => Promise<BulkUndoAnswer>;
  /** Why the last change to a transaction didn't save. */
  actionError?: string | null;
  /** Connections that bring in no transactions (lib/no-transactions.ts): an
   *  empty list says why rather than "no transactions", rows entered by hand
   *  or imported name them under the month instead, and a bank account or
   *  card whose transactions don't come in is named under every month. */
  withoutTransactions?: NoTransactionsView;
  /** Institutions whose rows this load lacks, or lacks the oldest of
   *  (/api/transactions), and connections whose transactions have stopped
   *  (their health): the month's totals say so (lib/month-coverage.ts). */
  incomplete?: Incomplete[];
  stopped?: Stopped[];
  /** Your tags (components/tags-state.ts): names and colors for each row's
   *  tag ids, the filter, and spending by tag. */
  tags?: Tag[];
  /** Puts tags on a transaction or takes them off, or makes one as typed:
   *  a promise of true once saved, for its sheet to say so. */
  onChangeTags?: (t: Txn, change: TagChange) => unknown;
  /** Saves a transaction's note (empty clears it), as onChangeTags. */
  onSaveNote?: (t: Txn, note: string) => unknown;
  /** The rule drawer's form (components/RuleSheet.tsx) on a new rule made
   *  from a transaction, `draft`, drawn as a level of its sheet. */
  ruleLevel?: (draft: RuleDraft, level: SheetLevel) => ReactNode;
  /** A rule, by id, in a sentence, for the rules a transaction matches. */
  ruleSentenceOf?: (id: string) => string | null;
  /** After a split or a group is saved or undone (components/SplitSheet.tsx,
   *  components/GroupSheet.tsx): the list read again. Without it, nothing is
   *  offered to split or group. */
  onSplitsChanged?: () => void | Promise<void>;
  /** The review queue (components/review-state.ts): what needs review, its
   *  filter, Card Mode and approving. Without it, none is shown. */
  review?: ReviewControls;
  /** Shared expenses (#49, components/SharedRows.tsx): each row's line, and
   *  sharing or confirming a payment from its detail. Without it, none. */
  shared?: SharedRowHooks;
  /** After a receipt or document is added, moved or deleted (#47): the list
   *  read again, for its paperclips. Without it (no file store connected),
   *  no receipt is shown, offered or filtered by. */
  onAttachmentsChanged?: () => void;
  /** From a transaction's sheet: the tags themselves (Settings), to rename
   *  or delete one. Without it, no way there is offered. */
  onManageTags?: (t: Txn) => void;
  /** The segment shown (components/ActivityBar.tsx) and how to choose
   *  another, when the caller keeps it: the dashboard does, so the tab
   *  comes back on the last one chosen. Left out, it keeps its own,
   *  starting on Transactions. */
  segment?: ActivitySegment;
  onSegment?: (s: ActivitySegment) => void;
  /** What the Shared segment shows: the Shared expenses card. */
  sharedSegment?: ReactNode;
  /** The month shared with Budgets (components/view-month-state.ts), and
   *  its writer; without them the tab keeps its own. */
  viewMonth?: ViewMonth;
  onViewMonth?: (m: ViewMonth) => void;
  /** Opens Accounts / Connections when a bank's transactions need reconnecting. */
  onOpenConnections?: () => void;
  /** Opens a specific transaction's sheet when navigating from Home. */
  openTxnRequest?: { id: string; at: number } | null;
  onOpenTxnHandled?: () => void;
  /** The list filtered to one account (its accountFilterKey), from its
   *  sheet's Transactions: each request (`at`) once, with the other filters
   *  and the search cleared so its rows all show. */
  accountRequest?: { key: string; at: number } | null;
}) {
  const [ownSegment, setOwnSegment] = useState<ActivitySegment>("transactions");
  const segment = segmentShown ?? ownSegment;
  const chooseSegment = onSegment ?? setOwnSegment;
  // The month asked for (null: the one the tab opens on), shared with Budgets
  // when the dashboard passes it; and the month a cash-flow pick holds, here
  // alone, so a pick never moves Budgets.
  const [ownMonth, setOwnMonth] = useState<ViewMonth>(null);
  const wantMonth = onViewMonth ? (viewMonth ?? null) : ownMonth;
  const writeViewMonth = onViewMonth ?? setOwnMonth;
  const [pin, setPin] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  // The row whose sheet is open (components/TransactionSheet.tsx), kept
  // while it slides out, with the errors already said when it opened, so
  // the sheet says only those its own changes bring. Each opening is its
  // own (`n`): what was typed or offered in the last one doesn't carry over.
  const [sheet, setSheet] = useState<{ target: SheetTarget; open: boolean; seen: (string | null)[]; n: number } | null>(null);
  const listHeading = useRef<HTMLHeadingElement>(null);
  // The empty card's Add a transaction, drawn anew while its sheet is open
  // (Import a file joins it once a first manual account is added): focus
  // comes back to the one there is then, or to the list's heading once the
  // list has a row and the card is gone.
  const addButton = useRef<HTMLButtonElement>(null);
  const [tagFilter, setTagFilter] = useState(""); // a tag's id; "" for every transaction
  const [accountFilter, setAccountFilter] = useState(""); // accountFilterKey; "" for every account
  const [accountAsked, setAccountAsked] = useState<number | null>(null);
  const [categoryFilter, setCategoryFilter] = useState(""); // categoryFilterKey; "" for every category
  const [searchAllMonths, setSearchAllMonths] = useState(false);
  // A node of the cash flow tapped (#41): the list shows its transactions,
  // from every month of its period, until it is cleared or a month is chosen.
  // The chart's period is kept here beside it: a reload shows a spinner in
  // the chart's place, and it must come back on the pick's period.
  const [flowPick, setFlowPick] = useState<FlowPick | null>(null);
  // Spending's period: its length (SPANS), ending with the bar's month. Kept
  // here, so a reload's spinner brings it back, and across segments.
  const [span, setSpan] = useState<PeriodKey>("this-month");
  const listRef = useRef<HTMLDivElement>(null);
  const shownRef = useRef<HTMLDivElement>(null);
  const pickedNow = useRef(false);
  // The split being made or changed, and the group (#39).
  const [splitting, setSplitting] = useState<Txn | null>(null);
  const [grouping, setGrouping] = useState<{ start: Txn | null; group: Txn | null }>({ start: null, group: null });
  const [splitError, setSplitError] = useState<string | null>(null);
  // The review queue: the To review filter, and Card Mode, open.
  const [reviewOnly, setReviewOnly] = useState(false);
  const [cardsOpen, setCardsOpen] = useState(false);
  const reviewing = reviewOnly && !!review?.view?.on;
  // The filter to the rows whose category Plaid wasn't sure of
  // (txn-words.ts unsureCategory), from the chip that counts them.
  const [unsureOnly, setUnsureOnly] = useState(false);
  // Rows chosen for a change to many at once (components/txn-select.ts), by
  // id; the last one clicked, for Shift+click, with the month and segment it
  // was clicked in, and whether Shift was down on it; Select all, where focus
  // goes once the bar is gone; whether focus is in the bar; and what a screen
  // reader hears once the selection is cleared.
  const [chosen, setChosen] = useState<ReadonlySet<string>>(NO_CHOSEN);
  const anchor = useRef<{ id: string; scope: number } | null>(null);
  const shiftPick = useRef(false);
  const selectAllBox = useRef<HTMLInputElement>(null);
  const inBar = useRef(false);
  const [selectionSaid, setSelectionSaid] = useState("");
  // The selection's sheet (Edit): open, each opening afresh (`n`), and what
  // the list's status line said as it opened, held while it is open so it
  // doesn't speak over the sheet's done line.
  const [bulk, setBulk] = useState<{ open: boolean; n: number; said: string }>({ open: false, n: 0, said: "" });
  const amountsHidden = useAmountsHidden();
  if (accountRequest && accountRequest.at !== accountAsked) {
    setAccountAsked(accountRequest.at);
    setAccountFilter(accountRequest.key);
    setQuery("");
    setTagFilter("");
    setCategoryFilter("");
    setReviewOnly(false);
    setUnsureOnly(false);
    setFlowPick(null);
  }
  // The filter by receipt (#47, components/receipt-filter.ts), and the amount
  // a transaction without one is over.
  const [receiptChoice, setReceiptChoice] = useState<ReceiptChoice>("");
  const [receiptOver, setReceiptOver] = useState("");
  const byReceipt: ReceiptChoice = onAttachmentsChanged ? receiptChoice : "";

  const pickable = useMemo(() => categoryOptions(txns), [txns]);

  const months = useMemo(() => {
    const set = new Set<string>();
    (txns ?? []).forEach((t) => set.add(t.date.slice(0, 7)));
    return [...set].sort().reverse().slice(0, 12);
  }, [txns]);

  // The month asked for when it is listed, else the nearest before it
  // (components/view-month-state.ts activityMonth).
  const thisMonth = localMonth();
  const selected = activityMonth(pin ?? wantMonth, months, thisMonth);

  const monthTxns = useMemo(
    () => (txns ?? []).filter((t) => t.date.slice(0, 7) === selected),
    [txns, selected],
  );
  // Spending's period, and its rows: every card there sums them.
  const period = useMemo(() => (selected ? periodEnding(span, selected) : null), [span, selected]);
  const periodTxns = useMemo(() => {
    if (!period) return [];
    const within = inPeriod(period);
    return (txns ?? []).filter((t) => within(t.date));
  }, [txns, period]);
  const onSpending = segment === "spending";
  const today = localDate();

  // Every total on the tab sums amounts in one currency, the same for every
  // month so the trend compares like with like: the home currency once one
  // is chosen, each row in another converted at its own day's rate
  // (lib/fx/totals.ts), else the one most of the transactions are in; what
  // can't be counted in it is named, not added (lib/spending.ts). The totals
  // add up `counted`; the list shows the rows as they are.
  const counted = useMemo(() => totalsIn(txns ?? [], fx), [txns, fx]);
  const currency = counted.currency;
  const countedMonth = useMemo(() => counted.rows.filter((t) => t.date.slice(0, 7) === selected), [counted, selected]);
  const countedPeriod = useMemo(() => {
    if (!period) return [];
    const within = inPeriod(period);
    return counted.rows.filter((t) => within(t.date));
  }, [counted, period]);
  // What the figures shown sum: the bar's month on Transactions, the period
  // on Spending. One segment is drawn at a time, so the sums below are its.
  const scopeTxns = onSpending ? periodTxns : monthTxns;
  const scopeCounted = onSpending ? countedPeriod : countedMonth;
  const leftOut = useMemo(
    () => leftOutWhy(leftOutText(leftOutByCurrency(scopeCounted, currency), currency), conversionIn(scopeCounted, counted.conversion)),
    [scopeCounted, currency, counted]
  );
  const convertedNote = useMemo(() => convertedText(conversionIn(scopeCounted, counted.conversion)), [scopeCounted, counted]);
  // Rows imported into linked accounts from files (#52): the totals say so.
  const periodWords = onSpending && period && period.months.length > 1 ? "this period" : "this month";
  const importedNote = useMemo(() => importedRowsNote(scopeTxns, periodWords), [scopeTxns, periodWords]);

  // Rows the person excluded, and rows whether they did couldn't be read
  // (counted, so the total may include one): both said under the summary.
  // A split transaction is one, however many of its parts are (#39).
  // Another person's part of a shared transaction, or money paid back
  // between the person and someone (lib/shared-expenses/rows.ts), is no
  // exclusion of theirs: counted apart.
  const { excludedCount, hiddenCount, unknownCount, sharedCount } = useMemo(() => {
    const excluded = new Set<string>();
    const hidden = new Set<string>();
    const unknown = new Set<string>();
    const shared = new Set<string>();
    for (const t of scopeTxns) {
      const id = t.split_of ?? t.shared_of ?? t.transaction_id;
      if (t.shared_part !== undefined) shared.add(id);
      else if (t.excluded === true && t.excluded_by_rule) hidden.add(id);
      else if (t.excluded === true) excluded.add(id);
      else if (t.excluded === null) unknown.add(id);
    }
    return { excludedCount: excluded.size, hiddenCount: hidden.size, unknownCount: unknown.size, sharedCount: shared.size };
  }, [scopeTxns]);

  const pairedLoans = useMemo(() => pairedPlaidLoanIds(counted.rows), [counted.rows]);

  const { moneyIn, moneyOut, loanPaymentsTotal, categories, byCategoryId } = useMemo(() => {
    let inflow = 0;
    let outflow = 0;
    let loanOut = 0;
    // By the words a row carries (no categories loaded), and by the id of
    // the category it is filed under, for the rollup to groups.
    const byCategory: Record<string, number> = {};
    const byCategoryId = new Map<string, number>();
    const ix = taxonomy ? indexTaxonomy(taxonomy) : null;
    for (const t of scopeCounted) {
      if (!countsInTotals(t, currency)) {
        if (isLoanPaymentOut(t, currency, pairedLoans)) loanOut += t.amount;
        continue;
      }
      if (t.amount < 0) {
        inflow += -t.amount;
      } else {
        outflow += t.amount;
        const cat = t.category ?? "other";
        byCategory[cat] = (byCategory[cat] ?? 0) + t.amount;
        if (ix) {
          const id = filedId(ix, t);
          byCategoryId.set(id, (byCategoryId.get(id) ?? 0) + t.amount);
        }
      }
    }
    const categories = Object.entries(byCategory)
      .sort((a, b) => b[1] - a[1])
      .slice(0, 5);
    return { moneyIn: inflow, moneyOut: outflow, loanPaymentsTotal: loanOut, categories, byCategoryId };
  }, [scopeCounted, currency, taxonomy, pairedLoans]);

  // Online vs in-store spending, from Plaid's payment_channel. Only rows that
  // carry a channel count toward the split (unknown ones are left out rather
  // than guessed), so the two need not sum to the month's total outflow.
  const channelSplit = useMemo(() => {
    let online = 0;
    let inStore = 0;
    for (const t of scopeCounted) {
      if (t.amount <= 0 || !countsInTotals(t, currency)) continue;
      if (t.payment_channel === "online") online += t.amount;
      else if (t.payment_channel === "in store") inStore += t.amount;
    }
    return { online, inStore };
  }, [scopeCounted, currency]);

  // Top places by spend, from transaction location. Disambiguates same-named
  // merchants and gives a light geo view without a map dependency.
  const topCities = useMemo(() => {
    const byCity: Record<string, number> = {};
    for (const t of scopeCounted) {
      if (t.amount <= 0 || !countsInTotals(t, currency) || !t.city) continue;
      const label = t.region ? `${t.city}, ${t.region}` : t.city;
      byCity[label] = (byCity[label] ?? 0) + t.amount;
    }
    return Object.entries(byCity)
      .sort((a, b) => b[1] - a[1])
      .slice(0, 5);
  }, [scopeCounted, currency]);

  // Net per month (oldest → newest) for the trend columns. Bar height tracks
  // net magnitude and bar color tracks its sign (green positive, red negative),
  // so a month you overspent reads as a tall red bar and one you saved as a
  // tall green one.
  const trend = useMemo(
    () =>
      [...months].reverse().map((m) => {
        let inflow = 0;
        let outflow = 0;
        for (const t of counted.rows) {
          if (t.date.slice(0, 7) !== m || !countsInTotals(t, currency)) continue;
          if (t.amount < 0) inflow += -t.amount;
          else outflow += t.amount;
        }
        return { month: m, net: inflow - outflow };
      }),
    [counted, months, currency],
  );

  // Keep the newest month in view when the row overflows (older months scroll
  // off to the left), and again each time Spending is opened, which draws it.
  const trendRef = useRef<HTMLDivElement>(null);
  const [trendFade, setTrendFade] = useState({ left: false, right: false });
  const syncTrendFade = () => {
    const el = trendRef.current;
    if (!el) return;
    const left = el.scrollLeft > 4;
    const right = el.scrollLeft + el.clientWidth < el.scrollWidth - 4;
    setTrendFade((prev) => (prev.left === left && prev.right === right ? prev : { left, right }));
  };
  useEffect(() => {
    const el = trendRef.current;
    if (!el) return;
    el.scrollLeft = el.scrollWidth;
    syncTrendFade();
  }, [trend.length, segment]);

  // A segment chosen from the bar while the bar is pinned opens at its top,
  // just under the bar, not where the last one was scrolled to. (A pick
  // scrolls to the list itself.)
  const panelRef = useRef<HTMLDivElement>(null);
  const switched = useRef(false);
  useEffect(() => {
    if (!switched.current) return;
    switched.current = false;
    const el = panelRef.current;
    const pinned = el?.previousElementSibling;
    if (el && pinned && el.getBoundingClientRect().top < pinned.getBoundingClientRect().bottom) el.scrollIntoView({ block: "start" });
  }, [segment]);
  const switchSegment = (s: ActivitySegment) => {
    if (s === segment) return;
    switched.current = true;
    chooseSegment(s);
  };

  // Each account's name on a row: its institution only where two share a
  // name (txn-words.ts rowAccountNames), from every row loaded.
  const accountName = useMemo(() => rowAccountNames(txns ?? []), [txns]);
  // Unique accounts and categories for the Transaction filter chips (each chip
  // shows only when 2+ options exist, or while a selection is active).
  const accountOptions = useMemo(() => {
    const map = new Map<string, string>();
    for (const t of txns ?? []) {
      if (t.shared_iou) continue;
      const key = accountFilterKey(t);
      if (!map.has(key)) map.set(key, accountName(t));
    }
    return [...map.entries()].sort((a, b) => a[1].localeCompare(b[1]));
  }, [txns, accountName]);
  const categoryFilterOptions = useMemo(() => {
    const map = new Map<string, string>();
    for (const t of txns ?? []) {
      const key = categoryFilterKey(t);
      if (!map.has(key)) map.set(key, categoryLabel(t) ?? "Other");
    }
    return [...map.entries()].sort((a, b) => a[1].localeCompare(b[1]));
  }, [txns]);

  // The search reads a row's tags and note too (#40), and the tag filter
  // keeps the rows carrying one tag. A tag deleted meanwhile filters nothing.
  const filterTag = tags.some((t) => t.id === tagFilter) ? tagFilter : "";
  const filterAccount = accountOptions.some(([k]) => k === accountFilter) ? accountFilter : "";
  const filterCategory = categoryFilterOptions.some(([k]) => k === categoryFilter) ? categoryFilter : "";
  // A tapped node's rows, worked out again as the rows change, in place of
  // the month's; the search and the tag filter narrow them the same way.
  // Picked from the counted rows, as the chart counts them, and listed as
  // they are.
  const picked = useMemo(() => {
    if (!flowPick || !taxonomy) return null;
    const original = new Map((txns ?? []).map((t) => [t.transaction_id, t]));
    return pickedRows(counted.rows, flowPick, { ix: indexTaxonomy(taxonomy), currency, today: localDate() }).map((t) => original.get(t.transaction_id) ?? t);
  }, [flowPick, txns, counted, taxonomy, currency]);
  const hasChipFilter = !!(filterTag || filterAccount || filterCategory || reviewing || byReceipt || unsureOnly);
  const filtering = !!(query || hasChipFilter);
  const clearAllFilters = () => {
    setQuery("");
    setSearchAllMonths(false);
    setAccountFilter("");
    setCategoryFilter("");
    setTagFilter("");
    setReviewOnly(false);
    setUnsureOnly(false);
    setReceiptChoice("");
    setReceiptOver("");
  };
  const acrossAll = !flowPick && filtering && searchAllMonths && months.length > 1;
  const listed = picked ?? (acrossAll ? (txns ?? []) : monthTxns);
  const searchOpts = useMemo(
    () => ({ query, tag: filterTag, account: filterAccount, category: filterCategory, review: reviewing, unsure: unsureOnly }),
    [query, filterTag, filterAccount, filterCategory, reviewing, unsureOnly]
  );
  // A split transaction is kept whole, every part of it, when any part is
  // (#39): its parts are listed under it, and its split edited from all.
  const searched = useMemo(() => searchEntries(listed, searchOpts, tags), [listed, searchOpts, tags]);
  // Then the filter by receipt (#47): every part of a split transaction has
  // its transaction's mark and amount, so it keeps them all or none.
  const receipted = useMemo(() => receiptRows(searched, byReceipt, receiptOver), [searched, byReceipt, receiptOver]);
  const visible = receipted.rows;
  // When searching or filtering in one month yields 0 matches, count matches
  // across all 12 loaded months so we can offer a 1-tap switch.
  const allMonthsMatches = useMemo(() => {
    if (flowPick || !filtering || acrossAll || visible.length > 0 || months.length <= 1) return 0;
    const allSearched = searchEntries(txns ?? [], searchOpts, tags);
    return countTransactions(receiptRows(allSearched, byReceipt, receiptOver).rows);
  }, [flowPick, filtering, acrossAll, visible.length, months.length, txns, searchOpts, tags, byReceipt, receiptOver]);
  // How many rows listed (the month, or a pick) Plaid wasn't sure of, as
  // the list shows them: its chip is there while there are any, or while it
  // is on, so answering the last one under an open sheet doesn't snap the
  // list back.
  const unsureCount = useMemo(() => bankRows(listed, { groups: "keep", ious: "keep" }).filter(unsureCategory).length, [listed]);
  // Once a pick has filled the list: the list into view, and focus on the
  // line saying what it shows, so a pick made from the chart's table by
  // keyboard goes on from the list rather than from the button left above.
  useEffect(() => {
    if (!flowPick || !pickedNow.current) return;
    pickedNow.current = false;
    listRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
    shownRef.current?.focus({ preventScroll: true });
  }, [flowPick]);

  // Group the visible rows into day sections, each carrying the day's net in
  // display terms (positive = money in) for each currency its counted rows are
  // in, matching In / Out / Net (excluding transfers, loan payments, and
  // excluded rows). Days with only transfers/excluded rows show "--".
  const days = useMemo(() => {
    const groups: { date: string; nets: Map<string | null, number>; hasTransfer: boolean; txns: Txn[] }[] = [];
    for (const t of visible) {
      let g = groups[groups.length - 1];
      if (!g || g.date !== t.date) {
        g = { date: t.date, nets: new Map(), hasTransfer: false, txns: [] };
        groups.push(g);
      }
      g.txns.push(t);
      if (isTransfer(t)) g.hasTransfer = true;
      // Same exclusion rule as In / Out / Net: excluded, transfers, loan payments,
      // or counted in a group dated before this year (#39).
      if (isExcluded(t) || isTransfer(t) || t.group_outside) continue;
      const c = currencyOf(t) ?? currency;
      g.nets.set(c, (g.nets.get(c) ?? 0) - t.amount);
    }
    // Listed as the bank has them: a split transaction once, with its parts
    // under it; a group's row with its transactions under it (#39). The day's
    // figure above counts the parts and the nets, as every total does.
    // An IOU's row (#49) is listed too, on its day, though no account has it.
    return groups.map((g) => ({ ...g, entries: bankRows(g.txns, { groups: "keep", ious: "keep" }) }));
  }, [visible, currency]);

  // The rows a box is offered on, in the list's order (components/txn-select.ts),
  // and how many rows are listed: Select all's words tell them apart.
  const selectable = useMemo(() => days.flatMap((g) => g.entries.filter(canSelect).map((t) => t.transaction_id)), [days]);
  const rowsListed = useMemo(() => days.reduce((n, g) => n + g.entries.length, 0), [days]);
  const selectableSet = useMemo(() => new Set(selectable), [selectable]);
  // The selection holds only rows listed: a search, a filter or a change that
  // takes a row out of the list takes it out of the selection. Only against a
  // list that is there: a reload's skeleton takes nothing out.
  if (txns && !loading && chosen.size > 0 && [...chosen].some((id) => !selectableSet.has(id))) {
    setChosen(new Set([...chosen].filter((id) => selectableSet.has(id))));
  }
  // Another month or segment clears it (another tab takes the list away).
  const selectionScope = `${segment} ${selected ?? ""}`;
  // Counted, so Shift+click never ranges from a row clicked before it, back
  // in the same month or not.
  const [scopeChosenIn, setScopeChosenIn] = useState({ scope: selectionScope, n: 0 });
  if (selectionScope !== scopeChosenIn.scope) {
    setScopeChosenIn({ scope: selectionScope, n: scopeChosenIn.n + 1 });
    if (chosen.size > 0) setChosen(NO_CHOSEN);
  }
  const chosenListed = useMemo(() => selectable.filter((id) => chosen.has(id)).length, [selectable, chosen]);
  // The rows selected, in the list's order, for the selection's sheet.
  const chosenRows = useMemo(() => days.flatMap((g) => g.entries.filter((t) => chosen.has(t.transaction_id))), [days, chosen]);
  // Edit: the sheet on what is selected. Closed with the bar gone (none left
  // selected), focus goes to Select all, as clearing it sends it (D3).
  const openBulk = (from: HTMLButtonElement) => {
    focusInsteadOf(from, () => selectAllBox.current ?? listHeading.current);
    setSelectionSaid("");
    setBulk((b) => ({ open: true, n: b.n + 1, said: selectedWords(chosen.size) }));
  };
  // An Undo's rows, selected again where the list shows them (the prune
  // above takes out any it doesn't).
  const reselect = (ids: string[]) =>
    setChosen((prev) => {
      const next = new Set(prev);
      for (const id of ids) next.add(id);
      return next;
    });
  const allChosen = chosenListed > 0 && chosenListed === selectable.length;
  // A row's box: on or off, and with Shift every row from the last one
  // clicked to it (in this month and segment), as it now is.
  const pickRow = (id: string, range: boolean) => {
    const on = !chosen.has(id);
    const from = anchor.current?.scope === scopeChosenIn.n ? anchor.current.id : null;
    const ids = range && from ? rangeOf(selectable, from, id) : [id];
    const next = new Set(chosen);
    for (const x of ids) {
      if (on) next.add(x);
      else next.delete(x);
    }
    anchor.current = { id, scope: scopeChosenIn.n };
    setSelectionSaid("");
    setChosen(next);
  };
  // Select all: every row listed that can be, or, with all of them, none.
  const pickAll = () => {
    anchor.current = null;
    setSelectionSaid("");
    setChosen(allChosen ? NO_CHOSEN : new Set(selectable));
  };
  // ×, or Escape: the selection goes and a screen reader hears so. From the
  // bar, which goes with it, focus goes to Select all; from the list, it
  // stays where it is.
  const clearSelection = (fromBar: boolean) => {
    anchor.current = null;
    inBar.current = false;
    setSelectionSaid("Selection cleared.");
    setChosen(NO_CHOSEN);
    if (fromBar) requestAnimationFrame(() => (selectAllBox.current ?? listHeading.current)?.focus({ preventScroll: true }));
  };
  const escapeIn = (fromBar: boolean) => (e: KeyboardEvent<HTMLElement>) => {
    if (e.key !== "Escape" || chosen.size === 0 || e.defaultPrevented) return;
    e.preventDefault();
    clearSelection(fromBar);
  };
  // The bar gone while focus was in it (its last row taken out of the list),
  // and focus lost with it: to Select all rather than to nothing. Focus that
  // has moved on (to the search, say) stays where it is.
  useEffect(() => {
    if (chosen.size > 0 || !inBar.current) return;
    inBar.current = false;
    const now = document.activeElement;
    if (now && now !== document.body && document.body.contains(now)) return;
    (selectAllBox.current ?? listHeading.current)?.focus({ preventScroll: true });
  }, [chosen]);
  // Select all's dash for a screen reader, while some are selected.
  useEffect(() => {
    if (selectAllBox.current) selectAllBox.current.indeterminate = chosenListed > 0 && !allChosen;
  });
  // Each split transaction whole, every part of it (#39), from all the rows:
  // a pick from the cash flow lists only the parts in its node under it, but
  // the transaction still says how many parts it has, and its split is edited
  // from all of them, never from those the list happens to show.
  const splitsWhole = useMemo(() => wholeSplits(txns ?? []), [txns]);
  const whole = (t: Txn): Txn => (t.split_parts ? (splitsWhole.get(t.transaction_id) ?? t) : t);

  // What an open sheet shows, found again in every row loaded, put back
  // whole as the list puts them (a split one with all its parts, a group's
  // row with its transactions): so a change shows in the sheet at once, and a
  // filter the change takes the row out of leaves the sheet open on it.
  const byId = useMemo(() => new Map(bankRows(txns ?? [], { groups: "keep", ious: "keep" }).map((t) => [t.transaction_id, t])), [txns]);
  const sheetRows = useMemo(() => findTarget(sheet?.target ?? null, byId), [sheet, byId]);
  const sheetErrors = [actionError, splitError, review?.error ?? null];
  const openSheet = (target: SheetTarget) => setSheet((s) => ({ target, open: true, seen: sheetErrors, n: (s?.n ?? 0) + 1 }));
  const closeSheet = () => {
    setSheet((s) => (s ? { ...s, open: false } : s));
    // Back to its row, as the sheet gives focus back; when a filter has
    // taken the row out of the list meanwhile (approved under To review),
    // to the list's heading rather than to nothing. Another sheet opened
    // in its place keeps focus.
    requestAnimationFrame(() => {
      // Still in the sheet sliding out (its row gone, so it had nowhere to
      // give focus back to), or nowhere.
      let left = !document.activeElement || document.activeElement === document.body;
      for (let n: Element | null = document.activeElement; n && !left; n = n.parentElement) {
        if (n.getAttribute("role") === "dialog") left = n.getAttribute("data-open") === "false";
      }
      if (left) listHeading.current?.focus({ preventScroll: true });
    });
  };
  // An error said before the sheet opened, once cleared, is forgotten: the
  // same words coming back are a new refusal, and the sheet says it.
  const [shownAction, shownSplit, shownReview] = sheetErrors;
  useEffect(() => {
    const now = [shownAction, shownSplit, shownReview];
    setSheet((s) => (s && s.seen.some((e, i) => e !== null && now[i] === null) ? { ...s, seen: s.seen.map((e, i) => (now[i] === null ? null : e)) } : s));
  }, [shownAction, shownSplit, shownReview]);
  // Its row gone once the list is read again (posted under a new id,
  // deleted): the sheet closes, and focus goes to the list's heading rather
  // than to nothing.
  useEffect(() => {
    if (sheet?.open && !sheetRows) {
      setSheet(null);
      listHeading.current?.focus({ preventScroll: true });
    }
  }, [sheet, sheetRows]);
  // The list read again with a spinner (after a change the server refused):
  // the sheet goes with the list, and doesn't come back on its own.
  useEffect(() => {
    if (loading) setSheet(null);
  }, [loading]);
  // A Home insight ("Biggest purchase") asked to open a specific transaction.
  useEffect(() => {
    if (!openTxnRequest || loading || !byId.has(openTxnRequest.id)) return;
    openSheet({ kind: "txn", id: openTxnRequest.id });
    onOpenTxnHandled?.();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [openTxnRequest, loading, byId]);

  // The pinned bar: the month (none on Shared, whose balances aren't by
  // month, or before there is one), stepping through and listing the months
  // with transactions, with a way back to the one the tab opens on. The same
  // row as Budgets', so the month sits where it does there: adding or
  // importing a transaction is in the Transactions card's ⋯, below.
  // Where the tab opens: this month, or the latest with transactions while
  // this one has none yet, which the way back says. Landing on it writes
  // null, as the way back does.
  const opensOn = activityOpensOn(months, thisMonth);
  const goMonth = (m: string | null) => {
    writeViewMonth(m === null ? null : writeMonth(m, opensOn));
    setPin(null);
    setFlowPick(null);
    setSearchAllMonths(false);
  };
  const shownMonth: ActivityMonth | null =
    segment !== "shared" && (selected || (!loading && (notes.length > 0 || asideNotes.length > 0)))
      ? {
          value: selected ?? thisMonth,
          months: selected ? months : [thisMonth],
          label: monthName,
          optionLabel: (m) => (m === thisMonth ? `${monthName(m)} (this month)` : monthName(m)),
          onMonth: goMonth,
          back:
            selected && opensOn && selected !== opensOn
              ? {
                  label: opensOn === thisMonth ? "This month" : "Latest month",
                  onBack: () => goMonth(null),
                }
              : null,
        }
      : null;
  const bar = (
    <ActivityBar
      month={shownMonth}
      monthPending={segment !== "shared" && !selected && loading}
      segment={segment}
      onSegment={switchSegment}
    />
  );
  const panel = (body: ReactNode) => (
    <div className="activity-panel" id={ACTIVITY_PANEL} role="tabpanel" aria-labelledby={segmentTabId(segment)} ref={panelRef}>
      {body}
    </div>
  );

  // Shared doesn't wait for the transactions: its card reads its own.
  if (segment === "shared") {
    return (
      <>
        {bar}
        {panel(sharedSegment)}
      </>
    );
  }

  if (loading) {
    return (
      <>
        {bar}
        {panel(
          <>
            {/* The list's cards as they will be, figures still to come
                (components/LoadingSkeletons.tsx). */}
            <ActivityListSkeleton segment={segment} />
            {/* Reports read their own, so they don't wait for the list. */}
            {segment === "spending" && <ReportsEntry />}
          </>
        )}
      </>
    );
  }

  // Entering a transaction by hand, or importing a file, on a manual account
  // (added first when there is none to add to, which nothing is imported
  // into), while there is nothing to list: in the Transactions card's ⋯ once
  // there is.
  const openAdd = (e: MouseEvent<HTMLButtonElement>) => {
    focusInsteadOf(e.currentTarget, () => addButton.current ?? listHeading.current);
    onAddTransaction?.();
  };
  const addCard = onAddTransaction && (
    <div className="card">
      {onImport ? (
        <div className="button-pair" style={{ marginTop: 0 }}>
          <button ref={addButton} onClick={openAdd}>
            Add a transaction
          </button>
          <button className="secondary" onClick={onImport}>
            Import a file
          </button>
        </div>
      ) : (
        <button ref={addButton} onClick={openAdd}>
          Add a transaction
        </button>
      )}
      <p className="panel-note">
        {addMakesAccount
          ? "Cash, or a bank Plaid can't reach: a transaction you type in goes on a manual account, which you add first. It doesn't change the account's balance unless you ask."
          : "On one of your manual accounts: cash, or a bank Plaid can't reach, typed in or imported from the bank's file. It doesn't change the account's balance unless you ask."}
      </p>
    </div>
  );

  if (!txns || (txns.length === 0 && notes.length === 0 && asideNotes.length === 0)) {
    // Connections that can't bring any in are not an empty year.
    const none = txns ? noSpending(withoutTransactions, historyCount(txns)) : null;
    const missing = txns && !none ? missingEmptyNotes(withoutTransactions) : [];
    return (
      <>
        {bar}
        {panel(
          <>
            {addCard}
            <div className="card">
              <p className="empty-note">
                {none
                  ? `${none.lead}, so there are no bank or card transactions to show. To see spending, ${none.remedy}${onAddTransaction ? (onImport ? ", or add a transaction by hand or import a file" : ", or add a transaction by hand") : ""}.`
                  : "No transactions in the last 12 months."}
              </p>
              {missing.map((n) => (
                <div className="stale-note" key={n}>
                  {n}
                </div>
              ))}
            </div>
            {/* The runway and what the accounts held don't need transactions. */}
            {segment === "spending" && <ReportsEntry />}
          </>
        )}
      </>
    );
  }

  const maxCat = categories.length > 0 ? categories[0][1] : 1;
  // A total that looks finished but may not be says so, under the total.
  // SimpleFIN's and Lunch Flow's rows come without categories: said while any counts.
  const uncategorized = uncategorizedNote(uncategorizedFromConnector(monthTxns), uncategorizedFrom(monthTxns));
  const gapNotes = selected
    ? [
        ...monthGapNotes(selected, incomplete, stopped, (at) => formatInstantDay(at, { sentence: true }) ?? at.slice(0, 10)),
        // Not a bank whose files cover the month in its place (#52), as a
        // report and budget rollover count it.
        ...missingMonthNotes(withoutTransactions, selected),
        ...(uncategorized ? [uncategorized] : []),
      ]
    : [];
  // When only rows entered by hand are here, the connections that bring in
  // none are named beside the totals: where they come from, not a warning.
  const namedWithout = withoutNote(withoutTransactions, historyCount(txns));
  // On Spending, what may be missing from the period is said beside the cash
  // flow; where it isn't drawn (categories not loaded), beside the totals,
  // the load's notes first, as the cash flow says them.
  const spendingGaps =
    onSpending && !taxonomy
      ? period
        ? periodGapNotes({ period, rows: txns, read: notes, incomplete, stopped, view: withoutTransactions, today, day: (at) => formatInstantDay(at, { sentence: true }) ?? at.slice(0, 10) })
        : notes
      : [];
  const caption = period ? periodCaption(period, today) : "";
  // The period's length, from the switch at the top of Spending; a pick from
  // the cash flow ends with it, as with a month chosen.
  const chooseSpan = (k: PeriodKey) => {
    if (k === span) return;
    setSpan(k);
    setFlowPick(null);
  };

  // The In / Out / Net, with what it leaves out and may be missing, said
  // once, at the top of the panel under the bar (components/MonthFigures.tsx):
  // the month's on Transactions, over the list; the period's on Spending,
  // under the switch that chooses it, naming it when it is longer than the
  // bar's month, as every card there names it.
  const longer = onSpending && !!period && !(period.months.length === 1 && period.months[0] === selected);
  // Plain "In and out" while there is no span to name, never one left hanging on a comma.
  const figuresWhen = onSpending ? caption : selected ? monthName(selected) : "";
  const figures = (
    <MonthFigures
      totals={{ moneyIn, moneyOut, currency }}
      title={figuresWhen ? `In and out, ${figuresWhen}` : "In and out"}
      caption={longer ? caption : null}
    >
      <div className="chart-note">
        Transfers and loan payments excluded
        {excludedCount > 0 &&
          `, and ${excludedCount} transaction${excludedCount === 1 ? "" : "s"} you left out`}
        {hiddenCount > 0 && `, and ${hiddenCount} transaction${hiddenCount === 1 ? "" : "s"} a rule hides`}
        {sharedCount > 0 && `, and other people’s parts of ${sharedCount} shared transaction${sharedCount === 1 ? "" : "s"} or money paid back`}
        .
        {unknownCount > 0 &&
          ` Whether you excluded ${unknownCount} transaction${unknownCount === 1 ? "" : "s"} couldn't be read, so ${unknownCount === 1 ? "it counts" : "they count"} here.`}
        {convertedNote && ` ${convertedNote}`}
        {leftOut && ` ${leftOut}`}
        {namedWithout && ` ${namedWithout}`}
        {importedNote && ` ${importedNote}`}
        {loanPaymentsTotal > 0 && (
          <>
            {" "}
            <Masked>
              {`Loan payments: ${formatMoney(loanPaymentsTotal, currency)}${onSpending && taxonomy ? ", shown in Cash flow below" : ""}.`}
            </Masked>
          </>
        )}
      </div>
      {/* On Transactions, what may be missing from the month, then the load's
          notes; on Spending, the period's (spendingGaps), only where the cash
          flow isn't drawn to say them. */}
      {(onSpending ? spendingGaps : gapNotes).map((n) => (
        <div className="stale-note" key={n}>
          {n}
        </div>
      ))}
      {!onSpending &&
        notes.map((n) => (
          <div className="stale-note" key={`note:${n}`}>
            {n}
          </div>
        ))}
      {!onSpending && onOpenConnections && notes.some((n) => /reconnect/i.test(n)) && (
        <button type="button" className="btn ghost" onClick={onOpenConnections}>
          Check connections
        </button>
      )}
    </MonthFigures>
  );

  return (
    <>
      {bar}
      {panel(
        segment === "spending" ? (
          <>
            {/* The period every card here sums: a length, ending with the
                bar's month. The underline switch, a labelled radio group
                (since the screen review: the chips were a fourth kind of
                switch and wrapped at 375px), across the width as every
                switch is. */}
            {selected && (
              <div className="spending-top-row">
                <Segmented
                  className="spending-period"
                  label={`Period ending ${monthName(selected)}`}
                  value={span}
                  onChange={chooseSpan}
                  options={SPANS.map((s) => [s.key, s.short, s.label] as const)}
                />
                <ReportsQuickLink />
              </div>
            )}
            {figures}
            {/* Where the money came from and went (#41), over the period;
                tapping a node lists its transactions on Transactions. */}
            {taxonomy && (
              <CashFlowSankey
                txns={counted.rows}
                taxonomy={taxonomy}
                currency={currency}
                incomplete={incomplete}
                stopped={stopped}
                withoutTransactions={withoutTransactions}
                notes={notes}
                pick={flowPick}
                onPick={(p) => {
                  pickedNow.current = p !== null;
                  setFlowPick(p);
                  // The bar holds the month the pick's period ends with, so a
                  // reload that brings a later month doesn't move it; held
                  // here alone, so Budgets doesn't follow a pick.
                  if (p && selected) setPin(selected);
                  if (p) chooseSegment("transactions");
                }}
                period={span}
                month={selected ?? undefined}
              />
            )}
            {trend.length > 1 && (
              <div className="card">
                <div className="inst-header">
                  <div className="inst-name">Net by month</div>
                  <div className="inst-total">{trendFade.left ? "scroll for earlier months · tap to end on it" : "tap a month to end on it"}</div>
                </div>
                <div className={`trend-wrap${trendFade.left ? " fade-left" : ""}${trendFade.right ? " fade-right" : ""}`}>
                  <div
                    className="trend-row"
                    ref={trendRef}
                    onScroll={syncTrendFade}
                    style={{ "--trend-col": `${trendColumn(trend.map((t) => t.net), currency)}px` } as CSSProperties}
                  >
                    {(() => {
                      const max = Math.max(...trend.map((t) => Math.abs(t.net)), 1);
                      return trend.map(({ month: m, net }) => (
                        <button
                          key={m}
                          className={`trend-col${m === selected ? " active" : period?.months.includes(m) ? " in-period" : ""}`}
                          onClick={() => goMonth(m)}
                          aria-pressed={m === selected}
                          aria-label={spoken(`${monthLabel(m)}: net ${formatMoney(net, currency)}${m !== selected && period?.months.includes(m) ? ", in the period" : ""}`)}
                        >
                          <span className="trend-val">
                            <Masked>{fmtNetSigned(net, currency)}</Masked>
                          </span>
                          <span
                            className={`trend-bar${net >= 0 ? " up" : " down"}`}
                            style={{
                              height: `${Math.max((Math.abs(net) / max) * 72, 2)}px`,
                            }}
                          />
                          <span className="trend-label">{monthLabel(m)}</span>
                        </button>
                      ));
                    })()}
                  </div>
                </div>
              </div>
            )}

            {period && periodTxns.length > 0 && (
              <div className="card">
                <div className="inst-header">
                  <div className="inst-name">Income vs spend</div>
                  <div className="inst-total">{caption}</div>
                </div>
                <MonthFlowChart txns={countedPeriod} from={period.from} to={period.to} currency={currency} />
              </div>
            )}
            {taxonomy && byCategoryId.size > 0 && (
              <div className="card">
                <div className="inst-header">
                  <div className="inst-name">Top spending</div>
                  <div className="inst-total">by group, {caption}</div>
                </div>
                <CategoryRollup taxonomy={taxonomy} byCategory={byCategoryId} currency={currency} />
              </div>
            )}

            {!taxonomy && categories.length > 0 && (
              <div className="card">
                <div className="inst-header">
                  <div className="inst-name">Top spending</div>
                  <div className="inst-total">{caption}</div>
                </div>
                <div className="cat-list">
                  {categories.map(([cat, sum]) => (
                    <div className="cat-row" key={cat}>
                      <span className="cat-name">{displayName(cat)}</span>
                      <div className="cat-track">
                        <div
                          className="cat-bar"
                          style={{ width: `${(sum / maxCat) * 100}%` }}
                        />
                      </div>
                      <span className="cat-val">
                        <Masked>{formatMoney(sum, currency)}</Masked>
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            )}

            <SpendByTag txns={countedPeriod} tags={tags} currency={currency} caption={caption} />

            {(channelSplit.online > 0 || channelSplit.inStore > 0) && (
              <div className="card">
                <div className="inst-header">
                  <div className="inst-name">Online vs in-store</div>
                  <div className="inst-total">{caption}</div>
                </div>
                {(() => {
                  const total = channelSplit.online + channelSplit.inStore;
                  const rows: [string, number][] = [
                    ["Online", channelSplit.online],
                    ["In store", channelSplit.inStore],
                  ];
                  return (
                    <div className="cat-list">
                      {rows.map(([label, sum]) => (
                        <div className="cat-row" key={label}>
                          <span className="cat-name">{label}</span>
                          <div className="cat-track">
                            <div
                              className="cat-bar"
                              style={{ width: `${total > 0 ? (sum / total) * 100 : 0}%` }}
                            />
                          </div>
                          <span className="cat-val">
                            <Masked>{formatMoney(sum, currency)}</Masked>
                          </span>
                        </div>
                      ))}
                    </div>
                  );
                })()}
              </div>
            )}

            {topCities.length > 0 && (
              <div className="card">
                <div className="inst-header">
                  <div className="inst-name">Where you spent</div>
                  <div className="inst-total">{caption}</div>
                </div>
                <div className="cat-list">
                  {topCities.map(([place, sum]) => (
                    <div className="cat-row" key={place}>
                      <span className="cat-name">{place}</span>
                      <div className="cat-track">
                        <div
                          className="cat-bar"
                          style={{ width: `${(sum / topCities[0][1]) * 100}%` }}
                        />
                      </div>
                      <span className="cat-val">
                        <Masked>{formatMoney(sum, currency)}</Masked>
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* Reports for an accountant (app/reports), at the foot of the analysis. */}
            <ReportsEntry />
          </>
        ) : (
          <>
            {figures}

            <div className="card" ref={listRef}>
              {/* 44px tall with its ⋯ or without, as its skeleton is
                  (components/LoadingSkeletons.tsx), so the list never drops
                  when the ⋯ comes. */}
              <div className="card-header txn-list-header">
                {/* Select all, over the rows' boxes: every row listed that can
                    be selected; a dash says some are. With none that can be,
                    its place is held, so the title doesn't move. */}
                {selectable.length > 0 ? (
                  <label className="txn-select-all" onMouseDown={(e) => e.shiftKey && e.preventDefault()} onKeyDown={escapeIn(false)}>
                    <input
                      ref={selectAllBox}
                      type="checkbox"
                      data-select-box=""
                      checked={allChosen}
                      onChange={pickAll}
                      aria-label={selectAllName(selectable.length, rowsListed, chosenListed)}
                    />
                    <span className={`txn-box${allChosen ? " on" : chosenListed > 0 ? " some" : ""}`} aria-hidden="true">
                      {allChosen ? <BoxCheck /> : chosenListed > 0 ? <BoxDash /> : null}
                    </span>
                  </label>
                ) : (
                  <span className="txn-select-all" aria-hidden="true" />
                )}
                <h2 ref={listHeading} tabIndex={-1}>Transactions</h2>
                <span className="meta">
                  {/* Transactions, not rows: a split one is one, a group as many as it holds. */}
                  {countTransactions(visible)}
                  {filtering ? ` of ${countTransactions(listed)}` : ""}
                  {acrossAll ? " across 12 months" : ""}
                </span>
                {/* Adding to the list (on a manual account, added first when
                    there is none) or importing into it (only into one there
                    is): the list's own rare actions (with nothing to list,
                    the empty card's buttons). A save that reads the
                    list again (an import) replaces this card, ⋯ and all,
                    while its sheet is open: focus then comes back to the
                    list's heading. */}
                {onAddTransaction && (
                  <Menu
                    label="Options for transactions"
                    items={[{ label: "Add a transaction", onSelect: onAddTransaction }, ...(onImport ? [{ label: "Import a file", onSelect: onImport }] : [])]}
                    focusInstead={listHeading}
                  />
                )}
              </div>
              {flowPick && <FlowShown pick={flowPick} count={countTransactions(picked ?? [])} onClear={() => setFlowPick(null)} focusRef={shownRef} />}

              <input
                className="text-input search-input"
                type="search"
                placeholder="Search transactions"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
              />
              {filtering && !flowPick && months.length > 1 && (
                <Segmented
                  className="txn-search-scope"
                  label="Search scope"
                  value={acrossAll ? "all" : "month"}
                  onChange={(v) => setSearchAllMonths(v === "all")}
                  options={[
                    ["month", selected ? monthLabel(selected) : "This month", selected ? `This month (${monthName(selected)})` : "This month"],
                    ["all", "All 12 months", "All 12 months"],
                  ]}
                />
              )}
              {/* The filters, as chips: categories Plaid was unsure of (while
                  any are listed), what needs review (while the queue is on),
                  account (when 2+ exist), category (when 2+ exist), a tag, and
                  a receipt (with a file store). */}
              {(review?.view?.on || tags.length > 0 || accountOptions.length >= 2 || filterAccount !== "" || categoryFilterOptions.length >= 2 || filterCategory !== "" || onAttachmentsChanged || unsureCount > 0 || unsureOnly) && (
                <div className="chip-row" role="group" aria-label="Filter the list">
                  {/* Plaid's doubt, counted: Information, so not "N to check"
                      (the Accounts pill's caution words) nor "To review" (the
                      queue's). Its dot is the one each such row leads with. */}
                  {(unsureCount > 0 || unsureOnly) && (
                    <button type="button" className="chip" aria-pressed={unsureOnly} onClick={() => setUnsureOnly(!unsureOnly)}>
                      <span className="txn-check" aria-hidden="true" />
                      Unsure category ({unsureCount})
                    </button>
                  )}
                  {review?.view?.on && (
                    <button type="button" className="chip" aria-pressed={reviewing} onClick={() => setReviewOnly(!reviewing)}>
                      To review
                    </button>
                  )}
                  {(accountOptions.length >= 2 || filterAccount !== "") && (
                    <ChipSelect
                      label="Account"
                      shown={filterAccount ? `Account: ${accountOptions.find(([k]) => k === filterAccount)?.[1] ?? "selected"}` : "Account"}
                      on={filterAccount !== ""}
                      value={filterAccount}
                      onChange={setAccountFilter}
                    >
                      <option value="">All accounts</option>
                      {accountOptions.map(([key, name]) => (
                        <option key={key} value={key}>
                          {name}
                        </option>
                      ))}
                    </ChipSelect>
                  )}
                  {(categoryFilterOptions.length >= 2 || filterCategory !== "") && (
                    <ChipSelect
                      label="Category"
                      shown={filterCategory ? `Category: ${categoryFilterOptions.find(([k]) => k === filterCategory)?.[1] ?? "selected"}` : "Category"}
                      on={filterCategory !== ""}
                      value={filterCategory}
                      onChange={setCategoryFilter}
                    >
                      <option value="">All categories</option>
                      {categoryFilterOptions.map(([key, name]) => (
                        <option key={key} value={key}>
                          {name}
                        </option>
                      ))}
                    </ChipSelect>
                  )}
                  <TagFilter tags={tags} value={filterTag} onChange={setTagFilter} />
                  {onAttachmentsChanged && (
                    <ChipSelect
                      label="Receipt"
                      shown={receiptChoice === "with" ? "Receipt: has one" : receiptChoice === "without" ? "Receipt: none" : "Receipt"}
                      on={receiptChoice !== ""}
                      value={receiptChoice}
                      onChange={(v) => setReceiptChoice(v as ReceiptChoice)}
                    >
                      <option value="">With or without a receipt</option>
                      <option value="with">Has a receipt or document</option>
                      <option value="without">No receipt, money out over…</option>
                    </ChipSelect>
                  )}
                  {onAttachmentsChanged && receiptChoice === "without" && (
                    <input
                      className="text-input receipt-over"
                      inputMode="decimal"
                      autoComplete="off"
                      value={receiptOver}
                      onChange={(e) => setReceiptOver(e.target.value)}
                      placeholder="Any amount"
                      aria-label="Money out over, in each transaction’s own currency"
                    />
                  )}
                  {hasChipFilter && (
                    <button type="button" className="btn ghost" onClick={clearAllFilters}>
                      Clear filters
                    </button>
                  )}
                </div>
              )}
              {unsureOnly && (
                <p className="helper">A dot marks a category Plaid wasn&apos;t sure about. Open a transaction to confirm or change it.</p>
              )}
              {unknownNote(receipted.unknown) && <div className="stale-note">{unknownNote(receipted.unknown)}</div>}
              {/* The review queue, while it is on: its count, Card Mode and approving what's listed (its filter is the To review chip, and the N key). */}
              {review && <ReviewBar review={review} all={txns} listed={visible} filtering={reviewing} onFilter={setReviewOnly} onReview={() => setCardsOpen(true)} />}

              {actionError && (
                <Notice level="critical" role="alert">
                  {actionError}
                </Notice>
              )}
              {splitError && (
                <Notice level="critical" role="alert">
                  {splitError}
                </Notice>
              )}
              {visible.length === 0 ? (
                allMonthsMatches > 0 ? (
                  <div className="empty-note">
                    <p>No matches in {selected ? monthName(selected) : "this month"}.</p>
                    <div className="btn-row">
                      <button type="button" className="btn ghost" onClick={() => setSearchAllMonths(true)}>
                        Show {allMonthsMatches} {allMonthsMatches === 1 ? "match" : "matches"} across all 12 months
                      </button>
                      <button type="button" className="btn ghost" onClick={clearAllFilters}>
                        Clear filters
                      </button>
                    </div>
                  </div>
                ) : (
                  <div className="empty-note">
                    <p>
                      {emptyListWords({
                        query: !!query,
                        tag: !!filterTag,
                        account: !!filterAccount,
                        category: !!filterCategory,
                        review: reviewing,
                        unsure: unsureOnly,
                        receipt: byReceipt,
                        pick: !!flowPick,
                        unloaded: !selected && notes.length > 0,
                      })}
                    </p>
                    {filtering && (
                      <button type="button" className="btn ghost" onClick={clearAllFilters}>
                        Clear filters
                      </button>
                    )}
                  </div>
                )
              ) : (
                <ul className={`list-rows txn-list${chosen.size > 0 ? " selecting" : ""}`} onKeyDown={escapeIn(false)}>
                  {days.map((g) => {
                    // The day's words, once: its heading and each of its rows' names say them.
                    const dayWords = acrossAll ? fmtAllMonthsDate(g.date) : fmtTxnDate(g.date);
                    return (
                    <Fragment key={g.date}>
                      <li className="txn-day">
                        <span>{dayWords}</span>
                        <span className="money" title={g.hasTransfer ? "Day net excludes transfers and loan payments listed below" : undefined}>
                          {g.nets.size === 0 ? "--" : <Masked>{fmtDayNet(g.nets, currency)}</Masked>}
                        </span>
                      </li>
                      {g.entries.map((t) => {
                        // A split one's parts or a group's size, its category
                        // (a split one's are its parts') and its account: one
                        // line, cut short rather than wrapping (the screen
                        // review found rows of three and four lines). The
                        // bank, Plaid's finer category and a connector's name
                        // are in its sheet.
                        const filed = !t.split_parts ? categoryLabel(t) : null;
                        // An IOU's row is on no account (#49).
                        const where = t.shared_iou ? "An IOU, on no account" : accountName(t);
                        const sub = [entryLabel(whole(t)), filed, where].filter(Boolean).join(" · ");
                        const provenance = t.shared_iou ? null : provenanceWords(t.source);
                        const unsure = unsureCategory(t);
                        // A row's logo is its box (components/txn-select.ts),
                        // beside the row's button, never inside it: the box
                        // shows in its place while anything is selected, and
                        // under the pointer or keyboard focus. A row with no
                        // box keeps its logo in its button, the whole row
                        // its target.
                        const can = canSelect(t);
                        const on = can && chosen.has(t.transaction_id);
                        const logo = <TxnLogo src={t.logo_url || t.category_icon_url} name={t.name} />;
                        const body = (
                          <>
                            <span className="list-row-text">
                              <span className="list-row-title">
                                {shownName(t)}
                                <TagChips ids={t.tags} tags={tags} />
                              </span>
                              {/* Where it came from as chips (design-system.md#list-row).
                                  Plaid's doubt about its category leads the line as a
                                  quiet mark (txn-words.ts unsureCategory). */}
                              <span className="list-row-sub">
                                <span className="txn-row-line">
                                  {unsure && (
                                    <>
                                      <span className="txn-check" aria-hidden="true" />
                                      <span className="visually-hidden">Unsure category: </span>
                                    </>
                                  )}
                                  {sub}
                                </span>
                                {provenance && <span className="badge">{provenance}</span>}
                                {t.pending && <span className="badge">Pending</span>}
                                {review?.view?.on && needsReview(t) && <span className="badge warn">To review</span>}
                                {t.excluded === true && <span className="badge">{t.excluded_by_rule ? "Hidden by a rule" : "Excluded"}</span>}
                                {t.note && <span className="badge">Note</span>}
                                {onAttachmentsChanged && t.attached === true && (
                                  <span className="badge">
                                    <PaperclipIcon />
                                    <span className="visually-hidden">Has a receipt or document</span>
                                  </span>
                                )}
                              </span>
                              <TxnNotes t={t} whole={whole(t)} shared={shared} />
                            </span>
                            {/* A split transaction's own amount is the bank's; its parts below are what count (#39).
                                One of a group counted before the transactions shown counts in no total here: quieter,
                                as an excluded one is, its notice saying why. */}
                            <span
                              className={`list-row-value money txn-amount${t.amount < 0 ? " inflow" : ""}${t.excluded === true || t.group_outside ? " excluded" : ""}${t.split_parts ? " split-whole" : ""}`}
                            >
                              <Masked>{fmtTxnAmount(t.amount, currencyOf(t) ?? currency)}</Masked>
                            </span>
                          </>
                        );
                        const iou = t.shared_iou;
                        return (
                          <Fragment key={t.transaction_id}>
                            <li className={can ? `txn-select-row${on ? " on" : ""}` : undefined}>
                              {can && (
                                <label
                                  className="txn-select"
                                  onMouseDown={(e) => {
                                    // Shift+click takes a range: read here, since the
                                    // box's own click comes from the label's.
                                    shiftPick.current = e.shiftKey;
                                    if (e.shiftKey) e.preventDefault();
                                  }}
                                >
                                  <input
                                    type="checkbox"
                                    data-select-box=""
                                    checked={on}
                                    // Shift+Space takes a range too, and Space alone
                                    // forgets a Shift left from a press that
                                    // never clicked.
                                    onKeyDown={(e) => {
                                      if (e.key === " ") shiftPick.current = e.shiftKey;
                                    }}
                                    onChange={(e) => {
                                      const range = shiftPick.current || (e.nativeEvent as unknown as { shiftKey?: boolean }).shiftKey === true;
                                      shiftPick.current = false;
                                      pickRow(t.transaction_id, range);
                                    }}
                                    aria-label={spoken(
                                      selectRowName(
                                        shownName(t),
                                        dayWords,
                                        amountsHidden ? null : fmtTxnAmount(t.amount, currencyOf(t) ?? currency)
                                      )
                                    )}
                                  />
                                  <span className="txn-tile">
                                    {logo}
                                    <span className={`txn-box${on ? " on" : ""}`} aria-hidden="true">
                                      {on && <BoxCheck />}
                                    </span>
                                  </span>
                                </label>
                              )}
                              {/* An IOU's row is no transaction: it opens the IOU, where there is one to open. */}
                              {iou && !shared ? (
                                <div className="list-row txn-row">
                                  {logo}
                                  {body}
                                </div>
                              ) : (
                                <button
                                  type="button"
                                  className="list-row txn-row"
                                  aria-haspopup="dialog"
                                  data-txn-row={t.transaction_id}
                                  onClick={() => (iou ? shared?.onIou(iou.item) : openSheet({ kind: "txn", id: t.transaction_id }))}
                                >
                                  {!can && logo}
                                  {body}
                                </button>
                              )}
                            </li>
                            {t.split_parts && <PartRows parent={t} onOpen={openSheet} />}
                            {t.group_members && <MemberRows group={t} onOpen={openSheet} accountName={accountName} />}
                          </Fragment>
                        );
                      })}
                    </Fragment>
                  );
                  })}
                </ul>
              )}

              {notes.length + asideNotes.length > 0 && (
                <div className="stack tight">
                  {/* What the list may be missing: there as the list loads, so read
                      in place, never announced. */}
                  {[...new Set([...notes, ...asideNotes])].map((n) => (
                    <Notice key={n} level="critical">
                      {n}
                    </Notice>
                  ))}
                </div>
              )}
              {/* How many are selected, as it changes, and "Selection cleared."
                  once it is (D3): there before the first, so that is said too. */}
              <p className="visually-hidden" role="status">
                {bulk.open ? bulk.said : chosen.size > 0 ? selectedWords(chosen.size) : selectionSaid}
              </p>
            </div>
            {chosen.size > 0 && (
              <SelectBar
                count={chosen.size}
                onClear={() => clearSelection(true)}
                onKeyDown={escapeIn(true)}
                onFocusWithin={(inside) => {
                  inBar.current = inside;
                }}
                onEdit={onBulkEdit && onBulkUndo ? openBulk : undefined}
              />
            )}
          </>
        )
      )}

      {/* A row's sheet: what was its inline editor. Its Split and Group are
          levels of it; a part's Edit split closes it and opens the split's
          sheet below. */}
      <TransactionSheet
        key={sheet?.n ?? 0}
        open={!!sheet?.open}
        rows={sheetRows}
        onClose={closeSheet}
        currency={currency}
        errors={sheetErrors.filter((e, i): e is string => !!e && e !== sheet?.seen[i])}
        taxonomy={taxonomy}
        pickable={pickable}
        tags={tags}
        list={txns}
        review={review}
        shared={shared}
        ruleSentenceOf={ruleSentenceOf}
        onRecategorize={onRecategorize}
        onRename={onRename}
        onEditTransaction={onEditTransaction}
        onToggleExcluded={onToggleExcluded}
        onUndoExcluded={onUndoExcluded}
        onChangeTags={onChangeTags}
        onSaveNote={onSaveNote}
        ruleLevel={ruleLevel}
        onSplitsChanged={onSplitsChanged}
        onSplit={(t) => setSplitting(t)}
        onSplitError={setSplitError}
        onAttachmentsChanged={onAttachmentsChanged}
        onManageTags={onManageTags}
      />

      {/* The selection's sheet, from Edit in the bar: beside the row's
          sheet, outside the list and the bar, so Escape in it is the
          sheet's (back a level, or close), never the list's Clear. */}
      {onBulkEdit && onBulkUndo && (
        <BulkSheet
          // Afresh each time it opens; its own key, beside the row's sheet's.
          key={`bulk ${bulk.n}`}
          open={bulk.open}
          onClose={() => setBulk((b) => ({ ...b, open: false }))}
          rows={chosenRows}
          count={chosen.size}
          loading={loading}
          taxonomy={taxonomy}
          tags={tags}
          review={review}
          reviewError={review?.error ?? null}
          ruleLevel={ruleLevel}
          onBulk={onBulkEdit}
          onUndo={onBulkUndo}
          onReselect={reselect}
        />
      )}

      {/* Card Mode, over the tab: its Split and Group open the sheets below, over it. */}
      {review && (
        <CardMode
          open={cardsOpen}
          txns={txns}
          taxonomy={taxonomy}
          tags={tags}
          currency={currency}
          review={review}
          onClose={() => {
            setCardsOpen(false);
            onSplitsChanged?.();
          }}
          onSplit={(x) => (onSplitsChanged ? setSplitting(whole(x)) : undefined)}
          onGroup={(x) => (onSplitsChanged ? setGrouping(x.group_members ? { start: null, group: x } : { start: x, group: null }) : undefined)}
          onChangeTags={onChangeTags}
          onSaveNote={onSaveNote}
          onToggleExcluded={onToggleExcluded}
        />
      )}

      {taxonomy && onSplitsChanged && (
        <>
          <SplitSheet t={splitting} taxonomy={taxonomy} onClose={() => setSplitting(null)} onSaved={() => { setSplitError(null); onSplitsChanged(); }} />
          <GroupSheet
            start={grouping.start}
            group={grouping.group}
            txns={txns}
            taxonomy={taxonomy}
            onClose={() => setGrouping({ start: null, group: null })}
            onSaved={() => { setSplitError(null); onSplitsChanged(); }}
          />
        </>
      )}
    </>
  );
}

/** Merchant logo with a clean neutral monogram visible while lazy-loading or if loading fails. */
function TxnLogo({ src, name }: { src: string | null; name: string }) {
  const [loaded, setLoaded] = useState(false);
  const [failed, setFailed] = useState(false);
  const initial = name.slice(0, 1).toUpperCase();
  if (!src || failed) {
    return (
      <span className="txn-logo txn-logo-fallback" aria-hidden="true">
        {initial}
      </span>
    );
  }
  return (
    <span className="txn-logo-wrap" aria-hidden="true">
      <span className="txn-logo txn-logo-fallback">{initial}</span>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        className={`txn-logo txn-logo-img${loaded ? " loaded" : ""}`}
        src={src}
        alt=""
        loading="lazy"
        decoding="async"
        onLoad={() => setLoaded(true)}
        onError={() => setFailed(true)}
      />
    </span>
  );
}

/** The mark of a transaction with a receipt or document. */
function PaperclipIcon() {
  return (
    <svg className="attach-clip" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="m21.4 11.1-9.2 9.2a6 6 0 0 1-8.5-8.5l9.2-9.2a4 4 0 0 1 5.7 5.7l-9.2 9.2a2 2 0 0 1-2.8-2.8l8.5-8.5" />
    </svg>
  );
}
