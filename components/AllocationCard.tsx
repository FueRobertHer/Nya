'use client';

// The Allocation section of the Plan tab: what the investment accounts hold
// by asset class and by tax bucket, against the person's target, the stock,
// bond and cash mix the simulation below can take from it, and the mix over
// time from holdings history.
//
// On the Plan tab rather than the Accounts tab: allocation is the input the
// plan's simulation takes its mix from, so the two sit together and the mix
// can be offered where it is used; and the tab loads on demand
// (components/PlanTabLoader.tsx), so the classifier, the fund list and the
// history read cost the other tabs nothing.
//
// What it computes is lib/allocation/: nothing is a guess. A fund Nya's list
// doesn't know, or an account with no positions, is UNCLASSIFIED, shown as
// its own share with what it is and a way to classify it, never folded into
// another class. One currency (the Plan's), with anything in another named
// and left out. The person's choices (an account's bucket, a fund's split, a
// split for an account's unlisted money, a target) are saved whole to
// /api/allocation-settings through lib/whole-list-store.ts, which never lets
// unloaded settings be saved over the real ones; while they are loading or
// can't be read, editing is paused and the figures say they leave them out.
//
// The plan's mix is changed only when the person confirms it, in a sheet
// that shows the plan's mix now, the one from the allocation, and what was
// left out of it: never silently, and never with unclassified money counted
// as stocks or bonds.

import { useEffect, useId, useMemo, useRef, useState, type Ref } from 'react';
import { Sheet, SheetFooter } from './Sheet';
import { CopyTag } from './CopyTag';
import { Choice } from './PlanForms';
import { axisDay, dayLabel, dayName, wholeMoney } from './plan-text';
import { keysHelp, useChartKeys } from './chart-keys';
import { FALLBACK_WIDTH, useDrawnWidth } from './drawn-width';
import {
  BUCKET_COLORS,
  CLASS_COLORS,
  caveatText,
  classifiedText,
  gapText,
  leadText,
  sharedUnclassifiedText,
  unclassifiedShort,
  unclassifiedWhyText,
  mixBasisText,
  mixLeftOutText,
  mixText,
  names,
  noMixText,
  onTarget,
  pointsText,
  tenthPct,
} from './allocation-text';
import { createWholeListStore, initialListState, type ListState } from '@/lib/whole-list-store';
import { formatInstantDay, onDay, spoken } from '@/lib/format';
import { isInvestmentType } from '@/lib/balance';
import { distinctAccountNames } from '@/lib/account-names';
import { readableName } from '@/lib/merchant-name';
import { subtypeWords } from './accounts-format';
import {
  allocate,
  bankCash,
  drift,
  inputsIn,
  isMoney,
  planMix,
  shares,
  shownAccounts,
  type AllocCaveat,
  type AllocHolding,
  type AllocInstitution,
  type Allocation,
  type DriftSlot,
  type PlanMix,
  type SecurityRow,
} from '@/lib/allocation/allocation';
import { BUCKET_NAMES, BUCKET_SLOTS, BUCKET_TEXT, TAX_BUCKETS, type AccountBucket, type TaxBucket } from '@/lib/allocation/buckets';
import { ASSET_CLASSES, CLASS_NAMES, CLASS_WORDS, SLOTS, nameKey, splitProblem, splitText, tenths, type AssetClass, type Slot, type Split } from '@/lib/allocation/classes';
import { fundSplit, type FundEntry } from '@/lib/allocation/funds';
import {
  EMPTY_SETTINGS,
  fundKeyProblem,
  isAllocationSettings,
  overridesOf,
  withAccountSplit,
  withBucket,
  withFund,
  type AllocationSettings,
} from '@/lib/allocation/settings';
import type { SeriesAccount, SeriesAccountSpan, SeriesDay } from '@/lib/allocation/series';
import type { PlanCore } from '@/lib/fire/plan';
import type { PageFx } from '@/lib/fx/view';
import type { LeaveOut } from '@/lib/fire/child-accounts';
import { Masked } from './HideAmounts';
import { Why } from './Why';
import { Notice } from './TotalCaveats';
import ActionRows from './ActionRows';
import FieldError from './FieldError';

/** Allocation's two views, by asset class or tax bucket, as tabs. */
const allocationTabId = (v: string) => `allocation-tab-${v}`;
const ALLOCATION_PANEL = 'allocation-panel';

/** The local day recovered balances were observed: the local day of the
 *  instant when the server knew it, else the stored UTC day (as the Plan's
 *  invested assets say it). */
export function fmtDay(day: string, at: string | null): string {
  const local = at && at.slice(0, 10) === day ? formatInstantDay(at, { sentence: true }) : null;
  return local ?? dayName(day);
}

/** "Oct 9, 3:04 PM": when the balances were loaded, in local time. */
function fmtInstant(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
}

export type AllocationState = {
  settings: ListState<AllocationSettings | null>;
  load: () => Promise<void>;
  save: (next: AllocationSettings) => Promise<boolean>;
  /** Whether the person's settings are in the figures: false while they load
   *  or can't be read, when the figures leave them out. */
  withSettings: boolean;
  alloc: Allocation;
  /** The plan's mix from the allocation, with checking and savings as cash
   *  when the plan counts them. */
  mix: PlanMix;
};

/** The allocation of the accounts the dashboard loaded, with the person's
 *  settings, loaded once per mount. */
export function useAllocation({
  institutions,
  holdings,
  currency,
  includeCash,
  fx = null,
  leaveOut = null,
}: {
  institutions: AllocInstitution[];
  holdings: AllocHolding[];
  currency: string | null;
  includeCash: boolean;
  /** With a home currency (/api/net-worth base.fx): what is in another
   *  currency converts into `currency` at the newest rates (inputsIn). */
  fx?: PageFx | null;
  /** The accounts the Plan doesn't count (D7), out of `mix` and nothing else. */
  leaveOut?: LeaveOut | null;
}): AllocationState {
  const [settings, setSettings] = useState<ListState<AllocationSettings | null>>(initialListState<AllocationSettings | null>(null));
  const store = useMemo(
    () =>
      createWholeListStore<AllocationSettings | null>({
        url: '/api/allocation-settings',
        field: 'settings',
        noun: 'allocation settings',
        empty: null,
        isValid: (v): v is AllocationSettings | null => v === null || isAllocationSettings(v),
        onChange: setSettings,
        reloadHint: 'use Try again below',
      }),
    []
  );
  useEffect(() => {
    void store.load();
  }, [store]);
  const withSettings = settings.status === 'ready';
  const value = withSettings ? settings.value : null;
  const inputs = useMemo(() => inputsIn(institutions, holdings, fx, currency), [institutions, holdings, fx, currency]);
  const alloc = useMemo(
    () => ({
      ...allocate({ institutions: inputs.institutions, holdings: inputs.holdings, settings: value, currency }),
      ...(fx && currency ? { converted: inputs.converted, converting: true } : {}),
    }),
    [inputs, value, currency, fx]
  );
  const mix = useMemo(() => {
    const bank = bankCash(inputs.institutions, currency, includeCash);
    // The Plan's mix is of what it counts, so without a child's accounts when
    // they are out (D7): worked out on its own, since the card shows them all.
    const out = new Set(leaveOut ? inputs.institutions.flatMap((i) => i.accounts.filter((a) => leaveOut(a)).map((a) => a.account_id)) : []);
    if (out.size === 0) return planMix(alloc, bank.amount, bank.otherCurrencies);
    const counted = allocate({
      institutions: inputs.institutions.map((i) => ({ ...i, accounts: i.accounts.filter((a) => !out.has(a.account_id)) })),
      holdings: inputs.holdings.filter((h) => !h.account_id || !out.has(h.account_id)),
      settings: value,
      currency,
    });
    const leftOutNames = alloc.accounts.filter((a) => out.has(a.account_id)).map((a) => a.name);
    return planMix(counted, bank.amount, bank.otherCurrencies, leftOutNames);
  }, [alloc, includeCash, inputs, currency, leaveOut, value]);
  return { settings, load: store.load, save: (next) => store.save(next), withSettings, alloc, mix };
}

type SheetState =
  | { kind: 'fund'; key: { ticker: string } | { name: string }; label: string; current: Split | null; listed: FundEntry | null }
  | { kind: 'account'; account_id: string; label: string; current: Split | null }
  | { kind: 'bucket'; account_id: string; label: string; bucket: AccountBucket }
  | { kind: 'target' };

/** The value, or the last one that wasn't null: what a closing drawer keeps
 *  showing while it slides out (as in Dashboard.tsx). */
function useLast<T>(value: T | null): T | null {
  const last = useRef<T | null>(value);
  if (value !== null) last.current = value;
  return last.current;
}

