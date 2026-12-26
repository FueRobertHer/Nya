// lib/budget-month.ts
//
// One month of budgets as the Budgets tab, the read-only API and MCP, and the
// data download show it (#37), read once and one way, so they agree: each
// budget's amount that month, what rolls into it, what was spent against it,
// the income pool when income carryover is on, and which months may be
// incomplete. The math is lib/rollover.ts; this gathers what it reads.
//
// FROM THE STORED HISTORY. Spending is read from the stored transactions, as
// the Activity tab assembles them (lib/activity.ts: the person's categories,
// names and exclusions, manual and imported rows, SimpleFIN's, hidden
// accounts left out), back to the first month any carry or pool counts
// (lib/rollover.ts neededFrom), however long before the year the dashboard
// loads, never calling Plaid. Each month's spending by category and money in
// and out go through lib/totals.ts, so through countsInTotals (lib/spending.ts):
// one currency (the one most of the last year's transactions are in, as the
// Budgets tab and the API take it: the currency budgets are typed in), what
// was excluded left out, transfers, cash and loan payments never spending or
// income, and what is in other currencies counted apart and named, never
// added. With a home currency chosen, spending in other currencies counts
// against the budgets converted into theirs at each day's rate
// (lib/fx/totals.ts totalsIn, `into: 'most'`), so typed amounts are never
// relabelled, and only what has no rate is left out and named.
//
// HONEST GAPS. A month whose transactions may be incomplete is named, with
// why (lib/rollover.ts MonthGap): an institution whose rows aren't all here
// (missing, or older ones still importing), a connection that stopped
// syncing before the month ended, a linked institution whose stored history
// begins after the month began, a bank account or card whose transactions
// don't come in, what the read couldn't read (a manual account's rows, the
// person's own categories or carried exclusions, how each connection is
// doing), and rows whose exclusion couldn't be read. Every carry and pool
// counting such a month says it may be off. The first month with any
// transactions is where carries and pools begin (the clamp), and is named.
// Files imported into a linked connection's bank accounts and cards (#52)
// stand for the bank's own where they cover a month for every one, each
// through the day before its end: in the days before its stored history
// begins, for a connection whose transactions don't come in, and for one
// that hasn't synced yet, as a report counts them (lib/history-import/
// coverage.ts, lib/rollover.ts Filed). A connection that stopped after it
// synced is said to have stopped whatever files cover, as on a report.
//
// ENDED ACCOUNTS (lib/lifecycle.ts). An account that ended (closed, no
// longer the person's, or no longer followed) has its rows from its end day
// left out by the assembly itself, in every month, so carries and the pool
// follow it, and reopening it brings them back exactly. Its end is never a
// gap: the person said so. And a connection whose every account (not hidden)
// has ended counts nothing from the last of their ends, so from that month on
// it leaves no month short, however it is doing (a broken connection to a
// closed card, say), as a report counts it (lib/report/build.ts).
//
// SHOWN TO SOMEONE ELSE (`speaksOf`, a budgets share, lib/share-views.ts). A
// connection whose bank accounts and cards are all hidden leaves no month
// short of anything shown, and a note for it would say it exists: it is in no
// gap, and a hidden account beside others at a SimpleFIN bank has no part in
// how that bank is doing.
//
// TWO READERS. The app's (readAppBudgets, then `app`) migrates budgets and
// notes the budget set in the record (lib/budget-months-store.ts noteMonths),
// so a change made elsewhere is pinned to the month it was first seen. The
// read-only API and the download write nothing: they note it in memory, as of
// `today`.
//
// ONLY WHAT IS COUNTED IS READ. Reading the stored history is most of the
// cost (every Item's stored rows decoded), so the app's view of this month
// skips it when nothing in the month counts spending from it: no budget rolls
// over in it and income carryover is off (budgetsWithoutHistory). Its budgets
// are then the budget set's, with no carry, as before rollover; the page has
// the month's own spending already. Asked for `history`, it reads it anyway,
// for the first month with transactions (the month picker, the start months).

