// components/settings-rows.ts
//
// What the Settings list says under each section's title
// (docs/design/information-architecture.md#settings), and what Settings >
// Connections shows when it has no card of its own to list. Pure, from plain
// values the dashboard already holds (components/Dashboard.tsx), so it makes
// no request and imports nothing from components/: no React, no lazy part.
//
// Only a section that needs the person gets a badge: Connections, toned by
// its worst connection with no card on the Accounts tab, at that connection's
// own severity, never raised or lowered. A reconnected account to link is
// Information: a neutral badge. Everything else is a plain line.

import type { Severity } from '@/lib/accounts-status';

/** A row's badge, in its sub line (`.badge`, with `neg` or `warn`, or neither). */
export type RowBadge = { text: string; tone: 'neg' | 'warn' | null };
/** What a row says under its title: a line, or a badge in its place. */
export type RowHint = { sub: string; badge?: RowBadge };

const TONE: Record<Severity, 'neg' | 'warn'> = { critical: 'neg', caution: 'warn' };

/** Settings > Connections' row. `known`: whether the connections are read
 *  in full from this load, as the Accounts tab's pill waits for; until then
 *  the plain line. `needYou`: the
 *  connections with no card on the Accounts tab that have a warning, and
 *  `worst`, the worst of those warnings. `linkOffer`: the reconnected
 *  accounts it suggests linking. */
export function connectionsRow({ known, needYou, worst, linkOffer }: { known: boolean; needYou: number; worst: Severity | null; linkOffer: number }): RowHint {
  const sub = 'Hidden-only connections and reconnected account history';
  if (!known) return { sub };
  if (needYou > 0 && worst) return { sub, badge: { text: `${needYou} ${needYou === 1 ? 'needs' : 'need'} you`, tone: TONE[worst] } };
  if (linkOffer > 0) return { sub, badge: { text: `${linkOffer} reconnected ${linkOffer === 1 ? 'account' : 'accounts'} to link`, tone: null } };
  return { sub };
}

/** Settings > Preferences' row, naming the theme chosen on this device. */
export function preferencesRow(theme: string): RowHint {
  return { sub: `${theme} theme, home currency and rates, weekly summary email` };
}

/** Settings > Transactions' row; the review queue said to be on while it is.
 *  No badge: what is left to review is acted on in Activity. */
export function transactionsRow(reviewOn: boolean): RowHint {
  return { sub: `Categories, tags, rules, merchant defaults, review queue${reviewOn ? ' on' : ''}` };
}

/** Settings > Your data and privacy's row: the cards it holds for this
 *  account, Download first and API tokens last. Bringing a download back is
 *  said while the switch is on or a restore is held (unfinished, unreadable
 *  or waiting on a bank: `restoreHeld`), never to a demo account, whose Demo
 *  data card offers a reset instead; receipts while the file store is
 *  connected. With the switch off, a finished restore's card still shows
 *  while its undo lasts (components/RestoreCard.tsx), which this row, with no
 *  request of its own, can't see, so it leaves it out. */
export function dataRow({ demo, restore, restoreHeld, receipts }: { demo: boolean; restore: boolean; restoreHeld: boolean; receipts: boolean }): RowHint {
  const parts = ['Download'];
  if (!demo && (restore || restoreHeld)) parts.push('bring back a download');
  if (demo) parts.push('demo data');
  if (receipts) parts.push('receipts');
  parts.push('API tokens');
  return { sub: parts.join(', ') };
}

/** What Settings > Connections shows besides its cards. `intro`: the line
 *  saying each connection's status is on its card on the Accounts tab, when
 *  there is a connection and an Accounts tab (`accountsTab`: any account at
 *  all; with none there is no tab bar). `empty`, when it has no card to list
 *  (nothing hidden-only, nothing with no card) and the sync connections
 *  (`syncs`) are read: 'on-accounts' when there is a connection, all of them
 *  with a card on the Accounts tab, from the balances it has, a saved copy's
 *  included; 'none' when there is no connection (manual accounts only, or
 *  nothing at all), and only once the balances are read in full from this
 *  load too (`balancesRead`), since a failed or saved load has no
 *  institutions to go by. Null otherwise, and when the sync connections
 *  couldn't be read (their card says so), so it never says there is no
 *  connection, or that all are on Accounts, from what it couldn't read.
 *  `linked`: whether any institution is a connection, a bank link or a
 *  SimpleFIN or Lunch Flow one (`!manual || connector`, as the Accounts
 *  tab's pill counts them). `cardless`: the connections listed here, with no
 *  card. */
export function connectionsShown({
  linked,
  cardless,
  accountsTab,
  syncs,
  balancesRead,
}: {
  linked: boolean;
  cardless: number;
  accountsTab: boolean;
  syncs: 'loading' | 'read' | 'failed';
  balancesRead: boolean;
}): { intro: boolean; empty: 'on-accounts' | 'none' | null } {
  const intro = accountsTab && (linked || cardless > 0);
  if (cardless > 0 || syncs !== 'read') return { intro, empty: null };
  if (linked) return { intro, empty: 'on-accounts' };
  return { intro, empty: balancesRead ? 'none' : null };
}
