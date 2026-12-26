'use client';

// The runway as two lines (lib/report/runway.ts): the cash going forward
// without income and with it, in the house style of ForecastChart and
// NetWorthChart: dependency-free inline SVG, a readout row above the plot
// instead of a floating tooltip, scrubbed by pointer or read by the keys
// (components/chart-keys.ts). Both lines are dashed
// throughout, as every estimate is drawn: only the first point, the cash now,
// is measured. Zero is drawn when either line comes near it, and the day each
// runs out is marked. No gridlines and no money on the plot: the readout has
// the figures (on paper, a line of words says where both end), and the legend
// under it names each line. Every point of both lines sits behind "Show as a
// table", for anyone who can't read them.

import { useMemo, useState, type PointerEvent } from 'react';
import type { RunwayProjection } from '@/lib/report/runway';
import { formatMoney, spoken } from '@/lib/format';
import { Masked } from './HideAmounts';
import { LegendLine } from './LegendLine';
import { reportDay } from './ReportView';
import { keysHelp, useChartKeys } from './chart-keys';
import { FALLBACK_WIDTH, readoutClass, useDrawnWidth } from './drawn-width';

// Drawn at its own width (components/drawn-width.ts), in the shape it had
// on its fixed 340 by 150 viewBox.
const ASPECT = 150 / FALLBACK_WIDTH;
const PAD_LEFT = 8;
const PAD_RIGHT = 10;
// Room over the lines' top for a mark's ring.
const PAD_TOP = 8;
const PAD_BOTTOM = 20;
// The two lines differ by dash as well as color: gold and coral are close
// in lightness. Round caps lengthen each dash by the stroke's width, so
// "0 4" draws dots.
const WITH_DASH = '5 4';
const WITHOUT_DASH = '0 4';

/** Whole days from one calendar day to another. */
const daysBetween = (from: string, to: string) => Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);