import type { Ctx } from './containers';
import { eager } from './eager';
import { assembleBankRows, finishActivity, type BankSource, type PlaidPayload } from './activity';
import { readHealthForDisplay } from './connection-health';
import { noticesStore } from './connection-records';
import { connectorBanksReport, type ConnectorBanksReport } from './connectors/institutions';
import { manualTxnStore } from './manual-txns';
import { endDays } from './lifecycle';
import { couldNotRead, rememberedAccountsReport } from './last-known';
import { readLinks } from './link-core';
import { coveredAccountsOf, importedCoverage } from './history-import/read';
import { loadBudgets, budgetsForReading } from './budget-store';
import { budgetMonthsStore, incomeCarryoverStore, noteMonths } from './budget-months-store';
import { filedId, indexTaxonomy, type CategoryIndex, type Taxonomy } from './categories';
import type { Budgets } from './budget-set';
import { LOOKBACK_DAYS, type Txn } from './transactions';
import { spendingByCategory, summarize } from './totals';
import { leftOutByCurrency, transactionCounter, type LeftOut } from './spending';
import { totalsIn, type Conversion } from './fx/totals';
import { readFlowFx } from './fx/read';
import type { FxTable, OwnRate } from './fx/rates';
import { stoppedConnections } from './month-coverage';
import { noTransactionsView, quietItemIds, type NoTransactionsView } from './no-transactions';
import {
  addMonths,
  budgetsInMonth,
  countsSpending,
  incomePool,
  monthGapsOf,
  monthOf,
  monthsFrom,
  neededFrom,
  noteBudgets,
  startMonths,
  type BudgetMonths,
  type CoverageFacts,
  type IncomeCarryover,
  type IncomePool,
  type MonthBudgets,
  type MonthGap,
} from './rollover';
import type { Incomplete } from './month-coverage';

/** The first day of the window the dashboard loads (the last LOOKBACK_DAYS,
 *  by UTC day, as lib/transactions.ts cuts it): the rows the budgets'
 *  currency is decided over. */
export const windowStart = (now: number = Date.now()): string => new Date(now - LOOKBACK_DAYS * 86_400_000).toISOString().slice(0, 10);

/** The stored rows from `since` on, assembled as the Activity tab's are, and
 *  what says whether they are all there. Never calls Plaid; writes nothing. */
export type MonthActivity = {
  rows: Txn[];
  notes: string[];
  /** Of `notes`, those that say transactions couldn't all be read or aren't
   *  all in (lib/activity.ts finishActivity). */
  unread_notes: string[];
  /** Whether the merchants' defaults couldn't be read, and how many of the
   *  rows' approvals couldn't be (lib/activity.ts finishActivity): the rows
   *  they would file are filed otherwise, which the notes say. */
  review_unread: { defaults: boolean; approvals: number };
  taxonomy: Taxonomy;
  hidden: Set<string>;
  bank: { sources: BankSource[]; payload: PlaidPayload; own_read: { categories: boolean; names: boolean; exclusions: boolean } };
  incomplete: Incomplete[];
  manual_unread: string[] | 'all';
  /** Each bank a SimpleFIN connection reaches (lib/connectors/institutions.ts). */
  fed: ConnectorBanksReport;
  /** The connections that bring in no transactions, each that doesn't bring
   *  its transactions in with what its files cover (`files`), as the app's
   *  transactions route sends them. */
  view: NoTransactionsView;
  /** The first month with any stored transaction, hidden accounts' aside
   *  (unless asked for), or null with none: a bank's, one entered or
   *  imported into a manual account, or one imported into a linked account
   *  from its bank's files that counts (#52). */
  earliest: string | null;
  facts: CoverageFacts;
};

/** The earliest day of the rows entered, imported or brought from SimpleFIN
 *  on accounts not left out. LENIENT, for this computation only, which
 *  nothing writes, deletes or records on: a book that can't be read is left
 *  out here, and the assembly's notes say it couldn't be read. */
async function firstManualDay(ctx: Ctx, leftOut: ReadonlySet<string>): Promise<string | null> {
  const books = await manualTxnStore.getAllLenient(ctx);
  let first: string | null = null;
  for (const [account, book] of books) {
    if (leftOut.has(account)) continue;
    for (const r of book.rows) if (first === null || r.date < first) first = r.date;
  }
  return first;
}

/** Of what the assembly says isn't all in, what no linked connection of
 *  `sources` accounts for: a SimpleFIN connection's banks, and those a restore
 *  brought back. */
export function notLinked(incomplete: readonly Incomplete[], sources: readonly BankSource[]): Incomplete[] {
  const others = [...incomplete];
  for (const s of sources) {
    const at = s.coverage === 'complete' ? -1 : others.findIndex((i) => i.institution_name === s.institution_name && i.coverage === s.coverage);
    if (at >= 0) others.splice(at, 1);
  }
  return others;
}

