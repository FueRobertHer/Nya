'use client';

// The debt payoff planner (lib/payoff.ts), opened from "Payoff plan" on the
// Budgets tab's Goals. Lists each credit card and loan that isn't hidden with the terms
// Plaid supplies and where each came from, takes what is missing (or a
// correction) from the person, and shows when everything is paid off and the
// interest that costs: avalanche or snowball, beside paying only the minimums.
//
// Entered rates, monthly payments, extra amount, order and account choices
// persist to the encrypted debt-payoff value store (/api/debt-payoff) so they
// survive reloads and are included in Data Export and Your data.

import { useCallback, useEffect, useId, useMemo, useRef, useState, type PointerEvent, type ReactNode } from 'react';
import FieldError from './FieldError';
import { Sheet } from './Sheet';
import { Masked } from './HideAmounts';
import { Notice } from './TotalCaveats';
import { FALLBACK_WIDTH, useDrawnWidth } from './drawn-width';
import { keysHelp, useChartKeys } from './chart-keys';
import { compactMoney, fieldAmount, formatDay, formatInstantDay, formatMoney, hiddenFigure } from '@/lib/format';
import { localMonth } from '@/lib/local-date';
import { distinctAccountNames } from '@/lib/account-names';
import { onBankCash } from '@/lib/balance';
import { shownName } from '@/lib/merchant-name';
import type { RecurringSeries } from '@/lib/recurring';
import { kindWords } from './accounts-format';
import {
  HORIZON_MONTHS,
  MAX_APR,
  MAX_CENTS,
  addMonths,
  blindSpots,
  byCurrency,
  comparePlans,
  debtAccounts,
  durationLabel,
  firstInterestCents,
  parseCents,
  planRows,
  type BlindSpot,
  type Comparison,
  type Debt,
  type DebtAccount,
  type DebtInstitutionInput,
  type Plan,
  type PlanRow,
  type Strategy,
  type Term,
  type TypedTerms,
} from '@/lib/payoff';

export type PayoffInputs = {
  /** What was typed for each account's terms, by account id. */
  typed: Record<string, TypedTerms>;
  /** true leaves a debt out; false puts in one that starts out (a card paid in
   *  full). Absent is the default. */
  leftOut: Record<string, boolean>;
  /** Student loans planned without their accrued interest. */
  withoutAccrued: Record<string, boolean>;
  /** Whether a minimum shown on several loans is one payment (true) or one
   *  each (false), by group (lib/payoff.ts PlanChoices). */
  sharedSplit: Record<string, boolean>;
  /** The extra each month as typed, per currency: an amount means nothing in
   *  another currency, so switching currency doesn't carry it over. */
  extra: Record<string, string>;
  strategy: Strategy;
  /** The currency being planned when the debts are in several; null is the first. */
  currency: string | null;
};

export const NO_INPUTS: PayoffInputs = {
  typed: {},
  leftOut: {},
  withoutAccrued: {},
  sharedSplit: {},
  extra: {},
  strategy: 'avalanche',
  currency: null,
};

const STRATEGY_LABEL: Record<Strategy, string> = { avalanche: 'Avalanche', snowball: 'Snowball' };

const HORIZON_YEARS = HORIZON_MONTHS / 12;

/** The key a currency is kept under in PayoffInputs (a null currency is ''). */
const currencyKey = (c: string | null) => c ?? '';

/** "Mar 2029" from a YYYY-MM, on the local calendar. */
export function monthLabel(month: string): string {
  const [y, m] = month.split('-').map(Number);
  return new Date(y, m - 1, 1).toLocaleDateString(undefined, { month: 'short', year: 'numeric' });
}

/**
 * Cents as money in the plan's currency. With no currency code (Plaid reports
 * an unofficial currency without one) there is no symbol: formatMoney's
 * fallback would print "$" for what may not be dollars.
 */
function moneyIn(currency: string | null): (cents: number) => string {
  return (cents) =>
    currency
      ? formatMoney(cents / 100, currency)
      : hiddenFigure((cents / 100).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 }));
}

function compactIn(currency: string | null, amount: number): string {
  return currency
    ? compactMoney(amount, currency)
    : hiddenFigure(new Intl.NumberFormat(undefined, { notation: 'compact', maximumFractionDigits: 1 }).format(amount));
}

// "Aug 7" from a YYYY-MM-DD, parsed at local midnight so it never shows the day
// before, mid sentence: "today", "Aug 7, 2025" (lib/format.ts formatDay).
function fmtDay(iso: string): string {
  return formatDay(iso, { sentence: true });
}

// The day a recovered balance is from, as the Accounts tab shows it
// (fmtStaleDay in Dashboard.tsx): the instant's local day when it belongs to
// that date, else the date.
function staleDay(date: string, at: string | null): string {
  return (at && at.slice(0, 10) === date ? formatInstantDay(at, { sentence: true }) : null) ?? fmtDay(date);
}

/** "A", "A and B", "A, B and C". */
function listNames(list: string[]): string {
  return list.length <= 2 ? list.join(' and ') : `${list.slice(0, -1).join(', ')} and ${list.at(-1)}`;
}

const plural = (n: number, one: string, many: string) => (n === 1 ? one : many);

/** Each debt's name in the plan's sentences, by id: its name and mask
 *  ("Sapphire ••1234"), with its institution in front where another debt
 *  has the same name (lib/account-names.ts), so two sandbox mortgages at two
 *  banks don't read the same. The helper is told not to add the mask, which
 *  is written here after every name. */
function accountNames(accounts: readonly DebtAccount[]): (a: DebtAccount) => string {
  const named = distinctAccountNames(
    accounts.map((a) => ({ id: a.id, name: a.name, institution: a.institution })),
    { mask: false }
  );
  return (a) => {
    const name = named.get(a.id) ?? a.name;
    return a.mask ? `${name} ••${a.mask}` : name;
  };
}

/** What the plan can't see, as one sentence each (lib/payoff.ts blindSpots). */
function spotText(s: BlindSpot): string {
  switch (s.kind) {
    case 'unloaded':
      return `${s.institution} couldn't be loaded, so any cards or loans there aren't in this plan.`;
    case 'too-old':
      return `${s.institution} couldn't be loaded and its last balances, from ${staleDay(s.date, s.at)}, are too old to use, so any cards or loans there aren't in this plan.`;
    case 'missing':
      return `${s.count} ${plural(s.count, 'account', 'accounts')} at ${s.institution} couldn't be recovered, so ${plural(s.count, "it isn't", "they aren't")} in this plan.`;
    case 'vanished':
      return `${s.count} ${plural(s.count, 'account', 'accounts')} ${s.institution} used to report ${plural(s.count, "isn't", "aren't")} in its latest answer, so ${plural(s.count, "it isn't", "they aren't")} in this plan.`;
    case 'held': {
      const one = s.accounts.length === 1;
      const names = one ? s.accounts[0] : `${s.accounts.slice(0, -1).join(', ')} and ${s.accounts[s.accounts.length - 1]}`;
      return `${names} at ${s.institution} ${one ? "isn't" : "aren't"} in its latest answer, so ${one ? 'it starts' : 'they start'} from ${one ? 'its' : 'their'} last known balance${one ? '' : 's'}${s.date ? `, from ${staleDay(s.date, null)}` : ''}.`;
    }
    case 'dated':
      return `${s.institution} couldn't be reached: its balances here are from ${staleDay(s.date, s.at)}.`;
  }
}

export type SuggestedPayment = { cents: number; from: string; name: string };

const SUBTYPE_HINTS: Record<string, string[]> = {
  auto: ['auto', 'car', 'vehicle', 'motor', 'toyota', 'honda', 'ford', 'subaru', 'mazda', 'bmw', 'nissan', 'chevy'],
  mortgage: ['mortgage', 'home loan', 'escrow', 'quicken', 'rocket', 'pennymac', 'mr cooper', 'freedom mortgage'],
  student: ['student', 'nelnet', 'navient', 'mohela', 'aidvantage', 'sallie', 'edfinancial', 'great lakes'],
  personal: ['personal', 'sofi', 'lightstream', 'marcus', 'upstart', 'lendingclub'],
};

