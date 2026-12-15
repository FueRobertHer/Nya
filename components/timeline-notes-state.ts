'use client';

// The chart's notes (lib/timeline-notes.ts) as the dashboard reads them, apart
// from their sheet (components/TimelineNotes.tsx) so the Net worth card's
// markers and count come with Home while the sheet's code comes when it first
// opens (components/LazySheets.tsx). TimelineNotes re-exports them.

import { useCallback, useEffect, useState } from 'react';

export type TimelineNote = { id: string; date: string; text: string; kind: 'auto' | 'user'; account_id?: string };

/** The notes, read again whenever `refreshKey` changes (a reload). */
export function useTimelineNotes(refreshKey: unknown) {
  const [notes, setNotes] = useState<TimelineNote[]>([]);
  const [problem, setProblem] = useState<string | null>(null);
  const [tick, setTick] = useState(0);
  const reload = useCallback(() => setTick((t) => t + 1), []);
  useEffect(() => {
    let live = true;
    fetch('/api/timeline-notes')
      .then(async (res) => {
        const data = await res.json().catch(() => null);
        if (!live) return;
        if (!res.ok || !Array.isArray(data?.notes)) {
          // What the chart showed before is no longer known to be right.
          setNotes([]);
          setProblem('Your notes couldn’t be read just now, so the chart shows none.');
          return;
        }
        setNotes(data.notes);
        const flawed = (data.unreadable_ids?.length ?? 0) + (data.unrecognised_ids?.length ?? 0);
        setProblem(flawed > 0 ? `${flawed === 1 ? 'One note' : `${flawed} notes`} couldn’t be read, so ${flawed === 1 ? 'it isn’t' : 'they aren’t'} shown.` : null);
      })
      .catch(() => {
        if (!live) return;
        setNotes([]);
        setProblem('Your notes couldn’t be read just now, so the chart shows none.');
      });
    return () => {
      live = false;
    };
  }, [refreshKey, tick]);
  return { notes, problem, reload };
}
