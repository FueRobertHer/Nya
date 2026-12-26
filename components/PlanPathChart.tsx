'use client';

// Your path's chart (rollout phase 8b): invested assets from today to the
// age you'd like to stop, growing a steady amount after inflation, with the
// FI number as a flat thin line, a marker where the line reaches it (on a
// plan that answers with the earliest stop that lasts, D9, that stop, on the
// line at its age), and the stop age. The path is all projection, so it is
// round dots from a solid dot at today, as the home page's first screen draws
// it (app/welcome/Hero.tsx); what was recorded (below) is solid. No band
// (Drawdown keeps it) and no event pins. Its points are lib/fire/path.ts
// planPath's, the same figures as the FI card's rows, so the point at the
// stop age is the At age row's.
//
// Whole path (the tax plan's P, D13): the same line on past the stop to the
// plan's end, drawing the plan's spending at the same steady return
// (planPath's `after`), with a switch under the plot between the two ranges.
// The wash is under all of it, and the FI number's line covers the saving
// years only. Once the stop has come there are no saving years: the chart is
// the drawdown from today, with no switch and no FI number.
//
// Before today, once a plan is saved as your plan (rollout 8e,
// components/PlanProgress.tsx progressOverlay): invested assets as recorded
// since its start, a solid gold line as every measured line in the app, and
// where that plan had them on the same days, a thin grey one under it, as
// every line drawn for comparison: where the two agree the gold covers it, and
// the readout says how far apart they are on each day. Both in each day's
// money, which is today's dollars on today, where the path starts.
//
// Lines are named in the legend under the plot, by their samples, never on
// it (#409: a name on the plot covered the path, the stop's rule or an age's
// mark on a phone). Figures are in the readout over it, as every chart you
// slide along has: at rest the balance at the stop, and under a finger, or by
// the arrow keys (components/chart-keys.ts), a recorded month against the plan
// or a year of the path. What qualifies it all is behind the info button.
//
// Drawn at its own width (components/drawn-width.ts), its ages 12px, spaced
// by their widths so none overlap. No amount is written on the plot, so
// nothing on it needs hiding; the readout and the table go through Masked and
// the summary through spoken(), so hide amounts covers them. A table of every
// year sits behind "Show as a table".

import { useId, useMemo, useState, type PointerEvent, type ReactNode } from 'react';
import type { PathAfter, PathPoint, PathRange } from '@/lib/fire/path';
import { onDay, spoken } from '@/lib/format';
import { keysHelp, useChartKeys } from './chart-keys';
import { LegendLine } from './LegendLine';
import { dayLabel, dayName, leftOutText, pct, progressText, wholeMoney } from './plan-text';
import type { DrawdownMark } from './DrawdownChart';
import { ChartWash } from './ChartWash';
import { Masked } from './HideAmounts';
import type { ProgressOverlay } from './PlanProgress';
import { Segmented } from './Segmented';
import { FALLBACK_WIDTH, MIN_LABEL_GAP, labelWidth, useDrawnWidth } from './drawn-width';

/** Its height for its width: 130 to 340. */
const ASPECT = 130 / FALLBACK_WIDTH;
const PAD_X = 2;
// Room over the top for a dot's ring.
const PAD_TOP = 8;
// Room under the baseline for the 12px ages.
const PAD_BOTTOM = 24;
// The marker's dot. Today's is left out within MARKER_CLEAR of it.
const MARKER_R = 4;
const MARKER_CLEAR = MARKER_R + 3;
// The path's round dots (a dash of no length with round caps), 3px across and
// 6.5px from center to center: larger and further apart than a what-if's
// ('0 4' at 2px), since these carry the chart.
const DOT_SIZE = 3;
const DOT_GAP = '0 6.5';
// The saved plan's line, as thin as the net worth chart's grey one.
const PLAN_WIDTH = 1.25;
// "stop 50" this far from its rule on Whole path.
const STOP_GAP = 4;
// A mark's tick, up from the axis.
const TICK = 8;

type XLabel = { x: number; label: string; anchor: 'start' | 'middle' | 'end' };