const STOP_TOKENS = new Set(['loan', 'bank', 'inc', 'llc', 'the', 'and', 'payment', 'pay', 'from', 'account']);

/** Suggests a detected monthly loan payment from recurring bank-cash bills when
 *  a non-card loan is missing its monthly payment term. */
export function suggestedLoanPayment(
  account: Pick<DebtAccount, 'type' | 'subtype' | 'name' | 'institution' | 'currency'>,
  series: readonly RecurringSeries[],
  needingLoans = 1
): SuggestedPayment | null {
  if (account.type === 'credit' || series.length === 0) return null;
  const candidates = series.filter(
    (s) =>
      s.kind === 'bill' &&
      !s.paysCard &&
      s.cadence === 'monthly' &&
      s.amount > 0 &&
      onBankCash(s) &&
      (!s.currency || !account.currency || s.currency === account.currency)
  );
  if (candidates.length === 0) return null;
  const tokens = (s: string) =>
    s
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, ' ')
      .split(' ')
      .filter((t) => t.length >= 3 && !STOP_TOKENS.has(t));
  const instTokens = tokens(account.institution);
  const nameTokens = tokens(account.name);
  const subHints = account.subtype ? (SUBTYPE_HINTS[account.subtype.toLowerCase()] ?? []) : [];
  const score = (s: RecurringSeries) => {
    const hay = `${shownName(s)} ${s.name}`.toLowerCase();
    let pts = 0;
    for (const t of instTokens) if (hay.includes(t)) pts += 3;
    for (const t of nameTokens) if (hay.includes(t)) pts += 2;
    for (const h of subHints) if (hay.includes(h)) pts += 2;
    if (/\bloan\b|\bmortgage\b|\bauto\b|\bfinance\b/.test(hay)) pts += 1;
    return pts;
  };
  let best: { s: RecurringSeries; pts: number } | null = null;
  for (const s of candidates) {
    const pts = score(s);
    if (pts >= 2 && (!best || pts > best.pts)) best = { s, pts };
  }
  if (!best && needingLoans === 1) {
    const loanLike = candidates.filter((s) => /\bloan\b|\bmortgage\b|\bauto\b|\bstudent\b/.test(`${shownName(s)} ${s.name}`.toLowerCase()));
    if (loanLike.length === 1) best = { s: loanLike[0], pts: 1 };
  }
  if (!best) return null;
  return {
    cents: Math.round(best.s.amount * 100),
    from: best.s.account || best.s.institution,
    name: shownName(best.s),
  };
}

type PersistStatus = 'idle' | 'loading' | 'ready' | 'saving' | 'saved' | 'error' | 'unreadable';

type SaveControls = {
  status: PersistStatus;
  error: string | null;
  dirty: boolean;
  onSaveNow: () => void;
};

/** The drawer, persisting inputs to /api/debt-payoff so typed terms survive reloads. */
export default function DebtPayoff({
  open,
  onClose,
  institutions,
  series,
  onPlanChange,
}: {
  open: boolean;
  onClose: () => void;
  institutions: DebtInstitutionInput[];
  /** Detected recurring bills, used to suggest missing loan payments. */
  series?: readonly RecurringSeries[];
  /** Called once loaded or saved so Budgets > Goals can reflect the summary. */
  onPlanChange?: (inputs: PayoffInputs) => void;
}) {
  const [inputs, setInputs] = useState<PayoffInputs>(NO_INPUTS);
  const [persist, setPersist] = useState<{ status: PersistStatus; error: string | null }>({ status: 'idle', error: null });
  const [dirty, setDirty] = useState(false);
  const loadedRef = useRef(false);
  const inputsRef = useRef(inputs);
  inputsRef.current = inputs;
  const dirtyRef = useRef(dirty);
  dirtyRef.current = dirty;
  const persistRef = useRef(persist.status);
  persistRef.current = persist.status;
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const onPlanChangeRef = useRef(onPlanChange);
  onPlanChangeRef.current = onPlanChange;

  useEffect(() => {
    if (!open || loadedRef.current) return;
    loadedRef.current = true;
    let active = true;
    setPersist({ status: 'loading', error: null });
    fetch('/api/debt-payoff')
      .then(async (res) => {
        const data = (await res.json().catch(() => null)) as { plan?: Partial<PayoffInputs> | null; error?: string; unreadable?: boolean } | null;
        if (!active) return;
        if (res.status === 409 && data?.unreadable) {
          setPersist({ status: 'unreadable', error: data.error ?? "Your saved debt payoff plan couldn't be read, so changes won't overwrite it." });
          return;
        }
        if (!res.ok) {
          setPersist({ status: 'error', error: data?.error ?? "Couldn't load your saved debt payoff plan." });
          return;
        }
        if (data?.plan) {
          const next: PayoffInputs = {
            typed: data.plan.typed ?? {},
            leftOut: data.plan.leftOut ?? {},
            withoutAccrued: data.plan.withoutAccrued ?? {},
            sharedSplit: data.plan.sharedSplit ?? {},
            extra: data.plan.extra ?? {},
            strategy: data.plan.strategy === 'snowball' ? 'snowball' : 'avalanche',
            currency: data.plan.currency ?? null,
          };
          setInputs(next);
          onPlanChangeRef.current?.(next);
        }
        setPersist({ status: 'ready', error: null });
      })
      .catch(() => {
        if (active) setPersist({ status: 'error', error: "Couldn't load your saved debt payoff plan." });
      });
    return () => {
      active = false;
    };
  }, [open]);

  const flushSave = useCallback(async (snapshot: PayoffInputs) => {
    if (persistRef.current === 'unreadable') return;
    if (timerRef.current) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    setPersist({ status: 'saving', error: null });
    try {
      const res = await fetch('/api/debt-payoff', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ plan: snapshot }),
      });
      const data = (await res.json().catch(() => null)) as { error?: string; unreadable?: boolean } | null;
      if (res.status === 409 && data?.unreadable) {
        setPersist({ status: 'unreadable', error: data.error ?? "Your saved debt payoff plan couldn't be read." });
        return;
      }
      if (!res.ok) {
        setPersist({ status: 'error', error: data?.error ?? "Couldn't save your debt payoff plan." });
        return;
      }
      setDirty(false);
      setPersist({ status: 'saved', error: null });
      onPlanChangeRef.current?.(snapshot);
    } catch {
      setPersist({ status: 'error', error: "Couldn't save your debt payoff plan." });
    }
  }, []);

  const handleChange = useCallback(
    (update: (prev: PayoffInputs) => PayoffInputs) => {
      setInputs((prev) => {
        const next = update(prev);
        inputsRef.current = next;
        onPlanChangeRef.current?.(next);
        if (persistRef.current !== 'unreadable') {
          setDirty(true);
          if (timerRef.current) clearTimeout(timerRef.current);
          timerRef.current = setTimeout(() => {
            void flushSave(inputsRef.current);
          }, 700);
        }
        return next;
      });
    },
    [flushSave]
  );

  useEffect(
    () => () => {
      if (timerRef.current) clearTimeout(timerRef.current);
    },
    []
  );

  const handleClose = () => {
    if (dirtyRef.current && persistRef.current !== 'unreadable') void flushSave(inputsRef.current);
    onClose();
  };

  return (
    <Sheet open={open} title="Payoff plan" onClose={handleClose}>
      <PayoffPanel
        institutions={institutions}
        inputs={inputs}
        onChange={handleChange}
        series={series}
        saveControls={{
          status: persist.status,
          error: persist.error,
          dirty,
          onSaveNow: () => void flushSave(inputsRef.current),
        }}
      />
    </Sheet>
  );
}

