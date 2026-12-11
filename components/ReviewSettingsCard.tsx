'use client';

// The review queue's settings, in Settings, Transactions (lib/review-store.ts): turning it
// on, from today or a little before (never years of history), or off, which
// keeps every approval; when its records can't be read, removing only the
// damaged ones, once the person confirms (settings a later release wrote are
// kept as they are, and said so); and, as approvals near the most Nya keeps
// (MAX_APPROVALS), forgetting the oldest to make room, once confirmed. Each
// confirmation is a sheet (components/ConfirmSheet.tsx) that keeps a failed
// try in its footer; what was done is said on the card, with focus on it.
// While the queue is on, the switch for the Activity tab's keys too
// (components/activity-keys.ts): here it is always within reach, a keyboard
// or none, as the keys' own help isn't once they are off.

import { useEffect, useRef, useState } from 'react';
import type { ReviewControls } from './review-state';
import { setActivityKeys, useActivityKeys } from './activity-keys';
import { localDate } from '@/lib/local-date';
import { formatDay, plainNumber } from '@/lib/format';
import { Notice } from './TotalCaveats';
import { Why } from './Why';
import RadioRows from './RadioRows';
import ConfirmSheet from './ConfirmSheet';

/** The first days the queue can start from, as offered: today, a week back,
 *  a month back (lib/review-layer.ts MAX_SINCE_DAYS). */
export function startChoices(today: string): { value: string; label: string }[] {
  const back = (n: number) => {
    const d = new Date(`${today}T12:00:00`);
    d.setDate(d.getDate() - n);
    return localDate(d);
  };
  return [
    { value: today, label: 'New transactions from today' },
    { value: back(7), label: 'And those of the last 7 days' },
    { value: back(30), label: 'And those of the last 30 days' },
  ];
}

/** How many approvals are kept, of how many at most, and how many making
 *  room forgets (GET /api/review). */
export type ApprovalRoom = { kept: number; max: number; room: number };

/** Whether to offer making room: once what is kept comes within one room of
 *  the most kept, so it is there before approving is refused. */
export function nearFull(a: ApprovalRoom | null): boolean {
  return !!a && a.kept >= a.max - a.room;
}

/** A calendar day mid sentence: "today", "Oct 5", "Oct 5, 2025". */
function day(iso: string): string {
  return formatDay(iso, { sentence: true });
}

const count = (n: number) => plainNumber(n);