/**
 * The stored rows from `since` on (lib/activity.ts, never syncing), with what
 * says whether each month is complete (see HONEST GAPS). `grow` is the app's
 * read: rows older than the year the dashboard loads may carry a category the
 * stored set doesn't have yet, which it is grown by, as the Activity tab
 * grows it; without it nothing is written.
 */
export async function readMonthActivity(ctx: Ctx, opts: { since: string; includeHidden?: boolean; grow?: boolean; speaksOf?: (item_id: string) => boolean }): Promise<MonthActivity> {
  const bank = await assembleBankRows(ctx, { sync: false, readOnly: true, includeHidden: opts.includeHidden, withAccountIds: true, since: opts.since });
  const leftOut = opts.includeHidden ? new Set<string>() : bank.hidden;
  // The connections whose gaps are said (see SHOWN TO SOMEONE ELSE).
  const said = opts.speaksOf ? bank.sources.filter((s) => opts.speaksOf!(s.item_id)) : bank.sources;
  // When each account ended, through the links the hidden set was read by.
  const endDay = endDays(bank.lifecycle);
  // LENIENT, for this display only, as a report reads them: what the files
  // imported into linked accounts cover (lib/history-import/read.ts
  // importedCoverage). An import whose summary can't be read, or links that
  // can't be read, cover nothing here, so no month is said more complete for
  // them.
  const covering = readLinks(ctx)
    .then((read) => importedCoverage(ctx, read.links))
    .catch(() => new Map<string, { from: string; to: string }[]>());
  const [finished, fed, health, notices, manualFirst, remembered, covered] = await Promise.all([
    finishActivity(ctx, bank.payload, leftOut, { since: opts.since, grow: !!opts.grow }),
    // LENIENT, for this display only, as the read-only API reads them: what
    // can't be read is said by the assembly's own notes.
    connectorBanksReport(ctx, Date.now(), opts.speaksOf ? leftOut : undefined),
    // LENIENT, for this display only: how each connection is doing, as the
    // read-only API reads it (lib/api-read.ts connectionFacts). What can't be
    // read makes every month uncertain, never complete.
    readHealthForDisplay(ctx),
    noticesStore.getAllReport(ctx).catch(() => null),
    firstManualDay(ctx, leftOut),
    // LENIENT, for this display only: each connection's accounts, as last
    // recorded (lib/last-known.ts), read only when some account has ended or
    // files were imported into one. What can't be read leaves its
    // connection's gaps as they are.
    endDay.size > 0 ? rememberedAccountsReport(ctx).catch(() => null) : covering.then((c) => (c.size > 0 ? rememberedAccountsReport(ctx).catch(() => null) : null)),
    covering,
  ]);
  const rows = finished.transactions;
  const view = noTransactionsView(bank.payload);

  // The day by which every account of a connection (not hidden) had ended,
  // or null while one counts (see ENDED ACCOUNTS). A linked connection's are
  // the accounts last recorded for it and each that ended there; unknown, it
  // is null.
  const endedBy = (ids: Iterable<string>): string | null => {
    const shown = [...new Set(ids)].filter((id) => !leftOut.has(id));
    if (shown.length === 0 || !shown.every((id) => endDay.has(id))) return null;
    return shown.map((id) => endDay.get(id)!).sort()[shown.length - 1];
  };
  const itemEndedBy = (item_id: string): string | null => {
    if (!remembered || couldNotRead(remembered).includes(item_id)) return null;
    const endedThere = [...bank.lifecycle.accounts].flatMap(([id, { entry }]) => (entry.item_id === item_id ? [id] : []));
    return endedBy([...(remembered.byItem[item_id] ?? []).map((a) => a.account_id), ...endedThere]);
  };
  // A linked connection's bank accounts and cards with what the files
  // imported into each cover, where those can stand for the bank's own
  // (lib/rollover.ts Filed); nothing while none was imported, or while its
  // accounts can't be read.
  const filesOf = (item_id: string): { files?: ReturnType<typeof coveredAccountsOf> } => {
    if (covered.size === 0 || !remembered || couldNotRead(remembered).includes(item_id)) return {};
    return { files: coveredAccountsOf(item_id, remembered.byItem[item_id] ?? [], bank.lifecycle, covered, leftOut) };
  };
  // Not yet synced: its transactions are all missing, unless its files hold
  // them (lib/report/build.ts sourceGaps says the same).
  const unsynced = new Set(bank.sources.filter((s) => s.never_synced && s.coverage === 'missing').map((s) => s.item_id));

  // Connections whose transactions stopped arriving: each linked one in a
  // broken state (its notice's), with when it last synced, and each bank a
  // SimpleFIN connection reaches whose card says so; never one that holds no
  // bank account or card (lib/month-coverage.ts stoppedConnections).
  const quiet = quietItemIds(view);
  const linked = said.map((s) => {
    const state = notices?.entries.get(s.item_id)?.state;
    const last = health?.syncs.get(s.item_id)?.at ?? null;
    return { item_id: s.item_id, institution_name: s.institution_name, ...(state ? { health: { state, last_ok_at: last } } : {}) };
  });
  const cards = fed.cards.filter((c) => !c.accounts.every((a: { account_id: string }) => leftOut.has(a.account_id)));
  const stopped = [
    ...linked.flatMap((l) => stoppedConnections([l], quiet).map((s) => ({ ...s, until: itemEndedBy(l.item_id), ...(unsynced.has(l.item_id) ? filesOf(l.item_id) : {}) }))),
    ...cards.flatMap((c) => stoppedConnections([c], quiet).map((s) => ({ ...s, until: endedBy(c.accounts.map((a: { account_id: string }) => a.account_id)) }))),
  ];

  const unread: CoverageFacts['unread'] = [];
  if (finished.manual_unread === 'all') unread.push({ what: 'Transactions on your manual accounts' });
  else if (finished.manual_unread.length > 0) unread.push({ what: `Transactions on ${finished.manual_unread.length} manual account${finished.manual_unread.length === 1 ? '' : 's'}` });
  if (!bank.own_read.categories) unread.push({ what: 'The categories you chose for some transactions' });
  if (!bank.own_read.exclusions) unread.push({ what: 'The exclusions you carried across a reconnect' });
  // How a connection is doing that can't be read: whether it stopped isn't
  // known, so neither is whether a month has all of its transactions.
  if (health === null || notices === null) unread.push({ what: 'How each bank connection is doing' });
  else {
    const damaged = new Set([...health.unread, ...notices.unreadable, ...notices.unrecognised]);
    for (const s of said) if (damaged.has(s.item_id) && !s.no_transactions) unread.push({ what: `How ${s.institution_name} is doing`, until: itemEndedBy(s.item_id) });
  }

  // Transactions, never rows: a split one's parts are one (lib/spending.ts transactionCounter).
  const unknownBy = new Map<string, ReturnType<typeof transactionCounter>>();
  for (const t of rows) {
    if (t.excluded !== null) continue;
    const counter = unknownBy.get(monthOf(t.date)) ?? transactionCounter();
    counter.add(t);
    unknownBy.set(monthOf(t.date), counter);
  }
  const exclusionUnknown = new Map([...unknownBy].map(([m, c]) => [m, c.n] as const));

  // Where the transactions in Nya begin: each bank's oldest stored row, the
  // oldest row entered or imported into a manual account, and the oldest
  // row imported into a linked account from its bank's files that counts.
  const firstDays = bank.sources.flatMap((s) => (s.first_date && !s.no_transactions ? [s.first_date] : []));
  const earliestDay = [...firstDays, ...(manualFirst ? [manualFirst] : []), ...(bank.imported_first ? [bank.imported_first] : [])].sort()[0] ?? null;

  // The connections whose transactions aren't all in: a linked one that
  // hasn't synced yet with its files (lib/rollover.ts Filed), and the rest
  // (a SimpleFIN connection's banks) as the assembly says them.
  const linkedIncomplete = said.flatMap((s) =>
    s.coverage === 'complete' ? [] : [{ institution_name: s.institution_name, coverage: s.coverage, ...(unsynced.has(s.item_id) ? filesOf(s.item_id) : {}) }]
  );
  const others = notLinked(finished.incomplete, bank.sources);

  // Each connection whose transactions don't come in with what its files
  // cover, as the app's transactions route sends them (lib/history-import/
  // without-files.ts), so a month's notes leave it out where its files cover
  // the month, as the Budgets tab does (lib/no-transactions.ts coveredOutOf).
  const withFiles: NoTransactionsView = {
    ...view,
    without: view.without.map((w) => {
      if (!w.item_id || (w.reason !== 'refused' && w.reason !== 'no_consent')) return w;
      const { files } = filesOf(w.item_id);
      return files && files.some((a) => a.covers.length > 0) ? { ...w, files: files.map(({ covers, end }) => ({ covers, end })) } : w;
    }),
  };

  return {
    rows,
    notes: finished.notes,
    unread_notes: finished.unread_notes,
    review_unread: { defaults: finished.defaults_unread, approvals: finished.review.unknown },
    taxonomy: finished.taxonomy,
    hidden: bank.hidden,
    bank: { sources: bank.sources, payload: bank.payload, own_read: bank.own_read },
    incomplete: finished.incomplete,
    manual_unread: finished.manual_unread,
    fed,
    view: withFiles,
    earliest: earliestDay ? monthOf(earliestDay) : null,
    facts: {
      incomplete: [...linkedIncomplete, ...others],
      stopped,
      // Where each bank's spending begins: its bank accounts' and cards' first
      // row, not a loan's first payment (lib/transactions.ts first_spending_date).
      first: said.flatMap((s) => {
        const day = s.first_spending_date === undefined ? s.first_date : s.first_spending_date;
        return day && !s.no_transactions && s.coverage !== 'missing' ? [{ institution: s.institution_name, day, ...filesOf(s.item_id) }] : [];
      }),
      without: said.flatMap((s) =>
        s.no_transactions === 'refused' || s.no_transactions === 'no_consent'
          ? [{ institution: s.institution_name, reason: s.no_transactions, until: itemEndedBy(s.item_id), ...filesOf(s.item_id) }]
          : []
      ),
      unread,
      exclusionUnknown,
    },
  };
}