export function PayoffPanel({
  institutions,
  inputs,
  onChange,
  startMonth,
  series,
  saveControls,
}: {
  institutions: DebtInstitutionInput[];
  inputs: PayoffInputs;
  onChange: (update: (prev: PayoffInputs) => PayoffInputs) => void;
  /** This month (YYYY-MM): the plan's first payment is a month on. Tests pin it. */
  startMonth?: string;
  /** Detected recurring bills, used to suggest missing loan payments. */
  series?: readonly RecurringSeries[];
  /** Persistence status and manual Save trigger when hosted inside DebtPayoff. */
  saveControls?: SaveControls;
}) {
  const start = startMonth ?? localMonth();
  const extraError = useId();
  const groups = useMemo(() => byCurrency(debtAccounts(institutions)), [institutions]);
  const spots = useMemo(() => blindSpots(institutions), [institutions]);
  const group = groups.find((g) => currencyKey(g.currency) === inputs.currency) ?? groups[0];
  const currency = group?.currency ?? null;
  const key = currencyKey(currency);

  const { rows, debts, waiting } = useMemo(
    () =>
      planRows(group?.accounts ?? [], {
        typed: inputs.typed,
        leftOut: inputs.leftOut,
        withoutAccrued: inputs.withoutAccrued,
        sharedSplit: inputs.sharedSplit,
      }),
    [group, inputs.typed, inputs.leftOut, inputs.withoutAccrued, inputs.sharedSplit]
  );
  const extraText = inputs.extra[key] ?? '';
  const extra = parseCents(extraText);
  // Compute a plan whenever at least one debt has complete terms, even if
  // other debts are still waiting on terms (listed clearly as not included).
  const comparison = useMemo(
    () =>
      debts.length > 0 && extra !== 'invalid'
        ? comparePlans(debts, { startMonth: start, extraCents: extra ?? 0 })
        : null,
    [debts, extra, start]
  );

  const spotNote = spots.length > 0 && (
    <div className="stale-note payoff-notes">
      {spots.map((s, i) => (
        <p key={i}>{spotText(s)}</p>
      ))}
    </div>
  );
  if (!group) {
    return (
      <>
        {spotNote}
        <p className="empty-note">No cards or loans to plan.</p>
      </>
    );
  }

  const money = moneyIn(currency);
  const accountName = accountNames(rows.map((r) => r.account));
  const nameOf = (id: string) => accountName(rows.find((r) => r.account.id === id)!.account);
  const setTerm = (id: string, field: keyof TypedTerms, value: string | undefined) =>
    onChange((prev) => ({ ...prev, typed: { ...prev.typed, [id]: { ...prev.typed[id], [field]: value } } }));
  // Undefined goes back to the default (a card paid in full starts out).
  const setLeftOut = (id: string, out: boolean | undefined) =>
    onChange((prev) => {
      const leftOut = { ...prev.leftOut };
      if (out === undefined) delete leftOut[id];
      else leftOut[id] = out;
      return { ...prev, leftOut };
    });
  const setWithoutAccrued = (id: string, without: boolean) =>
    onChange((prev) => ({ ...prev, withoutAccrued: { ...prev.withoutAccrued, [id]: without } }));
  // For every loan in the group at once: one payment, or the figure on each.
  const setSharedSplit = (group: string, split: boolean) =>
    onChange((prev) => ({ ...prev, sharedSplit: { ...prev.sharedSplit, [group]: split } }));

  const owing = rows.filter((r) => r.status !== 'nothing-owed' && r.status !== 'no-balance');
  const noBalance = rows.filter((r) => r.status === 'no-balance').length;
  const paidInFull = rows.filter((r) => r.status === 'paid-in-full').length;
  const outside = rows.filter((r) => r.status === 'left-out' || r.status === 'paid-in-full').length;
  const needingLoans = rows.filter((r) => r.status === 'needs-terms' && r.account.type !== 'credit' && r.minimum.value === null).length;

  let summary: ReactNode;
  if (owing.length === 0) {
    summary = (
      <p className="empty-note">
        {noBalance === 0
          ? 'Nothing is owed on these cards and loans.'
          : noBalance === rows.length
            ? "No balance was reported for these cards and loans, so there's nothing to plan."
            : `${noBalance} of these reported no balance and the rest owe nothing, so there's nothing to plan.`}
      </p>
    );
  } else if (debts.length === 0 && waiting > 0) {
    summary = <Waiting rows={rows} waiting={waiting} money={money} accountName={accountName} />;
  } else if (debts.length === 0) {
    summary = (
      <p className="empty-note">
        {paidInFull === owing.length
          ? `${plural(paidInFull, 'This card was', 'These cards were')} paid in full at ${plural(paidInFull, 'its', 'their')} last statement, so no balance is being carried to pay off. Include one below to plan it as a balance you carry.`
          : 'Every debt is left out of the plan. Include one below to plan it.'}
      </p>
    );
  } else if (!comparison) {
    summary = <div className="stale-note">Enter an extra amount of 0 or more to see the plan.</div>;
  } else {
    // "Debt-free" only when nothing owed may be outside this plan: waiting on
    // terms, left out, with no balance reported, in another currency, or at an
    // institution the plan can't see.
    const complete =
      waiting === 0 && outside === 0 && noBalance === 0 && groups.length === 1 && !spots.some((s) => s.kind !== 'dated');
    summary = (
      <>
        <PlanSummary
          comparison={comparison}
          strategy={inputs.strategy}
          money={money}
          nameOf={nameOf}
          complete={complete}
          waiting={waiting}
          outside={outside}
          noBalance={noBalance}
          only={groups.length > 1 ? currency ?? 'Other' : null}
          extraCents={typeof extra === 'number' ? extra : 0}
          interestNowCents={debts.reduce((sum, d) => sum + firstInterestCents(d), 0)}
        />
        {waiting > 0 && <Waiting rows={rows} waiting={waiting} partial money={money} accountName={accountName} />}
      </>
    );
  }

  // A minimum shown on several loans and split across them: said near the
  // headline too, since it changes the plan's monthly total, and with why.
  const shared = new Map<string, { institution: string; totalCents: number; loans: number; named: boolean }>();
  for (const r of rows) {
    const s = r.account.sharedMinimum;
    if (!s || r.shared !== 'split' || r.minimum.source !== 'plaid') continue;
    if (r.status !== 'ready' && r.status !== 'needs-terms') continue;
    shared.set(s.group, { institution: r.account.institution, totalCents: s.totalCents, loans: s.loans, named: s.named });
  }

  return (
    <>
      <p className="panel-note" style={{ marginTop: 0 }}>
        Pay a steady amount each month: every debt&apos;s own payment plus any extra, which goes to one debt
        at a time. When a debt is paid off, its payment moves on to the next.
      </p>

      {groups.length > 1 && (
        <section className="panel-section">
          <p className="section-label">Currency</p>
          <div className="button-pair payoff-choice">
            {groups.map((g) => (
              <button
                key={currencyKey(g.currency)}
                className="secondary"
                aria-pressed={g === group}
                onClick={() => onChange((prev) => ({ ...prev, currency: currencyKey(g.currency) }))}
              >
                {g.currency ?? 'Other'}
              </button>
            ))}
          </div>
          <p className="panel-note">
            Your cards and loans are in {groups.length} currencies. Each debt is planned in its own currency,
            the one it is paid in.
          </p>
        </section>
      )}

      <section className="panel-section">
        {spotNote}
        {currency === null && (
          <p className="panel-note">
            These report no standard currency code, so amounts are shown without a symbol, and they may not
            all be in the same currency.
          </p>
        )}
        {summary}
        {[...shared.entries()].map(([group, s]) => (
          <p className="panel-note" key={group}>
            <Masked>
              {s.named
                ? `${s.institution} is one of the servicers Plaid says bill one payment across an account's loans and show it on each, so the ${money(s.totalCents)} shown on ${s.loans} student loans there is split across them by balance.`
                : `As you said, the ${money(s.totalCents)} shown on ${s.loans} student loans at ${s.institution} is one payment, so it's split across them by balance.`}
            </Masked>
          </p>
        ))}
      </section>

      <section className="panel-section">
        <label className="field">
          Extra each month{groups.length > 1 ? ` (${currency ?? 'Other'})` : ''}
          <input
            type="number"
            inputMode="decimal"
            min={0}
            step="0.01"
            placeholder="0.00"
            value={extraText}
            aria-invalid={extra === 'invalid'}
            aria-describedby={extra === 'invalid' ? extraError : undefined}
            onChange={(e) => {
              const value = e.target.value;
              onChange((prev) => ({ ...prev, extra: { ...prev.extra, [key]: value } }));
            }}
          />
        </label>
        {extra === 'invalid' ? (
          <FieldError id={extraError}>Enter an amount of 0 or more.</FieldError>
        ) : (
          comparison && (
            <p className="panel-note payoff-field-note">
              On top of the payments below: <Masked>{money(comparison[inputs.strategy].monthlyCents)}</Masked> a month in all.
            </p>
          )
        )}
      </section>

      <section className="panel-section">
        <p className="section-label">Order</p>
        <div className="button-pair payoff-choice">
          {(['avalanche', 'snowball'] as const).map((s) => (
            <button
              key={s}
              className="secondary"
              aria-pressed={inputs.strategy === s}
              onClick={() => onChange((prev) => ({ ...prev, strategy: s }))}
            >
              {STRATEGY_LABEL[s]}
            </button>
          ))}
        </div>
        <p className="panel-note">
          {inputs.strategy === 'avalanche'
            ? 'Highest rate first. It costs the least interest.'
            : 'Smallest balance first. Debts are gone sooner, which some find easier to keep going with, and it can cost more interest.'}
        </p>
      </section>

      {comparison && (
        <PlanDetail
          comparison={comparison}
          strategy={inputs.strategy}
          money={money}
          nameOf={nameOf}
          currency={currency}
          start={start}
        />
      )}

      <section className="panel-section">
        <p className="section-label">Your cards and loans</p>
        {rows.map((row) => (
          <DebtRow
            key={row.account.id}
            row={row}
            typed={inputs.typed[row.account.id] ?? {}}
            money={money}
            suggested={series ? suggestedLoanPayment(row.account, series, needingLoans) : null}
            onTerm={(field, value) => setTerm(row.account.id, field, value)}
            onLeftOut={(out) => setLeftOut(row.account.id, out)}
            onAccrued={(without) => setWithoutAccrued(row.account.id, without)}
            onShared={(split) => row.account.sharedMinimum && setSharedSplit(row.account.sharedMinimum.group, split)}
          />
        ))}
      </section>

      {saveControls && (
        <section className="panel-section">
          {saveControls.error && <Notice level="caution">{saveControls.error}</Notice>}
          {saveControls.status === 'saved' && !saveControls.dirty && <Notice level="done">Saved to your account.</Notice>}
          {saveControls.status !== 'unreadable' && (saveControls.dirty || saveControls.status === 'saving' || saveControls.status === 'error') && (
            <div className="btn-row">
              <button
                type="button"
                className="btn secondary"
                onClick={saveControls.onSaveNow}
                disabled={saveControls.status === 'saving'}
              >
                {saveControls.status === 'saving' ? 'Saving…' : 'Save plan'}
              </button>
            </div>
          )}
        </section>
      )}

      <p className="panel-note">
        Interest is worked out monthly, at the APR / 12, rounded to the cent. Card issuers charge it daily, so
        real interest on a card runs a little higher. Payments stay at today&apos;s amounts, nothing new is
        charged, fees aren&apos;t included, and a promotional rate is taken as lasting, since when it ends
        isn&apos;t known.{' '}
        {saveControls
          ? 'Rates, payments and choices you enter here are saved to your account.'
          : 'Nothing typed here is saved: it lasts until the app is reloaded.'}
      </p>
    </>
  );
}

