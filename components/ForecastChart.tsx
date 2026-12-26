'use client';

// The cash forecast as a line (lib/forecast.ts), in the house style of
// MonthFlowChart and NetWorthChart: dependency-free inline SVG, a readout row
// above the plot instead of a floating tooltip, scrubbed by pointer. It starts
// at the balance now; each day then has two points, its low (once its money
// out is counted, before its money in) halfway through it and its end, so a
// day with rent and pay both expected shows the dip it may hold. The line is
// dashed throughout, as the net-worth chart draws its estimated stretch: every
// point after the first is an estimate. Zero and the low-balance warning are
// drawn when the line comes near them, and the lowest point is marked. With a
// what-if, its line is drawn over the forecast's in --text-2 dots (look and
// feel, step 4: not the warning colour, which is close to gold), and the
// readout gives both, each keyed by its line's sample. It is drawn at its own width
// (components/drawn-width.ts), in the shape it has always had, so its text is
// the 12px it says on a phone and on a wide card; the card's chart and the
// what-if sheet's each measure their own.
//
// No gridlines and no money on the plot (the screen review after step 5, as
// every net worth chart): the readout says the lowest point or the day under
// the finger, the label says where it starts, ends and dips, and every day
// is behind "Show as a table". Every line and rule drawn is named in the
// legend under the plot, never on it, where the line would cover the name,
// and never with an amount (the card's Warns below row says it).
// The line stays dashed: a forecast is all estimate, and says so.
//
// The plot is read by the keys too (components/chart-keys.ts): from the
// lowest, the arrows move the readout a day's end at a time, and Escape goes
// back to the lowest.

import { useMemo, useState, type PointerEvent } from 'react';
import type { Forecast } from '@/lib/forecast';
import { formatDay, formatMoney, onDay, signedMoney, spoken } from '@/lib/format';
import { shownName } from '@/lib/merchant-name';
import { Masked } from './HideAmounts';
import { FALLBACK_WIDTH, readoutClass, useDrawnWidth } from './drawn-width';
import { LegendLine } from './LegendLine';
import { keysHelp, useChartKeys } from './chart-keys';

/** Its height for its width: 150 to 340, the shape it has always had. */
const ASPECT = 150 / FALLBACK_WIDTH;
const PAD_LEFT = 8;
const PAD_RIGHT = 10;
// Room over the line's top for its dot's ring.
const PAD_TOP = 8;
// Room under the baseline for the 12px dates.
const PAD_BOTTOM = 24;
// The forecast in gold (--data) dashes; a what-if in --text-2 dots, by dash as well
// as color (--warn is for caution, and is close to gold). Round caps
// lengthen each dash by the stroke's width, so "0 4" draws dots.
const MAIN = { color: 'var(--data)', dash: '5 4' };
const ALT = { color: 'var(--text-2)', dash: '0 4' };
/** A day mid sentence: "today", "Nov 28", "Jan 3, 2027" (lib/format.ts formatDay). */
export function fmtDay(iso: string): string {
  return formatDay(iso, { sentence: true });
}

/** The axis's last day, "Nov 28", as a chart's axis names it. */
const axisDay = (iso: string) => new Date(`${iso}T00:00:00`).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });

