'use client';

// Year by year's chart (the tax plan's T3): the balances by bucket from the start to
// the plan's end, stacked, each in the color Portfolio gives its bucket, with marks at
// your 59½, 65, Social Security's start and the RMD age. A mark's name goes on the
// first row where it clears those before it, so none is lost at 320px. No amount is
// written on the plot; the readout over it, the summary and the table say them, through
// spoken() and Masked. It is read by dragging or by the keys (components/chart-keys.ts),
// a year at a time: the total at an age, and each bucket's part of it keyed by its
// swatch in the legend. It rests on the end.

import { useMemo, useState, type PointerEvent } from 'react';
import { BUCKET_NAMES } from '@/lib/allocation/buckets';
import type { BucketBalances, DrawdownYear } from '@/lib/fire/drawdown';
import { spoken } from '@/lib/format';
import { BUCKET_COLORS } from './allocation-text';
import { keysHelp, useChartKeys } from './chart-keys';
import { FALLBACK_WIDTH, MIN_LABEL_GAP, labelWidth, useDrawnWidth } from './drawn-width';
import { Masked } from './HideAmounts';

const ASPECT = 130 / FALLBACK_WIDTH;
const PAD_X = 2;
const PAD_BOTTOM = 24;
const MARK_ROW = 14;

const LAYERS = [
  { key: 'taxable', slot: 'taxable' },
  { key: 'deferred', slot: 'tax-deferred' },
  { key: 'roth', slot: 'roth' },
  { key: 'hsa', slot: 'hsa' },
] as const;

/** `label` names it; `short` is what fits on an axis of ages. */
/** `spelled`: the mark in full, where words have the room a chart's label hasn't. */
export type DrawdownMark = { age: number; label: string; short: string; spelled?: string };

/** Each mark's row, the fewest the names need, in the marks' order. A name
 *  starts at `x` and its rule is at `at` (`x` unless the name was moved in
 *  from the right edge); the rule runs down from under its name through
 *  every row below. So a name goes on the first row where it clears the
 *  names beside it, no rule from a row above runs through it, and its own
 *  rule runs through no name below; where no row can do all three (a rule
 *  under a name moved in from the edge), the first that clears the names. */
const MARK_LABEL_GAP = MIN_LABEL_GAP + 8;

export function markRows(marks: readonly { x: number; label: string; at?: number }[]): number[] {
  const placed: { from: number; to: number; at: number; row: number }[] = [];
  const crosses = (at: number, from: number, to: number) => at > from - 1 && at < to + 1;
  return marks.map((m) => {
    const from = m.x;
    const to = m.x + labelWidth(m.label);
    const at = m.at ?? m.x;
    const clears = (row: number) => placed.every((p) => p.row !== row || from >= p.to + MARK_LABEL_GAP || p.from >= to + MARK_LABEL_GAP);
    const uncrossed = (row: number) => placed.every((p) => (p.row < row ? !crosses(p.at, from, to) : p.row > row ? !crosses(at, p.from, p.to) : true));
    const last = placed.length;
    let row = -1;
    for (let r = 0; r <= last && row < 0; r++) if (clears(r) && uncrossed(r)) row = r;
    if (row < 0) for (let r = 0; r <= last && row < 0; r++) if (clears(r)) row = r;
    placed.push({ from, to, at, row });
    return row;
  });
}

type Point = { age: number; balances: BucketBalances };

/** A year a point, its opening balances, then the last year's close. */
export function chartPoints(years: readonly DrawdownYear[]): Point[] {
  const points = years.map((y) => ({ age: y.age, balances: y.start }));
  const last = years[years.length - 1];
  if (last) points.push({ age: last.age + 1, balances: last.end });
  return points;
}

const totalOf = (b: BucketBalances) => b.taxable + b.deferred + b.roth + b.hsa;