/** Why a debt's payment is held, said near the headline as on its row. */
function holdReason(a: DebtAccount, money: (cents: number) => string): string | null {
  const plaid = a.plaidMinimumCents;
  if (plaid === null) return null;
  switch (a.minimumHold) {
    case 'escrow':
      return `Plaid's ${money(plaid)} payment includes escrow, which doesn't pay down the loan, so its principal and interest are needed.`;
    case 'escrow-unknown':
      return `Plaid's ${money(plaid)} is the whole monthly payment and may include escrow, so its principal and interest are needed.`;
    case 'zero':
      return `Plaid shows a ${money(0)} minimum, which usually isn't a real payment.`;
    case 'shared':
      return a.sharedMinimum
        ? `Plaid shows the same ${money(a.sharedMinimum.totalCents)} minimum on ${a.sharedMinimum.loans} loans at ${a.institution}. Is it one payment for all of them, or one each?`
        : null;
    default:
      return null;
  }
}

/** The plan is waiting on terms: how many, and the debts held for a reason. */
function Waiting({
  rows,
  waiting,
  partial = false,
  money,
  accountName,
}: {
  rows: PlanRow[];
  waiting: number;
  /** True when other debts already have complete terms and are planned above. */
  partial?: boolean;
  money: (cents: number) => string;
  accountName: (a: DebtAccount) => string;
}) {
  const missing = rows.filter((r) => r.status === 'needs-terms');
  const held = missing.filter((r) => r.minimum.value === null && !r.minimum.error && r.account.minimumHold);
  // One line per debt, but one per group for a shared minimum: the question
  // is the group's, and asking it once per loan would only repeat it.
  const lines = new Map<string, string>();
  for (const r of held) {
    const s = r.account.minimumHold === 'shared' ? r.account.sharedMinimum : null;
    const names = s
      ? listNames(held.filter((h) => h.account.sharedMinimum?.group === s.group).map((h) => accountName(h.account)))
      : accountName(r.account);
    lines.set(s ? s.group : r.account.id, `${names}: ${holdReason(r.account, money)}`);
  }
  const missingNames = listNames(missing.map((r) => accountName(r.account)));
  return (
    <div className="stale-note payoff-notes">
      <p>
        {partial
          ? `Not included until rate and payment are added: ${missingNames}. Add the missing terms below, or leave ${plural(waiting, 'it', 'them')} out.`
          : `Add the missing rate or payment for ${waiting === 1 ? '1 debt' : `${waiting} debts`} below, or leave ${plural(waiting, 'it', 'them')} out, to see the plan.`}
      </p>
      {[...lines].map(([key, line]) => (
        <p key={key}>
          <Masked>{line}</Masked>
        </p>
      ))}
    </div>
  );
}

/** "$1,234.56 in interest and 1 year 2 months", leaving out whichever is zero. */
function savingText(interestCents: number, months: number, money: (cents: number) => string): string {
  return [interestCents > 0 ? `${money(interestCents)} in interest` : null, months > 0 ? durationLabel(months) : null]
    .filter(Boolean)
    .join(' and ');
}