export type PathChartProps = {
  /** The plan's path, a year a point, from today (planPath's points). */
  points: readonly PathPoint[];
  /** Today's age: where "today" is on the axis, apart from where the
   *  points start (another series may start before it). */
  today: number;
  stopAge: number;
  fiNumber: number | null;
  /** The age FI is reached at, as worked out (not rounded); with `lasting`,
   *  the earliest stop that lasts. */
  fiAge: number | null;
  /** The plan answers with the earliest stop that lasts (D9, a plan's
   *  `lastsIn`): the marker is that stop, on the line at its age, and where
   *  the line crosses the FI number is worked out from the points. */
  lasting?: boolean;
  /** The growth after inflation the plan runs at (FiView's). */
  growth: number;
  currency: string | null;
  /** The points are the walk's, with the plan's life events. */
  withEvents?: boolean;
  /** What moved the walk, in its words (components/plan-text.ts walkWords),
   *  when it isn't the plan's life events alone. */
  walkWords?: string | null;
  /** What was recorded since the plan saved as your plan, and where it had
   *  you, before today (rollout 8e). */
  recorded?: ProgressOverlay | null;
  /** The years after the stop (planPath's `after`), for Whole path. */
  after?: PathAfter | null;
  /** The range shown: to the stop when left out. */
  range?: PathRange;
  /** Offers the switch between the two ranges, where there are years on
   *  both sides of the stop. */
  onRange?: (range: PathRange) => void;
  /** The ages a detailed plan's rules change at, marked on Whole path. */
  ticks?: readonly DrawdownMark[] | null;
};

/** Whether the chart shows the whole path: asked for, with years after the
 *  stop to draw, or with none before it (the stop has come). A path that
 *  can't pay its first year after the stop still has one: its line ends at
 *  the stop, the axis runs on to the end, and the line under it says so. */
export function wholeShown(points: readonly PathPoint[], after: PathAfter | null | undefined, range: PathRange | undefined): boolean {
  if (!after || points.length + after.points.length < 3) return false;
  return range === 'whole' || points.length < 2;
}

/** The line's height at an age: a point's, at the end of its step where
 *  money comes in that year (what is in hand then, which a stop draws from,
 *  as Whole path's first year has it), or straight between two points. Null
 *  off the line. */
function balanceAt(points: readonly PathPoint[], age: number): number | null {
  for (let i = 0; i < points.length; i++) {
    const q = points[i];
    if (q.age === age) return q.inHand ?? q.balance;
    const next = points[i + 1];
    if (next && q.age < age && next.age > age) {
      const from = q.inHand ?? q.balance;
      return from + ((next.balance - from) * (age - q.age)) / (next.age - q.age);
    }
  }
  return null;
}

/** The age the line reaches the value `v` and stays there to its end, as
 *  the walk's FI date does (a cost that takes it back under starts it again),
 *  worked out between its points: its start where it is there already, a
 *  step's age where money coming in takes it there. Null where it ends under. */
function crossingAge(points: readonly PathPoint[], v: number): number | null {
  let at: number | null = null;
  for (let i = 0; i < points.length; i++) {
    const q = points[i];
    // The line comes to its point, then steps to what is in hand there.
    for (const b of [q.balance, q.inHand ?? q.balance]) {
      if (b < v) at = null;
      else if (at === null) at = q.age;
    }
    const next = points[i + 1];
    const from = q.inHand ?? q.balance;
    if (next && from < v && next.balance >= v) at = q.age + ((v - from) / (next.balance - from)) * (next.age - q.age);
  }
  return at;
}

/** Where everything goes, in viewBox units (CSS pixels at its width): plain
 *  numbers only, so it can be kept between renders. `after` only on Whole
 *  path. */
