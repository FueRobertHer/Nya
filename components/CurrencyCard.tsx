'use client';

// The Currency card, in Settings, Preferences (lib/fx/settings.ts):
// the home currency (choose, change, or stop converting), the ECB's newest
// rates' day and whether Nya couldn't fetch newer ones, and the person's own
// rates (list, add, change, remove), each with the ECB's beside it where the
// ECB publishes the currency, so a bank's markup shows. Settings that can't
// be read are said, and removed only when damaged, once confirmed.
//
// Stop converting, a rate's Remove and Remove the damaged settings each ask
// first in a sheet of their own (components/ConfirmSheet.tsx), Cancel first
// and with focus. Once one is done its button has left the card, so focus
// goes to the card's way on from there: Choose a home currency, or Add a rate.
//
// A rate is not an amount of the person's money, so the rates here show
// while amounts are hidden (lib/format.ts formatRate).

import { useEffect, useId, useRef, useState, type MouseEvent, type Ref } from 'react';
import { Sheet, SheetFooter, focusInsteadOf } from './Sheet';
import ConfirmSheet from './ConfirmSheet';
import { Why } from './Why';
import CurrencyChoiceSheet, { type ManualCurrency } from './CurrencyChoiceSheet';
import { ecbCross, errorOf, useCurrencySettings, type CurrencyLoad, type CurrencySettingsView } from './currency-state';
import { rateDay } from './currency-text';
import { formatRate } from '@/lib/format';
import { rateTextError } from '@/lib/fx/rate-text';
import type { OwnRate } from '@/lib/fx/rates';
import { LinesSkeleton } from './LoadingSkeletons';
import { Notice } from './TotalCaveats';

type Props = {
  /** The person's accounts' currencies, most first. */
  currencies: readonly string[];
  /** The manual accounts typed in the app, for the choice sheet to list. */
  manual: readonly ManualCurrency[];
  /** Opened from a note on Home: show it, scroll to it, and open the form
   *  for a rate for the currency the note named, if any. */
  focus?: { rateFor: string | null } | null;
  onFocused?: () => void;
  /** The home currency or a rate changed: Home's figures load again. */
  onChanged: () => void;
};

/** A rate being typed, as the sheet holds it. */
export type RateDraft = { currency: string; rate: string; quote: string; every: boolean; from: string };

/** What a card's button asks to confirm, with what its sheet says of it:
 *  stopping (from the home currency named), removing damaged settings, or
 *  removing one of the person's rates. Kept whole, so the sheet's words stay
 *  as they were while it slides away after the card has changed. */
export type Asking = { kind: 'stop'; home: string } | { kind: 'repair' } | { kind: 'remove'; rate: OwnRate };

const today = () => new Date().toISOString().slice(0, 10);
const tomorrow = () => new Date(Date.now() + 86_400_000).toISOString().slice(0, 10);

/** A rate of the person's own, as the card lists it: "1 BTC = 61,000 USD,
 *  from Oct 1, 2026". */
export function ownRateText(o: OwnRate): string {
  return `${formatRate(Number(o.rate), o.currency, o.quote)}, ${o.from ? `from ${rateDay(o.from)}` : 'every day, past ones included'}`;
}

/** The ECB's newest rate beside one of the person's own, or what the ECB
 *  doesn't publish. */
export function ecbBeside(o: Pick<OwnRate, 'currency' | 'quote'>, ecb: CurrencySettingsView['ecb']): string {
  const cross = ecbCross(ecb.rates, o.currency, o.quote);
  if (cross !== null) return `The ECB’s ${ecb.date ? `of ${rateDay(ecb.date)}` : 'newest'}: ${formatRate(cross, o.currency, o.quote)}`;
  return o.currency === 'EUR' || Object.hasOwn(ecb.rates, o.currency) ? 'The ECB has no rate for it now' : `The ECB doesn’t publish ${o.currency}`;
}

/** A rate of the person's own, as the form holds it. */
const draftOf = (o: OwnRate): RateDraft => ({ currency: o.currency, rate: o.rate, quote: o.quote, every: o.from === null, from: o.from ?? today() });

/** A new rate's form: quoted in the home currency when the ECB publishes it,
 *  else in the euro. */
const newDraft = (view: CurrencySettingsView | null): RateDraft => ({
  currency: '',
  rate: '',
  quote: view?.home && view.home !== 'EUR' && Object.hasOwn(view.ecb.rates, view.home) ? view.home : 'EUR',
  every: false,
  from: today(),
});

