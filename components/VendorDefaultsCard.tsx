'use client';

// Merchants' default categories, in Settings, Transactions (lib/vendor-defaults.ts): each
// merchant with one, the category, since when it files its new transactions,
// and how many of its last three categorizations agree; with a way to clear
// one. A default is set by the person's own categorizations, two of the last
// three agreeing, never here. When they can't be read, it says so, and offers
// to remove them only if their bytes are damaged, once confirmed in a sheet
// (components/ConfirmSheet.tsx) that keeps a failed try in its footer.

import { useCallback, useEffect, useRef, useState } from 'react';
import { categoryById, displayName, indexTaxonomy, type Taxonomy } from '@/lib/categories';
import { defaultListWords } from './review-text';
import { VendorDefaultsSkeleton } from './LoadingSkeletons';
import { formatDay, plainNumber } from '@/lib/format';
import { Notice } from './TotalCaveats';
import { Why } from './Why';
import ConfirmSheet from './ConfirmSheet';
import { focusInsteadOf } from './Sheet';

type Shown = { id: string; name: string; category_id: string; since: string; agree: number; set_at: string };

/** A calendar day mid sentence: "today", "Oct 5", "Oct 5, 2025". */
function day(iso: string): string {
  return formatDay(iso, { sentence: true });
}

export default function VendorDefaultsCard({ taxonomy, onChanged }: { taxonomy: Taxonomy | null; onChanged: () => void }) {
  const [defaults, setDefaults] = useState<Shown[] | null>(null);
  const [problem, setProblem] = useState<{ error: string; repairable: boolean } | null>(null);
  const [error, setError] = useState<string | null>(null);
  // A load that failed (not a 409, which says what it couldn't read): said,
  // with a way to try again, never a spinner left turning.
  const [loadError, setLoadError] = useState<string | null>(null);
  const [confirming, setConfirming] = useState(false);
  // What a refused or unreached repair said, kept in its sheet's footer.
  const [repairError, setRepairError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // Where focus goes once the repair's button has gone with the damage: the
  // card's title, which is still there whatever the list then holds.
  const heading = useRef<HTMLHeadingElement>(null);

  const load = useCallback(async () => {
    try {
      const res = await fetch('/api/vendor-defaults');
      const data = await res.json().catch(() => null);
      if (res.ok && Array.isArray(data?.defaults)) {
        setDefaults(data.defaults);
        setProblem(null);
        setLoadError(null);
      } else if (res.status === 409) {
        setProblem({ error: data?.error ?? 'Your merchants’ default categories could not be read.', repairable: data?.repairable === true });
        setLoadError(null);
      } else setLoadError(data?.error ?? 'Could not load your defaults.');
    } catch {
      setLoadError('Could not reach the server.');
    }
  }, []);
  useEffect(() => {
    void load();
  }, [load]);

  /** Clears one merchant's default; what went wrong is said on the card. */
  const clear = async (id: string) => {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch('/api/vendor-defaults', { method: 'DELETE', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id }) });
      if (!res.ok && res.status !== 404) {
        const data = await res.json().catch(() => null);
        setError(data?.error ?? 'Could not change your defaults. Please try again.');
      }
      await load();
      onChanged();
    } catch {
      setError('Could not reach the server.');
    } finally {
      setBusy(false);
    }
  };

  /** Removes the damaged defaults, once confirmed. A failure stays in the
   *  sheet; once done, the list is read again before the sheet closes, so
   *  the sheet closes onto what is there now. */
  const repair = async () => {
    setBusy(true);
    setRepairError(null);
    try {
      const res = await fetch('/api/vendor-defaults', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'repair', confirm: true }) });
      if (!res.ok) {
        const data = await res.json().catch(() => null);
        setRepairError(data?.error ?? 'Could not change your defaults. Please try again.');
        return;
      }
      await load();
      setConfirming(false);
      onChanged();
    } catch {
      setRepairError('Could not reach the server.');
    } finally {
      setBusy(false);
    }
  };

  const ix = taxonomy ? indexTaxonomy(taxonomy) : null;
  const nameOf = (id: string) => {
    const c = ix ? categoryById(ix, id) : null;
    return c ? displayName(c.name) : 'a category that no longer exists';
  };

  return (
    <>
      <div className="card stack">
        <div className="card-header">
          <h2 ref={heading} tabIndex={-1}>
            Defaults
          </h2>
          {defaults && defaults.length > 0 && <span className="badge">{plainNumber(defaults.length)}</span>}
        </div>
        {problem ? (
          <>
            <Notice level="caution">{problem.error} None files a transaction until they can be.</Notice>
            {problem.repairable && (
              <div className="btn-row">
                <button
                  type="button"
                  className="btn secondary"
                  onClick={(e) => {
                    focusInsteadOf(e.currentTarget, () => heading.current);
                    setRepairError(null);
                    setConfirming(true);
                  }}
                >
                  Remove the damaged defaults…
                </button>
              </div>
            )}
          </>
        ) : defaults === null ? (
          loadError ? (
            <>
              <Notice level="caution">{loadError}</Notice>
              <div className="btn-row">
                <button type="button" className="btn secondary" onClick={() => void load()}>
                  Try again
                </button>
              </div>
            </>
          ) : (
            <VendorDefaultsSkeleton />
          )
        ) : defaults.length === 0 ? (
          <p className="empty-note">
            No defaults yet. When two of your last three categorizations of a merchant agree, Nya files its new transactions under that category, unless a rule or you give one another.
          </p>
        ) : (
          <>
            <p className="helper">Each files a merchant’s new transactions that a rule or you haven’t given a category.</p>
            <Why label="How defaults work">
              <p>
                It changes when two of your last three categorizations agree on another, from that day on: what it filed before stays. Clearing one puts what it filed back where your rules
                and the bank file it.
              </p>
            </Why>
            {/* Each row is words, with Clear beside it, never inside it. */}
            <ul className="list-rows vendor-defaults">
              {defaults.map((d) => (
                <li key={d.id}>
                  <div className="list-row">
                    <span className="list-row-text">
                      <span className="list-row-title">
                        {d.name || 'A merchant'} → {nameOf(d.category_id)}
                      </span>
                      <span className="list-row-sub">{defaultListWords(d, day)}</span>
                    </span>
                  </div>
                  <button
                    type="button"
                    className="btn secondary"
                    disabled={busy}
                    onClick={() => void clear(d.id)}
                    aria-label={`Clear the default for ${d.name || 'this merchant'}`}
                  >
                    Clear
                  </button>
                </li>
              ))}
            </ul>
          </>
        )}
        {error && (
          <Notice level="critical" role="alert">
            {error}
          </Notice>
        )}
      </div>
      <ConfirmSheet
        open={confirming}
        title="Remove the damaged defaults"
        action="Remove them"
        busyAction="Removing…"
        danger
        busy={busy}
        error={repairError}
        onConfirm={() => void repair()}
        onCancel={() => {
          setConfirming(false);
          setRepairError(null);
        }}
      >
        <p>
          Remove your merchants’ default categories that can’t be read? It can’t be undone. Nya sets new ones as you categorize, when two of your last three categorizations of a merchant
          agree.
        </p>
      </ConfirmSheet>
    </>
  );
}
