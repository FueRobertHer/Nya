'use client';

// components/ConfirmSheet.tsx
//
// A confirmation asked from a card (docs/design/design-system.md, Confirm):
// a small Sheet that says what the action does, with the way out first and
// the action last in its footer. Cancel takes focus when it opens, so Enter
// or a stray tap never confirms. A failed try stays in the sheet, said in the
// footer above the buttons, until the next try or Cancel: the person is still
// where they asked. While the action runs both buttons wait, and the sheet
// can't be closed under it.
//
// Which button confirms: `.btn.danger` when the action removes something the
// same control can't put back (`danger`), `.btn` when choosing again
// restores it. Inside a sheet, a confirmation is a level of that sheet
// instead (RuleSheet's Delete rule), never a sheet on a sheet.

import { useEffect, useId, useState, type ReactNode } from 'react';
import { Sheet } from './Sheet';
import { Notice, type CaveatSeverity } from './TotalCaveats';

export default function ConfirmSheet({
  open,
  title,
  action,
  busyAction,
  danger = false,
  busy,
  error = null,
  errorLevel = 'critical',
  onConfirm,
  onCancel,
  children,
}: {
  open: boolean;
  title: string;
  /** The confirming button's words ("Remove", "Stop converting"). */
  action: string;
  /** Its words while the action runs ("Removing…"); the same words if left out. */
  busyAction?: string;
  /** Removes what the same control can't put back: `.btn.danger`. */
  danger?: boolean;
  busy: boolean;
  /** What a failed try said, kept in the footer until the next try or Cancel. */
  error?: string | null;
  /** The failure's level, as the card says that failure elsewhere. */
  errorLevel?: Exclude<CaveatSeverity, 'info'>;
  onConfirm: () => void;
  onCancel: () => void;
  /** The question and what the action does. */
  children: ReactNode;
}) {
  const errorId = useId();
  // Cancel takes focus once the sheet is on the page, after the sheet's own
  // focus on its panel: the button is only there from then, so its arrival
  // is what moves focus to it.
  const [cancel, setCancel] = useState<HTMLButtonElement | null>(null);
  useEffect(() => {
    if (open && cancel) cancel.focus({ preventScroll: true });
  }, [open, cancel]);

  return (
    <Sheet
      open={open}
      title={title}
      onClose={() => !busy && onCancel()}
      footer={
        <>
          {error && (
            <div className="sheet-footer-note" id={errorId}>
              <Notice level={errorLevel} role="alert">
                {error}
              </Notice>
            </div>
          )}
          <button type="button" ref={setCancel} className="btn secondary" onClick={onCancel} disabled={busy}>
            Cancel
          </button>
          <button
            type="button"
            className={danger ? 'btn danger' : 'btn'}
            onClick={onConfirm}
            disabled={busy}
            aria-describedby={error ? errorId : undefined}
          >
            {busy ? (busyAction ?? action) : action}
          </button>
        </>
      }
    >
      <div className="stack">{children}</div>
    </Sheet>
  );
}