/** The headline: when the chosen order clears everything, what it costs, and what it saves. */
function PlanSummary({
  comparison,
  strategy,
  money,
  nameOf,
  complete,
  waiting = 0,
  outside,
  noBalance,
  only,
  extraCents,
  interestNowCents,
}: {
  comparison: Comparison;
  strategy: Strategy;
  money: (cents: number) => string;
  nameOf: (id: string) => string;
  /** Nothing owed is outside this plan, so it can say "Debt-free". */
  complete: boolean;
  /** Debts still needing a rate or payment, excluded from the partial plan. */
  waiting?: number;
  /** Debts left out of the plan (by the person, or paid in full). */
  outside: number;
  /** Cards and loans with no balance reported, which may owe something. */
  noBalance: number;
  /** The currency planned, when the debts are in several. */
  only: string | null;
  extraCents: number;
  /** The first month's interest across the plan, to tell "too slow" from "never". */
  interestNowCents: number;
}) {
  const plan = comparison[strategy];
  if (plan.months === null) {
    // Past 50 years is not the same as never: a payment a little over the
    // interest pays off eventually, just not within the horizon.
    return (
      <div className="stale-note">
        At <Masked>{money(plan.monthlyCents)}</Masked> a month these debts aren&apos;t paid off within {HORIZON_YEARS} years
        {plan.monthlyCents <= interestNowCents ? ": the payments don't cover the interest" : ''}. Add more each
        month.
      </div>
    );
  }

  // Keyed by which sentence each is, never by its words. A line that saves
  // something is green, the color of a gain; one that saves nothing is plain
  // helper text, since nothing is gained (docs/design/guidelines.md, Color).
  const lines: { key: string; text: string; saves: boolean }[] = [];
  if (extraCents > 0 && plan.extraSaved) {
    const { interestCents, months } = plan.extraSaved;
    const saving = interestCents === null || months === null ? null : savingText(interestCents, months, money);
    lines.push({
      key: 'extra',
      text:
        saving === null
          ? `Without the extra ${money(extraCents)} a month, these debts aren't paid off within ${HORIZON_YEARS} years.`
          : `The extra ${money(extraCents)} a month saves ${saving || 'nothing here'}.`,
      saves: saving !== '',
    });
  }
  const neverOnMinimums = comparison.minimums.debts.filter((d) => d.months === null).map((d) => nameOf(d.id));
  if (neverOnMinimums.length > 0) {
    lines.push({
      key: 'never-on-minimums',
      text:
        `Against paying only the minimums: this clears ${listNames(neverOnMinimums)}, which minimums alone don't within ${HORIZON_YEARS} years.`,
      saves: true,
    });
  } else {
    const { interestCents, months } = plan.saved;
    const saving = savingText(interestCents!, months!, money);
    lines.push({
      key: 'against-minimums',
      text:
        saving
          ? `Against paying only the minimums, this saves ${saving}.`
          : 'The same as paying only the minimums. An extra amount each month pays it off sooner.',
      saves: saving !== '',
    });
  }

  const notes = [
    waiting > 0 ? `${waiting} needing terms` : null,
    outside > 0 ? `${outside} left out` : null,
    noBalance > 0 ? `${noBalance} with no balance reported` : null,
    only ? `${only} only` : null,
  ].filter(Boolean);
  return (
    <div className="stack tight">
      <div className="summary-row">
        <div>
          <div className="total-label">{complete ? 'Debt-free' : 'Paid off'}</div>
          <div className="summary-value">{monthLabel(plan.month!)}</div>
          <div className="as-of">
            in {durationLabel(plan.months)}
            {notes.length > 0 ? `, ${notes.join(', ')}` : ''}
          </div>
        </div>
        <div>
          <div className="total-label">Interest</div>
          <div className="summary-value"><Masked>{money(plan.interestCents!)}</Masked></div>
          <div className="as-of">{STRATEGY_LABEL[strategy].toLowerCase()} order</div>
        </div>
      </div>
      {lines.map((l) =>
        l.saves ? (
          <div className="status-note" key={l.key}>
            <Masked>{l.text}</Masked>
          </div>
        ) : (
          <p className="helper" key={l.key}>
            <Masked>{l.text}</Masked>
          </p>
        )
      )}
    </div>
  );
}

/** The comparison, the chart, and the order the debts are cleared in. */
function PlanDetail({
  comparison,
  strategy,
  money,
  nameOf,
  currency,
  start,
}: {
  comparison: Comparison;
  strategy: Strategy;
  money: (cents: number) => string;
  nameOf: (id: string) => string;
  currency: string | null;
  start: string;
}) {
  const plan = comparison[strategy];
  const { avalanche, snowball, minimums } = comparison;
  const line = (label: string, p: Plan, chosen: boolean) => (
    <tr className={chosen ? 'chosen' : undefined}>
      <td>{label}</td>
      <td>
        {p.month ? monthLabel(p.month) : 'Not by 50 years'}
        <div className="payoff-sub">
          {p.months !== null ? durationLabel(p.months) : `not within ${HORIZON_YEARS} years`}
        </div>
      </td>
      <td className="num">
        <Masked>{p.interestCents !== null ? money(p.interestCents) : '--'}</Masked>
      </td>
    </tr>
  );
  let orders = '';
  if (avalanche.months !== null && snowball.months !== null) {
    const more = snowball.interestCents! - avalanche.interestCents!;
    const later = snowball.months - avalanche.months;
    orders =
      more === 0 && later === 0
        ? ' Both orders cost the same here.'
        : more >= 0
          ? ` The avalanche saves ${money(more)} more interest than the snowball${later > 0 ? ` and finishes ${durationLabel(later)} sooner` : ''}.`
          : ` Here the snowball costs ${money(-more)} less interest than the avalanche.`;
  }
  return (
    <>
      <section className="panel-section">
        <p className="section-label">Compared</p>
        <table className="payoff-compare">
          <caption className="visually-hidden">The payoff orders compared</caption>
          <thead>
            <tr>
              <th scope="col">Order</th>
              <th scope="col">Paid off</th>
              <th scope="col" className="num">Interest</th>
            </tr>
          </thead>
          <tbody>
            {line('Avalanche', avalanche, strategy === 'avalanche')}
            {line('Snowball', snowball, strategy === 'snowball')}
            {line('Minimums only', minimums, false)}
          </tbody>
        </table>
        <p className="panel-note">
          Minimums only pays each debt just its own payment, with no extra, and a debt&apos;s payment stops
          once it&apos;s cleared.<Masked>{orders}</Masked>
        </p>
      </section>

      {plan.months !== null && plan.months >= 1 && (
        <section className="panel-section">
          <p className="section-label">Owed over time</p>
          <PayoffChart
            plan={plan}
            baseline={minimums}
            planLabel={STRATEGY_LABEL[strategy]}
            currency={currency}
            money={money}
            start={start}
          />
        </section>
      )}

      <section className="panel-section">
        <p className="section-label">Payoff order</p>
        <ol className="payoff-steps">
          {plan.debts.map((d) => (
            <li key={d.id}>
              <div className="payoff-step">
                <span>{nameOf(d.id)}</span>
                <span className="payoff-step-when">{d.month ? monthLabel(d.month) : 'Not by 50 years'}</span>
              </div>
              <div className="payoff-sub">
                <Masked>
                  {d.months !== null ? `${durationLabel(d.months)} · ${money(d.interestCents!)} interest` : `not paid off within ${HORIZON_YEARS} years`}
                </Masked>
              </div>
            </li>
          ))}
        </ol>
      </section>
    </>
  );
}

const NO_TERMS_HINT: Record<NonNullable<DebtAccount['noTerms']>, string> = {
  manual: 'A manual account has no terms from a bank: type them from a statement.',
  unreachable:
    "This institution couldn't be reached, so Plaid's terms aren't here right now. Type them from a statement, or refresh later.",
  'not-enabled':
    "Payment details aren't enabled for this institution. Type them here, or choose Enable payment details in the ⋯ on its card on the Accounts tab.",
  loading: 'Payment details are still importing from this institution. Type them here, or check back soon.',
  'not-reported': 'Plaid has no terms for this account right now. Type them from a statement.',
};

const APR_KIND: Record<string, string> = {
  purchase_apr: 'purchases',
  cash_apr: 'cash advances',
  balance_transfer_apr: 'balance transfers',
  special: 'a special rate',
};