export default function ReviewSettingsCard({ review, toReview }: { review: ReviewControls; toReview: number }) {
  const today = localDate();
  const choices = startChoices(today);
  const [since, setSince] = useState(today);
  // Newly enabled queues default to skipping transfers and waiting for posted charges.
  const [skipTransfers, setSkipTransfers] = useState(true);
  const [postedOnly, setPostedOnly] = useState(true);
  const [confirming, setConfirming] = useState<'repair' | 'room' | null>(null);
  // What a confirmed repair or making room did, said on the card with focus
  // on it (a new object each time, so the same words are focused again).
  const [done, setDone] = useState<{ words: string } | null>(null);
  // What a refused or unreached try said, kept in its sheet's footer.
  const [failed, setFailed] = useState<string | null>(null);
  const [repairing, setRepairing] = useState(false);
  const [askedSettings, setAskedSettings] = useState(false);
  const [askedRoom, setAskedRoom] = useState(0);
  const doneLine = useRef<HTMLDivElement>(null);
  // What only this card asks the server: how many approvals are kept, and
  // whether settings that can't be read are damaged (removable) or a later
  // release's (kept); and a load that failed, said rather than left disabled.
  const [room, setRoom] = useState<ApprovalRoom | null>(null);
  const [settingsRepairable, setSettingsRepairable] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [reads, setReads] = useState(0);
  const view = review.view;
  const keysOn = useActivityKeys();
  const viewRef = useRef(view);
  viewRef.current = view;
  // Once done, focus goes to what was done (after the sheet hands focus back
  // to the button that opened it, which may be gone by then).
  useEffect(() => {
    if (done) doneLine.current?.focus({ preventScroll: true });
  }, [done]);

  // The queue's state comes with the transactions; taken from here when this
  // card opens before they have loaded.
  const { accept } = review;
  useEffect(() => {
    let gone = false;
    fetch('/api/review')
      .then(async (res) => {
        const data = await res.json().catch(() => null);
        if (gone) return;
        if (res.ok && data?.review) {
          setLoadError(null);
          setRoom(data.approvals ?? null);
          if (!viewRef.current) accept({ ...data.review, unread: false, unknown: 0 });
        } else if (res.status === 409) {
          setLoadError(null);
          setSettingsRepairable(data?.repairable === true);
          if (!viewRef.current) accept({ on: false, since: null, unread: true, unknown: 0 });
        } else if (!viewRef.current) setLoadError(data?.error ?? 'Could not load the review queue. Please try again.');
      })
      .catch(() => {
        if (!gone && !viewRef.current) setLoadError('Could not reach the server.');
      });
    return () => {
      gone = true;
    };
  }, [accept, reads]);

  const post = async (body: unknown) => {
    const res = await fetch('/api/review', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    return { res, data: await res.json().catch(() => null) };
  };

  const repair = async () => {
    setRepairing(true);
    setFailed(null);
    try {
      const { res, data } = await post({ action: 'repair', confirm: true });
      if (!res.ok) {
        setFailed(data?.error ?? 'Could not delete them. Please try again.');
        return;
      }
      setDone({
        words:
          data.unrecognised > 0
            ? `Deleted what was damaged. ${data.unrecognised === 1 ? 'One record was' : `${data.unrecognised} records were`} saved by a newer version of Nya and kept as they are.`
            : 'Deleted what was damaged.',
      });
      setConfirming(null);
      // Read again: what the settings were, if they weren't the damaged part.
      accept(null);
      setReads((n) => n + 1);
    } catch {
      setFailed('Could not reach the server.');
    } finally {
      setRepairing(false);
    }
  };

  const makeRoom = async () => {
    setRepairing(true);
    setFailed(null);
    try {
      const { res, data } = await post({ action: 'make-room', confirm: true });
      if (!res.ok) {
        setFailed(data?.error ?? 'Could not forget them. Please try again.');
        return;
      }
      setDone({
        words:
          data.removed === 0
            ? 'There were none to forget.'
            : `Forgot ${count(data.removed)} approvals${data.through ? `, made up to ${day(String(data.through).slice(0, 10))}` : ''}. Their transactions stay, filed as ones you never approved are.`,
      });
      setConfirming(null);
      setReads((n) => n + 1);
      review.refresh();
    } catch {
      setFailed('Could not reach the server.');
    } finally {
      setRepairing(false);
    }
  };

  /** Opens a confirmation, with nothing said yet in its footer. What it
   *  asks is kept as it was asked while the sheet slides out: which repair
   *  (the settings' while they can't be read, else the approvals'), and how
   *  many approvals making room forgets. */
  const ask = (which: 'repair' | 'room') => {
    setFailed(null);
    if (which === 'repair') setAskedSettings(!!view?.unread);
    else setAskedRoom(room?.room ?? 0);
    setConfirming(which);
  };
  const cancel = () => {
    setConfirming(null);
    setFailed(null);
  };

  return (
    <>
      <div className="card stack">
        <div className="card-header">
          <h2>Review queue</h2>
          {/* Nothing until the queue's state is known: settings that can't be
              read say so below, never "Off". */}
          {view && !view.unread && <span className={view.on ? 'badge accent' : 'badge'}>{view.on ? 'On' : 'Off'}</span>}
        </div>
        {view?.unread ? (
          settingsRepairable ? (
            <>
              <Notice level="caution">Your review queue’s settings couldn’t be read, so nothing is marked to review until they can be.</Notice>
              <div className="btn-row">
                <button type="button" className="btn secondary" onClick={() => ask('repair')}>
                  Delete the damaged settings…
                </button>
              </div>
            </>
          ) : (
            <Notice level="caution">
              Your review queue’s settings couldn’t be read (a newer version of Nya may have saved them), so nothing is marked to review until they can be. They are kept as they are.
            </Notice>
          )
        ) : view?.on ? (
          <>
            <p className="helper">
              Transactions from {view.since ? day(view.since) : 'the day you turned it on'} on wait for you to approve them on the Activity tab:{' '}
              {toReview === 0 ? 'nothing is waiting now' : `${toReview} waiting now`}.
            </p>
            <Why label="How the review queue works">
              <p>
                An approved transaction keeps the category you approved it under until you change it: what a rule, a default or the bank would file it under is offered instead. A new
                amount from the bank puts it back here, still under that category.
              </p>
            </Why>
            <div className="btn-row">
              <button type="button" className="btn secondary" disabled={review.saving} onClick={() => void review.turn(false)}>
                Turn off
              </button>
            </div>
            <p className="helper">Turning it off keeps your approvals.</p>
            <div className="check-rows">
              <label className="check-row">
                <input
                  type="checkbox"
                  checked={view.skip_transfers === true}
                  disabled={review.saving}
                  onChange={(e) => void review.updateOptions({ skip_transfers: e.target.checked })}
                />
                <span className="check-row-text">
                  <span className="check-row-title">Skip transfers and loan payments</span>
                </span>
              </label>
              <label className="check-row">
                <input
                  type="checkbox"
                  checked={view.posted_only === true}
                  disabled={review.saving}
                  onChange={(e) => void review.updateOptions({ posted_only: e.target.checked })}
                />
                <span className="check-row-text">
                  <span className="check-row-title">Wait until pending transactions post</span>
                </span>
              </label>
              {/* Never disabled: the keys can always be turned off (WCAG 2.1.4). */}
              <label className="check-row review-keys-switch">
                <input type="checkbox" checked={keysOn} onChange={(e) => setActivityKeys(e.target.checked)} />
                <span className="check-row-text">
                  <span className="check-row-title">Keyboard shortcuts on the Activity tab (R review, N filter, Shift+A approve, U undo), on this device</span>
                </span>
              </label>
            </div>
          </>
        ) : (
          <>
            <p className="helper">Approve new transactions as they arrive, one at a time or all at once.</p>
            <Why label="How the review queue works">
              <p>
                An approved transaction keeps the category you approved it under until you change it; one approved without a category takes the one a rule or a default gives it
                later.
              </p>
            </Why>
            <RadioRows legend="Start from" name="review-since" options={choices.map((c) => ({ value: c.value, name: c.label }))} value={since} onChange={setSince} />
            {/* Drafts until Turn on sends them. */}
            <div className="check-rows">
              <label className="check-row">
                <input type="checkbox" checked={skipTransfers} onChange={(e) => setSkipTransfers(e.target.checked)} />
                <span className="check-row-text">
                  <span className="check-row-title">Skip transfers and loan payments</span>
                </span>
              </label>
              <label className="check-row">
                <input type="checkbox" checked={postedOnly} onChange={(e) => setPostedOnly(e.target.checked)} />
                <span className="check-row-text">
                  <span className="check-row-title">Wait until pending transactions post</span>
                </span>
              </label>
            </div>
            {loadError && (
              <>
                <Notice level="caution">{loadError}</Notice>
                <div className="btn-row">
                  <button type="button" className="btn secondary" onClick={() => setReads((n) => n + 1)}>
                    Try again
                  </button>
                </div>
              </>
            )}
            <div className="btn-row">
              <button
                type="button"
                className="btn"
                disabled={review.saving || !view}
                onClick={() => void review.turn(true, since, { skip_transfers: skipTransfers, posted_only: postedOnly })}
              >
                Turn on
              </button>
            </div>
          </>
        )}
        {!view?.unread && (view?.unknown ?? 0) > 0 && (
          <>
            <Notice level="caution">
              Your approval of {view!.unknown === 1 ? '1 transaction' : `${view!.unknown} transactions`} couldn’t be read, so whether {view!.unknown === 1 ? 'it needs' : 'they need'} review
              isn’t known. Damaged ones can be deleted, which puts those transactions back in the queue; any saved by a newer version of Nya are kept.
            </Notice>
            <div className="btn-row">
              <button type="button" className="btn secondary" onClick={() => ask('repair')}>
                Delete the damaged approvals…
              </button>
            </div>
          </>
        )}
        {nearFull(room) && (
          <>
            <Notice level="caution">
              You have {count(room!.kept)} approvals. Nya keeps up to {count(room!.max)}, and past that approving is refused until you make room by forgetting the oldest.
            </Notice>
            <div className="btn-row">
              <button type="button" className="btn secondary" onClick={() => ask('room')}>
                Forget the {count(room!.room)} oldest…
              </button>
            </div>
          </>
        )}
        {done && (
          <Notice level="done" role="status" ref={doneLine} tabIndex={-1}>
            {done.words}
          </Notice>
        )}
        {review.error && (
          <Notice level="critical" role="alert">
            {review.error}
          </Notice>
        )}
      </div>
      <ConfirmSheet
        open={confirming === 'repair'}
        title={askedSettings ? 'Delete the damaged settings' : 'Delete the damaged approvals'}
        action="Delete what’s damaged"
        busyAction="Deleting…"
        danger
        busy={repairing}
        error={confirming === 'repair' ? failed : null}
        onConfirm={() => void repair()}
        onCancel={cancel}
      >
        <p>
          {askedSettings
            ? 'Delete your review queue’s settings that can’t be read, and any approval that can’t be read? It can’t be undone. Nothing that can be read is lost.'
            : 'Delete the approvals that can’t be read? It can’t be undone. Their transactions go back in the queue; any saved by a newer version of Nya are kept.'}
        </p>
      </ConfirmSheet>
      <ConfirmSheet
        open={confirming === 'room'}
        title="Forget the oldest approvals"
        action="Forget them"
        busyAction="Forgetting…"
        danger
        busy={repairing}
        error={confirming === 'room' ? failed : null}
        onConfirm={() => void makeRoom()}
        onCancel={cancel}
      >
        <p>
          Forget your {count(askedRoom)} oldest approvals? Their transactions stay, filed as ones you never approved are, by your rules, your defaults and the bank, so
          some may show another category, and those from the queue’s first day on wait for review again. It can’t be undone.
        </p>
      </ConfirmSheet>
    </>
  );
}