/** A month of budgets, worked out (see the header). */
export type BudgetMonthRead = {
  month: string;
  today: string;
  /** The currency every figure is in (see FROM THE STORED HISTORY). */
  currency: string | null;
  /** The categories the budgets are placed against. */
  taxonomy: Taxonomy;
  ix: CategoryIndex;
  /** The budget set now, and the record noted against it. */
  budgetsNow: Budgets;
  months: BudgetMonths | null;
  income: IncomeCarryover | null;
  /** The month's budgets and carries (lib/rollover.ts budgetsInMonth). */
  view: MonthBudgets;
  /** The month's spending by category id. */
  spent: Record<string, number>;
  pool: IncomePool | null;
  /** The first month with any transactions, or null with none. */
  earliest: string | null;
  /** The months read whose transactions may be incomplete, oldest first. */
  gaps: { month: string; gaps: MonthGap[] }[];
  /** The month's rows as its totals count them: those in another currency
   *  converted into the budgets' (see the header). For what a total left
   *  out; never listed. */
  monthRows: Txn[];
  /** Every row read, as the totals count them (budget suggestions). */
  counted: Txn[];
  /** What was converted into the budgets' currency; null without a home
   *  currency. */
  conversion: Conversion | null;
  /** The person's home currency, or null without one, and their own rates. */
  home: string | null;
  ownRates: readonly OwnRate[];
  /** With a home currency, when asked for (`plain`): the same month worked
   *  out as before one was chosen, nothing converted, from the same read
   *  (the read-only API's version 1 fields, lib/api-read.ts readBudgets). */
  plain?: BudgetMonthRead;
  /** What the earlier months the carries and the pool count left out for
   *  being in another currency (spending, and money in too while the pool
   *  counts it): named, never added. Empty when nothing rolls over. */
  countedLeftOut: LeftOut;
  activity: MonthActivity;
};

