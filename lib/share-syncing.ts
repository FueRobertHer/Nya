// lib/share-syncing.ts
//
// Whether what someone is shown of another person's data is still being
// brought up to date (#45): for lib/sharing.ts (each shared account) and
// lib/share-views.ts (each other kind), which pass the owner's Ctx. Reads
// only, of what is stored, and never calls Plaid.
//
// STOPPED means what it means on the owner's own screens
// (lib/month-coverage.ts isStoppedState): a connection in a state its data
// doesn't come in from, by the record the daily job keeps of it
// (lib/connection-notices.ts), or by a SimpleFIN or Lunch Flow bank's card.
// The one difference: that record is cleared by the next daily run, so a
// connection that has answered since it broke, and lately, is not called
// stopped meanwhile. Data that is merely old, from a connection that works
// (its owner hasn't opened the app), is not stopped: its as-of day says it.
//
// SAID OF THE SHARED THING ALONE. What comes out of here says that the thing
// shared isn't syncing, or may be out of date: never which bank, how many,
// since when, or why, nor that it is only part of it: a total counts accounts
// the viewer isn't shown, and "some of it stopped" would tell of one. That
// part of it stopped, and that it couldn't be read, are one answer. An account
// that is hidden or has ended is in no answer, as it is in no figure, so a
// hidden bank that broke is not given away.
//
// WHAT CAN'T BE READ. A connection whose record can't be read may have
// stopped: 'maybe_old', never taken for one that works.

import type { Ctx } from './containers';
import { getItems } from './storage';
import { noticesStore, syncsStore } from './connection-records';
import { connectorBanksReport, FRESH_HOURS } from './connectors/institutions';
import { getManualAccountsReport } from './manual';
import { couldNotRead, rememberedAccountsReport } from './last-known';
import { getEffectiveHidden } from './links';
import { endedNowIds, readLifecycleView } from './lifecycle';
import { isStoppedState } from './month-coverage';
import type { SharedSyncing } from './share-kinds';

type State = 'ok' | 'stopped' | 'unread';
type Account = { account_id: string; type: string };
/** Which accounts a shared thing counts. */
export type Counts = (a: Account) => boolean;

/** A connection, or the accounts kept by hand (always up to date): the
 *  accounts of it that count anywhere, null when they can't be known. */
type Source = { id: string | null; accounts: Account[] | null; state: State; fed_at?: string | null };

export type Syncing = {
  /** Of everything counted from the accounts `counts` picks. */
  of: (counts: Counts) => SharedSyncing | undefined;
  /** Of one account. */
  account: (account_id: string) => SharedSyncing | undefined;
  /** Whether a linked connection holds an account `counts` picks, or can't be
   *  known not to: whether its last sync dates what is counted. */
  holds: (item_id: string, counts: Counts) => boolean;
  /** Whether what is wrong with a linked connection's transactions may be
   *  said: not once every account there that `counts` picks is hidden, since
   *  nothing of it is in the figure and the words would give it away. One
   *  that ended still counts before its end, so it is said. */
  speaksOf: (item_id: string, counts: Counts) => boolean;
  /** When each bank a connector feeds, holding one `counts` picks, last came
   *  in whole. */
  fedAt: (counts: Counts) => string[];
};

/** The owner's connections, read once for a projection. */
export async function readSyncing(theirs: Ctx, now: number = Date.now()): Promise<Syncing> {
  const [items, notices, syncs, remembered, manual, { hidden }, lifecycle] = await Promise.all([
    getItems(theirs),
    noticesStore.getAllReport(theirs),
    syncsStore.getAllReport(theirs),
    rememberedAccountsReport(theirs),
    getManualAccountsReport(theirs),
    getEffectiveHidden(theirs, { readOnly: true }),
    readLifecycleView(theirs, { readOnly: true }),
  ]);
  const ended = endedNowIds(lifecycle, now);
  // A connector's bank is judged by the accounts there that count alone: a
  // hidden one's problem, or its old balance, is not the shared one's, and
  // would give it away. So hidden ones hold nothing, as ended ones do.
  const fed = await connectorBanksReport(theirs, now, new Set([...ended, ...hidden.keys()]));
  const counted = (list: readonly Account[]) => list.filter((a) => !hidden.has(a.account_id) && !ended.has(a.account_id));

  const unreadNotice = new Set([...notices.unreadable, ...notices.unrecognised]);
  const unknownAccounts = new Set(couldNotRead(remembered));
  // Null when its record can't be read, or none was made yet.
  const accountsOf = (item_id: string) => {
    const list = remembered.byItem[item_id];
    return !list || unknownAccounts.has(item_id) ? null : counted(list);
  };
  const stateOf = (item_id: string): State => {
    if (unreadNotice.has(item_id)) return 'unread';
    const notice = notices.entries.get(item_id);
    if (!notice || !isStoppedState(notice.state)) return 'ok';
    // Answered since it broke, and lately: the next daily run clears it. Not
    // on an old answer: one that broke again keeps its first day.
    const at = Date.parse(syncs.entries.get(item_id)?.at ?? '');
    return at > Date.parse(notice.since) && now - at < FRESH_HOURS * 3_600_000 ? 'ok' : 'stopped';
  };
  const sources: Source[] = [
    ...items.map((i) => ({ id: i.item_id, accounts: accountsOf(i.item_id), state: stateOf(i.item_id) })),
    ...fed.cards.map((c) => ({
      id: null,
      accounts: counted(c.accounts),
      state: (c.connection_id && fed.unreadableConnections.has(c.connection_id) ? 'unread' : c.health && isStoppedState(c.health.state) ? 'stopped' : 'ok') as State,
      fed_at: c.health?.last_ok_at ?? null,
    })),
    { id: null, accounts: counted(manual.accounts), state: 'ok' },
  ];
  const holding = (s: Source, counts: Counts) => s.accounts === null || s.accounts.some(counts);

  return {
    of(counts) {
      const holders = sources.filter((s) => holding(s, counts));
      // One whose accounts aren't known may hold none of these, so its own
      // state is never said of them as known.
      const states = holders.map((s): State => (s.accounts === null && s.state === 'stopped' ? 'unread' : s.state));
      if (states.length > 0 && states.every((s) => s === 'stopped')) return 'stopped';
      return states.some((s) => s !== 'ok') ? 'maybe_old' : undefined;
    },
    account(account_id) {
      const known = sources.find((s) => s.accounts?.some((a) => a.account_id === account_id));
      if (known) return known.state === 'ok' ? undefined : known.state === 'stopped' ? 'stopped' : 'maybe_old';
      return sources.some((s) => s.accounts === null && s.state !== 'ok') ? 'maybe_old' : undefined;
    },
    holds: (item_id, counts) => sources.some((s) => s.id === item_id && holding(s, counts)),
    speaksOf(item_id, counts) {
      const list = remembered.byItem[item_id];
      if (!list || unknownAccounts.has(item_id)) return true;
      const endedThere = [...lifecycle.accounts].flatMap(([account_id, { entry }]) => (entry.item_id === item_id ? [{ account_id, type: entry.type ?? '' }] : []));
      const picked = [...list, ...endedThere].filter(counts);
      return picked.length === 0 || picked.some((a) => !hidden.has(a.account_id));
    },
    fedAt: (counts) => sources.flatMap((s) => (s.fed_at && holding(s, counts) ? [s.fed_at] : [])),
  };
}
