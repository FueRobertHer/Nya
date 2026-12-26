'use client';

// The other ways to see the period's spending, under Top spending in its card
// on the Activity tab (#400): by tag (#40), by place, and online or in store.
// Each is one row that says its answer closed (the most, or both amounts), and
// tag and place open to their bars. A way with one thing in it is only its
// line, since one bar compares nothing, and a way with nothing isn't shown.
//
// Every figure follows the rule every total on the tab does (lib/spending.ts):
// in the tab's one currency, with transfers, loan payments and what is excluded
// or hidden left out. Each transaction adds to its tag exactly what it adds to
// its category (lib/tag-totals.ts); one with two tags counts under both, which
// the open row says.

import { useId, useMemo, useState, type ReactNode } from 'react';
import { formatMoney } from '@/lib/format';
import { spendingByTag, type TaggedRow } from '@/lib/tag-totals';
import { shownColor, type Tag } from '@/lib/tags';
import { Masked } from './HideAmounts';

/** How many tags an open row shows before Show all. */
export const TAGS_SHOWN = 5;

/** One bar of a way: its name as words, and as drawn where that differs. */
type Bar = { key: string; name: string; drawn?: ReactNode; spent: number; hint?: string };

export default function SpendingWays({
  txns,
  tags,
  places,
  online,
  inStore,
  currency,
}: {
  txns: readonly TaggedRow[];
  tags: readonly Tag[];
  /** The top places with what was spent in each, most first. */
  places: readonly (readonly [string, number])[];
  online: number;
  inStore: number;
  currency: string | null;
}) {
  const byTag = useMemo(() => {
    const byId = new Map(tags.map((t) => [t.id, t]));
    return spendingByTag(txns, () => true, currency).flatMap((s): Bar[] => {
      const tag = byId.get(s.tag);
      if (!tag) return [];
      return [
        {
          key: tag.id,
          name: tag.name,
          drawn: <span className={`tag-chip tag-${shownColor(tag.color)}`}>{tag.name}</span>,
          spent: s.spent,
          hint: `${s.transactions} transaction${s.transactions === 1 ? '' : 's'}`,
        },
      ];
    });
  }, [txns, tags, currency]);
  const overlapping = txns.some((t) => (t.tags?.length ?? 0) > 1);
  const channels = online > 0 || inStore > 0;
  if (byTag.length === 0 && places.length === 0 && !channels) return null;
  return (
    <ul className="list-rows spending-ways">
      <Way title="By tag" bars={byTag} currency={currency} cap={TAGS_SHOWN}>
        {overlapping && <p className="chart-note">A transaction with more than one tag counts under each, so these can add up to more than you spent.</p>}
      </Way>
      <Way title="By place" bars={places.map(([name, spent]) => ({ key: name, name, spent }))} currency={currency} />
      {channels && (
        <li>
          <div className="list-row">
            <span className="list-row-text">
              <span className="list-row-title">Online or in store</span>
              <span className="list-row-sub">
                Online <Masked>{formatMoney(online, currency)}</Masked> · In store <Masked>{formatMoney(inStore, currency)}</Masked>
              </span>
            </span>
          </div>
        </li>
      )}
    </ul>
  );
}

/** One way: a line when it has one thing, else a row that opens to its bars. */
function Way({ title, bars, currency, cap = Infinity, children }: { title: string; bars: readonly Bar[]; currency: string | null; cap?: number; children?: ReactNode }) {
  const [open, setOpen] = useState(false);
  const [all, setAll] = useState(false);
  const id = useId();
  if (bars.length === 0) return null;
  const [most] = bars;
  const text = (
    <span className="list-row-text">
      <span className="list-row-title">{title}</span>
      <span className="list-row-sub">
        {bars.length > 1 && 'Most: '}
        {most.name} <Masked>{formatMoney(most.spent, currency)}</Masked>
      </span>
    </span>
  );
  if (bars.length === 1) {
    return (
      <li>
        <div className="list-row" title={most.hint}>
          {text}
        </div>
      </li>
    );
  }
  return (
    <li>
      <button type="button" className="list-row" aria-expanded={open} aria-controls={open ? id : undefined} onClick={() => setOpen((o) => !o)}>
        {text}
        <svg className={`section-chevron${open ? ' open' : ''}`} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="m6 9 6 6 6-6" />
        </svg>
      </button>
      {open && (
        <div className="spending-way-body" id={id}>
          <div className="cat-list">
            {(all ? bars : bars.slice(0, cap)).map((b) => (
              <div className="cat-row" key={b.key} title={b.hint}>
                <span className="cat-name">{b.drawn ?? b.name}</span>
                <div className="cat-track">
                  <div className="cat-bar" style={{ width: `${(b.spent / most.spent) * 100}%` }} />
                </div>
                <span className="cat-val">
                  <Masked>{formatMoney(b.spent, currency)}</Masked>
                </span>
              </div>
            ))}
          </div>
          {bars.length > cap && (
            <div className="btn-row">
              <button type="button" className="btn ghost" aria-expanded={all} onClick={() => setAll((a) => !a)}>
                {all ? `Show the top ${cap}` : `Show all ${bars.length}`}
              </button>
            </div>
          )}
          {children}
        </div>
      )}
    </li>
  );
}
