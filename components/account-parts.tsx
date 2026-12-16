// What the Accounts tab (components/InstitutionCard.tsx), the dashboard and a
// manual account's sheet (components/ManualAccountSheet.tsx) share with an
// account's sheet (components/AccountSheet.tsx), apart from it so they don't
// carry the sheet's code, which comes when it first opens
// (components/LazySheets.tsx). AccountSheet re-exports them.

import { useId, type Ref } from 'react';
import { Masked } from './HideAmounts';
import { focusInsteadOf } from './Sheet';
import { Notice } from './TotalCaveats';
import { formatQuantity } from '@/lib/format';
import { readableName } from '@/lib/merchant-name';
import { isCashHolding } from '@/lib/cash';
import { fmt, fmtGain, type Holding } from './accounts-format';

/** Positions with their value, and gain or loss against cost. `flagged` is
 *  the accounts whose cash is worth acting on (lib/cash.ts). */
export function HoldingsTable({ holdings, flagged }: { holdings: Holding[]; flagged: Set<string> }) {
  return (
    <table>
      <caption className="visually-hidden">Holdings</caption>
      <thead>
        <tr>
          <th scope="col">Security</th>
          <th scope="col" className="num">Qty</th>
          <th scope="col" className="num">Value</th>
        </tr>
      </thead>
      <tbody>
        {holdings.map((h, i) => {
          const isCash = isCashHolding(h);
          const ticker = !isCash && h.ticker && !h.ticker.startsWith('CUR:') ? h.ticker : null;
          const label = readableName(h.name);
          return (
            <tr key={i}>
              <td>
                {ticker ? (
                  <>
                    <strong>{ticker}</strong>
                    {label && label !== ticker && <div className="list-row-sub">{label}</div>}
                  </>
                ) : (
                  label
                )}
                {/* The chip says WHICH row is cash; the amber says it's
                    worth doing something about, and only the owning
                    account can decide that. */}
                {isCash && <span className={`cash-chip${h.account_id && flagged.has(h.account_id) ? ' idle' : ''}`}>Cash</span>}
              </td>
              <td className="num">
                {!isCash && h.quantity != null ? <Masked>{formatQuantity(h.quantity)}</Masked> : '--'}
              </td>
              <td className="num">
                <Masked>{fmt(h.value)}</Masked>
                {/* No gain/loss on a cash line: a money market fund holds
                    its $1 NAV, so the figure is a permanent "+$0.00 · 0.0%"
                    that says nothing and reads as a real measurement of a
                    flat investment. */}
                {!isCash && h.value != null && h.cost_basis != null && (
                  <div className={`gain${h.value - h.cost_basis >= 0 ? ' inflow' : ' loss'}`}>
                    <Masked>{fmtGain(h.value, h.cost_basis)}</Masked>
                  </div>
                )}
              </td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}

/** Hidden, its Undo out, or undone. */
export type HiddenStep = 'hidden' | 'undoing' | 'undone';

/** What a sheet says once it has hidden an account: what moved, an Undo
 *  that unhides it, why an Undo was refused, and where it went. `syncs`: the
 *  account is fed by a connection, which keeps it syncing. Focus is the
 *  owner's to move to the line (`lineRef`) each time it says something new. */
export function HiddenSaid({
  label,
  step,
  syncs,
  undoError,
  onUndo,
  lineRef,
}: {
  label: string;
  step: HiddenStep;
  syncs: boolean;
  undoError: string;
  onUndo: () => void;
  lineRef: Ref<HTMLDivElement>;
}) {
  const id = useId();
  const busy = step === 'undoing';
  const undone = step === 'undone';
  return (
    <div className="stack">
      <Notice level="done" role="status" ref={lineRef} tabIndex={-1}>
        {undone ? `Undone: ${label} is back in every total, past days included.` : `${label} is hidden. It’s out of every total, past days included, and its transactions are out of Activity.`}
      </Notice>
      {!undone && (
        // In a row of its own: a .stack would stretch the button to its width.
        <div>
          <button type="button" className="btn ghost" onClick={onUndo} disabled={busy} aria-describedby={undoError ? `${id}-undo-error` : undefined}>
            {busy ? 'Undoing…' : 'Undo'}
          </button>
        </div>
      )}
      {undoError && (
        <div id={`${id}-undo-error`}>
          <Notice level="critical" role="alert">
            {undoError}
          </Notice>
        </div>
      )}
      {!undone && <p className="helper">{syncs ? 'It keeps syncing. ' : ''}It’s under Hidden at the bottom of Accounts, where Unhide brings it back.</p>}
    </div>
  );
}

/** An account's row on the list, by its id (InstitutionCard marks each). */
function accountRow(account_id: string): HTMLElement | null {
  if (!/^[\w-]+$/.test(account_id)) return null;
  return document.querySelectorAll<HTMLElement>(`button[data-account-row="${account_id}"]`)[0] ?? null;
}

/**
 * Called as an account's row opens its sheet (`from`, what had focus). Once
 * the sheet, or a sheet opened from it, closes after the account was hidden,
 * its row has left the list: focus goes to its row again if Undo brought it
 * back, else to Hidden's toggle at the bottom of Accounts, where Unhide is,
 * scrolled into view, rather than to nothing. `hiddenToggle` answers null
 * when the account isn't hidden (it left the list some other way, closed or
 * deleted), and focus is the sheet's to place as before.
 */
export function focusAfterHide(from: Element | null, account_id: string, hiddenToggle: () => HTMLElement | null) {
  if (!from || from === document.body) return;
  focusInsteadOf(from, () => {
    const row = accountRow(account_id);
    if (row) return row;
    const toggle = hiddenToggle();
    toggle?.scrollIntoView?.({ block: 'nearest' });
    return toggle;
  });
}