function geometry(p: Pick<PathChartProps, 'points' | 'today' | 'stopAge' | 'fiNumber' | 'fiAge' | 'lasting' | 'recorded' | 'ticks'> & { after: PathAfter | null }, W: number, H: number) {
  const { points, today, stopAge, fiAge, lasting = false, recorded = null, after } = p;
  // No saving years (the stop has come): no FI number to reach.
  const saving = points.length >= 2;
  const fiNumber = after && !saving ? null : p.fiNumber;
  const all = after ? [...points, ...after.points.slice(1)] : points;
  const before = recorded ? [...recorded.recorded, ...recorded.planned] : [];
  const first = Math.min(today, points[0].age, ...before.map((q) => q.age));
  const last = after ? Math.max(after.endAge, all[all.length - 1].age) : Math.max(stopAge, points[points.length - 1].age);
  const top = Math.max(fiNumber ?? 0, ...all.map((q) => Math.max(q.balance, q.inHand ?? 0)), ...before.map((q) => q.balance), 1) * 1.08;
  const plotW = W - PAD_X * 2;
  const plotH = H - PAD_TOP - PAD_BOTTOM;
  const x = (age: number) => PAD_X + ((age - first) / Math.max(last - first, 1)) * plotW;
  const y = (v: number) => PAD_TOP + (1 - Math.max(0, v) / top) * plotH;
  const baseY = H - PAD_BOTTOM;
  // A year with money in (a windfall) steps straight up at its age, to what
  // is in hand once it has come in (lib/fire/path.ts). The lines before
  // today have none: what was recorded, and where the saved plan had it.
  const lineOf = (qs: readonly PathPoint[]) =>
    qs
      .map((q, i) => `${i === 0 ? 'M' : 'L'}${x(q.age).toFixed(1)},${y(q.balance).toFixed(1)}${q.inHand !== undefined ? `L${x(q.age).toFixed(1)},${y(q.inHand).toFixed(1)}` : ''}`)
      .join('');
  const line = lineOf(all);
  const recordedLine = recorded ? lineOf(recorded.recorded) : null;
  const plannedLine = recorded ? lineOf(recorded.planned) : null;
  const area = `${line}L${x(all[all.length - 1].age).toFixed(1)},${baseY}L${x(all[0].age).toFixed(1)},${baseY}Z`;
  const end = points[points.length - 1];
  // The marker: where the line reaches the FI number, on the line, by the
  // stop; today's balance when it is there already. On a plan that answers
  // with the earliest stop that lasts, that stop, on the line at its age: it
  // needn't be where the line meets the FI number. Past the line's end, none.
  let marker: { x: number; y: number } | null = null;
  if (lasting && fiNumber !== null && fiAge !== null && fiAge >= points[0].age && fiAge <= end.age) {
    const at = balanceAt(points, fiAge);
    if (at !== null) marker = { x: x(fiAge), y: y(at) };
  } else if (fiNumber !== null && fiAge !== null && fiAge >= points[0].age && fiAge <= end.age) {
    // Today's balance below the FI number with money in today: on its step.
    marker = fiAge <= points[0].age && points[0].balance >= fiNumber ? { x: x(points[0].age), y: y(points[0].balance) } : { x: x(Math.max(fiAge, points[0].age)), y: y(fiNumber) };
  }
  // Today's balance, where the path starts, unless the marker is there.
  const now0 = { x: x(points[0].age), y: y(points[0].balance) };
  const startDot = marker && Math.hypot(marker.x - now0.x, marker.y - now0.y) < MARKER_CLEAR ? null : now0;
  // On Whole path, inside the axis; the stop has its own line.
  const tickXs = after ? (p.ticks ?? []).filter((t) => t.age > first && t.age < last && t.age !== stopAge).map((t) => ({ x: x(t.age), short: t.short, label: t.label, spelled: t.spelled })) : [];
  const span = (t: XLabel) => {
    const w = labelWidth(t.label);
    return t.anchor === 'start' ? [t.x, t.x + w] : t.anchor === 'end' ? [t.x - w, t.x] : [t.x - w / 2, t.x + w / 2];
  };
  const apart = (a: XLabel, b: XLabel) => span(b)[0] - span(a)[1] >= MIN_LABEL_GAP;
  const clear = (a: XLabel, b: XLabel) => (span(a)[0] <= span(b)[0] ? apart(a, b) : apart(b, a));
  // Today's age where the path starts; with lines before it, under it, and
  // the start's age at the left.
  // The start's whole age, never one that rounds up past where it is.
  const start: XLabel = recorded ? { x: x(first), label: `${Math.floor(first)}`, anchor: 'start' } : { x: x(today), label: `${today}`, anchor: 'start' };
  const fi: XLabel | null = marker && fiAge !== null && Math.round(fiAge) !== today ? { x: marker.x, label: `${Math.round(fiAge)}`, anchor: 'middle' } : null;
  const now: XLabel | null = recorded ? { x: x(today), label: `today ${today}`, anchor: 'middle' } : null;
  let labels: XLabel[];
  if (!after) {
    // Ages: today's at the start, the stop age at its line, the FI age at the
    // marker when there is room for it between them.
    const stop: XLabel | null = stopAge > first ? { x: x(stopAge), label: `stop ${stopAge}`, anchor: 'end' } : null;
    labels = [start];
    if (fi && apart(start, fi) && (!stop || apart(fi, stop))) labels.push(fi);
    if (stop && apart(start, stop)) labels.push(stop);
    if (now && apart(start, now) && labels.slice(1).every((l) => (l.x < now.x ? apart(l, now) : apart(now, l)))) labels.push(now);
  } else {
    // The stop after its rule (before it where that would run past the
    // right edge), the end at the right. The start's age always stays, as
    // To 50's does; where two others would crowd, the FI age goes first,
    // then today, the end, and the stop last.
    let stop: XLabel | null = null;
    if (stopAge > first) {
      const sx = x(stopAge);
      stop = { x: sx + STOP_GAP, label: `stop ${stopAge}`, anchor: 'start' };
      if (span(stop)[1] > W - PAD_X) stop = { x: sx - STOP_GAP, label: stop.label, anchor: 'end' };
    }
    const endAt: XLabel = { x: W - PAD_X, label: `${after.endAge}`, anchor: 'end' };
    labels = [start];
    for (const l of [stop, endAt, now, fi]) if (l && labels.every((k) => clear(k, l))) labels.push(l);
    // A mark's age only where there is room for it: its tick always stays.
    for (const t of tickXs) {
      const l: XLabel = { x: t.x, label: t.short, anchor: 'middle' };
      if (labels.every((k) => clear(k, l))) labels.push(l);
    }
    labels.sort((a, b) => span(a)[0] - span(b)[0]);
  }
  const fiY = fiNumber !== null ? y(fiNumber) : null;
  // The FI number's line: across the plot to the stop; on Whole path, the
  // saving years only.
  const fiX2 = after ? x(stopAge) : W - PAD_X;
  // A mark whose age had no room: all of them are named behind the info
  // button, so none goes unsaid.
  const unnamed = after ? tickXs.some((t) => !labels.some((l) => l.label === t.short)) : false;
  const named = unnamed ? tickXs.map((t) => t.spelled ?? t.label) : [];
  return { x, y, baseY, line, area, marker, startDot, labels, named, ticks: tickXs, fiY, fiX2, stopX: stopAge > first ? x(stopAge) : null, recordedLine, plannedLine, todayX: recorded ? x(today) : null };
}

