'use client';

// Splitting a transaction into parts (#39), from its detail on the Activity
// tab: rows of an amount and a category (the picker every transaction uses),
// a note if wanted, and what is left to split, saved only once the parts add
// up to the transaction exactly (app/api/transaction-splits checks it again).
// Opened on a transaction already split, it edits the split, and offers to
// unsplit it, after asking. Amounts are typed without a sign: each part is
// money out when the transaction is, and money in when it is.
//
// When the bank changed the amount since the split, what changed is shown as
// left to split (the read layer keeps it as a part of its own until then,
// lib/split-rows.ts), so saving places it; and so is the difference on a row
// imported from a file whose split was saved at the amount of the bank's
// transaction that stood for it, once none does.
//
// From a transaction's sheet it is a level of that sheet (`level`), whose
// Cancel and back arrow go back to the transaction; from Card Mode and a
// part's Edit split, a sheet of its own.

import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Sheet, SheetFooter, type SheetLevel } from './Sheet';
import ActionRows from './ActionRows';
import CategoryPicker from './CategoryPicker';
import type { Txn } from './MonthBreakdown';
import { fieldAmount, formatDay, formatMoney, hideAmountsIn, onDay } from '@/lib/format';
import { Masked } from './HideAmounts';
import FieldError, { amountExample } from './FieldError';
import { normalizedAmountText, MAX_NOTE_CHARS } from '@/lib/manual-txn-input';
import { currencyOf } from '@/lib/spending';
import { categoryById, displayName, indexTaxonomy, type Taxonomy } from '@/lib/categories';
import { MAX_PARTS, MIN_PARTS, PART_PREFIX, toUnits, unitScale } from '@/lib/split-rows';
import { bankKept, splitAtBanksAmount, splitKeptUnder } from './SplitRows';
import { shownName } from '@/lib/merchant-name';
import { Notice } from './TotalCaveats';

/** "Oct 5": a transaction's day mid sentence, "today" and "yesterday" too. */
function shownDay(iso: string): string {
  return formatDay(iso, { sentence: true });
}

/** One part as the form holds it: the amount as typed. */
type Draft = { key: string; id?: string; amount: string; category_id: string; note: string; excluded: boolean };

let keys = 0;
const newKey = () => `part-${++keys}`;

/** An amount as the form shows it, unsigned, in the currency's places. */
function typed(amount: number, scale: number): string {
  return fieldAmount(Math.abs(toUnits(amount, scale)) / scale, Math.round(Math.log10(scale)));
}

/** An empty part's example: zero, to the currency's places. No figure of
 *  anyone's, so it is written as text, not as a field's figures. */
function zeroIn(scale: number): string {
  const places = Math.round(Math.log10(scale));
  return places > 0 ? `0.${'0'.repeat(places)}` : '0';
}

/** The parts the form starts from: the split's own (what the bank changed
 *  since is left to split), or two empty ones under the transaction's
 *  category. */
export function startingParts(t: Txn, uncategorized: string): Draft[] {
  const scale = unitScale(currencyOf(t));
  const stored = (t.split_parts ?? []).filter((p) => !p.split_remainder);
  if (stored.length > 0) {
    return stored.map((p) => ({
      key: newKey(),
      id: p.transaction_id.startsWith(PART_PREFIX) ? p.transaction_id.slice(PART_PREFIX.length) : undefined,
      amount: typed(p.amount, scale),
      category_id: p.category_id ?? uncategorized,
      note: p.note ?? '',
      excluded: p.split_excluded === true,
    }));
  }
  const category_id = t.category_id ?? uncategorized;
  return [
    { key: newKey(), amount: '', category_id, note: '', excluded: false },
    { key: newKey(), amount: '', category_id, note: '', excluded: false },
  ];
}

/**
 * A part's amount as typed, in whole units of the transaction's currency (as
 * the read layer counts it, lib/split-rows.ts unitScale: cents, yen, eight
 * places for a currency without an ISO code), read from the text itself, so
 * no place is lost to rounding; null when it isn't an amount, is nothing, or
 * is finer than the currency's unit. Typed as any amount is ("49,99").
 */