/** One card or loan: its balance, its two terms, and where each came from. */
function DebtRow({
  row,
  typed,
  money,
  suggested = null,
  onTerm,
  onLeftOut,
  onAccrued,
  onShared,
}: {
  row: PlanRow;
  /** What was typed for it, as typed (undefined fields are untouched). */
  typed: TypedTerms;
  money: (cents: number) => string;
  /** Detected recurring loan payment from bank cash, when available. */
  suggested?: SuggestedPayment | null;
  onTerm: (field: keyof TypedTerms, value: string | undefined) => void;
  /** true leaves it out, false puts it in, undefined goes back to the default. */
  onLeftOut: (out: boolean | undefined) => void;
  onAccrued: (without: boolean) => void;
  /** For its shared-minimum group: true is one payment for all, false one each. */
  onShared: (split: boolean) => void;
}) {
  const { account: a, apr, minimum, status } = row;
  const card = a.type === 'credit';
  const updated = a.updatedAt ? formatInstantDay(a.updatedAt, { sentence: true }) : null;
  const balanceNote = a.staleAsOf
    ? ` · balance from ${staleDay(a.staleAsOf, a.staleAsOfAt)}`
    : updated
      ? ` · updated ${updated}`
      : '';
  const owed = status === 'nothing-owed' ? 'Nothing owed' : status === 'no-balance' ? '--' : money(row.owedCents!);
  const head = (
    <>
      <div className="payoff-debt-head">
        <span>
          {a.name}
          {a.mask && <span className="acct-mask"> ••{a.mask}</span>}
        </span>
        <span className="payoff-debt-owed">
          <Masked>{owed}</Masked>
        </span>
      </div>
      <div className="type-tag">
        {[a.institution, kindWords({ name: a.name, subtype: a.subtype ?? null, type: a.type })].filter(Boolean).join(' · ')}
        {balanceNote}
      </div>
    </>
  );
  // Plaid reports a student loan's accrued interest apart from its balance;
  // it is owed, so it is planned unless the person leaves it out.
  // Its choice is a ghost button after the line, 44px tall, as the plan's
  // other choices on a debt are.
  const accrued = a.accruedInterestCents !== null && status !== 'nothing-owed' && status !== 'no-balance' && (
    <>
      <div className="payoff-sub">
        <Masked>
          {row.accruedIncluded ? `Includes ${money(a.accruedInterestCents)} of accrued interest.` : `${money(a.accruedInterestCents)} of accrued interest left out.`}
        </Masked>
      </div>
      <button className="btn ghost payoff-choice-btn" onClick={() => onAccrued(row.accruedIncluded)}>
        {row.accruedIncluded ? 'Leave it out' : 'Include it'}
      </button>
    </>
  );

  if (status === 'nothing-owed') return <div className="payoff-debt">{head}</div>;
  if (status === 'no-balance') {
    return (
      <div className="payoff-debt">
        {head}
        <p className="panel-note">No balance was reported, so it isn&apos;t in the plan.</p>
      </div>
    );
  }
  if (status === 'paid-in-full' || status === 'left-out') {
    return (
      <div className="payoff-debt">
        {head}
        {accrued}
        <p className="panel-note">
          {status === 'paid-in-full'
            ? "Paid in full at its last statement: no interest is charged while that continues, so it's left out."
            : 'Left out of the plan.'}
        </p>
        <button className="btn ghost payoff-choice-btn" onClick={() => onLeftOut(false)}>
          Include it
        </button>
      </div>
    );
  }

  // The figures that fill the fields until something is typed over them. One
  // out of range is left out of the field, as it is out of the plan
  // (resolveApr, resolveMinimum).
  const plaidApr = a.plaidApr !== null && a.plaidApr >= 0 && a.plaidApr <= MAX_APR ? a.plaidApr : null;
  const fallback =
    a.defaultMinimumCents !== null && a.defaultMinimumCents >= 0 && a.defaultMinimumCents <= MAX_CENTS
      ? a.defaultMinimumCents
      : null;
  const plaidPayment =
    a.plaidMinimumCents !== null && a.plaidMinimumCents > 0 && a.plaidMinimumCents <= MAX_CENTS ? a.plaidMinimumCents : null;
  const cents = (c: number) => fieldAmount(c / 100);
  const aprText = typed.apr ?? (plaidApr !== null ? String(plaidApr) : '');
  const minimumText = typed.minimum ?? (fallback !== null ? cents(fallback) : '');
  const minimumNeeded = minimum.value === null && !minimum.error;
  // Why a term is needed, said only where Plaid has nothing usable for it. A
  // field the person cleared shows "Needed for the plan" with Plaid's figure
  // a tap away instead (TermSource), and a held payment says why below.
  const noPlaid =
    (apr.value === null && !apr.error && plaidApr === null) ||
    (minimumNeeded && fallback === null && !a.minimumHold);
  const debt: Debt | null =
    status === 'ready' ? { id: a.id, balanceCents: row.owedCents!, apr: apr.value!, minimumCents: minimum.value! } : null;

  let interestLine: ReactNode = null;
  if (debt) {
    const interest = firstInterestCents(debt);
    const pay = debt.minimumCents;
    interestLine =
      pay > interest ? (
        <div className="payoff-sub">About <Masked>{money(interest)}</Masked> a month in interest at this balance.</div>
      ) : (
        <div className="stale-note">
          <Masked>
            {pay === 0
              ? interest === 0
                ? 'With no payment, it never pays off on its own.'
                : `With no payment, it never pays off on its own, and it grows by about ${money(interest)} a month in interest.`
              : pay === interest
                ? `${money(pay)} a month only covers the interest, so on its own the balance never falls.`
                : `${money(pay)} a month doesn't cover the interest (about ${money(interest)} a month), so on its own it never pays this off.`}
          </Masked>
        </div>
      );
  }

  return (
    <div className="payoff-debt">
      {head}
      {accrued}
      {a.paidInFull && (
        <p className="panel-note">Paid in full at its last statement. It&apos;s planned here as a balance carried, with interest.</p>
      )}
      <div className="payoff-terms">
        <div>
          <label className="field">
            {card ? 'APR (%)' : 'Rate (%)'}
            <input
              type="number"
              inputMode="decimal"
              // A rate, not an amount: shown whether amounts are hidden or not.
              data-percent
              min={0}
              max={MAX_APR}
              step="any"
              placeholder={card ? 'e.g. 24.99' : 'e.g. 6.50'}
              value={aprText}
              onChange={(e) => onTerm('apr', e.target.value)}
            />
          </label>
          <TermSource
            term={apr}
            // A blend is Nya's figure, worked from Plaid's rates, not Plaid's own.
            fromDefault={a.aprParts ? "Nya's blend of Plaid's rates" : `${a.plaidAprLabel ?? 'APR'} from Plaid`}
            restore={plaidApr !== null ? (a.aprParts ? `Use the blended ${plaidApr}%` : `Use Plaid's ${plaidApr}%`) : null}
            onRestore={() => onTerm('apr', undefined)}
          />
        </div>
        <div>
          <label className="field">
            {card ? 'Minimum payment' : 'Monthly payment'}
            <input
              type="number"
              inputMode="decimal"
              min={0}
              step="0.01"
              placeholder="0.00"
              value={minimumText}
              onChange={(e) => onTerm('minimum', e.target.value)}
            />
          </label>
          <TermSource
            term={minimum}
            fromDefault={
              row.shared === 'split' && a.sharedMinimum
                ? `Share of one ${money(a.sharedMinimum.totalCents)} payment on ${a.sharedMinimum.loans} loans`
                : a.minimumHold === 'escrow-unknown'
                  ? 'Monthly payment from Plaid, with no escrow'
                  : 'Minimum from Plaid'
            }
            restore={fallback !== null ? `Use ${row.shared === 'split' ? 'the shared split' : "Plaid's"} ${money(fallback)}` : null}
            onRestore={() => onTerm('minimum', undefined)}
          />
          {minimumNeeded && suggested && (
            <div className="payoff-source">
              <Masked>{`Detected ${money(suggested.cents)}/mo${suggested.from ? ` from ${suggested.from}` : ''}`}</Masked>
              <button
                type="button"
                className="btn ghost payoff-choice-btn"
                onClick={() => onTerm('minimum', cents(suggested.cents))}
              >
                Use <Masked>{money(suggested.cents)}</Masked>
              </button>
            </div>
          )}
        </div>
      </div>

      {apr.source === 'plaid' && a.aprParts && (
        <p className="panel-note">
          Blended from the card&apos;s rates by what each applied to at its last statement:{' '}
          <Masked>
            {a.aprParts.map((p) => `${p.rate}% on ${money(Math.round(p.balance * 100))}${p.type && APR_KIND[p.type] ? ` (${APR_KIND[p.type]})` : ''}`).join(', ')}
          </Masked>
          .
        </p>
      )}

      {noPlaid && (
        <p className="panel-note">
          {a.noTerms ? NO_TERMS_HINT[a.noTerms] : 'Plaid has no usable figure for this one. Type it from a statement.'}
        </p>
      )}

      {minimumNeeded && (a.minimumHold === 'escrow' || a.minimumHold === 'escrow-unknown') && plaidPayment !== null && (
        <div className="payoff-hold">
          <p className="panel-note">
            <Masked>
              {a.minimumHold === 'escrow'
                ? `Plaid's ${money(plaidPayment)} includes escrow (taxes and insurance${a.escrowCents !== null ? `; the escrow account holds ${money(a.escrowCents)}` : ''}), which doesn't pay down the loan. Type the principal and interest from a statement.`
                : `Plaid's ${money(plaidPayment)} is the whole monthly payment, which can include escrow (taxes and insurance) that doesn't pay down the loan. Type the principal and interest from a statement.`}
            </Masked>
          </p>
          {a.workedOut && (
            <button className="btn ghost payoff-choice-btn" onClick={() => onTerm('minimum', cents(a.workedOut!.cents))}>
              Use <Masked>{money(a.workedOut.cents)}</Masked>, worked out from the original <Masked>{money(Math.round(a.workedOut.principal * 100))}</Masked>{' '}
              over {durationLabel(a.workedOut.months)} at {a.workedOut.apr}%
            </button>
          )}
          {a.minimumHold === 'escrow-unknown' && (
            <button className="btn ghost payoff-choice-btn" onClick={() => onTerm('minimum', cents(plaidPayment))}>
              No escrow? Use Plaid&apos;s <Masked>{money(plaidPayment)}</Masked>
            </button>
          )}
        </div>
      )}

      {minimumNeeded && a.minimumHold === 'zero' && (
        <p className="panel-note">
          Plaid shows a <Masked>{money(0)}</Masked> minimum. That&apos;s usually autopay at some servicers, nothing due this
          cycle, or a deferment rather than a payment. Type what you pay each month.
        </p>
      )}

      {a.sharedMinimum && <SharedNote row={row} money={money} onShared={onShared} onTerm={onTerm} />}

      {interestLine}

      {/* A card paid in full goes back to starting out; anything else is left out. */}
      <button className="btn ghost payoff-choice-btn" onClick={() => onLeftOut(a.paidInFull ? undefined : true)}>
        Leave out of the plan
      </button>
    </div>
  );
}