export default function ForecastChart({
  forecast,
  whatIf = null,
  currency,
  threshold,
}: {
  forecast: Forecast;
  /** The same forecast with one more purchase, drawn over it. */
  whatIf?: Forecast | null;
  currency: string | null;
  /** The low-balance warning; 0 for none. */
  threshold: number;
}) {
  const [drawnRef, W] = useDrawnWidth<SVGSVGElement>();
  const H = Math.round(W * ASPECT);
  const [active, setActive] = useState<number | null>(null);

  // Point 0 is now; day d's low is at d + 0.5 and its end at d + 1, on a scale
  // of whole days.
  const points = (f: Forecast) => [f.start, ...f.days.flatMap((d) => [d.low, d.balance])];
  const at = (k: number) => (k === 0 ? 0 : k / 2);

  const geo = useMemo(() => {
    const series = [forecast, ...(whatIf ? [whatIf] : [])];
    const values = series.flatMap(points);
    let lo = Math.min(...values);
    let hi = Math.max(...values);
    // Keep a minimum 5% vertical span around the range so tiny wiggles on a
    // large cash balance read as gentle ripples rather than vertical cliffs.
    const minSpan = Math.max(Math.abs(hi), Math.abs(lo), 1) * 0.05;
    if (hi - lo < minSpan) {
      const mid = (lo + hi) / 2;
      lo = mid - minSpan / 2;
      hi = mid + minSpan / 2;
    }
    // Zero, and the warning, are drawn only when the line comes within a
    // fifth of the plot's height of them: room is kept for them then.
    const span = hi - lo || Math.max(Math.abs(hi), 1);
    const near = (v: number) => v >= lo - span * 0.2 && v <= hi + span * 0.2;
    const showZero = near(0);
    const showThreshold = threshold > 0 && near(threshold);
    if (showZero) {
      lo = Math.min(lo, 0);
      hi = Math.max(hi, 0);
    }
    if (showThreshold) {
      lo = Math.min(lo, threshold);
      hi = Math.max(hi, threshold);
    }
    const pad = (hi - lo || Math.max(Math.abs(hi), 1)) * 0.08;
    const bottom = lo - pad;
    const top = hi + pad;
    const n = forecast.days.length;
    const plotW = W - PAD_LEFT - PAD_RIGHT;
    const plotH = H - PAD_TOP - PAD_BOTTOM;
    const x = (u: number) => PAD_LEFT + (n <= 0 ? 0 : (u / n) * plotW);
    const y = (v: number) => PAD_TOP + (1 - (v - bottom) / (top - bottom)) * plotH;
    const path = (f: Forecast) => points(f).map((v, k) => `${k === 0 ? 'M' : 'L'}${x(at(k)).toFixed(1)},${y(v).toFixed(1)}`).join('');
    return {
      x,
      y,
      plotW,
      main: path(forecast),
      alt: whatIf ? path(whatIf) : null,
      showZero,
      showThreshold,
    };
  }, [forecast, whatIf, threshold, W, H]);

  const { x, y, plotW, main, alt, showZero, showThreshold } = geo;
  // The table renders its rows only while it is open.
  const [tableOpen, setTableOpen] = useState(false);
  const shown = whatIf ?? forecast;
  const shownLow = shown.lowest;
  const today = forecast.days[0].date;
  // Now, when the lowest is the balance before anything expected today;
  // otherwise the low of its day, halfway through it.
  const lowNow = shownLow.date === today && shownLow.balance === shown.start;
  const lowDay = shown.days.findIndex((d) => d.date === shownLow.date);
  const lowAt = lowNow ? 0 : lowDay + 0.5;
  const lowWhen = lowNow ? 'now' : shownLow.date === today ? 'today' : `around ${fmtDay(shownLow.date)}`;

  function scrub(e: PointerEvent<SVGSVGElement>) {
    const rect = e.currentTarget.getBoundingClientRect();
    const px = ((e.clientX - rect.left) / rect.width) * W;
    const n = forecast.days.length;
    const i = Math.round(((px - PAD_LEFT) / plotW) * n);
    setActive(Math.max(0, Math.min(n, i)));
  }

  const i = active;
  // The scrubbed point: now (0), or the end of day i - 1.
  const day = i === null || i === 0 ? null : forecast.days[i - 1];
  const altDay = i === null || i === 0 || !whatIf ? null : whatIf.days[i - 1];
  // The day the readout is on: at rest, the lowest's.
  const read = i ?? (lowNow ? 0 : lowDay + 1);
  const readDay = read === 0 ? null : forecast.days[read - 1];
  const readAlt = read === 0 || !whatIf ? null : whatIf.days[read - 1];
  const value = i === null ? null : i === 0 ? forecast.start : day!.balance;
  const altValue = i === null || !whatIf ? null : i === 0 ? whatIf.start : altDay!.balance;
  const moves = readDay ? [...readDay.events, ...(readAlt ? readAlt.events.filter((e) => e.source === 'what-if') : [])] : [];
  const last = forecast.days[forecast.days.length - 1];
  const tone = (v: number) => (v < 0 ? 'var(--down)' : v < threshold ? 'var(--warn)' : undefined);
  const keys = useChartKeys({
    count: forecast.days.length + 1,
    active,
    setActive,
    // At rest the readout shows the lowest: the keys start from the end of
    // its day (now, when the lowest is now).
    rest: lowNow ? 0 : lowDay + 1,
    restSaid: `${formatMoney(shownLow.balance, currency)} lowest, ${lowWhen}${lowNow ? '' : ', estimated'}`,
    say: (k) => {
      const v = k === 0 ? forecast.start : forecast.days[k - 1].balance;
      const alt = !whatIf ? null : k === 0 ? whatIf.start : whatIf.days[k - 1].balance;
      const when = k === 0 ? 'now' : `${k === 1 ? 'end of today' : `end of ${fmtDay(forecast.days[k - 1].date)}`}, estimated`;
      return `${formatMoney(alt ?? v, currency)} ${when}${alt !== null && alt !== v ? `, without it ${formatMoney(v, currency)}` : ''}`;
    },
  });

  return (
    <div>
      {/* Under a what-if both figures are on one line, or with room kept for a second, each keyed by its
          line's sample, and the day on its own: as tall at rest as on a day,
          so a scrub never moves the chart under the finger. */}
      <div className={readoutClass(W, (whatIf ? [forecast, whatIf] : [forecast]).map((f) => [f.start, ...f.days.map((d) => d.balance)]), (n) => formatMoney(n, currency))}>
        {value !== null ? (
          <>
            {altValue !== null && (
              <span className="chart-readout-value chart-readout-keyed" style={{ color: tone(altValue) }}>
                <LegendLine color={ALT.color} dash={ALT.dash} />
                <span className="visually-hidden">With the purchase: </span>
                <Masked>{formatMoney(altValue, currency)}</Masked>
              </span>
            )}
            <span className="chart-readout-value chart-readout-keyed" style={{ color: tone(value) }}>
              {altValue !== null && (
                <>
                  <LegendLine color={MAIN.color} dash={MAIN.dash} />
                  <span className="visually-hidden">Forecast: </span>
                </>
              )}
              <Masked>{formatMoney(value, currency)}</Masked>
            </span>
            <span className="chart-readout-date">{i === 0 ? 'now' : `${i === 1 ? 'end of today' : `end of ${fmtDay(day!.date)}`}, estimated`}</span>
          </>
        ) : (
          <>
            <span className="chart-readout-value chart-readout-keyed" style={{ color: tone(shownLow.balance) }}>
              {whatIf && (
                <>
                  <LegendLine color={ALT.color} dash={ALT.dash} />
                  <span className="visually-hidden">With the purchase: </span>
                </>
              )}
              <Masked>{formatMoney(shownLow.balance, currency)}</Masked>
            </span>
            <span className="chart-readout-date">
              lowest, {lowWhen}
              {lowNow ? '' : ' (estimated)'}
            </span>
          </>
        )}
      </div>

      <svg
        ref={drawnRef}
        className="chart-svg at-width"
        viewBox={`0 0 ${W} ${H}`}
        role="slider"
        {...keys.slider}
        aria-label={spoken(`Estimated cash balance from ${formatMoney(forecast.start, currency)} now to ${formatMoney(last.balance, currency)} ${onDay(fmtDay(last.date))}, lowest ${formatMoney(shownLow.balance, currency)} ${lowWhen}.`)}
        onPointerMove={scrub}
        onPointerDown={scrub}
        onPointerLeave={() => setActive(null)}
      >
        {showZero && <line x1={PAD_LEFT} x2={W - PAD_RIGHT} y1={y(0)} y2={y(0)} stroke="var(--down)" strokeOpacity={0.6} strokeWidth={1} />}
        {showThreshold && (
          <line x1={PAD_LEFT} x2={W - PAD_RIGHT} y1={y(threshold)} y2={y(threshold)} stroke="var(--warn)" strokeOpacity={0.6} strokeWidth={1} strokeDasharray="2 3" />
        )}
        <path d={main} fill="none" stroke={MAIN.color} strokeWidth={2} strokeDasharray={MAIN.dash} strokeLinejoin="round" strokeLinecap="round" />
        {alt && <path d={alt} fill="none" stroke={ALT.color} strokeWidth={2} strokeDasharray={ALT.dash} strokeLinejoin="round" strokeLinecap="round" />}

        {(lowNow || lowDay >= 0) && (
          <circle cx={x(lowAt)} cy={y(shownLow.balance)} r={4} fill={tone(shownLow.balance) ?? (whatIf ? ALT : MAIN).color} stroke="var(--surface)" strokeWidth={2} />
        )}
        {i !== null && value !== null && (
          <>
            <line x1={x(i)} x2={x(i)} y1={PAD_TOP} y2={H - PAD_BOTTOM} stroke="var(--border-strong)" strokeWidth={1} />
            <circle cx={x(i)} cy={y(value)} r={4} fill={MAIN.color} stroke="var(--surface)" strokeWidth={2} />
            {altValue !== null && <circle cx={x(i)} cy={y(altValue)} r={4} fill={ALT.color} stroke="var(--surface)" strokeWidth={2} />}
          </>
        )}

        <text className="chart-xlabel" x={PAD_LEFT} y={H - 6}>
          Now
        </text>
        <text className="chart-xlabel" x={W - PAD_RIGHT} y={H - 6} textAnchor="end">
          {axisDay(last.date)}
        </text>
      </svg>
      <p id={keys.helpId} className="visually-hidden">
        {keysHelp('day', 'the lowest', 'now and the last day')}
      </p>
      {(whatIf || showZero || showThreshold) && (
        <div className="chart-legend chart-legend-wrap">
          <span className="chart-legend-item">
            <LegendLine color={MAIN.color} dash={MAIN.dash} />
            Forecast
          </span>
          {whatIf && (
            <span className="chart-legend-item">
              <LegendLine color={ALT.color} dash={ALT.dash} />
              With the purchase
            </span>
          )}
          {showThreshold && (
            <span className="chart-legend-item">
              <LegendLine color="var(--warn)" dash="2 3" width={1} />
              Warning
            </span>
          )}
          {showZero && (
            <span className="chart-legend-item">
              <LegendLine color="var(--down)" width={1} />
              Zero
            </span>
          )}
        </div>
      )}

      {/* What moves the day the readout is on, so a step in the line can be
          read. At rest its figure is already the day's low. */}
      <div className="chart-readout-split">
        <Masked>
          {readDay
            ? moves.length > 0
              ? `${moves
                  // One in another currency: its own amount, and what it counts as here.
                  .map((e) => (e.own ? `${shownName(e)} ${signedMoney(e.own.amount, e.own.currency)} (${signedMoney(e.amount, currency)})` : `${shownName(e)} ${signedMoney(e.amount, currency)}`))
                  .join(' · ')}${
                  day && (altDay ?? day).low < (altDay ?? day).balance && moves.some((e) => e.amount < 0)
                    ? ` · as low as ${formatMoney((altDay ?? day).low, currency)} before the money in`
                    : ''
                }`
              : 'Nothing expected that day'
            : 'The balance now, before anything expected today'}
        </Masked>
      </div>

      {/* The plot has no money on it: every day, for anyone who can't read
          the line. Its low (once the day's money out is counted, as the
          readout's lowest is) and its end; under a what-if, the line with the
          purchase and each day's end without it, as the readout gives them.
          Rows render only while it is open, and through Masked each time. */}
      <details className="plan-table-view" onToggle={(e) => setTableOpen(e.currentTarget.open)}>
        <summary>Show as a table</summary>
        {tableOpen && (
          <table>
            <caption>{whatIf ? 'With the purchase, and each day’s end without it. ' : ''}Every day after now is an estimate.</caption>
            <thead>
              <tr>
                <th scope="col">Day</th>
                <th scope="col" className="num">Low</th>
                <th scope="col" className="num">End of day</th>
                {whatIf && <th scope="col" className="num">Without it</th>}
              </tr>
            </thead>
            <tbody>
              <tr>
                <td>Now</td>
                <td className="num">
                  <Masked>{formatMoney(shown.start, currency)}</Masked>
                </td>
                <td className="num">
                  <Masked>{formatMoney(shown.start, currency)}</Masked>
                </td>
                {whatIf && (
                  <td className="num">
                    <Masked>{formatMoney(forecast.start, currency)}</Masked>
                  </td>
                )}
              </tr>
              {shown.days.map((d, k) => (
                <tr key={d.date}>
                  <td>{formatDay(d.date)}</td>
                  <td className="num">
                    <Masked>{formatMoney(d.low, currency)}</Masked>
                  </td>
                  <td className="num">
                    <Masked>{formatMoney(d.balance, currency)}</Masked>
                  </td>
                  {whatIf && (
                    <td className="num">
                      <Masked>{formatMoney(forecast.days[k].balance, currency)}</Masked>
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </details>
    </div>
  );
}