/** Why a draft can't be saved yet, or null when it can. */
export function draftProblem(d: RateDraft): string | null {
  const code = d.currency.trim().toUpperCase();
  if (!/^[A-Z0-9]{2,10}$/.test(code)) return 'Type the currency’s code, like BTC.';
  if (code === d.quote) return 'A rate is in another currency than the one it prices.';
  if (!d.rate.trim()) return 'Type the rate, like 0.92.';
  const bad = rateTextError(d.rate.trim());
  if (bad) return bad;
  if (!d.every && !d.from) return 'Choose the day it starts, or every day.';
  return null;
}

type Handlers = {
  onChoose: () => void;
  /** A button that asks first: its sheet, opened from `from`. */
  onAsk: (a: Asking, from: HTMLButtonElement) => void;
  onEdit: (o?: OwnRate) => void;
  /** The form for a new rate for this currency. */
  onRateFor: (currency: string) => void;
};

/** Whether nothing can be converted into the home currency: the ECB doesn't
 *  publish it (once Nya has its rates at all), and no rate of the person's
 *  prices it. */
export function homeNeedsRate(view: CurrencySettingsView): boolean {
  const home = view.home;
  return !!home && home !== 'EUR' && view.ecb.date !== null && !Object.hasOwn(view.ecb.rates, home) && !view.own.some((o) => o.currency === home);
}

/** The card, from what was loaded: for tests, and the card below.
 *  `cardRef` is the card, to scroll to; `chooseRef` and `addRef` are its
 *  Change (or Choose a home currency) and Add a rate, where focus goes once
 *  an action that asked first is done. */
export function CurrencyCardBody({
  load,
  busy,
  error,
  cardRef,
  chooseRef,
  addRef,
  ...on
}: { load: CurrencyLoad; busy: boolean; error: string | null; cardRef?: Ref<HTMLElement>; chooseRef?: Ref<HTMLButtonElement>; addRef?: Ref<HTMLButtonElement> } & Handlers) {
  const view = load.kind === 'ready' ? load.view : null;
  const titleId = useId();
  const ask = (a: Asking) => (e: MouseEvent<HTMLButtonElement>) => on.onAsk(a, e.currentTarget);
  return (
    <section className="card stack currency-card" ref={cardRef} aria-labelledby={titleId}>
      <div className="card-header">
        <h2 id={titleId}>Currency</h2>
        {view && !view.problem && <span className={view.home ? 'badge accent' : 'badge'}>{view.home ?? 'Not converting'}</span>}
      </div>
      {load.kind === 'error' && (
        <Notice level="critical" role="alert">
          {load.message}
        </Notice>
      )}
      {/* Its two lines still to come: the home currency, then the rates. */}
      {load.kind === 'loading' && <LinesSkeleton status="Loading your currency settings" lines={2} />}
      {view?.problem ? (
        <>
          <Notice level="caution">
            {view.problem === 'unreadable'
              ? 'Your currency settings couldn’t be read, so nothing is converted until they can be.'
              : 'Your currency settings were saved by a newer version of Nya, so nothing is converted here. They are kept as they are.'}
          </Notice>
          {view.removable && (
            <div className="btn-row">
              <button type="button" className="btn secondary" onClick={ask({ kind: 'repair' })} disabled={busy}>
                Remove the damaged settings…
              </button>
            </div>
          )}
        </>
      ) : (
        view && (
          <>
            {/* One line; the rest is behind "About the rates", at the card's end. */}
            <p className="helper">
              {view.home
                ? `Your net worth is shown in ${view.home}, with accounts in other currencies converted at the European Central Bank’s daily reference rates${view.own.length > 0 ? ', or your own' : ''}.`
                : 'Nya shows each balance in its own currency, and adds your net worth up in the currency most of your accounts are in, unconverted.'}
            </p>
            <p className="as-of">
              {view.ecb.date
                ? `The ECB’s newest rates: ${rateDay(view.ecb.date)}.`
                : view.ecb.unusable?.includes('latest')
                  ? 'Nya couldn’t read the newest ECB rates it keeps. The nightly fetch writes them again.'
                  : 'Nya has no ECB rates yet.'}
              {view.ecb.date && view.ecb.stale ? ' Nya couldn’t fetch newer ones, so converted figures may be out of date.' : ''}
            </p>
            {homeNeedsRate(view) && (
              <Notice level="caution">
                The ECB doesn’t publish {view.home}, so nothing can be converted into it until you set a rate of your own for {view.home}.{' '}
                <button type="button" className="btn ghost" onClick={() => on.onRateFor(view.home!)} disabled={busy}>
                  Set a rate for {view.home}
                </button>
              </Notice>
            )}
            <div className="btn-row">
              <button type="button" ref={chooseRef} className="btn secondary" onClick={on.onChoose} disabled={busy}>
                {view.home ? 'Change' : 'Choose a home currency'}
              </button>
              {view.home && (
                <button type="button" className="btn secondary" onClick={ask({ kind: 'stop', home: view.home })} disabled={busy}>
                  Stop converting
                </button>
              )}
            </div>

            <h3 className="section-label">Your rates</h3>
            {view.own.length === 0 ? (
              <p className="empty-note">None yet.</p>
            ) : (
              <ul className="own-rates">
                {view.own.map((o) => (
                  <li key={o.currency} className="own-rate-row">
                    <div>
                      <div className="own-rate-rate">{ownRateText(o)}</div>
                      <div className="as-of">{ecbBeside(o, view.ecb)}</div>
                    </div>
                    <div className="own-rate-actions">
                      <button type="button" className="btn ghost" onClick={() => on.onEdit(o)} disabled={busy}>
                        Change
                      </button>
                      <button type="button" className="btn ghost" onClick={ask({ kind: 'remove', rate: o })} disabled={busy}>
                        Remove…
                      </button>
                    </div>
                  </li>
                ))}
              </ul>
            )}
            <div className="btn-row">
              <button type="button" ref={addRef} className="btn secondary" onClick={() => on.onEdit()} disabled={busy}>
                Add a rate
              </button>
            </div>
            <Why label="About the rates">
              <p>
                {view.home
                  ? 'Your budgets, goals and the Plan stay as they are, in their own currencies.'
                  : 'Choose a home currency to see your net worth converted into it at the European Central Bank’s daily reference rates.'}
              </p>
              <p>
                The ECB’s rates are reference rates, published for information each working day around 16:00 CET; a weekend or a holiday takes the last working
                day’s. A bank’s own rate can differ: that is what your own rates are for. Set one for a currency the ECB doesn’t publish (a cryptocurrency, say), or
                to use your bank’s rate instead of the ECB’s. Changing a rate changes every figure it reaches, past days included, since Nya’s server keeps nothing
                converted. Each total converts each currency once, so the parts of one can differ from it by a cent.
              </p>
            </Why>
          </>
        )
      )}
      {error && (
        <Notice level="critical" role="alert">
          {error}
        </Notice>
      )}
    </section>
  );
}