/**
 * A minimum Plaid shows on several loans: why it is split, or the question of
 * whether it is one payment, and a way to change the answer. Split by default
 * only at the servicers Plaid names; anywhere else it is asked, since loans can
 * simply have the same minimum.
 */
function SharedNote({
  row,
  money,
  onShared,
  onTerm,
}: {
  row: PlanRow;
  money: (cents: number) => string;
  onShared: (split: boolean) => void;
  onTerm: (field: keyof TypedTerms, value: string | undefined) => void;
}) {
  const s = row.account.sharedMinimum!;
  const total = money(s.totalCents);
  const all = s.loans === 2 ? 'both' : `all ${s.loans}`;
  if (row.shared === 'ask') {
    if (row.minimum.value !== null || row.minimum.error) return null; // typed over: answered for this loan
    return (
      <div className="payoff-hold">
        <p className="panel-note">
          Plaid shows the same <Masked>{total}</Masked> minimum on {s.loans} loans here. Some servicers bill one payment across
          an account&apos;s loans and show it on each loan; others bill each loan its own. Which is it here?
        </p>
        <button className="btn ghost payoff-choice-btn" onClick={() => onShared(true)}>
          One <Masked>{total}</Masked> payment for {all}: split it by balance
        </button>
        <button className="btn ghost payoff-choice-btn" onClick={() => onShared(false)}>
          Each loan pays <Masked>{total}</Masked>
        </button>
      </div>
    );
  }
  if (row.minimum.source !== 'plaid') return null;
  if (row.shared === 'split') {
    return (
      <div className="payoff-hold">
        <p className="panel-note">
          <Masked>
            {s.named
              ? `Plaid says ${row.account.institution} bills one payment across an account's loans and shows it on each loan, so the ${total} it shows on ${s.loans} loans here is split by balance.`
              : `You said the ${total} shown on these ${s.loans} loans is one payment, so it's split by balance.`}
          </Masked>
        </p>
        {s.named ? (
          <button className="btn ghost payoff-choice-btn" onClick={() => onTerm('minimum', fieldAmount(s.totalCents / 100))}>
            Billed separately? Use <Masked>{total}</Masked> for this loan
          </button>
        ) : (
          <button className="btn ghost payoff-choice-btn" onClick={() => onShared(false)}>
            Each loan pays <Masked>{total}</Masked> instead
          </button>
        )}
      </div>
    );
  }
  return (
    <div className="payoff-hold">
      <p className="panel-note">You said each of these {s.loans} loans pays the <Masked>{total}</Masked> Plaid shows.</p>
      <button className="btn ghost payoff-choice-btn" onClick={() => onShared(true)}>
        One <Masked>{total}</Masked> payment for {all} instead: split it
      </button>
    </div>
  );
}

/** Where a term came from: Plaid, worked out, typed, or still needed, with a way back to the default. */
function TermSource({
  term,
  fromDefault,
  restore,
  onRestore,
}: {
  term: Term;
  /** How the default value is described ("Purchase APR from Plaid"). */
  fromDefault: string;
  /** The link back to the default, when there is one. */
  restore: string | null;
  onRestore: () => void;
}) {
  // The way back, a ghost button on its own line under the words.
  const back = restore && (
    <button className="btn ghost payoff-choice-btn" onClick={onRestore}>
      <Masked>{restore}</Masked>
    </button>
  );
  if (term.error) {
    return (
      <div className="payoff-source invalid">
        {term.error}
        {back}
      </div>
    );
  }
  if (term.source === 'plaid') {
    return (
      <div className="payoff-source">
        <Masked>{fromDefault}</Masked>
      </div>
    );
  }
  if (term.source === 'worked-out') {
    return (
      <div className="payoff-source">
        Worked out from the original loan
        {back}
      </div>
    );
  }
  if (term.source === 'typed') {
    return (
      <div className="payoff-source">
        Typed
        {back}
      </div>
    );
  }
  // Still needed: said plainly under the field. The plan's one caution line
  // at the top (Waiting) counts the debts that need a term, so each empty
  // field isn't orange too (the screen review found it under both fields of
  // all 16 debts).
  return (
    <div className="payoff-source">
      Needed for the plan
      {back}
    </div>
  );
}

/**
 * The line through `vals`, cut where it rises past `top` and picked up again
 * where it comes back under, so a balance growing off the chart is seen leaving
 * it. Run flat along the edge instead, it would read as levelling off.
 */
function clippedPath(vals: number[], x: (i: number) => number, y: (v: number) => number, top: number): string {
  const at = (px: number, v: number) => `${px.toFixed(1)},${y(v).toFixed(1)}`;
  let d = '';
  let drawing = false;
  for (let i = 0; i < vals.length; i++) {
    const v = vals[i];
    const prev = vals[i - 1];
    if (i > 0 && prev <= top !== v <= top) {
      // Where this segment crosses the top edge.
      const cross = x(i - 1) + ((top - prev) / (v - prev)) * (x(i) - x(i - 1));
      d += `${drawing ? 'L' : 'M'}${at(cross, top)}`;
      drawing = v <= top;
    }
    if (v <= top) {
      d += `${drawing ? 'L' : 'M'}${at(x(i), v)}`;
      drawing = true;
    }
  }
  return d;
}

// Neighbouring gridlines are at least this far apart, in CSS pixels (a
// viewBox unit at the chart's width): each has its 12px figure over it, the
// figure's baseline 3 above the line, with room left under the line above.
const MIN_TICK_GAP = 20;