/** The budgets as the app reads them (see TWO READERS): migrated, and noted
 *  in their record in `today`; with the income setting. */
export type AppBudgets = { budgetsNow: Budgets; taxonomy: Taxonomy; months: BudgetMonths | null; income: IncomeCarryover | null };

/** The budgets as the app reads them, writing what lib/budget-months-store.ts
 *  writes on a read. Strict, as readBudgetMonth is. */
export async function readAppBudgets(ctx: Ctx, today: string): Promise<AppBudgets> {
  // Needs nothing the budgets give: begun beside them, awaited in its turn.
  const incomeRead = eager(incomeCarryoverStore.get(ctx));
  const loaded = await loadBudgets(ctx);
  const months = await noteMonths(ctx, loaded.budgets, loaded.taxonomy, today);
  const income = await incomeRead;
  return { budgetsNow: loaded.budgets, taxonomy: loaded.taxonomy, months, income };
}

/** This month's budgets when nothing in it counts spending (see ONLY WHAT IS
 *  COUNTED IS READ): each budget's amount, no carry, no transactions read.
 *  Null for any other month, or when something does. */
export function budgetsWithoutHistory(app: AppBudgets, month: string, today: string): MonthBudgets | null {
  if (month !== today || countsSpending(app.months, app.income, month)) return null;
  const ix = indexTaxonomy(app.taxonomy);
  return budgetsInMonth({ ix, budgets: app.budgetsNow, months: app.months, month, today, spending: () => new Map(), earliest: null, uncertain: () => false });
}