export default function RunwayChart({ projection, currency }: { projection: RunwayProjection; currency: string | null }) {
  const [drawnRef, W] = useDrawnWidth<SVGSVGElement>();
  const H = Math.round(W * ASPECT);
  const [active, setActive] = useState<number | null>(null);
  // The table renders its rows only while it is open.
  const [tableOpen, setTableOpen] = useState(false);
  const points = projection.chart;
  const today = points[0].date;
  const days = (date: string) => daysBetween(today, date);
  const spanDays = Math.max(1, days(points[points.length - 1].date));

  const geo = useMemo(() => {
    const days = (date: string) => daysBetween(points[0].date, date);
    const values = points.flatMap((p) => [p.without, p.with]);
    let lo = Math.min(...values);
    let hi = Math.max(...values);
    const span = hi - lo || Math.max(Math.abs(hi), 1);
    const showZero = 0 >= lo - span * 0.2 && 0 <= hi + span * 0.2;
    if (showZero) {
      lo = Math.min(lo, 0);
      hi = Math.max(hi, 0);
    }
    const pad = (hi - lo || Math.max(Math.abs(hi), 1)) * 0.08;
    const bottom = lo - pad;
    const top = hi + pad;
    const x = (d: number) => PAD_LEFT + (d / spanDays) * (W - PAD_LEFT - PAD_RIGHT);
    const y = (v: number) => PAD_TOP + (1 - (v - bottom) / (top - bottom)) * (H - PAD_TOP - PAD_BOTTOM);
    const path = (key: 'without' | 'with') => points.map((p, k) => `${k === 0 ? 'M' : 'L'}${x(days(p.date)).toFixed(1)},${y(p[key]).toFixed(1)}`).join('');
    return { x, y, without: path('without'), with: path('with'), showZero };
  }, [points, spanDays, W, H]);

  const { x, y, showZero } = geo;
  const marks = [
    { date: projection.without_income.runs_out, key: 'without' as const, color: 'var(--down)' },
    { date: projection.with_income.runs_out, key: 'with' as const, color: 'var(--data)' },
  ].filter((m): m is { date: string; key: 'without' | 'with'; color: string } => m.date !== null && points.some((p) => p.date === m.date));

  function scrub(e: PointerEvent<SVGSVGElement>) {
    const rect = e.currentTarget.getBoundingClientRect();
    const px = ((e.clientX - rect.left) / rect.width) * W;
    const d = ((px - PAD_LEFT) / (W - PAD_LEFT - PAD_RIGHT)) * spanDays;
    let best = 0;
    for (let k = 1; k < points.length; k++) if (Math.abs(days(points[k].date) - d) < Math.abs(days(points[best].date) - d)) best = k;
    setActive(best);
  }

  const shown = active === null ? null : points[active];
  const last = points[points.length - 1];
  const tone = (v: number) => (v < 0 ? 'var(--down)' : undefined);
  const keys = useChartKeys({
    count: points.length,
    active,
    setActive,
    rest: 0,
    say: (k) =>
      `${formatMoney(points[k].with, currency)} with income, ${formatMoney(points[k].without, currency)} without, ${points[k].date === today ? 'now' : `${reportDay(points[k].date)}, estimated`}`,
  });

  return (
    <div className="runway-chart">
      {/* Both figures on one line, or with room kept for a second, each keyed by its line's sample, and the
          day on its own: as tall at rest as on a day, so a scrub never moves
          the chart under the finger. */}
      <div className={readoutClass(W, [points.map((p) => p.with), points.map((p) => p.without)], (n) => formatMoney(n, currency))}>
        {shown ? (
          <>
            <span className="chart-readout-value chart-readout-keyed" style={{ color: tone(shown.with) }}>
              <LegendLine color="var(--data)" dash={WITH_DASH} />
              <span className="visually-hidden">With income: </span>
              <Masked>{formatMoney(shown.with, currency)}</Masked>
            </span>
            <span className="chart-readout-value chart-readout-keyed" style={{ color: tone(shown.without) }}>
              <LegendLine color="var(--down)" dash={WITHOUT_DASH} />
              <span className="visually-hidden">Without income: </span>
              <Masked>{formatMoney(shown.without, currency)}</Masked>
            </span>
            <span className="chart-readout-date">{shown.date === today ? 'now' : `${reportDay(shown.date)}, estimated`}</span>
          </>
        ) : (
          <>
            <span className="chart-readout-value">
              <Masked>{formatMoney(points[0].with, currency)}</Masked>
            </span>
            <span className="chart-readout-date">now</span>
          </>
        )}
      </div>
      {/* Paper has no readout to drag and no table to open: where both
          lines end, in words. The cash now is the report's own, over this. */}
      <p className="runway-print-figures">
        {reportDay(last.date)}, estimated: <Masked>{formatMoney(last.with, currency)}</Masked> with income,{' '}
        <Masked>{formatMoney(last.without, currency)}</Masked> without income.
      </p>

      <svg
        ref={drawnRef}
        className="chart-svg at-width"
        viewBox={`0 0 ${W} ${H}`}
        role="slider"
        {...keys.slider}
        aria-label={spoken(
          `Estimated cash from ${formatMoney(points[0].with, currency)} now to ${formatMoney(last.with, currency)} with income and ${formatMoney(last.without, currency)} without it on ${reportDay(last.date)}.`
        )}
        onPointerMove={scrub}
        onPointerDown={scrub}
        onPointerLeave={() => setActive(null)}
      >
        {showZero && <line x1={PAD_LEFT} x2={W - PAD_RIGHT} y1={y(0)} y2={y(0)} stroke="var(--down)" strokeOpacity={0.6} strokeWidth={1} />}
        <path d={geo.with} fill="none" stroke="var(--data)" strokeWidth={2} strokeDasharray={WITH_DASH} strokeLinejoin="round" strokeLinecap="round" />
        <path d={geo.without} fill="none" stroke="var(--down)" strokeWidth={2} strokeDasharray={WITHOUT_DASH} strokeLinejoin="round" strokeLinecap="round" />
        {marks.map((m) => {
          const p = points.find((q) => q.date === m.date)!;
          return <circle key={m.key} cx={x(days(m.date))} cy={y(p[m.key])} r={4} fill={m.color} stroke="var(--canvas)" strokeWidth={2} />;
        })}
        {shown && <line x1={x(days(shown.date))} x2={x(days(shown.date))} y1={PAD_TOP} y2={H - PAD_BOTTOM} stroke="var(--border-strong)" strokeWidth={1} />}
        <text className="chart-xlabel" x={PAD_LEFT} y={H - 6}>
          Now
        </text>
        <text className="chart-xlabel" x={W - PAD_RIGHT} y={H - 6} textAnchor="end">
          {reportDay(last.date)}
        </text>
      </svg>
      <p id={keys.helpId} className="visually-hidden">
        {keysHelp('point', 'now', 'now and the last day')}
      </p>
      <div className="chart-legend chart-legend-wrap">
        <span className="chart-legend-item">
          <LegendLine color="var(--data)" dash={WITH_DASH} />
          With income
        </span>
        <span className="chart-legend-item">
          <LegendLine color="var(--down)" dash={WITHOUT_DASH} />
          Without income
        </span>
        {showZero && (
          <span className="chart-legend-item">
            <LegendLine color="var(--down)" width={1} />
            Zero
          </span>
        )}
      </div>

      {/* Every point of both lines, for anyone who can't read them. Rows
          render only while it is open, and through Masked each time, so hide
          amounts masks them. */}
      <details className="plan-table-view" onToggle={(e) => setTableOpen(e.currentTarget.open)}>
        <summary>Show as a table</summary>
        {tableOpen && (
          <table>
            <caption>Every day after now is an estimate.</caption>
            <thead>
              <tr>
                <th scope="col">Day</th>
                <th scope="col" className="num">
                  With income
                </th>
                <th scope="col" className="num">
                  Without income
                </th>
              </tr>
            </thead>
            <tbody>
              {points.map((p) => (
                <tr key={p.date}>
                  <td>{p.date === today ? 'Now' : reportDay(p.date)}</td>
                  <td className="num">
                    <Masked>{formatMoney(p.with, currency)}</Masked>
                  </td>
                  <td className="num">
                    <Masked>{formatMoney(p.without, currency)}</Masked>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </details>
    </div>
  );
}