// Clean tick values (1/2/5 x 10^n steps) from 0 to `max`, on a plot `height`
// tall. Where they would be closer than MIN_TICK_GAP (a phone's short plot),
// the step goes on up the same sequence until they aren't.
function niceTicks(max: number, height: number): number[] {
  const rough = max / 2.5;
  let mag = Math.pow(10, Math.floor(Math.log10(rough)));
  const norm = rough / mag;
  let lead = norm >= 5 ? 5 : norm >= 2 ? 2 : 1;
  // 1 to 2, 2 to 5, 5 to 10.
  while (height > 0 && ((lead * mag) / max) * height < MIN_TICK_GAP) {
    if (lead === 5) mag *= 10;
    lead = lead === 1 ? 2 : lead === 2 ? 5 : 1;
  }
  const step = lead * mag;
  const out: number[] = [];
  for (let v = 0; v <= max + 1e-9; v += step) out.push(v);
  return out;
}

// The chart's frame, in the house style of MonthFlowChart: drawn at its own
// width (components/drawn-width.ts), so its text is the 12px it says on a
// phone and on a wide sheet.
/** Its height for its width: 140 to 340, the shape it has always had. */
const ASPECT = 140 / FALLBACK_WIDTH;
const PAD_LEFT = 8;
const PAD_RIGHT = 10;
// Room over the top tick for its 12px figure.
const PAD_TOP = 14;
// Room under the baseline for the 12px dates.
const PAD_BOTTOM = 24;
const PLAN_COLOR = 'var(--data)';
// The baseline is context, so it is the meta gray, --text-3: over 3:1 on a
// card in both themes, and far enough from the plan's gold for colour-blind
// readers too.
const BASELINE_COLOR = 'var(--text-3)';

/**
 * What is owed in total, month by month: the chosen order against paying only
 * the minimums. Scrubbing reads both at a month; at rest it shows the month the
 * plan is done, which is when the gap between them is plainest. The keys read
 * it too (components/chart-keys.ts), a month at a time.
 */
function PayoffChart({
  plan,
  baseline,
  planLabel,
  currency,
  money,
  start,
}: {
  plan: Plan;
  baseline: Plan;
  planLabel: string;
  currency: string | null;
  money: (cents: number) => string;
  start: string;
}) {
  const [drawnRef, W] = useDrawnWidth<SVGSVGElement>();
  const H = Math.round(W * ASPECT);
  const [active, setActive] = useState<number | null>(null);
  const geo = useMemo(() => {
    const done = plan.months ?? 0;
    // The axis runs to whichever plan finishes last. When paying the minimums
    // never finishes, a little past the plan's end: that line has left the
    // chart through the top long before, so more would only be empty floor.
    const span = baseline.months ?? Math.min(HORIZON_MONTHS, Math.max(done + 6, Math.ceil(done * 1.2)));
    const at = (series: number[], i: number) => (i < series.length ? series[i] : series[series.length - 1]) / 100;
    const planVals = Array.from({ length: span + 1 }, (_, i) => at(plan.owedByMonth, i));
    const baseVals = Array.from({ length: span + 1 }, (_, i) => at(baseline.owedByMonth, i));
    const planTop = Math.max(...planVals);
    // A balance that is never paid off can grow without end. The axis stops at
    // half again the plan's peak and that line leaves through the top,
    // rather than flattening the plan against the floor.
    const top = Math.max(planTop, Math.min(Math.max(...baseVals), planTop * 1.5)) * 1.06 || 1;
    const plotW = W - PAD_LEFT - PAD_RIGHT;
    const plotH = H - PAD_TOP - PAD_BOTTOM;
    const x = (i: number) => PAD_LEFT + (i / span) * plotW;
    const y = (v: number) => PAD_TOP + (1 - v / top) * plotH;
    return {
      done,
      span,
      planVals,
      baseVals,
      x,
      y,
      top,
      plotW,
      // The plan's own peak sets the axis, so only the baseline can run off it.
      planPath: clippedPath(planVals, x, y, top),
      basePath: clippedPath(baseVals, x, y, top),
      ticks: niceTicks(top, plotH),
    };
  }, [plan, baseline, W, H]);

  const { done, span, planVals, baseVals, x, y, top, plotW, planPath, basePath, ticks } = geo;
  // Clamped: a pointer left resting on the chart keeps its index while a larger
  // extra shortens the plan under it.
  const i = Math.min(active ?? done, span);

  function scrub(e: PointerEvent<SVGSVGElement>) {
    const rect = e.currentTarget.getBoundingClientRect();
    const px = ((e.clientX - rect.left) / rect.width) * W;
    setActive(Math.max(0, Math.min(span, Math.round(((px - PAD_LEFT) / plotW) * span))));
  }

  const fmt = (v: number) => money(Math.round(v * 100));
  const endLabel = monthLabel(addMonths(start, span));
  const keys = useChartKeys({
    count: span + 1,
    active,
    setActive,
    rest: done,
    say: (k) =>
      `${planLabel} ${fmt(planVals[k])}, minimums only ${fmt(baseVals[k])}, ${k === 0 ? 'owed now' : `owed in ${monthLabel(addMonths(start, k))}`}`,
  });
  return (
    <div>
      <div className="chart-legend">
        <span className="chart-legend-item">
          <span className="payoff-key" style={{ background: PLAN_COLOR }} />
          {planLabel}
        </span>
        <span className="chart-legend-item">
          <span className="payoff-key" style={{ background: BASELINE_COLOR }} />
          Minimums only{baseline.months === null ? `, not paid off by ${HORIZON_YEARS} years` : ''}
        </span>
      </div>

      {/* Two figures on one line and the date on its own, so a long figure
          can't wrap and move the chart under the finger while scrubbing. */}
      <div className="chart-readout chart-readout-stable">
        <span className="chart-readout-value">
          <span className="payoff-key" style={{ background: PLAN_COLOR }} />
          <Masked>{fmt(planVals[i])}</Masked>
        </span>
        <span className="chart-readout-value">
          <span className="payoff-key" style={{ background: BASELINE_COLOR }} />
          <Masked>{fmt(baseVals[i])}</Masked>
        </span>
        <span className="chart-readout-date">{i === 0 ? 'owed now' : `owed in ${monthLabel(addMonths(start, i))}`}</span>
      </div>

      <svg
        ref={drawnRef}
        className="chart-svg at-width"
        viewBox={`0 0 ${W} ${H}`}
        role="slider"
        {...keys.slider}
        aria-label={`Total owed from now to ${endLabel}. ${planLabel} reaches zero in ${monthLabel(plan.month!)}; paying only the minimums, ${baseline.month ? `in ${monthLabel(baseline.month)}` : `not within ${HORIZON_YEARS} years`}.`}
        onPointerMove={scrub}
        onPointerDown={scrub}
        onPointerLeave={() => setActive(null)}
      >
        {ticks.map((t) => (
          <g key={t}>
            <line x1={PAD_LEFT} x2={W - PAD_RIGHT} y1={y(t)} y2={y(t)} stroke="var(--border-subtle)" strokeWidth={1} />
            <text className="chart-tick" x={PAD_LEFT} y={y(t) - 3}>
              {compactIn(currency, t)}
            </text>
          </g>
        ))}

        <path d={basePath} fill="none" stroke={BASELINE_COLOR} strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />
        <path d={planPath} fill="none" stroke={PLAN_COLOR} strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />

        {active !== null && (
          <line x1={x(i)} x2={x(i)} y1={PAD_TOP} y2={H - PAD_BOTTOM} stroke="var(--border-strong)" strokeWidth={1} />
        )}
        {/* Off the top, the readout above still has its figure. */}
        {baseVals[i] <= top && (
          <circle cx={x(i)} cy={y(baseVals[i])} r={4} fill={BASELINE_COLOR} stroke="var(--card)" strokeWidth={2} />
        )}
        <circle cx={x(i)} cy={y(planVals[i])} r={4} fill={PLAN_COLOR} stroke="var(--card)" strokeWidth={2} />

        <text className="chart-xlabel" x={PAD_LEFT} y={H - 6}>
          Now
        </text>
        <text className="chart-xlabel" x={W - PAD_RIGHT} y={H - 6} textAnchor="end">
          {endLabel}
        </text>
      </svg>
      <p id={keys.helpId} className="visually-hidden">
        {keysHelp('month', 'the month the plan is done', 'now and the last month')}
      </p>
    </div>
  );
}