/** What the chart shows, in words, for a screen reader: built when drawn,
 *  never kept, so hide amounts says "hidden" for every figure in it. */
function summary(p: PathChartProps, stopped: boolean, after: PathAfter | null): string {
  const { points, stopAge, fiNumber, currency, lasting = false } = p;
  // Where the line reaches the FI number: the answer, or with the earliest
  // stop that lasts as the answer, worked out from the line.
  const fiAge = lasting ? (fiNumber === null ? null : crossingAge(points, fiNumber)) : p.fiAge;
  const start = points[0];
  const end = points[points.length - 1];
  const events = p.walkWords ? ` with ${p.walkWords}` : p.withEvents || after?.withEvents ? ' with this plan’s items' : '';
  const marks = after ? (p.ticks ?? []).filter((t) => t.age > start.age && t.age < after.endAge && t.age !== stopAge).map((t) => t.spelled ?? t.label) : [];
  const marked = marks.length > 0 ? ` Marks at ${marks.slice(0, -1).join(', ')}${marks.length > 1 ? ' and ' : ''}${marks[marks.length - 1]}.` : '';
  // The earliest stop that lasts, said on its own: it isn't where the line
  // meets the FI number.
  const stop = p.fiAge === null ? null : Math.round(p.fiAge);
  const lasts = !lasting || stop === null ? '' : stop <= start.age ? ' A stop now lasts.' : ` The earliest stop that lasts is around ${stop}${stop > stopAge ? `, after your stop at ${stopAge}` : ''}.`;
  const wrap = (path: string) => `${p.recorded ? `${recordedWords(p.recorded, currency)} ` : ''}${path}${lasts}${marked}`;
  const last = after ? after.points[after.points.length - 1] : null;
  const tail = after ? (after.runsOutAt !== null ? `run out at ${after.runsOutAt}` : `about ${wholeMoney((last as PathPoint).balance, currency)} at ${after.endAge}`) : '';
  if (after && points.length < 2) {
    const went = after.runsOutAt !== null ? `and ${tail}` : `to ${tail}`;
    return wrap(`Invested assets go from ${wholeMoney(start.balance, currency)} at ${start.age}, drawing your spending, ${went}, at a steady ${pct(p.growth)} a year after inflation${events}.`);
  }
  const parts = [`Invested assets ${end.balance >= start.balance ? 'grow' : 'fall'} from ${wholeMoney(start.balance, currency)} at ${start.age}`];
  if (fiNumber !== null && start.balance >= fiNumber) parts.push(`already above the ${wholeMoney(fiNumber, currency)} FI number`);
  else if (fiNumber !== null && fiAge !== null && fiAge <= end.age) parts.push(`reach the ${wholeMoney(fiNumber, currency)} FI number around ${Math.round(fiAge)}`);
  else if (fiNumber !== null && points.every((q) => q.balance < fiNumber)) parts.push(`stay under the ${wholeMoney(fiNumber, currency)} FI number`);
  parts.push(stopped ? `and the projection stops at ${end.age}, before ${stopAge}` : `and are about ${wholeMoney(end.balance, currency)} at ${stopAge}`);
  if (after) return wrap(`${parts.join(', ')}, then, drawing your spending, ${tail}, at a steady ${pct(p.growth)} a year after inflation${events}.`);
  return wrap(`${parts.join(', ')}, growing a steady ${pct(p.growth)} a year after inflation${events}.`);
}

