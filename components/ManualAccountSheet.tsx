'use client';

// The sheets that add, update and delete a manual account (an institution
// Plaid can't reach, its balance typed), moved out of the dashboard so they
// own their writes (app/api/manual-accounts), as the Disconnect sheet does.
// Every write names a single account, so a stale page can only affect the
// account it acted on: it can't delete accounts it doesn't know about or
// revert a balance a scheduled push to /api/ingest/balance wrote meanwhile.
//
// After Save (docs/design/guidelines.md#after-save): an add, an update or a
// delete closes on the Accounts list, which shows it. An update that moved
// the account's typed transactions with its currency says what moved, in the
// same sheet, until the person closes it. Their buttons sit in the sheet's
// footer, a refusal beside them. Hide this account, offered when Update
// would move it between money held and owed, takes it off the list, so the
// sheet stays open on what moved, with an Undo, as the account sheet's Hide
// does (components/AccountSheet.tsx HiddenSaid), until Done.
//
// Its fields are also Add a transaction's first step for someone with no
// manual account to add to (AddManualAccountLevel, a level of
// components/ManualTxnSheet.tsx).

import { useCallback, useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { Sheet, SheetFooter, type SheetLevel } from './Sheet';
import { HiddenSaid, type HiddenStep } from './account-parts';
import { Notice } from './TotalCaveats';
import { CurrencyOptions, MovedBody, RelabelOffer } from './CurrencyChoiceSheet';
import { CORRECTION_KEEPS, RELABEL_KEEPS, relabelledText } from './currency-text';
import OwedFlipNote, { crossesOwed, OWED_FLIP_REASON } from './OwedFlipNote';
import type { ManualAccount } from './accounts-format';
import { CASH_SUBTYPE, isCashOnHand, isOwedType } from '@/lib/balance';
import { zeroExample } from '@/lib/format';
import { minorDigits } from '@/lib/manual-txn-input';

// The form's working copy. `balance` is a STRING, as in BudgetsTab and GoalsCard:
// an <input type="number"> reports '' for a partly typed value like "-", and
// Number('') is 0, so a number would erase the minus sign as you type it. It's
// parsed once on submit. `account_id` is null while adding; the server mints it.
// `currency` is the one chosen; `stored` the one the account is in now, so the
// form can say what changing it does.
export type ManualDraft = Omit<ManualAccount, 'account_id' | 'balance' | 'currency'> & {
  account_id: string | null;
  balance: string;
  currency: string;
  stored: string | null;
  /** With its currency corrected: also move the transactions typed on it
   *  into the new one (lib/manual-relabel.ts), only when the person ticks it. */
  relabel?: boolean;
  /** The account as it was when Update opened (null when adding): a type
   *  across money held and owed from its own is offered as a close instead
   *  (components/OwedFlipNote.tsx). */
  kept?: ManualAccount | null;
};

// "cash" is a choice, not a type: saved as depository with the subtype
// CASH_SUBTYPE (lib/balance.ts), which the Plan reads to count cash
// withdrawals and the cash spending entered on the account once.
const MANUAL_TYPE_LABELS: { value: string; label: string }[] = [
  { value: 'depository', label: 'Checking or savings' },
  { value: 'cash', label: 'Cash on hand (a wallet)' },
  { value: 'investment', label: 'Investment (brokerage, 401k, HSA)' },
  { value: 'credit', label: 'Credit card' },
  { value: 'loan', label: 'Loan (mortgage, auto, student)' },
  { value: 'other', label: 'Other (property, crypto)' },
];

/** A new account's draft: `currency` is what its currency starts as (the
 *  home currency, else the one most accounts are in), for the person to
 *  change. The id is minted server-side on create, so a draft doesn't carry
 *  one. */
export function newManualDraft(currency: string): ManualDraft {
  return { account_id: null, name: '', institution_name: '', type: 'depository', subtype: null, balance: '', currency, stored: null };
}

/** What a save sends of the draft: the balance as typed, parsed once here
 *  (choosing its currency never changes the number). */
export function manualAccountPayload(draft: ManualDraft) {
  return {
    name: draft.name,
    institution_name: draft.institution_name,
    type: draft.type,
    subtype: draft.subtype,
    balance: Number(draft.balance),
    currency: draft.currency,
  };
}

/** Whether the draft can't be saved as it stands: a name, an institution
 *  and a balance are needed, and an amount owed isn't negative. */
export function manualDraftIncomplete(draft: ManualDraft): boolean {
  return (
    !draft.name.trim() ||
    !draft.institution_name.trim() ||
    draft.balance.trim() === '' ||
    !Number.isFinite(Number(draft.balance)) ||
    (isOwedType(draft.type) && Number(draft.balance) < 0)
  );
}

/** The line under the balance: how it counts. */
const balanceHelp = (type: string) =>
  isOwedType(type) ? 'Enter what you owe as a positive number. It subtracts from net worth.' : 'Negative balances are allowed (e.g. an overdrawn account).';

/** The fields a manual account is typed into: its own form's, and Add a
 *  transaction's first step (AddManualAccountLevel). */
function ManualAccountFields({
  draft,
  onChange,
  currencies,
  disabled,
  typeDescribedBy,
}: {
  draft: ManualDraft;
  onChange: (draft: ManualDraft) => void;
  /** The currencies offered first: the person's accounts', most first. */
  currencies: readonly string[];
  disabled: boolean;
  /** What the Type field points at, when something is said of it. */
  typeDescribedBy?: string;
}) {
  return (
    <div className="sheet-form">
      <label className="field">
        Account name
        <input
          value={draft.name}
          onChange={(e) => onChange({ ...draft, name: e.target.value })}
          placeholder="e.g. Credit Union Checking"
          maxLength={60}
          disabled={disabled}
        />
      </label>
      <label className="field">
        Institution
        <input
          value={draft.institution_name}
          onChange={(e) => onChange({ ...draft, institution_name: e.target.value })}
          placeholder="Groups accounts into one card"
          maxLength={60}
          disabled={disabled}
        />
      </label>
      <label className="field">
        Type
        <select
          value={isCashOnHand(draft) ? 'cash' : draft.type}
          onChange={(e) => {
            const cash = e.target.value === 'cash';
            onChange({
              ...draft,
              type: cash ? 'depository' : e.target.value,
              // Cash only when chosen; another subtype is kept as it was.
              subtype: cash ? CASH_SUBTYPE : draft.subtype === CASH_SUBTYPE ? null : draft.subtype,
            });
          }}
          disabled={disabled}
          aria-describedby={typeDescribedBy}
        >
          {MANUAL_TYPE_LABELS.map((t) => (
            <option key={t.value} value={t.value}>
              {t.label}
            </option>
          ))}
        </select>
      </label>
      <label className="field">
        Currency
        <select
          value={draft.currency}
          // The balance stays as typed: only what it is counted in changes.
          onChange={(e) => onChange({ ...draft, currency: e.target.value })}
          disabled={disabled}
        >
          <CurrencyOptions first={currencies} value={draft.currency} />
        </select>
      </label>
      <label className="field">
        {isOwedType(draft.type) ? 'Amount owed' : 'Current balance'}
        <input
          // Held as a string (see ManualDraft) so a leading "-" survives
          // typing. Credit and loan balances are amounts owed, which
          // subtract from net worth, so a negative would double-negate.
          type="number"
          inputMode="decimal"
          step={String(10 ** -minorDigits(draft.currency))}
          min={isOwedType(draft.type) ? 0 : undefined}
          value={draft.balance}
          onChange={(e) => onChange({ ...draft, balance: e.target.value })}
          placeholder={zeroExample(minorDigits(draft.currency))}
          disabled={disabled}
        />
      </label>
    </div>
  );
}

/** Adding a manual account as a level of another sheet: Add a transaction's
 *  first step when there is no manual account to add to
 *  (components/ManualTxnSheet.tsx). The draft is that sheet's, so its Undo
 *  brings the form back as typed. Its buttons go in the sheet's footer
 *  (SheetFooter), a refusal beside them. Saved, it hands on the account the
 *  server made (`onAdded`) instead of SheetLevel's onDone: the sheet goes on
 *  to the transaction rather than closing. Cancel is the level's onBack. */
export function AddManualAccountLevel({
  draft,
  onDraft,
  currencies,
  level,
  onAdded,
  children,
}: {
  draft: ManualDraft;
  onDraft: (draft: ManualDraft) => void;
  currencies: readonly string[];
  level: Pick<SheetLevel, 'onBack' | 'onState'>;
  onAdded: (account: ManualAccount) => void;
  /** Said first, above the fields: why it is asked for here. */
  children?: ReactNode;
}) {
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  // Saved, but the answer didn't say what: adding again would add it twice.
  const [unread, setUnread] = useState(false);
  const errorId = useId();
  const { onBack, onState } = level;
  useEffect(() => onState('Add a manual account', saving), [onState, saving]);
  const incomplete = manualDraftIncomplete(draft);

  async function add() {
    if (saving || unread || incomplete) return;
    setSaving(true);
    setError('');
    try {
      const res = await fetch('/api/manual-accounts', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(manualAccountPayload(draft)),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok) {
        setError(data?.error ?? 'Could not save. Please try again.');
        return;
      }
      if (!data?.account) {
        setUnread(true);
        setError('Added, but this form couldn’t read it back. It’s on the Accounts tab.');
        return;
      }
      onAdded(data.account as ManualAccount);
    } catch {
      setError('Could not reach the server.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <>
      <div className="stack">
        {children}
        <ManualAccountFields draft={draft} onChange={onDraft} currencies={currencies} disabled={saving} />
        <p className="helper">{balanceHelp(draft.type)}</p>
      </div>
      <SheetFooter>
        {error && (
          <div className="sheet-footer-note" id={errorId}>
            <Notice level="critical" role="alert">
              {error}
            </Notice>
          </div>
        )}
        <button type="button" className="btn secondary" onClick={onBack} disabled={saving}>
          Cancel
        </button>
        <button type="button" className="btn" onClick={() => void add()} disabled={saving || unread || incomplete} aria-describedby={error ? errorId : undefined}>
          {saving ? 'Saving…' : 'Add account'}
        </button>
      </SheetFooter>
    </>
  );
}

/** The value, or the last one that wasn't null: what a closing drawer keeps
 *  showing while it slides out. */
function useLast<T>(value: T | null): T | null {
  const last = useRef<T | null>(value);
  if (value !== null) last.current = value;
  return last.current;
}

/** The manual account sheets, and the ways to open them. `saving` stays on
 *  through `onSaved`, after the sheet has closed, so nothing opens again on
 *  the balance from before the save until the screen behind has read it. */
export function useManualAccountSheets(opts: {
  /** The currencies offered first: the person's accounts', most first. */
  currencies: readonly string[];
  /** Saved: what the screen behind reads again, awaited. */
  onSaved: () => Promise<void>;
  /** Update, with a type across money held and owed: closing the account
   *  instead (components/AccountLifecycle.tsx). */
  onEnd: (account: ManualAccount) => void;
  /** Or hiding it, and the screen behind reads it again: the words of a
   *  refusal, or null once done. */
  onHide: (account_id: string) => Promise<string | null>;
  /** Unhides it: its Undo. */
  onUnhide: (account_id: string) => Promise<string | null>;
  /** A hide under way: the offer to hide waits for it. */
  hiding: boolean;
}) {
  const { currencies, onSaved, onEnd, onHide, onUnhide, hiding } = opts;
  // `draft` drives the add and update sheet, and `editing` flips the same form
  // between adding and updating. `error` is the sheets' own, so a failed save
  // can't linger on the Accounts card after the sheet closes, and a
  // background refresh failure can't look like a save failure.
  const [draft, setDraft] = useState<ManualDraft | null>(null);
  const [editing, setEditing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [deleteTarget, setDeleteTarget] = useState<ManualAccount | null>(null);
  // Saved with its typed transactions moved too: what moved, shown in the
  // same sheet until the person closes it (kept while it slides out).
  const [moved, setMoved] = useState<{ text: string; open: boolean } | null>(null);
  // What each sheet shows: the current value, or the last one while it slides out.
  const shown = useLast(draft);
  const editingShown = useLast(draft ? editing : null) ?? false;
  // Update, with a type across money held and owed from the account's own:
  // refused, said why, and offered as a close or a hide (components/OwedFlipNote.tsx).
  const crossing = !!shown?.kept && crossesOwed(shown.kept.type, shown.type);
  const shownDelete = useLast(deleteTarget);
  const id = useId();
  // Hidden from the form: kept open on what was said until Done, which
  // `closed` keeps while it slides out. Each time it says something new
  // (hidden, then undone), focus goes to the line; a refused Undo is said
  // under Undo, and a refused hide beside the form's buttons, focus back on
  // Hide this account.
  const [hid, setHid] = useState<{ account_id: string; label: string; step: 'hiding' | HiddenStep; closed: boolean } | null>(null);
  const [undoError, setUndoError] = useState('');
  const hidLine = useRef<HTMLDivElement>(null);
  const hideButton = useRef<HTMLButtonElement>(null);
  const [hidSaid, setHidSaid] = useState(0);
  useEffect(() => {
    if (hidSaid > 0) hidLine.current?.focus();
  }, [hidSaid]);
  const [hideRefused, setHideRefused] = useState(0);
  useEffect(() => {
    const at = document.activeElement;
    if (hideRefused > 0 && (!at || at === document.body || at === hideButton.current)) hideButton.current?.focus();
  }, [hideRefused]);

  /** One manual-account write, naming a single account. */
  const mutate = useCallback(
    async (method: 'POST' | 'PATCH' | 'DELETE', body: unknown) => {
      setSaving(true);
      setError('');
      try {
        const res = await fetch('/api/manual-accounts', {
          method,
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
        });
        if (!res.ok) {
          const data = await res.json().catch(() => null);
          setError(data?.error ?? 'Could not save. Please try again.');
          return false;
        }
        // What a move of its typed transactions did, said before the sheet
        // closes (the answer's `relabelled`).
        const done = await res.json().catch(() => null);
        const asked = body as { relabel_from?: string; currency?: string };
        const r = done?.relabelled;
        if (method === 'PATCH' && asked.relabel_from && asked.currency && typeof r?.moved === 'number' && typeof r?.kept === 'number') {
          setMoved({ text: relabelledText(r, asked.relabel_from, asked.currency), open: true });
        }
        setDraft(null);
        setDeleteTarget(null);
        await onSaved();
        return true;
      } catch {
        setError('Could not reach the server.');
        return false;
      } finally {
        setSaving(false);
      }
    },
    [onSaved]
  );

  /** Adding: `currency` is what a new account's currency starts as (the home
   *  currency, else the one most accounts are in), for the person to change. */
  const startAdd = useCallback((currency: string) => {
    setError('');
    setMoved(null);
    setHid(null);
    setEditing(false);
    setDraft(newManualDraft(currency));
  }, []);

  const startEdit = useCallback((account: ManualAccount) => {
    setError('');
    setMoved(null);
    setHid(null);
    setEditing(true);
    const currency = account.currency ?? 'USD';
    setDraft({ ...account, balance: String(account.balance), currency, stored: currency, kept: account });
  }, []);

  const startDelete = useCallback((account: ManualAccount) => {
    setError('');
    setHid(null);
    setDeleteTarget(account);
  }, []);

  const submit = () => {
    if (!draft) return;
    const payload = manualAccountPayload(draft);
    if (draft.account_id) {
      // The rows typed on it move too only when the person ticked it.
      const relabel = draft.relabel && draft.stored !== null && draft.stored !== draft.currency ? { relabel_from: draft.stored } : {};
      void mutate('PATCH', { ...payload, ...relabel, account_id: draft.account_id });
    } else {
      void mutate('POST', payload);
    }
  };

  /** Hides it from the form, kept open on it while it does. */
  const hide = async (a: ManualAccount) => {
    if (hid || saving) return;
    const at = { account_id: a.account_id, label: a.name, closed: false };
    setError('');
    setUndoError('');
    setHid({ ...at, step: 'hiding' });
    const refused = await onHide(a.account_id);
    if (refused) {
      setHid(null);
      setError(refused);
      setHideRefused((n) => n + 1);
      return;
    }
    setDraft(null);
    setHid({ ...at, step: 'hidden' });
    setHidSaid((n) => n + 1);
  };
  /** Its Undo: unhides it. */
  const undoHide = async () => {
    if (!hid || hid.step !== 'hidden') return;
    const h = hid;
    setUndoError('');
    setHid({ ...h, step: 'undoing' });
    const refused = await onUnhide(h.account_id);
    if (refused) {
      setHid({ ...h, step: 'hidden' });
      setUndoError(refused);
      return;
    }
    setHid({ ...h, step: 'undone' });
    setHidSaid((n) => n + 1);
  };
  const hidShown = hid && hid.step !== 'hiding' ? { ...hid, step: hid.step } : null;
  const closeHid = () => {
    if (hid?.step === 'undoing') return;
    setHid((h) => (h ? { ...h, closed: true } : h));
  };
  const hidingNow = hid?.step === 'hiding';

  const showingMoved = !!moved && !draft;
  const invalid = !shown || manualDraftIncomplete(shown) || crossing;
  const formError = `${id}-error`;
  const deleteError = `${id}-delete-error`;
  const said = (note: string) =>
    error && (
      <div className="sheet-footer-note" id={note}>
        <Notice level="critical" role="alert">
          {error}
        </Notice>
      </div>
    );

  const sheets = (
    <>
      <Sheet
        open={!!draft || !!moved?.open || (!!hid && !hid.closed)}
        title={hidShown ? hidShown.label : showingMoved ? 'Saved' : shown && editingShown ? 'Update account' : 'Add a manual account'}
        onClose={() => {
          if (saving || hidingNow) return;
          if (hidShown) return closeHid();
          setDraft(null);
          setMoved((m) => (m ? { ...m, open: false } : m));
        }}
        // What moved draws its own Done: no footer of the form's under it.
        footer={
          hidShown ? (
            <button type="button" className="btn" onClick={closeHid} disabled={hidShown.step === 'undoing'}>
              Done
            </button>
          ) : (
            !showingMoved &&
            shown && (
            <>
              {said(formError)}
              <button type="button" className="btn secondary" onClick={() => setDraft(null)} disabled={saving || hidingNow}>
                Cancel
              </button>
              <button
                type="button"
                className="btn"
                disabled={saving || hidingNow || invalid}
                onClick={submit}
                aria-describedby={[crossing && OWED_FLIP_REASON, error && formError].filter(Boolean).join(' ') || undefined}
              >
                {saving ? 'Saving…' : editingShown ? 'Save' : 'Add account'}
              </button>
            </>
            )
          )
        }
      >
        {hidShown ? (
          <HiddenSaid label={hidShown.label} step={hidShown.step} syncs={false} undoError={undoError} onUndo={() => void undoHide()} lineRef={hidLine} />
        ) : showingMoved ? (
          <MovedBody moved={[{ name: '', text: moved.text }]} onClose={() => setMoved((m) => (m ? { ...m, open: false } : m))} />
        ) : (
          shown && (
            <div className="stack">
              <p className="helper">
                For institutions Plaid can&apos;t reach. The balance you type counts toward net worth and is recorded on the timeline each time you update it.
              </p>
              <ManualAccountFields
                draft={shown}
                onChange={setDraft}
                currencies={currencies}
                disabled={saving || hidingNow}
                typeDescribedBy={crossing ? OWED_FLIP_REASON : undefined}
              />
              {shown.stored !== null && shown.currency !== shown.stored && (
                <p className="helper">
                  The balance you typed stays as it is, now in {shown.currency}: this account and its history are counted in {shown.currency} from now on.{' '}
                  {shown.relabel ? RELABEL_KEEPS : CORRECTION_KEEPS}
                </p>
              )}
              {shown.stored !== null && shown.account_id && shown.currency !== shown.stored && (
                // The server's count of every row the move would take, older
                // ones too, and that it has no undo.
                <RelabelOffer
                  account_id={shown.account_id}
                  from={shown.stored}
                  to={shown.currency}
                  checked={!!shown.relabel}
                  onChange={(on) => setDraft({ ...shown, relabel: on })}
                  disabled={saving || hidingNow}
                />
              )}
              {/* One child of the stack: the note's live region is there
                  while it says nothing, and would add a gap of its own. */}
              <div>
                <p className="helper">{balanceHelp(shown.type)}</p>
                <OwedFlipNote
                  crossing={crossing}
                  toOwed={isOwedType(shown.type)}
                  disabled={saving || hiding || !!hid}
                  hiding={hidingNow}
                  hideRef={hideButton}
                  onClose={() => {
                    const a = shown.kept!;
                    setDraft(null);
                    onEnd(a);
                  }}
                  onHide={() => void hide(shown.kept!)}
                />
              </div>
              {editingShown && shown.account_id && (
                <p className="helper manual-id">
                  Account ID for scripted updates: <code>{shown.account_id}</code>
                </p>
              )}
            </div>
          )
        )}
      </Sheet>

      <Sheet
        open={!!deleteTarget}
        title={shownDelete ? `Delete ${shownDelete.name}?` : 'Delete'}
        onClose={() => !saving && setDeleteTarget(null)}
        footer={
          shownDelete && (
            <>
              {said(deleteError)}
              <button type="button" className="btn secondary" onClick={() => setDeleteTarget(null)} disabled={saving}>
                Cancel
              </button>
              <button
                type="button"
                className="btn danger"
                disabled={saving}
                onClick={() => void mutate('DELETE', { account_id: shownDelete.account_id })}
                aria-describedby={error ? deleteError : undefined}
              >
                {saving ? 'Deleting…' : 'Delete'}
              </button>
            </>
          )
        }
      >
        {shownDelete && (
          <p className="helper">
            This account&apos;s balance history, any transactions entered on it and what you told your plan about it are <strong>not recoverable</strong>. Re-adding it creates a new
            account with an empty history.
          </p>
        )}
      </Sheet>
    </>
  );

  return { startAdd, startEdit, startDelete, saving, sheets };
}