/** The sheet that asks before a card's button acts (components/ConfirmSheet.tsx):
 *  Stop converting confirms with a primary button, since choosing a home
 *  currency again puts it back; the two that remove something Change can't
 *  put back confirm in danger. `ecb` is the ECB's newest, said beside a rate
 *  to remove. A failure stays in its footer, critical, as the card says one. */
export function CurrencyConfirm({
  asking,
  open,
  ecb,
  busy,
  error,
  onConfirm,
  onCancel,
}: {
  asking: Asking;
  open: boolean;
  ecb: CurrencySettingsView['ecb'] | null;
  busy: boolean;
  error: string | null;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  const sheet = { open, busy, error, onConfirm, onCancel };
  if (asking.kind === 'stop')
    return (
      <ConfirmSheet {...sheet} title="Stop converting" action="Stop converting" busyAction="Stopping…">
        <p>Stop converting your net worth into {asking.home}?</p>
        <p className="helper">Every figure goes back to its own currency, as before you chose one. Your own rates are kept.</p>
      </ConfirmSheet>
    );
  if (asking.kind === 'repair')
    return (
      <ConfirmSheet {...sheet} title="Remove the damaged settings" action="Remove them" busyAction="Removing…" danger>
        <p>Remove your currency settings that couldn’t be read?</p>
        <p className="helper">Nya then has no home currency and none of your own rates, and you can choose them again. This can’t be undone.</p>
      </ConfirmSheet>
    );
  const o = asking.rate;
  return (
    <ConfirmSheet {...sheet} title={`Remove your rate for ${o.currency}`} action="Remove" busyAction="Removing…" danger>
      <p>
        Remove your rate for {o.currency} ({ownRateText(o)})?
      </p>
      <p className="helper">
        Every figure it reaches changes, past days included.{ecb ? ` ${ecbBeside(o, ecb)}.` : ''}
      </p>
    </ConfirmSheet>
  );
}

/** The sheet's form for a rate of the person's own. */
export function OwnRateForm({
  draft,
  onDraft,
  view,
  currencies,
  busy,
  error,
  onSave,
  onCancel,
}: {
  draft: RateDraft;
  onDraft: (d: RateDraft) => void;
  view: CurrencySettingsView | null;
  currencies: readonly string[];
  busy: boolean;
  error: string | null;
  onSave: () => void;
  onCancel: () => void;
}) {
  const code = draft.currency.trim().toUpperCase();
  const quotes = view ? ['EUR', ...Object.keys(view.ecb.rates).sort()] : ['EUR'];
  const rateError = draft.rate.trim() ? rateTextError(draft.rate.trim()) : null;
  const problem = draftProblem(draft);
  const errorId = useId();
  return (
    <div className="sheet-form stack own-rate-form">
      <label className="field">
        Currency
        <input
          value={draft.currency}
          onChange={(e) => onDraft({ ...draft, currency: e.target.value.toUpperCase() })}
          maxLength={10}
          list="own-rate-currencies"
          autoCapitalize="characters"
          autoCorrect="off"
          spellCheck={false}
          placeholder="BTC"
          disabled={busy}
        />
      </label>
      <datalist id="own-rate-currencies">
        {currencies.map((c) => (
          <option key={c} value={c} />
        ))}
      </datalist>
      <div className="currency-rate-pair">
        <label className="field">
          {/* In words: "1 USD" alone would read as an amount. */}
          One {code || 'unit'} is
          <input value={draft.rate} onChange={(e) => onDraft({ ...draft, rate: e.target.value })} inputMode="decimal" placeholder="0.92" disabled={busy} />
        </label>
        <label className="field">
          In
          <select value={draft.quote} onChange={(e) => onDraft({ ...draft, quote: e.target.value })} disabled={busy}>
            {quotes.map((q) => (
              <option key={q} value={q}>
                {q}
              </option>
            ))}
          </select>
        </label>
      </div>
      {rateError && <Notice level="caution">{rateError}</Notice>}
      {view && code && code !== draft.quote && <p className="as-of">{ecbBeside({ currency: code, quote: draft.quote }, view.ecb)}</p>}
      <label className="quick-add-check">
        <input type="checkbox" checked={draft.every} onChange={(e) => onDraft({ ...draft, every: e.target.checked })} disabled={busy} />
        <span>Every day, past ones included</span>
      </label>
      {!draft.every && (
        <label className="field">
          From
          <input type="date" value={draft.from} max={tomorrow()} onChange={(e) => onDraft({ ...draft, from: e.target.value })} disabled={busy} />
        </label>
      )}
      <p className="helper">
        {draft.every ? 'It is used for every day, past ones too, instead of the ECB’s.' : 'From that day on it is used instead of the ECB’s; before it, the ECB’s rate where it publishes one.'} A
        rate in a currency other than the euro goes through the ECB’s rate for that currency each day. Changing a rate changes every figure it reaches, past days
        included.
      </p>
      <SheetFooter>
        {error && (
          <div className="sheet-footer-note" id={errorId}>
            <Notice level="critical" role="alert">
              {error}
            </Notice>
          </div>
        )}
        <button type="button" className="btn secondary" onClick={onCancel} disabled={busy}>
          Cancel
        </button>
        <button type="button" className="btn" onClick={onSave} disabled={busy || problem !== null} aria-describedby={error ? errorId : undefined}>
          {busy ? 'Saving…' : 'Save'}
        </button>
      </SheetFooter>
    </div>
  );
}

export default function CurrencyCard({ currencies, manual, focus = null, onFocused, onChanged }: Props) {
  const { load, reload, accept } = useCurrencySettings(true);
  const [choosing, setChoosing] = useState(false);
  const [draft, setDraft] = useState<RateDraft | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // What a button is asking, and the last thing asked, which its sheet
  // keeps saying while it slides away.
  const [asking, setAsking] = useState<Asking | null>(null);
  const [asked, setAsked] = useState<Asking>({ kind: 'repair' });
  const ref = useRef<HTMLElement>(null);
  const chooseRef = useRef<HTMLButtonElement>(null);
  const addRef = useRef<HTMLButtonElement>(null);

  const view = load.kind === 'ready' ? load.view : null;
  // Opened for a currency's rate: its form, once the settings are in (a rate
  // already set for it is changed, not added beside).
  const rateFor = focus?.rateFor ?? null;
  useEffect(() => {
    if (!focus || !ref.current) return;
    if (rateFor && !view) return;
    ref.current.scrollIntoView({ behavior: 'smooth', block: 'start' });
    if (rateFor && view) {
      const mine = view.own.find((o) => o.currency === rateFor);
      setError(null);
      setDraft(mine ? draftOf(mine) : { ...newDraft(view), currency: rateFor });
    }
    onFocused?.();
  }, [focus, rateFor, view, onFocused]);

  /** A write, then Home's figures and this card read again. */
  const send = async (url: string, init: RequestInit, done: (data: any) => void) => {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(url, { headers: { 'Content-Type': 'application/json' }, ...init });
      if (!res.ok) {
        setError(await errorOf(res, 'It wasn’t saved. Try again.'));
        return;
      }
      done(await res.json().catch(() => ({})));
      setAsking(null);
      onChanged();
      reload();
    } catch {
      setError('Nya could not be reached. Check your connection and try again.');
    } finally {
      setBusy(false);
    }
  };

  const edit = (o?: OwnRate) => {
    setError(null);
    setDraft(o ? draftOf(o) : newDraft(view));
  };
  const saveRate = () => {
    if (!draft || draftProblem(draft)) return;
    void send(
      '/api/currency/rates',
      { method: 'PUT', body: JSON.stringify({ currency: draft.currency.trim().toUpperCase(), rate: draft.rate.trim(), quote: draft.quote, from: draft.every ? null : draft.from }) },
      (d) => {
        accept({ own: d.own ?? [] });
        setDraft(null);
      }
    );
  };

  // A button that asks first: once its action is done the button has left
  // the card, so focus goes to the card's way on from there.
  const ask = (a: Asking, from: HTMLButtonElement) => {
    focusInsteadOf(from, () => (a.kind === 'remove' ? addRef.current : chooseRef.current));
    setError(null);
    setAsked(a);
    setAsking(a);
  };
  const confirm = () => {
    if (!asking) return;
    if (asking.kind === 'stop') void send('/api/currency', { method: 'PUT', body: JSON.stringify({ home: null }) }, () => accept({ home: null }));
    else if (asking.kind === 'repair') void send('/api/currency', { method: 'DELETE' }, () => accept({ home: null, own: [], problem: null, removable: false }));
    else void send(`/api/currency/rates?currency=${encodeURIComponent(asking.rate.currency)}`, { method: 'DELETE' }, (d) => accept({ own: d.own ?? [] }));
  };

  return (
    <>
      <CurrencyCardBody
        cardRef={ref}
        chooseRef={chooseRef}
        addRef={addRef}
        load={load}
        busy={busy}
        // A failure is said where it was asked: in the rate's sheet, or the
        // sheet that asked first.
        error={draft || asking ? null : error}
        onChoose={() => setChoosing(true)}
        onAsk={ask}
        onEdit={edit}
        onRateFor={(currency) => {
          setError(null);
          setDraft({ ...newDraft(view), currency });
        }}
      />

      <CurrencyConfirm
        asking={asked}
        open={asking !== null}
        ecb={view?.ecb ?? null}
        busy={busy}
        error={asking ? error : null}
        onConfirm={confirm}
        onCancel={() => {
          setAsking(null);
          setError(null);
        }}
      />

      <CurrencyChoiceSheet
        open={choosing}
        onClose={() => setChoosing(false)}
        title={view?.home ? 'Home currency' : 'Show your totals in one currency'}
        initial={view?.home ?? currencies[0] ?? null}
        first={currencies}
        manual={manual}
        onSaved={(home) => {
          accept({ home });
          onChanged();
          reload();
        }}
      />

      <Sheet
        open={!!draft}
        title={draft && view?.own.some((o) => o.currency === draft.currency) ? `Your rate for ${draft.currency}` : 'A rate of your own'}
        onClose={() => !busy && setDraft(null)}
      >
        {draft && <OwnRateForm draft={draft} onDraft={setDraft} view={view} currencies={currencies} busy={busy} error={error} onSave={saveRate} onCancel={() => setDraft(null)} />}
      </Sheet>
    </>
  );
}