/**
 * The month's budgets (see the header). `today` is this month, as the page
 * has it (lib/rollover.ts thisMonth), or the UTC month for the API. `app` is
 * the budgets as the app read them (readAppBudgets), which reads the rows as
 * the app does; without it nothing is written. `pool: false` leaves the
 * income pool out, unread. Strict: budgets, their record or the income
 * setting that can't be read throw (StoredDataUnreadableError), and so does
 * storage out of reach.
 */
export async function readBudgetMonth(ctx: Ctx, opts: { month: string; today: string; includeHidden?: boolean; app?: AppBudgets; pool?: false; plain?: true }): Promise<BudgetMonthRead> {
  const { month, today } = opts;
  let budgetsNow: Budgets;
  let taxonomy: Taxonomy;
  let months: BudgetMonths | null;
  let income: IncomeCarryover | null;
  let activity: MonthActivity;
  const window = windowStart();
  // The first month whose rows are read: the earliest any carry or the pool
  // counts, for a month gone by or this one. A month still to come counts
  // nothing (lib/rollover.ts budgetsInMonth), so only the year is read.
  const firstFor = (m: BudgetMonths | null, i: IncomeCarryover | null) => (month > today ? month : neededFrom(m, i, month));
  const sinceFor = (from: string) => (`${from}-01` < window ? `${from}-01` : window);
  if (opts.app) {
    ({ budgetsNow, months, income } = opts.app);
    activity = await readMonthActivity(ctx, { since: sinceFor(firstFor(months, income)), includeHidden: opts.includeHidden, grow: true });
    // The set the rows were filed by: the stored one, grown by them, so it
    // holds every category the budgets are on, unless the filing fell back
    // to a set made in memory (lib/category-store.ts fileTransactions).
    const filed = new Set(activity.taxonomy.categories.map((c) => c.id));
    taxonomy = opts.app.taxonomy.categories.every((c) => filed.has(c.id)) ? activity.taxonomy : opts.app.taxonomy;
  } else {
    // Without `app`, read as any number of months are (readBudgetMonths).
    return (await readBudgetMonths(ctx, { months: [month], today, includeHidden: opts.includeHidden, pool: opts.pool, plain: opts.plain }))[0];
  }
  const fx = await readFlowFx(ctx, activity.rows);
  return monthFromActivity({ month, today, budgetsNow, taxonomy, months, income, activity, window, fx });
}

/**
 * Several months, as readBudgetMonth reads one without `app` (writing
 * nothing), from one read of the stored rows: back to the earliest any of
 * them counts. For a reader that shows more than one month at once (a
 * budgets share shows this month and last, lib/share-views.ts). Strict, as
 * readBudgetMonth is.
 */
export async function readBudgetMonths(
  ctx: Ctx,
  opts: { months: readonly string[]; today: string; includeHidden?: boolean; pool?: false; plain?: true; publicRates?: true; speaksOf?: (item_id: string) => boolean }
): Promise<BudgetMonthRead[]> {
  const { today } = opts;
  const window = windowStart();
  // `pool: false` (the download, which has the setting in a section of its
  // own, and a share, which never shows the pool) reads no income setting,
  // so one that can't be read never keeps the budgets' carries out.
  const [stored, income] = await Promise.all([budgetMonthsStore.get(ctx), opts.pool === false ? null : incomeCarryoverStore.get(ctx)]);
  // The first month whose rows are read: the earliest any carry or the pool
  // counts, for a month gone by or this one, over every month asked for. A
  // month still to come counts nothing (lib/rollover.ts budgetsInMonth), so
  // only the year is read for it.
  const from = opts.months.map((m) => (m > today ? m : neededFrom(stored, income, m))).sort()[0];
  const since = from !== undefined && `${from}-01` < window ? `${from}-01` : window;
  const activity = await readMonthActivity(ctx, { since, includeHidden: opts.includeHidden, speaksOf: opts.speaksOf });
  // A share's (`publicRates`): at the ECB's rates alone, never the person's own.
  const [{ budgets: budgetsNow, taxonomy }, fx] = await Promise.all([
    budgetsForReading(ctx, activity.taxonomy),
    readFlowFx(ctx, activity.rows, Date.now(), { publicRates: opts.publicRates }),
  ]);
  // Noted in memory, as the app would note it today: nothing is written.
  const months = noteBudgets(stored ?? startMonths(budgetsNow, today), budgetsNow, today, indexTaxonomy(taxonomy));
  return opts.months.map((month) => {
    const read = monthFromActivity({ month, today, budgetsNow, taxonomy, months, income, activity, window, fx });
    // As before a home currency, beside it, when asked: nothing more is read.
    return opts.plain && fx ? { ...read, plain: monthFromActivity({ month, today, budgetsNow, taxonomy, months, income, activity, window, fx: null }) } : read;
  });
}