/** The lines before today, in words: from the start to the newest day
 *  recorded, and where the plan had you then. */
function recordedWords(r: ProgressOverlay, currency: string | null): string {
  const first = r.recorded[0];
  const last = r.recorded[r.recorded.length - 1];
  const planned = r.planned[r.planned.length - 1];
  return `Since ${dayName(r.from)}, invested assets as recorded went from ${wholeMoney(first.balance, currency)} to ${wholeMoney(last.balance, currency)} ${onDay(dayName(r.days[r.days.length - 1]))}, where your plan from ${dayName(r.savedDay)} had ${wholeMoney(planned.balance, currency)}.`;
}

/** A place the readout stops at: a recorded month, with where the plan had
 *  you then, or a year of the path. */
type Stop = PathPoint & { day?: string; planned?: number };

/** Every place to stop at, in order of age. The newest recorded day, when it
 *  is today, stands for the path's first point where they say the same: the
 *  path may start from assets typed by hand, or have a windfall today. */
function stopsOf(rows: readonly PathPoint[], recorded: ProgressOverlay | null): Stop[] {
  const before: Stop[] = recorded ? recorded.recorded.map((q, i) => ({ ...q, day: recorded.days[i], planned: recorded.planned[i].balance })) : [];
  const newest = before[before.length - 1];
  const same = newest !== undefined && newest.age >= rows[0].age && Math.round(newest.balance) === Math.round(rows[0].balance) && rows[0].inHand === undefined;
  return [...before, ...(same ? rows.slice(1) : rows)];
}

/** The readout's words for the year the path can't pay. */
const RUNS_OUT = 'runs out that year';

/** What the readout says at a place: the figure, what it is, and when, with
 *  what matters most there. */