export default function DrawdownChart({ years, marks, money }: { years: readonly DrawdownYear[]; marks: readonly DrawdownMark[]; money: (n: number) => string }) {
  const [drawnRef, W] = useDrawnWidth<SVGSVGElement>();
  const [active, setActive] = useState<number | null>(null);
  const points = useMemo(() => chartPoints(years), [years]);
  const first = points[0]?.age ?? 0;
  const last = points[points.length - 1]?.age ?? 1;
  const plotW = W - PAD_X * 2;
  const x = (age: number) => PAD_X + ((age - first) / Math.max(last - first, 1)) * plotW;
  // A name near the right edge ends there, and its row is found from where it starts.
  const shown = marks
    .filter((m) => m.age > first && m.age < last)
    .map((m) => ({ ...m, at: x(m.age), x: Math.min(x(m.age), W - PAD_X - labelWidth(m.label)) }));
  const rows = markRows(shown);
  const padTop = (rows.length > 0 ? Math.max(...rows) + 1 : 0) * MARK_ROW + 4;
  const H = Math.round(W * ASPECT) + padTop;
  const baseY = H - PAD_BOTTOM;
  const top = Math.max(1, ...points.map((p) => totalOf(p.balances))) * 1.05;
  const y = (v: number) => baseY - (Math.max(0, v) / top) * (baseY - padTop);

  // Each layer between the sum of those under it and the sum with it.
  const areas = LAYERS.map((layer, i) => {
    const under = LAYERS.slice(0, i);
    const low = (b: BucketBalances) => under.reduce((n, l) => n + b[l.key], 0);
    const upper = points.map((p) => `${x(p.age).toFixed(1)},${y(low(p.balances) + p.balances[layer.key]).toFixed(1)}`);
    const lower = [...points].reverse().map((p) => `${x(p.age).toFixed(1)},${y(low(p.balances)).toFixed(1)}`);
    const held = points.some((p) => p.balances[layer.key] >= 0.5);
    return { ...layer, held, d: `M${upper.join('L')}L${lower.join('L')}Z` };
  }).filter((a) => a.held);

  const end = points[points.length - 1];
  const start = points[0];
  const summary = start && end ? `Invested assets by tax bucket, ${money(totalOf(start.balances))} at ${start.age} and ${money(totalOf(end.balances))} at ${end.age}, at a steady growth.` : 'Invested assets by tax bucket.';
  const held = areas.map((a) => a.key);

  // Clamped: a pointer resting on the chart keeps its year while a change
  // shortens the plan under it.
  const lastAt = Math.max(0, points.length - 1);
  const at = Math.min(active ?? lastAt, lastAt);
  const read = points[at];
  const keys = useChartKeys({
    count: points.length,
    active: active === null ? null : at,
    setActive,
    say: (k) => `${money(totalOf(points[k].balances))} at ${points[k].age}${areas.map((a, n) => `${n === 0 ? ':' : ','} ${BUCKET_NAMES[a.slot]} ${money(points[k].balances[a.key])}`).join('')}`,
  });

  function scrub(e: PointerEvent<SVGSVGElement>) {
    const rect = e.currentTarget.getBoundingClientRect();
    const px = ((e.clientX - rect.left) / rect.width) * W;
    setActive(Math.max(0, Math.min(lastAt, Math.round(((px - PAD_X) / plotW) * lastAt))));
  }

  return (
    <div className="plan-path">
      {read && (
        <div className="chart-readout chart-readout-stable">
          <span className="chart-readout-value">
            <Masked>{money(totalOf(read.balances))}</Masked>
          </span>
          <span className="chart-readout-what">at {read.age}</span>
          <span className="chart-readout-date chart-readout-parts">
            {areas.map((a) => (
              <span key={a.key} className="chart-readout-keyed">
                <span className="alloc-swatch" style={{ background: BUCKET_COLORS[a.slot] }} aria-hidden="true" />
                <span className="visually-hidden">{BUCKET_NAMES[a.slot]}: </span>
                <Masked>{money(read.balances[a.key])}</Masked>
              </span>
            ))}
          </span>
        </div>
      )}
      <svg
        ref={drawnRef}
        className="chart-svg at-width"
        viewBox={`0 0 ${W} ${H}`}
        role="slider"
        {...keys.slider}
        aria-label={spoken(summary)}
        onPointerMove={scrub}
        onPointerDown={scrub}
        onPointerLeave={() => setActive(null)}
      >
        {areas.map((a) => (
          <path key={a.key} d={a.d} fill={BUCKET_COLORS[a.slot]} />
        ))}
        <line x1={PAD_X} x2={W - PAD_X} y1={baseY} y2={baseY} stroke="var(--border-subtle)" strokeWidth={1} />
        {shown.map((m, i) => (
          <g key={m.label}>
            <line x1={m.at} x2={m.at} y1={(rows[i] + 1) * MARK_ROW} y2={baseY} stroke="var(--text-3)" strokeWidth={1} />
            <text className="chart-xlabel" x={m.x} y={(rows[i] + 1) * MARK_ROW - 3}>
              {m.label}
            </text>
          </g>
        ))}
        {read && active !== null && <line x1={x(read.age)} x2={x(read.age)} y1={padTop} y2={baseY} stroke="var(--text-1)" strokeWidth={1} />}
        {read && <circle cx={x(read.age)} cy={y(totalOf(read.balances))} r={4} fill="var(--text-1)" stroke="var(--surface)" strokeWidth={2} />}
        <text className="chart-xlabel" x={PAD_X} y={H - 6}>
          {first}
        </text>
        <text className="chart-xlabel" x={W - PAD_X} y={H - 6} textAnchor="end">
          {last}
        </text>
      </svg>
      <p id={keys.helpId} className="visually-hidden">
        {keysHelp('year', 'the end', 'the start and the end')}
      </p>
      <div className="chart-legend chart-legend-wrap">
        {areas.map((a) => (
          <span key={a.key} className="chart-legend-item">
            <span className="alloc-swatch" style={{ background: BUCKET_COLORS[a.slot] }} aria-hidden="true" />
            {BUCKET_NAMES[a.slot]}
          </span>
        ))}
      </div>
      <details className="plan-table-view">
        <summary>Show as a table</summary>
        <div className="plan-table-scroll">
          <table>
            <caption className="visually-hidden">Invested assets by tax bucket, by age</caption>
            <thead>
              <tr>
                <th scope="col">Age</th>
                {LAYERS.filter((l) => held.includes(l.key)).map((l) => (
                  <th key={l.key} scope="col" className="num">
                    {BUCKET_NAMES[l.slot]}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {points.map((p) => (
                <tr key={p.age}>
                  <td>{p.age}</td>
                  {LAYERS.filter((l) => held.includes(l.key)).map((l) => (
                    <td key={l.key} className="num">
                      <Masked>{money(p.balances[l.key])}</Masked>
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
    </div>
  );
}