/** The month worked out from what was read: no reads, no writes. */
export function monthFromActivity(input: {
  month: string;
  today: string;
  budgetsNow: Budgets;
  taxonomy: Taxonomy;
  months: BudgetMonths | null;
  income: IncomeCarryover | null;
  activity: MonthActivity;
  window: string;
  /** What spending in other currencies converts with (lib/fx/totals.ts);
   *  absent or null without a home currency. */
  fx?: FxTable | null;
}): BudgetMonthRead {
  const { month, today, activity } = input;
  const ix = indexTaxonomy(input.taxonomy);
  // In the budgets' currency, the rest converted into it (see the header).
  const conversion = totalsIn(activity.rows, input.fx ?? null, { into: 'most', over: activity.rows.filter((t) => t.date >= input.window) });
  const rows = conversion.rows;
  const currency = conversion.currency;
  // The rows by month, once, so each month's totals read only its own.
  const byMonth = new Map<string, Txn[]>();
  for (const t of rows) {
    const m = monthOf(t.date);
    const list = byMonth.get(m);
    if (list) list.push(t);
    else byMonth.set(m, [t]);
  }
  const all = () => true;
  // Each row by the category it is filed under, against the categories the
  // budgets are placed by (lib/categories.ts filedId), as the Budgets tab
  // files the rows it loaded.
  const spending = (m: string) => new Map(Object.entries(spendingByCategory(byMonth.get(m) ?? [], all, currency, (t) => filedId(ix, t))));
  const flows = (m: string) => summarize(byMonth.get(m) ?? [], all, currency);

  // Which months may be incomplete, from the first counted to the month
  // shown. Nothing is counted past this month: a month still to come has no
  // carry or pool (lib/rollover.ts budgetsInMonth), and no gaps of its own.
  const future = month > today;
  const from = future ? month : neededFrom(input.months, input.income, month);
  const gaps: { month: string; gaps: MonthGap[] }[] = [];
  for (const m of future ? [] : monthsFrom(from, month)) {
    const g = monthGapsOf(m, activity.facts);
    if (g.length > 0) gaps.push({ month: m, gaps: g });
  }
  const uncertainMonths = new Set(gaps.map((g) => g.month));
  const carryInput = { earliest: activity.earliest, uncertain: (m: string) => uncertainMonths.has(m) };

  const view = budgetsInMonth({ ix, budgets: input.budgetsNow, months: input.months, month, today, spending, ...carryInput });
  const pool = future ? null : incomePool(input.income, month, flows, carryInput);
  // What the earlier months counted left out for another currency.
  const counting = Object.keys(view.carries.categories).length + Object.keys(view.carries.groups).length > 0 || pool !== null;
  const counted = counting ? monthsFrom(from, addMonths(month, -1)).flatMap((m) => byMonth.get(m) ?? []) : [];
  return {
    month,
    today,
    currency,
    taxonomy: input.taxonomy,
    ix,
    budgetsNow: input.budgetsNow,
    months: input.months,
    income: input.income,
    view,
    spent: Object.fromEntries(spending(month)),
    pool,
    earliest: activity.earliest,
    gaps,
    monthRows: byMonth.get(month) ?? [],
    counted: rows,
    conversion: conversion.conversion,
    home: input.fx?.home ?? null,
    ownRates: input.fx?.own ?? [],
    countedLeftOut: leftOutByCurrency(pool ? counted : counted.filter((t) => t.amount > 0), currency),
    activity,
  };
}