function reading(p: PathChartProps, after: PathAfter | null, q: Stop): { value: string; what: string; when: string } {
  const { currency, stopAge, points } = p;
  const value = wholeMoney(q.balance, currency);
  if (q.day !== undefined && q.planned !== undefined) {
    const over = Math.round(q.balance - q.planned);
    const stood = over === 0 ? 'level with your plan' : `${wholeMoney(Math.abs(over), currency)} ${over > 0 ? 'ahead of' : 'behind'} your plan`;
    return { value, what: 'recorded', when: `${dayName(q.day)} · ${stood}` };
  }
  const now = q.age === points[0].age;
  // By name: its age is said already, and one that is only an age says no more.
  const marks = after ? (p.ticks ?? []).filter((t) => Math.floor(t.age) === q.age && t.age !== stopAge).map((t) => (t.spelled ?? t.label).replace(/(^| )((at|age) )?[\d½]+$/, '')).filter((name) => name !== '') : [];
  const saving = points.length >= 2 && q.age <= stopAge;
  // The year it can't pay comes before all else: its balance isn't an end.
  const more =
    after?.runsOutAt === q.age
      ? RUNS_OUT
      : q.inHand !== undefined
        ? `${wholeMoney(q.inHand, currency)} after windfall and costs`
        : marks.length > 0
          ? marks.join(', ')
          : saving && p.fiNumber !== null && p.fiNumber > 0
            ? `${progressText(q.balance / p.fiNumber)} of your FI number`
            : !saving && !now
              ? 'after you stop'
              : null;
  const when = now ? `today, at ${q.age}` : q.age === stopAge ? `at ${q.age}, your stop` : `at ${q.age}`;
  return { value, what: now ? 'invested' : 'projected', when: more ? `${when} · ${more}` : when };
}

/** One of the legend's names, after its sample. */
function Key({ name, children }: { name: string; children: ReactNode }) {
  return (
    <span className="chart-legend-item">
      {children}
      {name}
    </span>
  );
}