export type AllocationCardProps = {
  allocation: AllocationState;
  plan: PlanCore;
  /** "Use my allocation in the plan": opens the Plan's Assumptions sheet at
   *  its mix, filled in with this one (rollout 6d: the mix is set in one
   *  place). `returnTo` takes focus when the sheet closes and the button has
   *  gone (the plan took the mix). */
  onUseMix: (mix: PlanMix & { ok: true }, returnTo: HTMLElement | null) => void;
  /** The allocation settings (target, splits, buckets) can't be saved here:
   *  a copy is open, and they are the same for every plan. */
  settingsLocked?: boolean;
  /** The open copy's name, said at the top. */
  copyName?: string | null;
  /** Which plan the card is shown for (a copy's id, or "plan"): its
   *  drawer closes when that changes. */
  planKey?: string;
  /** Every institution, for naming accounts missing from a recorded day. */
  institutions: AllocInstitution[];
  balancesAsOf: string | null;
  /** A cost basis the person typed, by account (the tax facts), which wins over
   *  what the positions say. */
  typedBasis?: ReadonlyMap<string, number>;
};

export default function AllocationCard({ allocation, plan, onUseMix, settingsLocked = false, copyName = null, planKey = 'plan', institutions, balancesAsOf, typedBasis = NO_BASIS }: AllocationCardProps) {
  const { alloc, mix, settings, withSettings } = allocation;
  const [view, setView] = useState<'class' | 'bucket'>('class');
  const [sheet, setSheet] = useState<SheetState | null>(null);
  const [opened, setOpened] = useState(0);
  const shown = useLast(sheet);
  // Asked to delete the target or a split: a level of the sheet that asks,
  // the form kept under it. Reset as a sheet opens, not as it closes, so a
  // sheet sliding out keeps showing the level it closed from.
  const [asking, setAsking] = useState(false);
  const open = (s: SheetState) => {
    setOpened((n) => n + 1);
    setAsking(false);
    setSheet(s);
  };
  const close = () => setSheet(null);
  useEffect(() => {
    setSheet(null);
    setAsking(false);
  }, [planKey]);
  // The level's safe answer takes focus when it opens, and the Delete row
  // takes it back after Cancel: here, so after the sheet's own focus on its
  // panel as the level changes.
  const safe = useRef<HTMLButtonElement>(null);
  const deleteRow = useRef<HTMLButtonElement>(null);
  const returning = useRef(false);
  useEffect(() => {
    if (asking) safe.current?.focus({ preventScroll: true });
    else if (returning.current) {
      returning.current = false;
      deleteRow.current?.focus({ preventScroll: true });
    }
  }, [asking]);
  const currency = alloc.currency;
  const money = (n: number) => wholeMoney(n, currency);
  const editable = withSettings && !settings.saving && !settingsLocked;
  const back = () => {
    if (settings.saving) return;
    returning.current = true;
    setAsking(false);
  };
  // What a form's Delete row needs, given what it deletes: none when nothing
  // is saved to delete. Kept while asking: a save takes the target away at
  // once (lib/whole-list-store.ts), before the server has it, and the level
  // stays until it is done.
  const removal = (has: boolean, question: string): Removal | undefined =>
    has || asking ? { asking, onAsk: () => setAsking(true), onBack: back, question, safe, row: deleteRow } : undefined;
  const current = settings.value ?? EMPTY_SETTINGS;
  // Counts the person's saves, so the mix over time, which the server
  // classifies with the saved splits, is read again after each one.
  const [saves, setSaves] = useState(0);
  const saveSettings = async (next: AllocationSettings) => {
    // The same for every plan: never from inside a copy, whatever a
    // control lets through.
    if (settingsLocked) return false;
    const ok = await allocation.save(next);
    if (ok) {
      setSaves((n) => n + 1);
      close();
    }
    return ok;
  };
  // "IRA at Fidelity"; an account kept by hand by its own name alone. The
  // accounts an institution can't show are named too.
  const accountNames = useMemo(
    () =>
      new Map(
        institutions.flatMap((i) => [
          ...(i.unshown ?? []).map((a) => [a.account_id, `${a.name} at ${i.name}`] as const),
          ...i.accounts.map((a) => [a.account_id, i.item_id === null ? a.name : `${a.name} at ${i.name}`] as const),
        ])
      ),
    [institutions]
  );
  // The accounts the mix over time is of: the ones the allocation above shows.
  const seriesAccounts = useMemo(() => seriesAccountsOf(institutions), [institutions]);
  const hasAccounts = alloc.accounts.length > 0;
  // The sentence the card opens with. Until the target is known it holds its
  // place, and it says nothing when the target can't be read (the error does).
  const lead = hasAccounts && withSettings ? leadText(alloc, current.target) : null;

  return (
    <div className="card alloc-card">
      <CopyTag name={copyName} />
      <div className="stack tight">
        <div className="inst-header">
          <div className="inst-name">Allocation</div>
          {hasAccounts && view === 'class' && (
            <button className="plan-edit" onClick={() => open({ kind: 'target' })} disabled={!editable}>
              {current.target ? 'Change target' : 'Set a target'}
            </button>
          )}
        </div>
        {hasAccounts && !withSettings && settings.status !== 'error' && (
          <p className="alloc-lead" aria-hidden="true">
            <span className="skeleton" />
            <span className="skeleton" />
          </p>
        )}
        {lead && <p className="alloc-lead">{lead}</p>}
        {settings.status === 'error' && (
          <>
            <Notice level="critical" role="alert">
              {settings.error}
            </Notice>
            <p className="panel-note">The figures below leave out the buckets, splits and target you set until they load.</p>
            <button className="secondary" onClick={() => void allocation.load()}>
              Try again
            </button>
          </>
        )}
        {settings.saveError && (
          <Notice level="critical" role="alert">
            {settings.saveError}
          </Notice>
        )}
      </div>
      {settingsLocked && <p className="panel-note">Your target, fund splits and tax buckets are the same for every plan: change them with your plan open.</p>}

      {!hasAccounts ? (
        <>
          <p className="empty-note">No investment accounts to show. Connect a brokerage or retirement account, or add one by hand on the Accounts tab.</p>
          <AllocationHistory currency={currency} version={saves} accounts={seriesAccounts} accountNames={accountNames} caveats={alloc.caveats} />
        </>
      ) : (
        <>
          <div className="as-of">
            Your investment accounts{balancesAsOf ? `, as loaded ${fmtInstant(balancesAsOf)}` : ''}
            {currency ? `, in ${currency}` : ''}. {withSettings ? '' : 'Loading what you set… '}
          </div>
          <Choice
            label="Allocation by"
            value={view}
            onChange={setView}
            options={[
              ['class', 'Asset class'],
              ['bucket', 'Tax bucket'],
            ]}
            tabs={{ id: allocationTabId, panel: ALLOCATION_PANEL }}
          />
          <div id={ALLOCATION_PANEL} role="tabpanel" aria-labelledby={allocationTabId(view)}>
            {view === 'class' ? (
              <>
                <ClassView alloc={alloc} money={money} editable={editable} settings={current} open={open} />
                <AllocationNotes alloc={alloc} money={money} />
                <DriftSection
                  alloc={alloc}
                  target={withSettings ? current.target : null}
                  waiting={withSettings ? null : settings.status === 'error' ? 'unreadable' : 'loading'}
                  money={money}
                  editable={editable}
                  onSet={() => open({ kind: 'target' })}
                />
                <MixSection mix={mix} plan={plan} ready={withSettings} onUse={onUseMix} currency={currency} />
                <AllocationHistory currency={currency} version={saves} accounts={seriesAccounts} accountNames={accountNames} caveats={alloc.caveats} />
              </>
            ) : (
              <>
                <BucketView alloc={alloc} money={money} editable={editable} open={open} typedBasis={typedBasis} />
                <AllocationNotes alloc={alloc} money={money} />
              </>
            )}
          </div>
        </>
      )}

      <Sheet
        open={!!sheet}
        title={
          shown
            ? shown.kind === 'target'
              ? asking
                ? 'Delete the target'
                : 'Target allocation'
              : shown.kind === 'bucket'
                ? 'Tax bucket'
                : asking
                  ? 'Delete my split'
                  : `Classify ${shown.label}`
            : ''
        }
        onClose={close}
        onBack={asking ? back : undefined}
        level={asking ? 'delete' : undefined}
      >
        {shown?.kind === 'fund' && (
          <SplitForm
            key={opened}
            intro={
              shown.listed
                ? `Nya's list has ${shown.label} (${shown.listed.name}) as ${splitText(shown.listed.split)}. A split you set is used instead.`
                : `What ${shown.label} holds, in percents that add up to 100. A fund's mix is on its fact sheet; a target-date fund's moves every year, so check it now and then.`
            }
            initial={shown.current ?? shown.listed?.split ?? null}
            remove={removal(shown.current !== null, `Delete your split for ${shown.label}? It can’t be undone.${shown.listed ? ' Nya’s list is used instead.' : ''}`)}
            editable={editable}
            onSave={(split) => saveSettings(withFund(current, shown.key, split))}
            onCancel={close}
          />
        )}
        {shown?.kind === 'account' && (
          <SplitForm
            key={opened}
            intro={`What the money in ${shown.label} that no position explains is in, in percents that add up to 100. It is used for that money only, never for positions the account lists.`}
            initial={shown.current}
            remove={removal(shown.current !== null, `Delete your split for ${shown.label}? It can’t be undone.`)}
            editable={editable}
            onSave={(split) => saveSettings(withAccountSplit(current, shown.account_id, split))}
            onCancel={close}
          />
        )}
        {shown?.kind === 'bucket' && (
          <BucketForm key={opened} label={shown.label} bucket={shown.bucket} editable={editable} onSave={(b) => saveSettings(withBucket(current, shown.account_id, b))} onCancel={close} />
        )}
        {shown?.kind === 'target' && (
          <SplitForm
            key={opened}
            target
            intro="The allocation you aim for, by asset class, in percents that add up to 100. Give stocks either as one share, or as US and international: not both."
            initial={current.target}
            remove={removal(current.target !== null, 'Delete your target allocation? It can’t be undone.')}
            editable={editable}
            onSave={(split) => saveSettings({ ...current, target: split })}
            onCancel={close}
          />
        )}
      </Sheet>
    </div>
  );
}

