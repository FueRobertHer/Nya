'use client';

// Sheets whose code is loaded when they are first opened, or once Home has its
// figures (components/lazy-part.tsx), not with Home: the payoff planner, the
// switch from another app, an account's sheet, the file and history imports with their parsers,
// the quick-add form, deposits and withdrawals, disconnecting, and the chart
// notes. Each is mounted the first time it is opened and stays mounted, so
// what was typed into it lasts until a reload, as when it came with Home.
//
// The code is usually there before the sheet is asked for. When it isn't, the
// sheet opens without it after a moment, its rows still to come, rather than
// leave the tap with no answer. If it can't be loaded, or the sheet stops
// while it runs, the sheet says so and the rest of the dashboard works as
// before.

import { useEffect, useState, type ComponentProps, type ReactNode } from 'react';
import { withMask } from '@/lib/account-names';
import { RowsSkeleton } from './LoadingSkeletons';
import { visibleManualAccounts } from './manual-txn-accounts';
import { Sheet } from './Sheet';
import { PartBoundary, PartUnavailable, lazyPart, useLazyPart, type LazyPart } from './lazy-part';

export const debtPayoffPart = lazyPart(() => import('./DebtPayoff'));
export const migrationSheetPart = lazyPart(() => import('./MigrationSheet'));
export const importSheetPart = lazyPart(() => import('./ImportSheet'));
export const historyImportSheetPart = lazyPart(() => import('./HistoryImportSheet'));
export const accountSheetPart = lazyPart(() => import('./AccountSheet'));
export const manualTxnSheetPart = lazyPart(() => import('./ManualTxnSheet'));
export const moneyInOutSheetPart = lazyPart(() => import('./MoneyInOutSheet'));
export const disconnectSheetPart = lazyPart(() => import('./DisconnectSheet'));
export const timelineNotesSheetPart = lazyPart(() => import('./TimelineNotes'));

/** How long a sheet waits for its code before opening without it. */
export const SLOW_MS = 300;

export function LazySheet<M>({ part, open, title, onClose, children }: { part: LazyPart<M>; open: boolean; title: string; onClose: () => void; children: (mod: M) => ReactNode }) {
  const [asked, setAsked] = useState(open);
  if (open && !asked) setAsked(true);
  const { mod, failed, retry } = useLazyPart(part, asked);
  // Opened again after its code couldn't be loaded: try again, as a first
  // open would, rather than say so again at once.
  const [wasOpen, setWasOpen] = useState(open);
  if (open !== wasOpen) {
    setWasOpen(open);
    if (open && failed) retry();
  }
  const waiting = open && !mod && !failed;
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    if (!waiting) return;
    const timer = setTimeout(() => setSlow(true), SLOW_MS);
    return () => clearTimeout(timer);
  }, [waiting]);

  const unavailable = (reason: 'load' | 'crash', onRetry: () => void) => (
    <Sheet open title={title} onClose={onClose}>
      <PartUnavailable what="This" after="The rest of the app works as before." reason={reason} onRetry={onRetry} />
    </Sheet>
  );
  if (mod) {
    return (
      <PartBoundary name={title} fallback={(again) => (open ? unavailable('crash', again) : null)}>
        {children(mod)}
      </PartBoundary>
    );
  }
  if (!open) return null;
  if (failed) return unavailable('load', retry);
  if (slow) {
    return (
      <Sheet open title={title} onClose={onClose}>
        <RowsSkeleton count={3} />
      </Sheet>
    );
  }
  return null;
}

type DebtPayoffProps = ComponentProps<typeof import('./DebtPayoff').default>;
export function DebtPayoff(props: DebtPayoffProps) {
  return (
    <LazySheet part={debtPayoffPart} open={props.open} title="Payoff plan" onClose={props.onClose}>
      {(m) => <m.default {...props} />}
    </LazySheet>
  );
}

type MigrationSheetProps = ComponentProps<typeof import('./MigrationSheet').default>;
export function MigrationSheet(props: MigrationSheetProps) {
  return (
    <LazySheet part={migrationSheetPart} open={props.open} title="Switching from another app" onClose={props.onClose}>
      {(m) => <m.default {...props} />}
    </LazySheet>
  );
}

type ImportSheetProps = ComponentProps<typeof import('./ImportSheet').default>;
export function ImportSheet(props: ImportSheetProps) {
  return (
    <LazySheet part={importSheetPart} open={!!props.target} title="Import a file" onClose={props.onClose}>
      {(m) => <m.default {...props} />}
    </LazySheet>
  );
}

type HistoryImportSheetProps = ComponentProps<typeof import('./HistoryImportSheet').default>;
export function HistoryImportSheet(props: HistoryImportSheetProps) {
  return (
    <LazySheet part={historyImportSheetPart} open={!!props.target} title={`Import ${props.target?.name ?? 'the account'}’s history`} onClose={props.onClose}>
      {(m) => <m.default {...props} />}
    </LazySheet>
  );
}

type ManualTxnSheetProps = ComponentProps<typeof import('./ManualTxnSheet').default>;
export function ManualTxnSheet(props: ManualTxnSheetProps) {
  // Titled as the form opens: asked to add from Activity with no manual
  // account to add to, it asks for one first (components/ManualTxnSheet.tsx).
  const t = props.target;
  const title = t?.mode === 'edit' ? 'Edit transaction' : t?.mode === 'add' && t.account_id === null && visibleManualAccounts(props.institutions).length === 0 ? 'Add a manual account' : 'Add a transaction';
  return (
    <LazySheet part={manualTxnSheetPart} open={!!props.target} title={title} onClose={props.onClose}>
      {(m) => <m.default {...props} />}
    </LazySheet>
  );
}

type MoneyInOutSheetProps = ComponentProps<typeof import('./MoneyInOutSheet').default>;
export function MoneyInOutSheet(props: MoneyInOutSheetProps) {
  return (
    <LazySheet part={moneyInOutSheetPart} open={!!props.target} title="Deposits and withdrawals" onClose={props.onClose}>
      {(m) => <m.default {...props} />}
    </LazySheet>
  );
}

type DisconnectSheetProps = ComponentProps<typeof import('./DisconnectSheet').default>;
export function DisconnectSheet(props: DisconnectSheetProps) {
  return (
    <LazySheet part={disconnectSheetPart} open={props.open} title={props.target ? `Disconnect ${props.target.institution_name}?` : 'Disconnect'} onClose={props.onClose}>
      {(m) => <m.default {...props} />}
    </LazySheet>
  );
}

type TimelineNotesSheetProps = ComponentProps<typeof import('./TimelineNotes').TimelineNotesSheet>;
export function TimelineNotesSheet(props: TimelineNotesSheetProps) {
  return (
    <LazySheet part={timelineNotesSheetPart} open={props.open} title="Chart notes" onClose={props.onClose}>
      {(m) => <m.TimelineNotesSheet {...props} />}
    </LazySheet>
  );
}

type AccountSheetProps = ComponentProps<typeof import('./AccountSheet').default>;
export function AccountSheet(props: AccountSheetProps) {
  return (
    <LazySheet part={accountSheetPart} open={props.open} title={props.account ? withMask(props.account.name, props.account.mask) : 'Account'} onClose={props.onDismiss}>
      {(m) => <m.default {...props} />}
    </LazySheet>
  );
}