export default function PlanPathChart(props: PathChartProps) {
  const { points, today, stopAge, fiNumber, fiAge, lasting = false, growth, currency, withEvents = false, walkWords = null, recorded = null, range, onRange } = props;
  const whole = wholeShown(points, props.after, range);
  const after = whole ? (props.after as PathAfter) : null;
  const [drawnRef, W] = useDrawnWidth<SVGSVGElement>();
  const H = Math.round(W * ASPECT);
  const ticks = props.ticks ?? null;
  const geo = useMemo(() => geometry({ points, today, stopAge, fiNumber, fiAge, lasting, recorded, after, ticks }, W, H), [points, today, stopAge, fiNumber, fiAge, lasting, recorded, after, ticks, W, H]);
  const stopped = points[points.length - 1].age < stopAge;
  const rows = after ? [...points, ...after.points.slice(1)] : points;
  const switchable = onRange !== undefined && points.length >= 2 && wholeShown(points, props.after, 'whole');
  const leftOut = after ? leftOutText(after.leftOut) : null;
  const infoId = useId();
  const [showInfo, setShowInfo] = useState(false);
  const [active, setActive] = useState<number | null>(null);
  const stops = stopsOf(rows, recorded);
  // At rest: the stop, or the last saving year of a path that ends before
  // it; once the stop has come, the end.
  const rest = points.length >= 2 ? stops.length - rows.length + points.length - 1 : stops.length - 1;
  // A range or a plan with fewer places than the one it was on.
  const on = active !== null && active < stops.length ? active : null;
  const resting = reading(props, after, stops[rest]);
  const read = on === null ? resting : reading(props, after, stops[on]);
  const steadily = `at a steady ${pct(growth)} a year after inflation`;
  const restWhen = after?.runsOutAt === stops[rest].age ? `at ${stops[rest].age} · ${RUNS_OUT}` : `at ${stops[rest].age}, ${steadily}`;
  const keys = useChartKeys({
    count: stops.length,
    active: on,
    setActive,
    rest,
    restSaid: `${resting.value} projected ${restWhen}`,
    say: (k) => {
      const r = reading(props, after, stops[k]);
      return `${r.value} ${r.what}, ${r.when}`;
    },
  });
  function scrub(e: PointerEvent<SVGSVGElement>) {
    const rect = e.currentTarget.getBoundingClientRect();
    const px = ((e.clientX - rect.left) / rect.width) * W;
    let best = 0;
    for (let k = 1; k < stops.length; k++) if (Math.abs(geo.x(stops[k].age) - px) < Math.abs(geo.x(stops[best].age) - px)) best = k;
    setActive(best);
  }
  const at = on === null ? null : stops[on];
  // At rest, a dot where the readout reads, as every chart has; left out
  // where FI's marker is.
  const restAt = { x: geo.x(stops[rest].age), y: geo.y(stops[rest].balance) };
  const restDot = at !== null || (geo.marker && Math.hypot(geo.marker.x - restAt.x, geo.marker.y - restAt.y) < MARKER_CLEAR) ? null : restAt;
  // A windfall's words are the longest a point has, and can take a second line
  // on a phone: room for it at every point then, so a scrub moves nothing.
  // Prose runs about a seventh narrower than labelWidth's letters.
  const twoLines = stops.some((s) => 'inHand' in s && s.inHand !== undefined && labelWidth(reading(props, after, s).when) * 0.9 > W);
  return (
    <div className="plan-path">
      <div className="chart-readout chart-readout-stable">
        <span className="chart-readout-value">
          <Masked>{read.value}</Masked>
        </span>
        <span className="chart-readout-what">{on === null ? 'projected' : read.what}</span>
        <span className={twoLines ? 'chart-readout-date two-lines' : 'chart-readout-date'}>
          <Masked>{on === null ? restWhen : read.when}</Masked>
        </span>
        <button type="button" className="chart-info-btn" aria-label="About this chart" aria-expanded={showInfo} aria-controls={infoId} onClick={() => setShowInfo((v) => !v)}>
          <svg viewBox="0 0 16 16" aria-hidden="true">
            <circle cx="8" cy="8" r="6.5" fill="none" stroke="currentColor" strokeWidth="1.3" />
            <circle cx="8" cy="5" r="0.9" fill="currentColor" />
            <path d="M8 7.2v4.3" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
          </svg>
        </button>
      </div>
      <svg
        ref={drawnRef}
        className="chart-svg at-width"
        viewBox={`0 0 ${W} ${H}`}
        role="slider"
        {...keys.slider}
        aria-label={spoken(summary(props, stopped, after))}
        onPointerMove={scrub}
        onPointerDown={scrub}
        onPointerLeave={() => setActive(null)}
      >
        {/* The wash first, so the axis and the FI line go over it. */}
        <ChartWash d={geo.area} />
        <line x1={PAD_X} x2={W - PAD_X} y1={geo.baseY} y2={geo.baseY} stroke="var(--border-subtle)" strokeWidth={1} />
        {geo.fiY !== null && <line x1={PAD_X} x2={geo.fiX2} y1={geo.fiY} y2={geo.fiY} stroke="var(--text-3)" strokeWidth={1} />}
        <path d={geo.line} fill="none" stroke="var(--data)" strokeWidth={DOT_SIZE} strokeDasharray={DOT_GAP} strokeLinejoin="round" strokeLinecap="round" />
        {geo.stopX !== null && <line x1={geo.stopX} x2={geo.stopX} y1={PAD_TOP} y2={geo.baseY} stroke="var(--text-3)" strokeWidth={1} />}
        {geo.todayX !== null && <line x1={geo.todayX} x2={geo.todayX} y1={PAD_TOP} y2={geo.baseY} stroke="var(--border-subtle)" strokeWidth={1} />}
        {geo.plannedLine && <path d={geo.plannedLine} fill="none" stroke="var(--text-3)" strokeWidth={PLAN_WIDTH} strokeLinejoin="round" />}
        {geo.recordedLine && <path d={geo.recordedLine} fill="none" stroke="var(--data)" strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />}
        {geo.startDot && <circle cx={geo.startDot.x} cy={geo.startDot.y} r={MARKER_R} fill="var(--data)" stroke="var(--canvas)" strokeWidth={2} />}
        {geo.marker && <circle cx={geo.marker.x} cy={geo.marker.y} r={MARKER_R} fill="var(--pos)" stroke="var(--canvas)" strokeWidth={2} />}
        {geo.ticks.map((t, i) => (
          <line key={i} x1={t.x} x2={t.x} y1={geo.baseY - TICK} y2={geo.baseY} stroke="var(--text-3)" strokeWidth={1} />
        ))}
        {geo.labels.map((t) => (
          <text key={t.label} className="chart-xlabel" x={t.x} y={H - 6} textAnchor={t.anchor}>
            {t.label}
          </text>
        ))}
        {restDot && <circle cx={restDot.x} cy={restDot.y} r={MARKER_R} fill="var(--data)" stroke="var(--canvas)" strokeWidth={2} />}
        {at && (
          <>
            <line x1={geo.x(at.age)} x2={geo.x(at.age)} y1={PAD_TOP} y2={geo.baseY} stroke="var(--border-strong)" strokeWidth={1} />
            <circle cx={geo.x(at.age)} cy={geo.y(at.balance)} r={MARKER_R} fill="var(--data)" stroke="var(--canvas)" strokeWidth={2} />
          </>
        )}
      </svg>
      <p id={keys.helpId} className="visually-hidden">
        {keysHelp(recorded ? 'point' : 'year', `age ${stops[rest].age}`)}
      </p>
      <div className="chart-legend chart-legend-wrap plan-legend">
        {recorded && (
          <>
            <Key name="Recorded">
              <LegendLine color="var(--data)" dash="none" />
            </Key>
            <Key name="Your plan">
              <LegendLine color="var(--text-3)" dash="none" width={PLAN_WIDTH} />
            </Key>
          </>
        )}
        <Key name="Projected">
          <LegendLine color="var(--data)" dash="0 5" width={DOT_SIZE} />
        </Key>
        {geo.fiY !== null && (
          <Key name="FI number">
            <LegendLine color="var(--text-3)" dash="none" width={1} />
          </Key>
        )}
      </div>
      {switchable && (
        <Segmented
          compact
          className="chart-range-switch"
          label="Range"
          value={whole ? 'whole' : 'stop'}
          onChange={onRange}
          options={[
            ['stop', `To ${stopAge}`],
            ['whole', 'Whole path'],
          ]}
        />
      )}
      {after && after.runsOutAt !== null && <div className="as-of">{`On this steady path your invested assets run out at ${after.runsOutAt}.`}</div>}
      <div id={infoId} className="chart-info" hidden={!showInfo}>
        <p>{`At a steady ${pct(growth)} a year after inflation${walkWords ? `, with ${walkWords}` : withEvents || after?.withEvents ? ', with this plan’s items' : ''}. Real markets don’t move steadily; Drawdown shows how much that matters.`}</p>
        {recorded && <p>{`Recorded is your invested assets since ${dayName(recorded.from)}. Your plan is where the one you saved on ${dayName(recorded.savedDay)} had them; where the two match, Recorded covers it. Both are in each day’s money.`}</p>}
        {leftOut && <p>{leftOut}</p>}
        {geo.named.length > 0 && (
          <p>
            <Masked>{`Marked: ${geo.named.join(', ')}.`}</Masked>
          </p>
        )}
      </div>
      <details className="plan-table-view">
        <summary>Show as a table</summary>
        <table>
          <caption className="visually-hidden">Invested assets by age</caption>
          <thead>
            <tr>
              <th scope="col">Age</th>
              <th scope="col" className="num">Invested</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((q) => (
              <tr key={q.age}>
                <td>{q.age === stopAge ? `${q.age} (stop)` : q.age}</td>
                <td className="num">
                  <Masked>{q.inHand === undefined ? wholeMoney(q.balance, currency) : `${wholeMoney(q.balance, currency)}, then ${wholeMoney(q.inHand, currency)} once that year’s windfall is in and its costs are paid`}</Masked>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {recorded && (
          <table>
            <caption className="visually-hidden">Recorded and planned since your plan</caption>
            <thead>
              <tr>
                <th scope="col">Since your plan</th>
                <th scope="col" className="num">Recorded</th>
                <th scope="col" className="num">Your plan</th>
              </tr>
            </thead>
            <tbody>
              {recorded.days.map((d, i) => (
                <tr key={d}>
                  <td>{dayLabel(d)}</td>
                  <td className="num">
                    <Masked>{wholeMoney(recorded.recorded[i].balance, currency)}</Masked>
                  </td>
                  <td className="num">
                    <Masked>{wholeMoney(recorded.planned[i].balance, currency)}</Masked>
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