export function partUnits(text: string, currency: string | null): number | null {
  const normal = normalizedAmountText(text);
  if (normal === null) return null;
  const [whole, fraction = ''] = normal.split('.');
  const places = Math.round(Math.log10(unitScale(currency)));
  if (/[1-9]/.test(fraction.slice(places))) return null;
  const units = Number(whole || '0') * 10 ** places + Number(fraction.slice(0, places).padEnd(places, '0') || '0');
  return Number.isSafeInteger(units) && units > 0 ? units : null;
}

/** What is left to split, in the currency's smallest units: the whole less
 *  the parts typed (null for a part that isn't an amount yet). */
export function leftToSplit(whole: number, drafts: readonly Pick<Draft, 'amount'>[], currency: string | null): { left: number; parsed: (number | null)[] } {
  const scale = unitScale(currency);
  const units = drafts.map((d) => (d.amount.trim() ? partUnits(d.amount, currency) : null));
  const sum = units.reduce<number>((n, u) => n + (u ?? 0), 0);
  return { left: toUnits(Math.abs(whole), scale) - sum, parsed: units.map((u) => (u === null ? null : u / scale)) };
}

export default function SplitSheet({
  t,
  taxonomy,
  onClose,
  onSaved,
  level,
}: {
  /** The transaction to split, or one split already, put back whole with its
   *  parts (lib/split-rows.ts bankRows); null when closed. */
  t: Txn | null;
  taxonomy: Taxonomy;
  onClose: () => void;
  /** After a save or an unsplit: the list is read again. */
  onSaved: () => void;
  /** Drawn as a level of another sheet: Cancel goes back, and a save ends
   *  it there. */
  level?: SheetLevel;
}) {
  // From the transaction it opens on (and afresh each time it opens on one).
  const [drafts, setDrafts] = useState<Draft[]>(() => (t ? startingParts(t, taxonomy.uncategorized) : []));
  const errorId = useId();
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [confirming, setConfirming] = useState(false);
  const ix = useMemo(() => indexTaxonomy(taxonomy), [taxonomy]);
  const failedId = useId();
  const askId = useId();
  const saidId = useId();
  const opener = useRef<HTMLButtonElement>(null);
  const keep = useRef<HTMLButtonElement>(null);
  const said = useRef<HTMLParagraphElement>(null);
  const title = (t?.split_parts?.length ?? 0) > 0 ? 'Edit split' : 'Split transaction';
  // As a level, the sheet it is drawn in says its title, and waits while it saves.
  const onState = level?.onState;
  useLayoutEffect(() => {
    onState?.(title, saving);
  }, [onState, title, saving]);
  const back = level?.onBack ?? onClose;
  const done = level?.onDone ?? onClose;

  // Asking to unsplit: focus on Keep the split, in the footer, and what goes
  // with the split in view, under its row.
  useEffect(() => {
    if (!confirming) return;
    keep.current?.focus();
    said.current?.scrollIntoView?.({ block: 'nearest' });
  }, [confirming]);

  // A fresh form each time it opens on a transaction.
  useEffect(() => {
    if (!t) return;
    setDrafts(startingParts(t, taxonomy.uncategorized));
    setError('');
    setConfirming(false);
  }, [t, taxonomy.uncategorized]);

  if (!t) return level ? null : <Sheet open={false} title="Split" onClose={onClose}>{null}</Sheet>;

  const currency = currencyOf(t);
  const scale = unitScale(currency);
  const money = (units: number) => formatMoney(Math.abs(units) / scale, currency);
  const split = (t.split_parts?.length ?? 0) > 0;
  const changed = t.split_parts?.find((p) => p.split_remainder);
  const { left, parsed } = leftToSplit(t.amount, drafts, currency);
  const ready = drafts.length >= MIN_PARTS && parsed.every((a) => a !== null && a > 0) && drafts.every((d) => d.category_id) && left === 0;
  const own = t.category_id ? categoryById(ix, t.category_id) : null;
  const direction = t.amount < 0 ? 'in' : 'out';

  const set = (key: string, change: Partial<Draft>) => setDrafts((all) => all.map((d) => (d.key === key ? { ...d, ...change } : d)));
  // The part takes what is left, on top of what it has.
  const fill = (key: string) =>
    setDrafts((all) =>
      all.map((d, i) => {
        if (d.key !== key) return d;
        const mine = parsed[i] === null ? 0 : toUnits(parsed[i]!, scale);
        return { ...d, amount: typed((mine + left) / scale, scale) };
      })
    );

  async function send(method: 'PUT' | 'DELETE', body: unknown): Promise<boolean> {
    setSaving(true);
    setError('');
    try {
      const res = await fetch('/api/transaction-splits', { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
      if (res.ok) {
        onSaved();
        done();
        return true;
      }
      const data = await res.json().catch(() => null);
      setError(data?.error ?? 'Could not save that. Please try again.');
    } catch {
      setError('Could not reach the server.');
    } finally {
      setSaving(false);
    }
    return false;
  }

  // The split as it was when the sheet opened (none for a new one), so one
  // changed meanwhile on another device is refused, never written over; not
  // said for one that no longer fits its transaction, which isn't shown.
  const seen = t.split_parts ? (t.split_parts[0]?.split_updated_at ?? undefined) : t.split_unapplied ? undefined : null;
  // Where it is kept: the transaction itself, or the row imported from a
  // file that it stands for, whose split it shows.
  const kept = splitKeptUnder(t);
  const save = () =>
    send('PUT', {
      transaction_id: kept,
      ...(seen !== undefined ? { updated_at: seen } : {}),
      parts: drafts.map((d, i) => ({
        ...(d.id ? { id: d.id } : {}),
        amount: Math.sign(t.amount) * parsed[i]!,
        category_id: d.category_id,
        ...(d.note.trim() ? { note: d.note.trim() } : {}),
        ...(d.excluded ? { excluded: true } : {}),
      })),
    });
  const unsplit = () => send('DELETE', { transaction_id: kept, ...(seen !== undefined ? { updated_at: seen } : {}) });
  // What one state's buttons said when they failed stays with them.
  const ask = (on: boolean) => {
    setConfirming(on);
    setError('');
    if (!on) opener.current?.focus();
  };

  // The buttons, and why the last press failed beside them; asked to
  // unsplit, the question, then Keep the split and Unsplit in their place.
  const failed = error ? failedId : undefined;
  const footer = (
    <>
      {confirming && (
        <p className="helper sheet-footer-note" id={askId}>
          Unsplit {shownName(t)}?
        </p>
      )}
      {/* The server's words can give the parts' amounts, each with its
          currency (lib/splits.ts): those are hidden while amounts are, and
          its counts stay. */}
      {error && (
        <div className="sheet-footer-note" id={failedId}>
          <Notice level="critical" role="alert">
            <Masked>{hideAmountsIn(error)}</Masked>
          </Notice>
        </div>
      )}
      {confirming ? (
        <>
          <button type="button" ref={keep} className="btn secondary" onClick={() => ask(false)} disabled={saving}>
            Keep the split
          </button>
          <button type="button" className="btn danger" onClick={() => void unsplit()} disabled={saving} aria-describedby={[askId, saidId, failed].filter(Boolean).join(' ')}>
            Unsplit
          </button>
        </>
      ) : (
        <>
          <button type="button" className="btn secondary" onClick={back} disabled={saving}>
            Cancel
          </button>
          <button type="button" className="btn" onClick={() => void save()} disabled={!ready || saving} aria-describedby={failed}>
            {saving ? 'Saving…' : 'Save split'}
          </button>
        </>
      )}
    </>
  );

  const body = (
    <>
      <p className="panel-note" style={{ marginTop: 0 }}>
        {shownName(t)}: <Masked>{formatMoney(Math.abs(t.amount), currency)}</Masked> {direction === 'out' ? 'out' : 'in'}, {onDay(shownDay(t.date))}. Give each part its own category: the parts
        count in budgets and reports, and the transaction stays one, as the bank has it.
      </p>
      {changed && changed.split_remainder && (
        <div className="stale-note">
          {splitAtBanksAmount(t) ? (
            <>
              You split this at <Masked>{formatMoney(Math.abs(changed.split_remainder.was), currency)}</Masked>, the amount of the bank’s transaction that stood for it. None does
              now, so it counts at your file’s <Masked>{formatMoney(Math.abs(t.amount), currency)}</Masked>. Place the difference below.
            </>
          ) : (
            <>
              {bankKept(t) ? 'The bank changed this amount' : 'This amount changed'} from <Masked>{formatMoney(Math.abs(changed.split_remainder.was), currency)}</Masked> to{' '}
              <Masked>{formatMoney(Math.abs(t.amount), currency)}</Masked> since you split it. Place the difference below.
            </>
          )}
        </div>
      )}
      <div className="sheet-form">
        {drafts.map((d, i) => (
          <div className="split-part" key={d.key}>
            <div className="split-part-top">
              <label className="field split-amount">
                Part {i + 1}
                <input
                  inputMode="decimal"
                  autoComplete="off"
                  aria-label={`Part ${i + 1} amount`}
                  value={d.amount}
                  onChange={(e) => set(d.key, { amount: e.target.value })}
                  placeholder={zeroIn(scale)}
                  aria-invalid={d.amount.trim() !== '' && parsed[i] === null}
                  aria-describedby={d.amount.trim() !== '' && parsed[i] === null ? `${errorId}-${d.key}` : undefined}
                  disabled={saving}
                />
              </label>
              <label className="field split-category">
                Category
                <CategoryPicker taxonomy={taxonomy} value={d.category_id} onChange={(id) => set(d.key, { category_id: id })} disabled={saving} label={`Part ${i + 1} category`} />
              </label>
            </div>
            {d.amount.trim() !== '' && parsed[i] === null && (
              <FieldError id={`${errorId}-${d.key}`}>Enter an amount, like {amountExample(Math.round(Math.log10(scale)))}</FieldError>
            )}
            <input
              className="text-input split-note"
              value={d.note}
              maxLength={MAX_NOTE_CHARS}
              onChange={(e) => set(d.key, { note: e.target.value })}
              placeholder="Note (optional)"
              aria-label={`Note for part ${i + 1}`}
              disabled={saving}
            />
            <div className="split-part-actions">
              {left !== 0 && (
                <button
                  className="secondary split-small"
                  onClick={() => fill(d.key)}
                  disabled={saving || (left < 0 && (parsed[i] === null || toUnits(parsed[i]!, scale) + left <= 0))}
                  aria-label={left > 0 ? `Put the rest in part ${i + 1}` : `Take the excess off part ${i + 1}`}
                >
                  {left > 0 ? 'Put the rest here' : 'Take the excess off'}
                </button>
              )}
              {drafts.length > MIN_PARTS && (
                <button className="secondary split-small" onClick={() => setDrafts((all) => all.filter((x) => x.key !== d.key))} disabled={saving} aria-label={`Remove part ${i + 1}`}>
                  Remove
                </button>
              )}
            </div>
          </div>
        ))}
        {drafts.length < MAX_PARTS && (
          <button
            className="secondary"
            onClick={() => setDrafts((all) => [...all, { key: newKey(), amount: '', category_id: t.category_id ?? taxonomy.uncategorized, note: '', excluded: false }])}
            disabled={saving}
          >
            Add a part
          </button>
        )}
      </div>
      <p className={`split-left${left === 0 ? ' done' : ''}`} role="status">
        <Masked>{left === 0 ? 'The parts add up to the transaction.' : left > 0 ? `${money(left)} left to split` : `${money(left)} more than the transaction`}</Masked>
      </p>
      {/* Unsplitting, from its actions: last, asking in the footer first;
          what goes with the split is said here, under its row. */}
      {split && (
        <div className="panel-section stack tight">
          <ActionRows rows={[{ key: 'unsplit', title: 'Unsplit', sub: 'Asks first.', neg: true, ref: opener, onSelect: () => !saving && ask(true) }]} />
          {confirming && (
            <p className="panel-note" id={saidId} ref={said}>
              Its parts go, and it counts whole again, under {own ? displayName(own.name) : 'its own category'}.
            </p>
          )}
        </div>
      )}
    </>
  );

  if (level) {
    return (
      <>
        {body}
        <SheetFooter>{footer}</SheetFooter>
      </>
    );
  }
  return (
    <Sheet open title={title} onClose={() => !saving && onClose()} footer={footer}>
      {body}
    </Sheet>
  );
}