/** The whole as one bar, a segment per slot in its color, and the rows with
 *  their amounts and shares. Negative amounts (a margin loan) can't be part of
 *  a bar of the whole: they are in the rows, and named under the bar. */
export function ShareTable<K extends string>({
  caption,
  totals,
  order,
  colors,
  label,
  money,
}: {
  /** The table's name for a screen reader: what its rows are by. */
  caption: string;
  totals: Record<K, number>;
  order: readonly K[];
  colors: Record<K, string>;
  label: (k: K) => string;
  money: (n: number) => string;
}) {
  const rows = shares(totals, order);
  const positive = rows.filter((r) => r.amount > 0);
  const negative = rows.filter((r) => r.amount < 0);
  const total = rows.reduce((s, r) => s + r.amount, 0);
  if (rows.length === 0) return <p className="empty-note">Nothing to show: no balance or position to count.</p>;
  return (
    <>
      <div className="alloc-bar" role="img" aria-label={spoken(rows.map((r) => `${label(r.slot)} ${r.label ?? money(r.amount)}`).join(', '))}>
        {positive.map((r) => (
          <span key={r.slot} className="alloc-seg" style={{ flexGrow: r.amount, background: colors[r.slot] }} />
        ))}
      </div>
      <table className="alloc-table">
        <caption className="visually-hidden">{caption}</caption>
        <tbody>
          {rows.map((r) => (
            <tr key={r.slot}>
              <td>
                <span className="alloc-swatch" style={{ background: colors[r.slot] }} aria-hidden="true" />
                {label(r.slot)}
              </td>
              <td className="num"><Masked>{money(r.amount)}</Masked></td>
              <td className="num alloc-share">{r.label ?? '--'}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {negative.length > 0 && (
        <p className="panel-note">
          <Masked>{names(negative.map((r) => `${label(r.slot)} is below zero (${money(r.amount)})`))}</Masked>: money owed, such as cash borrowed on margin or a short
          position, so the bar leaves {negative.length === 1 ? 'it' : 'them'} out
          {total > 0 ? ' and the shares are of everything held less what is owed' : ''}.
        </p>
      )}
      {total <= 0 && <p className="panel-note">What is owed is as much as what is held or more, so there are no shares to show, only amounts.</p>}
    </>
  );
}

/** One line: a label and figure, a note and an action under them (the Plan
 *  tab's row). */
function Row({ label, value, note, action }: { label: React.ReactNode; value: React.ReactNode; note?: React.ReactNode; action?: React.ReactNode }) {
  return (
    <div className="plan-row">
      <div className="plan-row-main">
        <span className="plan-row-label">{label}</span>
        <span className="plan-row-value">{typeof value === 'string' ? <Masked>{value}</Masked> : value}</span>
      </div>
      {(note || action) && (
        <div className="plan-row-note">
          <span>{typeof note === 'string' ? <Masked>{note}</Masked> : note}</span>
          {action}
        </div>
      )}
    </div>
  );
}

function ActionButton({ onClick, disabled, children, label }: { onClick: () => void; disabled: boolean; children: React.ReactNode; label: string }) {
  return (
    <button className="plan-edit" onClick={onClick} disabled={disabled} aria-label={label}>
      {children}
    </button>
  );
}

/** A security's name for its row: its ticker, with its name when it has one
 *  that says more; a name sent in capitals, readable (lib/merchant-name.ts). */
const securityLabel = (s: SecurityRow) => s.ticker ?? (s.name ? readableName(s.name) : 'A holding with no name');

/** The sheet that classifies a security, by its ticker or, with none, its
 *  name; null when it has neither. */
/** What a split for a security is saved under: its ticker, or its name when
 *  it has none. */
const fundKeyOf = (s: SecurityRow): { ticker: string } | { name: string } | null => (s.ticker ? { ticker: s.ticker } : s.name ? { name: s.name } : null);

/** Why a security can't be classified by hand, for its row, or null. */
function unclassifiable(s: SecurityRow): string | null {
  const key = fundKeyOf(s);
  if (!key) return null;
  const problem = fundKeyProblem(key);
  return problem ? ` It can't be classified by hand: ${problem}.` : null;
}

/** The sheet to classify a security, or null when a split can't be saved
 *  for it (no ticker or name, or one the save would refuse): Classify is
 *  never offered for a save that can't succeed. */
function fundSheet(s: SecurityRow, settings: AllocationSettings): SheetState | null {
  const key = fundKeyOf(s);
  if (!key || fundKeyProblem(key)) return null;
  const mine = overridesOf(settings).splits;
  const current = 'ticker' in key ? (mine.byTicker.get(key.ticker) ?? null) : (mine.byName.get(nameKey(key.name)) ?? null);
  return { kind: 'fund', key, label: securityLabel(s), current, listed: s.ticker ? fundSplit(s.ticker) : null };
}

export function ClassView({
  alloc,
  money,
  editable,
  settings,
  open,
}: {
  alloc: Allocation;
  money: (n: number) => string;
  editable: boolean;
  settings: AllocationSettings;
  open: (s: SheetState) => void;
}) {
  const unclassifiedSecurities = alloc.securities.filter((s) => !s.classified.split && isMoney(s.amount));
  const gaps = alloc.gaps.filter((g) => isMoney(g.amount));
  const accountSplits = overridesOf(settings).accounts;
  // Why each holding listed is unclassified, said once (the screen review:
  // the same sentence under six holdings): over the list when two or more
  // share one reason, else a few words on each row and every reason in full
  // behind Why. One holding alone says its own.
  const reasons = [...new Set(unclassifiedSecurities.map((s) => (s.classified.split ? null : s.classified.why)).filter((w) => w !== null))];
  const shared = unclassifiedSecurities.length > 1 && reasons.length === 1 ? reasons[0] : null;
  const reasonOf = (s: SecurityRow): string => {
    if (s.classified.split) return classifiedText(s.classified);
    if (unclassifiedSecurities.length === 1) return classifiedText(s.classified);
    return shared ? '' : unclassifiedShort(s.classified.why);
  };
  return (
    <>
      <ShareTable caption="By asset class" totals={alloc.classes} order={SLOTS} colors={CLASS_COLORS} label={(s: Slot) => CLASS_NAMES[s]} money={money} />
      {(unclassifiedSecurities.length > 0 || gaps.length > 0) && (
        <>
          <div className="plan-subhead">
            <Masked>{isMoney(alloc.classes.unclassified) ? `Unclassified: ${money(alloc.classes.unclassified)}` : 'Account money no position explains'}</Masked>
          </div>
          <p className="panel-note">
            Money Nya can&apos;t place in a class is shown as unclassified, never guessed at. Classify it to count it, here and in the plan&apos;s mix.
            {shared && ` ${sharedUnclassifiedText(shared)}`}
          </p>
          <div className="plan-rows">
            {unclassifiedSecurities.map((s) => {
              const sheet = fundSheet(s, settings);
              return (
                <Row
                  key={s.key}
                  label={securityLabel(s)}
                  value={money(s.amount)}
                  note={`${s.name && s.name !== s.ticker ? `${readableName(s.name)}. ` : ''}${reasonOf(s) ? `${reasonOf(s)}. ` : ''}In ${names(s.accounts)}.${unclassifiable(s) ?? ''}`}
                  action={
                    sheet ? (
                      <ActionButton onClick={() => open(sheet)} disabled={!editable} label={`Classify ${securityLabel(s)}`}>
                        Classify
                      </ActionButton>
                    ) : undefined
                  }
                />
              );
            })}
            {gaps.map((g) => (
              <Row
                key={`${g.kind}:${g.account_id}`}
                label={g.account}
                value={money(g.amount)}
                note={`${gapText(g, fmtDay)}.`}
                action={
                  // A split is for money beyond positions: never offered for an
                  // account whose positions aren't known.
                  g.kind === 'unreachable' || g.kind === 'no-answer' ? undefined : (
                    <ActionButton
                      onClick={() => open({ kind: 'account', account_id: g.account_id, label: g.account, current: accountSplits.get(g.account_id) ?? null })}
                      disabled={!editable}
                      label={`Classify ${g.account}`}
                    >
                      {g.split ? 'Change' : 'Classify'}
                    </ActionButton>
                  )
                }
              />
            ))}
          </div>
          {!shared && unclassifiedSecurities.length > 1 && (
            <Why label="Why unclassified?">
              {reasons.map((why) => (
                <p key={why}>{unclassifiedWhyText(why)}</p>
              ))}
            </Why>
          )}
        </>
      )}
      {alloc.securities.length > 0 && (
        <details className="plan-table-view">
          <summary>How each holding is classified</summary>
          <div className="plan-rows">
            {alloc.securities.map((s) => {
              const sheet = fundSheet(s, settings);
              return (
                <Row
                  key={s.key}
                  label={securityLabel(s)}
                  value={money(s.amount)}
                  note={`${classifiedText(s.classified)}.`}
                  action={
                    sheet ? (
                      <ActionButton onClick={() => open(sheet)} disabled={!editable} label={`Classify ${securityLabel(s)}`}>
                        {s.classified.split && s.classified.by === 'yours' ? 'Change' : 'Classify'}
                      </ActionButton>
                    ) : undefined
                  }
                />
              );
            })}
          </div>
        </details>
      )}
    </>
  );
}

const NO_BASIS: ReadonlyMap<string, number> = new Map();

/** A taxable account's gain or loss, in words; empty when its basis isn't known. */
export function gainNote(amount: number | null, basis: number | null, money: (n: number) => string): string {
  if (amount === null || basis === null) return '';
  const gain = amount - basis;
  return gain < 0 ? `, loss ${money(-gain)}` : `, gain ${money(gain)}`;
}

export function BucketView({ alloc, money, editable, open, typedBasis = NO_BASIS }: { alloc: Allocation; money: (n: number) => string; editable: boolean; open: (s: SheetState) => void; typedBasis?: ReadonlyMap<string, number> }) {
  return (
    <>
      <ShareTable caption="By tax bucket" totals={alloc.buckets} order={BUCKET_SLOTS} colors={BUCKET_COLORS} label={(b) => BUCKET_NAMES[b]} money={money} />
      <div className="plan-subhead">Accounts</div>
      <p className="panel-note">
        From each account&apos;s type. A 401(k) can hold Roth money, which its type doesn&apos;t say: change any account that is in another bucket.
      </p>
      <div className="plan-rows">
        {alloc.accounts.map((a) => {
          const b = a.bucket;
          // "from its type, 401(k)": its type in words, never in a second pair of parentheses.
          const note =
            b.from === 'you'
              ? `as you set it${b.subtype !== 'unclassified' ? `; its type says ${BUCKET_NAMES[b.subtype].toLowerCase()}` : ''}`
              : b.from === 'subtype'
                ? `from its type${a.subtype ? `, ${subtypeWords(a.subtype, 'investment', true)}` : ''}`
                : a.manual && !a.subtype
                  ? 'unclassified: an account you track by hand has no type to go by'
                  : `unclassified: ${b.why ?? "Nya doesn't know this kind of account"}`;
          return (
            <Row
              key={a.account_id}
              label={`${a.name} · ${a.institution}`}
              value={BUCKET_NAMES[b.bucket]}
              note={`${a.amount !== null ? `${money(a.amount)}${a.staleAsOf ? `, its balance on ${fmtDay(a.staleAsOf, a.staleAsOfAt)} (${a.institution} couldn't be reached since)` : ''}, ` : a.otherCurrency ? `in ${a.otherCurrency}, left out, ` : ''}${note}${b.bucket === 'taxable' ? gainNote(a.amount, typedBasis.get(a.account_id) ?? a.basis, money) : ''}.`}
              action={
                <ActionButton onClick={() => open({ kind: 'bucket', account_id: a.account_id, label: a.name, bucket: b })} disabled={!editable} label={`Change the bucket of ${a.name}`}>
                  Change
                </ActionButton>
              }
            />
          );
        })}
      </div>
    </>
  );
}

/** What the allocation leaves out or can't see, one sentence each, each
 *  keyed by what it is about, never by its words: two sentences can read the
 *  same (a caveat about two institutions of one name). Accounts that share a
 *  name are told apart by their institution, then their mask
 *  (lib/account-names.ts). */
export function AllocationNotes({ alloc, money }: { alloc: Allocation; money: (n: number) => string }) {
  const lines: { key: string; text: string }[] = [];
  // With a home currency: what was converted, never a rate or an amount.
  const c = alloc.converted;
  if (c) {
    lines.push({
      key: 'converted',
      text: `What is in ${names(c.from)} is converted into ${c.into} at the ECB’s newest rates${c.own.length > 0 ? `, and your own rate for ${names(c.own)}` : ''}, each balance and position on its own.`,
    });
  }
  if (alloc.otherCurrencies.length) {
    const one = alloc.otherCurrencies.length === 1;
    lines.push({
      key: 'other-currencies',
      text: `Left out: ${names(alloc.otherCurrencies.map((o) => wholeMoney(o.amount, o.currency)))}, in ${one ? 'another currency' : 'other currencies'}. ${
        alloc.converting ? `There is no rate to convert ${one ? 'it' : 'them'} at.` : "The allocation doesn't convert currencies."
      }`,
    });
  }
  alloc.caveats.forEach((c, i) => lines.push({ key: `caveat:${c.kind}:${i}`, text: caveatText(c, 'this') }));
  const overNames = distinctAccountNames(alloc.over.map((o) => ({ id: o.account_id, name: o.account, institution: o.institution, mask: o.mask })));
  for (const o of alloc.over) {
    lines.push({
      key: `over:${o.account_id}`,
      text: `${overNames.get(o.account_id) ?? o.account}'s positions are worth ${money(o.amount)} more than its balance (a margin loan, or prices from another time): they are counted as listed.`,
    });
  }
  if (alloc.unpriced > 0) lines.push({ key: 'unpriced', text: `${alloc.unpriced} position${alloc.unpriced === 1 ? ' has' : 's have'} no value from the institution, so ${alloc.unpriced === 1 ? "it isn't" : "they aren't"} counted.` });
  if (alloc.noBalance > 0) lines.push({ key: 'no-balance', text: `${alloc.noBalance} account${alloc.noBalance === 1 ? ' has' : 's have'} no balance or position to count.` });
  if (alloc.unattributed > 0) {
    lines.push({
      key: 'unattributed',
      text: `${alloc.unattributed} position${alloc.unattributed === 1 ? ' belongs' : 's belong'} to no account Nya can show, so ${alloc.unattributed === 1 ? "it isn't" : "they aren't"} counted. A refresh usually fixes this.`,
    });
  }
  if (lines.length === 0) return null;
  return (
    <>
      {lines.map((l) => (
        <div key={l.key} className="as-of stale">
          <Masked>{l.text}</Masked>
        </div>
      ))}
    </>
  );
}

const driftLabel = (slot: DriftSlot) => (slot === 'all-stocks' ? 'Stocks' : CLASS_NAMES[slot]);

export function DriftSection({
  alloc,
  target,
  waiting = null,
  money,
  editable,
  onSet,
}: {
  alloc: Allocation;
  target: Split | null;
  /** The person's settings aren't in yet ("loading") or can't be read
   *  ("unreadable"): whether a target is set isn't known, so none is said
   *  to be missing. */
  waiting?: 'loading' | 'unreadable' | null;
  money: (n: number) => string;
  editable: boolean;
  onSet: () => void;
}) {
  if (waiting) {
    return (
      <>
        <div className="plan-subhead">Target</div>
        <p className="empty-note">{waiting === 'loading' ? 'Loading your target…' : 'Your target shows here once your settings can be read.'}</p>
      </>
    );
  }
  if (!target) {
    return (
      <>
        <div className="plan-subhead">Target</div>
        <p className="empty-note">Set the allocation you aim for to see how far yours has drifted from it.</p>
        <button className="secondary" style={{ marginTop: 8 }} onClick={onSet} disabled={!editable}>
          Set a target
        </button>
      </>
    );
  }
  const d = drift(alloc, target);
  return (
    <>
      {/* With money unclassified, the shares below are of what is classified,
          not of everything as By asset class has them: said before they are. */}
      <div className="plan-subhead">
        Against your target{d && isMoney(d.unclassified) ? ', of what is classified' : ''}: {splitText(target)}
      </div>
      {!d ? (
        <p className="empty-note">
          {splitProblem(target) ? "Your saved target doesn't add up to 100%, so it can't be compared: change it." : 'Nothing is classified yet, so there is nothing to compare.'}
        </p>
      ) : (
        <>
          <table className="alloc-table alloc-drift">
            <caption className="visually-hidden">Target and now, by class</caption>
            <thead>
              <tr>
                <th scope="col">Class</th>
                <th scope="col" className="num">Target</th>
                <th scope="col" className="num">Now</th>
                <th scope="col" className="num">Drift</th>
              </tr>
            </thead>
            <tbody>
              {d.rows.map((r) => (
                <tr key={r.slot}>
                  <td>
                    {driftLabel(r.slot)}
                    {/* The money it takes, where the drift shows: never "$30
                        under" beside "on target". */}
                    {r.toTarget !== null && r.diff !== null && !onTarget(r.diff) && Math.abs(r.toTarget) >= 1 && (
                      <div className="alloc-sub">
                        <Masked>{money(Math.abs(r.toTarget))}</Masked> {r.toTarget > 0 ? 'under' : 'over'}
                      </div>
                    )}
                  </td>
                  <td className="num">{r.target === null ? '--' : `${r.target}%`}</td>
                  <td className="num">{tenthPct(r.actual)}</td>
                  <td className="num">{r.diff === null ? 'no target' : pointsText(r.diff)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {d.byRegion && d.rows.some((r) => r.slot === 'stocks') && (
            <p className="panel-note">Stocks whose region Nya doesn&apos;t know have no target of their own: classify them to compare US and international exactly.</p>
          )}
          {isMoney(d.unclassified) && (
            <p className="panel-note">
              <Masked>{money(d.unclassified)}</Masked> unclassified is left out of these shares: it could be in any class. Classify it to compare all of your money.
            </p>
          )}
        </>
      )}
    </>
  );
}

export function MixSection({
  mix,
  plan,
  ready,
  currency,
  onUse,
}: {
  mix: PlanMix;
  plan: PlanCore;
  ready: boolean;
  currency: string | null;
  /** Opens the Plan's Assumptions sheet at its mix, filled in with this one;
   *  the heading takes focus back if the button has gone when it closes. */
  onUse: (mix: PlanMix & { ok: true }, returnTo: HTMLElement | null) => void;
}) {
  const headingRef = useRef<HTMLHeadingElement | null>(null);
  const plans = mixText({ stocksPct: plan.stocksPct, bondsPct: plan.bondsPct });
  if (!ready) return null;
  if (!mix.ok) {
    return (
      <>
        <h3 className="plan-heading">For your plan</h3>
        <p className="panel-note">
          {noMixText(mix)} Your plan&apos;s simulation uses {plans}.
        </p>
      </>
    );
  }
  const same = mix.stocksPct === plan.stocksPct && mix.bondsPct === plan.bondsPct;
  const left = mixLeftOutText(mix, currency);
  return (
    <>
      <h3 className="plan-heading" tabIndex={-1} ref={headingRef}>
        For your plan
      </h3>
      <p className="panel-note">
        <Masked>{mixBasisText(mix, currency)}</Masked>: <strong>{mixText(mix)}</strong>. {same ? "Your plan's simulation already uses this mix." : `Your plan's simulation uses ${plans}.`}
      </p>
      {left && (
        <p className="panel-note">
          <Masked>{left}</Masked>
        </p>
      )}
      {!same && (
        <div className="btn-row">
          <button type="button" className="btn secondary" aria-haspopup="dialog" onClick={() => onUse(mix, headingRef.current)}>
            Use my allocation in the plan
          </button>
        </div>
      )}
    </>
  );
}

/** The fields of a split form, by class: the names a person would use. */
const FIELD_NAMES: Record<AssetClass, string> = {
  'us-stocks': 'US stocks',
  'intl-stocks': 'International stocks',
  bonds: 'Bonds',
  cash: 'Cash',
  stocks: 'Stocks, any region',
  'real-estate': 'Real estate',
  crypto: 'Crypto',
  other: 'Other',
};

/** Percents as typed, into a split: an empty field is none. Throws a message
 *  a person can act on. */
/** What is wrong with a split as typed: about one class's field, or (no
 *  `field`) about the shares together. */
export class SplitProblem extends Error {
  constructor(
    message: string,
    readonly field?: AssetClass
  ) {
    super(message);
  }
}

export function readSplit(fields: Partial<Record<AssetClass, string>>, opts: { target?: boolean } = {}): Split {
  const split: Split = {};
  for (const c of ASSET_CLASSES) {
    const t = (fields[c] ?? '').trim();
    if (t === '') continue;
    const n = Number(t);
    if (!Number.isFinite(n) || n < 0 || n > 100) throw new SplitProblem(`${FIELD_NAMES[c]} must be a percent from 0 to 100.`, c);
    if (tenths(n) === null) throw new SplitProblem(`${FIELD_NAMES[c]} can have one decimal at most.`, c);
    if (n > 0) split[c] = n;
  }
  const sum = ASSET_CLASSES.reduce((s, c) => s + (tenths(split[c] ?? 0) ?? 0), 0);
  if (sum === 0) throw new SplitProblem('Give at least one class a share.');
  if (sum !== 1000) throw new SplitProblem(`These add up to ${sum / 10}%: they need to add up to 100%.`);
  if (opts.target && (split.stocks ?? 0) > 0 && ((split['us-stocks'] ?? 0) > 0 || (split['intl-stocks'] ?? 0) > 0)) {
    throw new SplitProblem('Give stocks as one share, or as US and international, not both.');
  }
  return split;
}

/** A split form's way to delete what is saved, through a level of its sheet
 *  that asks (the sheet's title and back arrow are its owner's). */
export type Removal = {
  /** The level that asks is shown, the form hidden under it. */
  asking: boolean;
  onAsk: () => void;
  onBack: () => void;
  /** What the level asks: what goes, and that it can't be undone. */
  question: string;
  /** The level's Cancel, and the row that opens it, for focus. */
  safe: Ref<HTMLButtonElement>;
  row: Ref<HTMLButtonElement>;
};

export function SplitForm({
  intro,
  initial,
  remove,
  editable,
  target = false,
  onSave,
  onCancel,
}: {
  intro: string;
  initial: Split | null;
  /** Left out when nothing is saved to delete. */
  remove?: Removal;
  editable: boolean;
  target?: boolean;
  /** Saves the split, or removes it with null; true once the server has it. */
  onSave: (split: Split | null) => Promise<boolean>;
  onCancel: () => void;
}) {
  const [fields, setFields] = useState<Partial<Record<AssetClass, string>>>(() =>
    Object.fromEntries(ASSET_CLASSES.map((c) => [c, initial?.[c] !== undefined ? String(initial[c]) : '']))
  );
  const [error, setError] = useState('');
  // What Save found wrong with what is typed, said under the fields.
  const [wrong, setWrong] = useState<SplitProblem | null>(null);
  const [saving, setSaving] = useState(false);
  const errorId = useId();
  const failedId = useId();
  // A field is invalid when the problem is about it, or about them all.
  const invalid = (c: AssetClass) => !!wrong && (wrong.field === undefined || wrong.field === c);
  let sum = 0;
  for (const c of ASSET_CLASSES) sum += tenths(Number(fields[c] || 0)) ?? 0;
  const save = async (split: Split | null) => {
    setError('');
    setSaving(true);
    const ok = await onSave(split);
    setSaving(false);
    if (!ok) setError(split ? 'It was not saved. Try again in a moment.' : 'It was not deleted. Try again in a moment.');
  };
  const failed = error ? (
    <div className="sheet-footer-note" id={failedId}>
      <Notice level="critical" role="alert">
        {error}
      </Notice>
    </div>
  ) : null;
  // Into the level or back out of it (Cancel, or the sheet's back arrow and
  // Escape, its owner's): what the last try said was about the other.
  const ask = (on: boolean) => {
    if (saving || !remove) return;
    if (on) remove.onAsk();
    else remove.onBack();
  };
  const asking = !!remove?.asking;
  useEffect(() => setError(''), [asking]);
  if (asking && remove) {
    // The level that asks. What was typed is this form's state, kept for
    // Cancel.
    return (
      <>
        <div className="stack">
          <p>{remove.question}</p>
        </div>
        <SheetFooter>
          {failed}
          <button type="button" ref={remove.safe} className="btn secondary" onClick={() => ask(false)} disabled={saving}>
            Cancel
          </button>
          <button type="button" className="btn danger" disabled={!editable || saving} aria-describedby={error ? failedId : undefined} onClick={() => void save(null)}>
            {saving ? 'Deleting…' : 'Delete'}
          </button>
        </SheetFooter>
      </>
    );
  }
  return (
    <>
      <p className="panel-note" style={{ marginTop: 0 }}>
        {intro}
      </p>
      <div className="sheet-form alloc-fields">
        {ASSET_CLASSES.map((c) => (
          <label key={c} className="field">
            {FIELD_NAMES[c]} %
            <input
              type="number"
              inputMode="decimal"
              data-percent
              step="0.1"
              value={fields[c]}
              onChange={(e) => {
                setFields((f) => ({ ...f, [c]: e.target.value }));
                // What Save said is about what was there then.
                setError('');
                setWrong(null);
              }}
              aria-invalid={invalid(c)}
              aria-describedby={invalid(c) ? errorId : undefined}
              disabled={saving}
            />
          </label>
        ))}
      </div>
      {/* A running total, never an error before anything is typed: what is
          wrong is said once Save is pressed (readSplit), in the error below. */}
      <p className="helper" aria-live="polite">
        {sum / 10}% of 100%
      </p>
      {wrong && <FieldError id={errorId}>{wrong.message}</FieldError>}
      {/* Deleting what is saved, last: a row that opens the level that asks. */}
      {remove && (
        <div className="panel-section">
          <ActionRows
            rows={[{ key: 'delete', title: target ? 'Delete the target' : 'Delete my split', sub: 'Asks first.', opens: true, neg: true, ref: remove.row, disabled: !editable || saving, onSelect: () => ask(true) }]}
          />
        </div>
      )}
      <SheetFooter>
        {failed}
        <button type="button" className="btn secondary" onClick={onCancel} disabled={saving}>
          Cancel
        </button>
        <button
          type="button"
          className="btn"
          disabled={!editable || saving}
          aria-describedby={error ? failedId : undefined}
          onClick={() => {
            let split: Split;
            try {
              split = readSplit(fields, { target });
            } catch (err) {
              if (!(err instanceof SplitProblem)) throw err;
              setError('');
              setWrong(err);
              return;
            }
            setWrong(null);
            void save(split);
          }}
        >
          {saving ? 'Saving…' : 'Save'}
        </button>
      </SheetFooter>
    </>
  );
}

export function BucketForm({
  label,
  bucket,
  editable,
  onSave,
  onCancel,
}: {
  label: string;
  bucket: AccountBucket;
  editable: boolean;
  /** Saves the bucket, or goes back to the type's with null. */
  onSave: (b: TaxBucket | null) => Promise<boolean>;
  onCancel: () => void;
}) {
  const [choice, setChoice] = useState<TaxBucket | 'type'>(bucket.from === 'you' ? (bucket.bucket as TaxBucket) : 'type');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const failedId = useId();
  const fromType = bucket.subtype === 'unclassified' ? `unclassified, since ${bucket.why ?? "Nya doesn't know this kind of account"}` : BUCKET_NAMES[bucket.subtype].toLowerCase();
  return (
    <>
      <p className="panel-note" style={{ marginTop: 0 }}>
        How the money in {label} is taxed. Its type says {fromType}.
      </p>
      <div className="alloc-choices" role="radiogroup" aria-label={`The tax bucket of ${label}`}>
        <label className="plan-check">
          <input type="radio" name="bucket" checked={choice === 'type'} onChange={() => setChoice('type')} disabled={saving} />
          As its type says
        </label>
        {TAX_BUCKETS.map((b) => (
          <label key={b} className="plan-check">
            <input type="radio" name="bucket" checked={choice === b} onChange={() => setChoice(b)} disabled={saving} />
            <span>
              <strong>{BUCKET_NAMES[b]}</strong>: {BUCKET_TEXT[b]}
            </span>
          </label>
        ))}
      </div>
      <SheetFooter>
        {error && (
          <div className="sheet-footer-note" id={failedId}>
            <Notice level="critical" role="alert">
              {error}
            </Notice>
          </div>
        )}
        <button type="button" className="btn secondary" onClick={onCancel} disabled={saving}>
          Cancel
        </button>
        <button
          type="button"
          className="btn"
          disabled={!editable || saving}
          aria-describedby={error ? failedId : undefined}
          onClick={async () => {
            setSaving(true);
            setError('');
            const ok = await onSave(choice === 'type' ? null : choice);
            setSaving(false);
            if (!ok) setError('It was not saved. Try again in a moment.');
          }}
        >
          {saving ? 'Saving…' : 'Save'}
        </button>
      </SheetFooter>
    </>
  );
}

// Allocation over time

/** An account the answer says was recorded, with the directory's name for
 *  one the dashboard no longer shows. */
export type HistoryAccount = SeriesAccountSpan & { label: string | null };

export type HistoryAnswer = {
  currency: string | null;
  first_recorded: string | null;
  first_recorded_at: string | null;
  last_recorded: string | null;
  days: SeriesDay[];
  accounts: HistoryAccount[];
  /** Recorded days whose balances couldn't be read: not drawn. */
  unreadable_days: string[];
};

export type HistoryState =
  | { kind: 'loading' }
  | { kind: 'ready'; answer: HistoryAnswer }
  /** What is stored can't be read: the server's words, which name it (the
   *  holdings records, or the settings that classify them). */
  | { kind: 'unreadable'; message: string | null }
  | { kind: 'failed' };

/** The accounts the mix over time is worked out for: those today's
 *  allocation shows (lib/allocation/allocation.ts shownAccounts), each with
 *  its currency and whether it is tracked by hand, as allocate reads them;
 *  and the investment accounts an institution is known to have but can't
 *  show (no balance recovered: an outage past the recovery limit, say),
 *  which are still the person's, so the days they are missing from are
 *  marked, never drawn whole. */
export function seriesAccountsOf(institutions: readonly AllocInstitution[]): SeriesAccount[] {
  const out: SeriesAccount[] = [];
  const seen = new Set<string>();
  for (const i of institutions) {
    for (const a of shownAccounts(i)) {
      if (seen.has(a.account_id)) continue;
      seen.add(a.account_id);
      out.push({ account_id: a.account_id, currency: a.currency ?? null, manual: i.item_id === null, shown: true });
    }
  }
  for (const i of institutions) {
    for (const a of i.unshown ?? []) {
      if (seen.has(a.account_id) || !a.type || !isInvestmentType(a.type)) continue;
      seen.add(a.account_id);
      out.push({ account_id: a.account_id, currency: a.currency ?? null, manual: false, shown: false });
    }
  }
  return out;
}

/** Whether an answer has the shape this reads. */
function isHistoryAnswer(v: unknown): v is HistoryAnswer {
  const a = v as HistoryAnswer | null;
  return !!a && Array.isArray(a.days) && Array.isArray(a.accounts) && Array.isArray(a.unreadable_days);
}

/** The over-time chart, from /api/allocation-history, for the accounts today's
 *  allocation shows (so both count the same accounts by the same rules), read
 *  again when the person saves a change to their settings (`version`): the
 *  server classifies recorded days with their splits, as they are saved. */
export function AllocationHistory({
  currency,
  version,
  accounts,
  accountNames,
  caveats = [],
}: {
  currency: string | null;
  version: number;
  accounts: SeriesAccount[];
  accountNames: Map<string, string>;
  /** Today's allocation's caveats: what the latest days may be short of. */
  caveats?: AllocCaveat[];
}) {
  const [state, setState] = useState<HistoryState>({ kind: 'loading' });
  const [attempt, setAttempt] = useState(0);
  // The question as text, so a new list of the same accounts asks nothing new.
  const question = JSON.stringify({ ...(currency ? { currency } : {}), accounts });
  useEffect(() => {
    let live = true;
    setState({ kind: 'loading' });
    fetch('/api/allocation-history', { method: 'POST', headers: { 'content-type': 'application/json' }, body: question })
      .then(async (res) => {
        const body = await res.json().catch(() => null);
        if (!live) return;
        if (res.status === 409) setState({ kind: 'unreadable', message: typeof body?.error === 'string' ? body.error : null });
        else if (!res.ok || !isHistoryAnswer(body)) setState({ kind: 'failed' });
        else setState({ kind: 'ready', answer: body });
      })
      .catch(() => {
        if (live) setState({ kind: 'failed' });
      });
    return () => {
      live = false;
    };
  }, [question, version, attempt]);
  return (
    <>
      <div className="plan-subhead">Over time</div>
      <HistoryBody state={state} accountNames={accountNames} caveats={caveats} onRetry={() => setAttempt((n) => n + 1)} />
    </>
  );
}

/** Each account's name, for the over-time section: the dashboard's for one it
 *  shows, the directory's for one it no longer does. */
function historyNames(answer: HistoryAnswer, accountNames: Map<string, string>): (id: string) => string {
  const labels = new Map(answer.accounts.map((a) => [a.account_id, a.label]));
  return (id) => accountNames.get(id) ?? labels.get(id) ?? 'an account no longer linked';
}

/** Why an account isn't in a day's mix: "not recorded since Oct 2, 2026",
 *  "first recorded on Oct 5, 2026", "not recorded that day". */
export function missingWhy(account: HistoryAccount | undefined, date: string): string {
  if (!account || account.first === null || account.last === null) return 'never recorded';
  if (date < account.first) return `first recorded ${onDay(dayName(account.first))}`;
  if (date > account.last) return `not recorded since ${dayName(account.last)}`;
  return 'not recorded that day';
}

/** The accounts a day's mix leaves out, each with why: for the readout and the
 *  table. */
export function missingOn(day: SeriesDay, answer: Pick<HistoryAnswer, 'accounts'>, nameOf: (id: string) => string): string {
  const spans = new Map(answer.accounts.map((a) => [a.account_id, a]));
  return names(day.missing.map((id) => `${nameOf(id)} (${missingWhy(spans.get(id), day.date)})`));
}

export function HistoryBody({
  state,
  accountNames,
  caveats = [],
  onRetry,
}: {
  state: HistoryState;
  accountNames: Map<string, string>;
  caveats?: AllocCaveat[];
  onRetry: () => void;
}) {
  if (state.kind === 'loading') return <p className="empty-note">Loading what has been recorded…</p>;
  if (state.kind === 'unreadable') {
    return (
      <p className="empty-note">
        {state.message ?? 'What Nya has stored for it could not be read, so they were left untouched.'} The mix over time can&apos;t be shown until it can be
        read.
      </p>
    );
  }
  if (state.kind === 'failed') {
    return (
      <>
        <p className="empty-note">The mix over time couldn&apos;t be loaded.</p>
        <button className="secondary" style={{ marginTop: 8 }} onClick={onRetry}>
          Try again
        </button>
      </>
    );
  }
  const { answer } = state;
  const unreadable = answer.unreadable_days.length;
  const unreadableNote =
    unreadable > 0 ? `${unreadable} recorded day${unreadable === 1 ? '' : 's'} couldn't be read, so ${unreadable === 1 ? "it isn't" : "they aren't"} drawn.` : null;
  if (!answer.first_recorded || answer.days.length === 0) {
    return (
      <>
        <p className="empty-note">
          {unreadable > 0
            ? 'Nothing recorded can be shown yet.'
            : 'Nothing recorded yet. Plaid keeps no past holdings, so Nya records them each day it can fetch them, and the mix over time starts on the first of those days.'}
        </p>
        {unreadableNote && <div className="as-of stale">{unreadableNote}</div>}
      </>
    );
  }
  const nameOf = historyNames(answer, accountNames);
  const days = answer.days;
  const last = days[days.length - 1];
  const spans = new Map(answer.accounts.map((a) => [a.account_id, a]));
  // Accounts the latest day leaves out, with when each was last recorded.
  const behind = last.missing.map((id) => ({ name: nameOf(id), last: spans.get(id)?.last ?? null }));
  const behindNote =
    behind.length === 0
      ? null
      : behind.length === 1
        ? behind[0].last
          ? `${behind[0].name} hasn't been recorded since ${dayName(behind[0].last)}, so the mix on the latest days leaves it out.`
          : `${behind[0].name} hasn't been recorded yet, so the mix leaves it out.`
        : `${names(behind.map((b) => `${b.name} (${b.last ? `since ${dayName(b.last)}` : 'never recorded'})`))} haven't been recorded lately, so the mix on the latest days leaves them out.`;
  const marked = days.filter((d) => d.missing.length > 0);
  const markedIds = [...new Set(marked.flatMap((d) => d.missing))];
  const markedNote =
    marked.length === 0
      ? null
      : `On ${marked.length} day${marked.length === 1 ? '' : 's'} (marked), the mix leaves out ${
          markedIds.length === 1 ? `${nameOf(markedIds[0])}, which wasn't recorded then` : `accounts that weren't recorded then: ${names(markedIds.map(nameOf))}`
        }.`;
  // Accounts whose connection is gone (removed, or the account closed),
  // counted from their positions on the days they were recorded: within their
  // span, and not missing.
  const recordedOn = (a: HistoryAccount, d: SeriesDay) => a.first !== null && a.last !== null && d.date >= a.first && d.date <= a.last && !d.missing.includes(a.account_id);
  const gone = answer.accounts.filter((a) => a.state === 'gone' && days.some((d) => recordedOn(a, d)));
  const goneNote =
    gone.length === 0
      ? null
      : `${names(gone.map((a) => nameOf(a.account_id)))} ${gone.length === 1 ? "isn't" : "aren't"} linked now, so on the days ${gone.length === 1 ? 'it was' : 'they were'} recorded ${
          gone.length === 1 ? 'it is' : 'they are'
        } counted from ${gone.length === 1 ? 'its' : 'their'} positions alone.`;
  const other = [...new Set(days.flatMap((d) => Object.keys(d.otherCurrencies)))].sort();
  const noCurrency = days.some((d) => isMoney(d.noCurrency));
  // The accounts whose money no position explained was counted as
  // unclassified, named as the allocation above names today's.
  const unlistedIn = answer.accounts.filter((a) => a.unlisted).map((a) => nameOf(a.account_id));
  const shownFrom = days[0].date > answer.first_recorded ? days[0].date : null;
  return (
    <>
      <p className="as-of">
        Recorded from {axisDay(answer.first_recorded)}
        {shownFrom ? `, shown from ${axisDay(shownFrom)}` : ''}, on {days.length} day{days.length === 1 ? '' : 's'}: nothing is drawn before the first, or on a day
        nothing was recorded. Each day is counted as the allocation above is, from the positions and balances recorded that day.
      </p>
      <AllocationHistoryChart days={days} currency={answer.currency} answer={answer} nameOf={nameOf} />
      {behindNote && <div className="as-of stale">{behindNote}</div>}
      {markedNote && <div className="as-of stale">{markedNote}</div>}
      {unlistedIn.length > 0 && (
        <p className="panel-note">
          Unclassified includes money no position explains, in {names(unlistedIn)}: an account kept by hand, a balance beyond its positions, or a day an
          account&apos;s positions didn&apos;t come.
        </p>
      )}
      {goneNote && <p className="panel-note">{goneNote}</p>}
      {noCurrency && (
        <div className="as-of stale">Positions with no currency in an account that isn&apos;t linked now are left out: its currency isn&apos;t known.</div>
      )}
      {other.length > 0 && <div className="as-of stale">Money in {names(other)} is left out: the allocation over time doesn&apos;t convert currencies.</div>}
      {unreadableNote && <div className="as-of stale">{unreadableNote}</div>}
      {/* What today's allocation may be short of, so are the latest days. */}
      {caveats.map((c, i) => (
        <div key={`${c.kind}:${i}`} className="as-of stale">
          {caveatText(c, 'the latest days')}
        </div>
      ))}
    </>
  );
}

// Drawn at its own width (components/drawn-width.ts), in the shape it had
// on its fixed 340 by 132 viewBox.
const ASPECT = 132 / FALLBACK_WIDTH;
const PAD_LEFT = 36;
const PAD_RIGHT = 8;
const PAD_TOP = 8;
const PAD_BOTTOM = 26;
const DAY_MS = 86_400_000;
const dayNum = (d: string) => Date.parse(`${d}T00:00:00Z`) / DAY_MS;

/** The share of each class held on a day, of the positive amounts, in the
 *  classes' order: what a column of the chart is drawn from. Rounding
 *  residue holds nothing. */
export function dayShares(day: SeriesDay): { slot: Slot; share: number }[] {
  const positive = SLOTS.map((slot) => ({ slot, amount: day.classes[slot] ?? 0 })).filter((x) => x.amount > 0 && isMoney(x.amount));
  const total = positive.reduce((s, x) => s + x.amount, 0);
  return total > 0 ? positive.map((x) => ({ slot: x.slot, share: x.amount / total })) : [];
}

/** "61% US stocks, 24% international stocks, 15% bonds": a day's mix, the
 *  largest first. */
export function dayMixText(day: SeriesDay): string {
  const totals = Object.fromEntries(SLOTS.map((s) => [s, day.classes[s] ?? 0])) as Record<Slot, number>;
  const rows = shares(totals, SLOTS);
  if (rows.length === 0 || rows.some((r) => r.pct === null)) return 'nothing held to show as shares';
  return [...rows]
    .sort((a, b) => b.amount - a.amount)
    .map((r) => `${r.label} ${CLASS_WORDS[r.slot]}`)
    .join(', ');
}

/**
 * The mix on each recorded day, as a column of the classes' shares, on a
 * calendar axis from the first recorded day to the last, so a day nothing
 * was recorded on is a gap and nothing is drawn before the first. A day
 * missing an account is drawn faint, with a mark under it. A readout above
 * the plot names the day being read (the last, until another is touched) and
 * what it leaves out, and a table of the same figures sits behind "Show as a
 * table". The keys move the readout a recorded day at a time
 * (components/chart-keys.ts).
 */
export function AllocationHistoryChart({
  days,
  currency,
  answer,
  nameOf,
}: {
  days: SeriesDay[];
  currency: string | null;
  answer: Pick<HistoryAnswer, 'accounts'>;
  nameOf: (id: string) => string;
}) {
  const [drawnRef, W] = useDrawnWidth<SVGSVGElement>();
  const H = Math.round(W * ASPECT);
  const [active, setActive] = useState<number | null>(null);
  const keys = useChartKeys({
    count: days.length,
    active,
    setActive,
    say: (k) =>
      `${dayLabel(days[k].date)}: ${dayMixText(days[k])}, ${wholeMoney(days[k].total, currency)} counted${days[k].missing.length ? `, leaving out ${missingOn(days[k], answer, nameOf)}` : ''}`,
  });
  if (days.length === 0) return null;
  const first = dayNum(days[0].date);
  const span = dayNum(days[days.length - 1].date) - first + 1;
  const plotW = W - PAD_LEFT - PAD_RIGHT;
  const plotH = H - PAD_TOP - PAD_BOTTOM;
  const slot = plotW / span;
  // Per-bar adaptive widths: sparse monthly snapshots stay readable (up to 20px,
  // sized to their local neighbor gap) even when dense trailing daily snapshots
  // exist, with post-clamp non-overlap enforcement across all bars.
  const cxs = days.map((d) => PAD_LEFT + (dayNum(d.date) - first) * slot + slot / 2);
  const ws = days.map((_, k) => {
    if (days.length === 1) return Math.min(20, Math.max(4, plotW));
    const leftGap = k > 0 ? cxs[k] - cxs[k - 1] : Infinity;
    const rightGap = k < days.length - 1 ? cxs[k + 1] - cxs[k] : Infinity;
    const localGap = Math.min(leftGap, rightGap);
    if (localGap >= 6) {
      return Math.min(20, Math.max(4, Math.min(Math.floor(localGap * 0.55), localGap - 2)));
    }
    return Math.max(slot, localGap);
  });
  const xs = days.map((_, k) => {
    const maxX = PAD_LEFT + Math.max(0, plotW - ws[k]);
    return Math.max(PAD_LEFT, Math.min(maxX, cxs[k] - ws[k] / 2));
  });
  // Enforce non-overlap after edge clamping bar 0 and bar n - 1.
  if (days.length > 1) {
    const firstPad = cxs[1] - cxs[0] >= 6 ? 2 : 0;
    if (xs[0] + ws[0] > xs[1] - firstPad) {
      ws[0] = Math.max(0.6, xs[1] - xs[0] - firstPad);
    }
    const last = days.length - 1;
    const lastPad = cxs[last] - cxs[last - 1] >= 6 ? 2 : 0;
    const minLastX = xs[last - 1] + ws[last - 1] + lastPad;
    if (xs[last] < minLastX) {
      const rightEdge = PAD_LEFT + plotW;
      ws[last] = Math.max(0.6, rightEdge - minLastX);
      xs[last] = rightEdge - ws[last];
    }
    for (let k = 0; k < last; k++) {
      if (xs[k] + ws[k] > xs[k + 1]) {
        ws[k] = Math.max(0.6, xs[k + 1] - xs[k]);
      }
    }
  }
  const i = active ?? days.length - 1;
  const day = days[i];
  const negative = days.some((d) => Object.values(d.classes).some((v) => (v ?? 0) < 0 && isMoney(v ?? 0)));
  const present = SLOTS.filter((s) => days.some((d) => (d.classes[s] ?? 0) > 0 && isMoney(d.classes[s] ?? 0)));
  const marked = days.some((d) => d.missing.length > 0);

  function scrub(e: React.PointerEvent<SVGSVGElement>) {
    const rect = e.currentTarget.getBoundingClientRect();
    const px = ((e.clientX - rect.left) / rect.width) * W;
    let best = 0;
    for (let k = 1; k < xs.length; k++) if (Math.abs(xs[k] + ws[k] / 2 - px) < Math.abs(xs[best] + ws[best] / 2 - px)) best = k;
    setActive(best);
  }

  return (
    <div>
      {/* With marked days, the date line keeps room for what a day leaves
          out, so scrubbing onto one doesn't push the chart down. */}
      <div className={`chart-readout chart-readout-stable alloc-readout${marked ? ' alloc-readout-marked' : ''}`}>
        <span className="chart-readout-value">{dayMixText(day)}</span>
        <span className="chart-readout-date">
          {dayLabel(day.date)} · <Masked>{wholeMoney(day.total, currency)}</Masked> counted
          <Masked>{isMoney(day.unlisted) ? `, ${wholeMoney(day.unlisted, currency)} of it in no position` : ''}</Masked>
          {day.missing.length ? ` · leaves out ${missingOn(day, answer, nameOf)}` : ''}
        </span>
      </div>
      <svg
        ref={drawnRef}
        className="chart-svg at-width"
        viewBox={`0 0 ${W} ${H}`}
        role="slider"
        {...keys.slider}
        aria-label={`Your mix on each of ${days.length} recorded days, from ${dayName(days[0].date)} to ${dayName(days[days.length - 1].date)}. On the last: ${dayMixText(days[days.length - 1])}${
          days[days.length - 1].missing.length ? `, leaving out ${missingOn(days[days.length - 1], answer, nameOf)}` : ''
        }.`}
        onPointerMove={scrub}
        onPointerDown={scrub}
        onPointerLeave={() => setActive(null)}
      >
        {[0, 0.5, 1].map((t) => (
          <g key={t}>
            <line x1={PAD_LEFT} x2={W - PAD_RIGHT} y1={PAD_TOP + (1 - t) * plotH} y2={PAD_TOP + (1 - t) * plotH} stroke="var(--border-subtle)" strokeWidth={1} />
            <text className="chart-tick" x={PAD_LEFT - 6} y={PAD_TOP + (1 - t) * plotH} textAnchor="end" dominantBaseline="middle">
              {t * 100}%
            </text>
          </g>
        ))}
        {days.map((d, k) => {
          let y = PAD_TOP + plotH;
          const faint = d.missing.length > 0;
          return (
            <g key={d.date} opacity={faint ? 0.45 : 1}>
              {dayShares(d).map(({ slot: s, share }) => {
                const h = share * plotH;
                y -= h;
                // A 2px surface gap between segments, where one is tall
                // enough to keep a mark after it.
                const gap = h > 4 ? 2 : 0;
                return <rect key={s} x={xs[k]} y={y + gap / 2} width={Math.max(ws[k], 0.6)} height={Math.max(h - gap, 0.5)} fill={CLASS_COLORS[s]} />;
              })}
              {faint && <circle cx={xs[k] + ws[k] / 2} cy={PAD_TOP + plotH + 6} r={2.5} fill="var(--warn)" />}
            </g>
          );
        })}
        {active !== null && <rect x={xs[i] - 1} y={PAD_TOP - 2} width={ws[i] + 2} height={plotH + 4} fill="none" stroke="var(--text-3)" strokeWidth={1} />}
        <text className="chart-xlabel" x={PAD_LEFT} y={H - 4} textAnchor="start">
          {axisDay(days[0].date)}
        </text>
        {days.length > 1 && (
          <text className="chart-xlabel" x={W - PAD_RIGHT} y={H - 4} textAnchor="end">
            {axisDay(days[days.length - 1].date)}
          </text>
        )}
      </svg>
      <p id={keys.helpId} className="visually-hidden">
        {keysHelp('recorded day', 'the latest', 'the first and last')}
      </p>
      <div className="chart-legend">
        {present.map((s) => (
          <span key={s} className="chart-legend-item">
            <span className="alloc-swatch" style={{ background: CLASS_COLORS[s] }} aria-hidden="true" />
            {CLASS_NAMES[s]}
          </span>
        ))}
        {marked && (
          <span className="chart-legend-item">
            <span className="alloc-missing-dot" aria-hidden="true" />
            Missing an account
          </span>
        )}
      </div>
      {negative && <p className="panel-note">Money owed on a day (cash borrowed on margin, say) isn&apos;t drawn: the columns are shares of what was held. The table has every figure.</p>}
      <details className="plan-table-view">
        <summary>Show as a table</summary>
        <table>
          <caption className="visually-hidden">The mix by day</caption>
          <thead>
            <tr>
              <th scope="col">Day</th>
              <th scope="col">Mix</th>
              <th scope="col" className="num">Counted</th>
            </tr>
          </thead>
          <tbody>
            {[...days].reverse().map((d) => (
              <tr key={d.date}>
                <td>{dayLabel(d.date)}</td>
                <td>
                  {dayMixText(d)}
                  {isMoney(d.unlisted) && <div className="alloc-sub"><Masked>{wholeMoney(d.unlisted, currency)}</Masked> of it in no position</div>}
                  {d.missing.length > 0 && <div className="alloc-sub">Leaves out {missingOn(d, answer, nameOf)}</div>}
                </td>
                <td className="num"><Masked>{wholeMoney(d.total, currency)}</Masked></td>
              </tr>
            ))}
          </tbody>
        </table>
      </details>
    </div>
  );
}

/** For the simulation's form: the mix it can fill in, when the allocation
 *  has one and the person's settings are in it. */
export function mixToOffer(a: AllocationState): (PlanMix & { ok: true }) | null {
  return a.withSettings && a.mix.ok ? a.mix : null;
}
