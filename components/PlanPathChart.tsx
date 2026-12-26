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
// years only; the FI number's name goes at its line's end, or, where the line is too short
// for it or the lines there would cross it, at its left end over the lines
// (.chart-rule-label, haloed in the page's color). Once the stop
// has come there are no saving years: the chart is the drawdown from today,
// with no switch and no FI number.
//
// Before today, once a plan is saved as your plan (rollout 8e,
// components/PlanProgress.tsx progressOverlay): invested assets as recorded
// since its start, a solid line, and where that plan had them on the same
// days, a dashed one, said in words under the chart, in the summary and in a
// table of their own. Both in each day's money, which is today's dollars on
// today, where the path starts. Where too little of the plan's line could be
// seen beside the recorded one (close together, a short history, or under
// today's dot), it is left out, and the words say too little of it would show
// at the chart's scale, the most the two differed and which side of it the
// newest day is on.
//
// Already at FI, the path starts over the FI number's line, so its name goes
// only where it covers no line, rule, tick or dot (past the line's end where a short
// line leaves none over it), and failing that is said under the chart.
//
// Drawn at its own width (components/drawn-width.ts), its ages 12px, spaced
// by their widths so none overlap. No amount is written on the plot, so
// nothing on it needs hiding; the summary a screen reader reads goes through
// spoken() and the table's figures through Masked, so hide amounts covers
// both. A table of every year sits behind "Show as a table".

import { useMemo } from 'react';
import type { PathAfter, PathPoint, PathRange } from '@/lib/fire/path';
import { onDay, spoken } from '@/lib/format';
import { dayLabel, dayName, leftOutText, pct, wholeMoney } from './plan-text';
import type { DrawdownMark } from './DrawdownChart';
import { ChartWash } from './ChartWash';
import { Masked } from './HideAmounts';
import type { ProgressOverlay } from './PlanProgress';
import { Segmented } from './Segmented';
import { FALLBACK_WIDTH, MIN_LABEL_GAP, labelWidth, useDrawnWidth } from './drawn-width';

/** Its height for its width: 130 to 340. */
const ASPECT = 130 / FALLBACK_WIDTH;
const PAD_X = 2;
// Room over the top for the FI number's label when the line runs near it.
const PAD_TOP = 16;
// Room under the baseline for the 12px ages.
const PAD_BOTTOM = 24;
const FI_NAME = 'FI number';
// A rule's name sits this far over its line, and is this tall (as the cash
// forecast's, components/ForecastChart.tsx).
const RULE_LABEL_GAP = 4;
const RULE_LABEL_HEIGHT = 12;
// The marker's dot; a name keeps this far from its center (its 2px ring in
// the page's color, then a gap), so no word sits on it.
const MARKER_R = 4;
const MARKER_CLEAR = MARKER_R + 3;
// The path's round dots (a dash of no length with round caps), 3px across and
// 6.5px from center to center: larger and further apart than a what-if's
// ('0 4' at 2px), since these carry the chart.
const DOT_SIZE = 3;
const DOT_GAP = '0 6.5';
// "stop 50" this far from its rule on Whole path.
const STOP_GAP = 4;
// The plan's line before today is drawn only where this much of it, across,
// can be seen as a line of its own: a dash and some of the next, with its
// center this far from the recorded one's (at 2px each, nearer than this the
// solid one hides the dashes) and clear of today's dot.
const PLAN_APART = 4;
const PLAN_STRETCH = 12;
// Already at FI: how far a name keeps from a line's center (half of a 3px dot,
// and a hair), how tall its letters are (none hangs below the baseline), and
// how far past the FI line's end it starts.
const LINE_CLEAR = 2;
const NAME_INK = 9;
const PAST_GAP = 5;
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

/** Whether every line keeps to one side of the value `v` (at or above it, or
 *  at or below it) from x0 to x1, so a name on the other side is clear of
 *  them there. A line is straight between its points, so its points in the
 *  span and where it crosses the span's edges are enough. */
function keepsTo(lines: readonly (readonly PathPoint[])[], x: (age: number) => number, x0: number, x1: number, v: number, above: boolean): boolean {
  const ok = (b: number) => (above ? b >= v : b <= v);
  for (const qs of lines) {
    for (let i = 0; i < qs.length; i++) {
      const q = qs[i];
      const qx = x(q.age);
      // A windfall's step runs from the balance up to what is in hand.
      const from = q.inHand ?? q.balance;
      if (qx >= x0 && qx <= x1 && !(ok(q.balance) && ok(from))) return false;
      const next = qs[i + 1];
      if (!next) continue;
      const nx = x(next.age);
      for (const edge of [x0, x1]) if (qx < edge && nx > edge && !ok(from + ((next.balance - from) * (edge - qx)) / (nx - qx))) return false;
    }
  }
  return true;
}

/** Whether the straight stretch from a to b enters the box. */
function entersBox(a: readonly [number, number], b: readonly [number, number], x0: number, x1: number, y0: number, y1: number): boolean {
  let from = 0;
  let to = 1;
  for (const [at, run, lo, hi] of [
    [a[0], b[0] - a[0], x0, x1],
    [a[1], b[1] - a[1], y0, y1],
  ]) {
    if (run === 0) {
      if (at < lo || at > hi) return false;
      continue;
    }
    from = Math.max(from, Math.min((lo - at) / run, (hi - at) / run));
    to = Math.min(to, Math.max((lo - at) / run, (hi - at) / run));
  }
  return from <= to;
}

/** How much of the plan's line, across, can be seen beside the recorded one:
 *  where the two are PLAN_APART apart and no dot covers it. The two have the
 *  same points across, and are looked at a pixel at a time between them. */
function seenApart(recorded: readonly (readonly [number, number])[], planned: readonly (readonly [number, number])[], dots: readonly { x: number; y: number }[]): number {
  let seen = 0;
  for (let i = 1; i < planned.length; i++) {
    const [ax, ay] = planned[i - 1];
    const [bx, by] = planned[i];
    const steps = Math.max(1, Math.ceil(bx - ax));
    for (let k = 0; k < steps; k++) {
      const t = (k + 0.5) / steps;
      const px = ax + (bx - ax) * t;
      const py = ay + (by - ay) * t;
      const ry = recorded[i - 1][1] + (recorded[i][1] - recorded[i - 1][1]) * t;
      if (Math.abs(py - ry) >= PLAN_APART && dots.every((d) => clearOf(d, px, px, py, py))) seen += (bx - ax) / steps;
    }
  }
  return seen;
}

/** Whether a name's box (x0 to x1 across, y0 to y1 down) keeps
 *  MARKER_CLEAR from the marker's center. A place set MARKER_CLEAR from it
 *  can come out a rounding short (28.33 + 7 - 28.33 is 6.9999999999999964),
 *  so a millionth of a pixel short still counts. */
function clearOf(marker: { x: number; y: number }, x0: number, x1: number, y0: number, y1: number): boolean {
  const nx = Math.min(Math.max(marker.x, x0), x1);
  const ny = Math.min(Math.max(marker.y, y0), y1);
  return Math.hypot(marker.x - nx, marker.y - ny) >= MARKER_CLEAR - 1e-6;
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
  const dots = [marker, startDot].filter((d) => d !== null);
  // Where the plan had you, left out where it couldn't be seen (the two share
  // their days); the most they differed, and by how much the newest recorded
  // day is over it (under, below zero), are said then.
  const at = (qs: readonly PathPoint[]) => qs.map((q) => [x(q.age), y(q.balance)] as const);
  const planShown = recorded !== null && seenApart(at(recorded.recorded), at(recorded.planned), dots) >= PLAN_STRETCH;
  const plannedLine = recorded && planShown ? lineOf(recorded.planned) : null;
  const overBy = recorded && !planShown ? recorded.recorded.map((q, i) => q.balance - recorded.planned[i].balance) : null;
  const planOff = overBy ? { most: Math.round(Math.max(...overBy.map(Math.abs))), newest: overBy[overBy.length - 1] } : null;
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
  // saving years only. Its name at that end, or at its left end over the
  // lines where the line is shorter than the name. On Whole path the scale
  // runs to the plan's end, so the name's width is a few years and the line
  // often sits low: the name stays at the line's end only where the lines
  // keep to its other side there (above it while the name is under it,
  // below it while the name is above it), else it goes at the left end too.
  const fiX2 = after ? x(stopAge) : W - PAD_X;
  let fiName: { x: number; y: number; rule: boolean } | null = null;
  if (fiY !== null && fiNumber !== null) {
    // Under its line once the path has gone over it, where the name is out
    // of the path's way. The marker says so, but not the earliest stop that
    // lasts, which can come before the path reaches the number.
    const over = lasting ? crossingAge(points, fiNumber) !== null : marker !== null;
    const under = over && fiY + 14 <= baseY - 4;
    const nameW = labelWidth(FI_NAME);
    const lines = recorded ? [points, recorded.recorded, ...(planShown ? [recorded.planned] : [])] : [points];
    // Off the dots (the marker, and today's): the name keeps its own place
    // where that is clear of both. Else the first of these that fits the plot and is clear: its
    // side of the line moved off a dot (never more than two gaps from the
    // line), the other side (moved too), then each again past the dot,
    // toward the line's other end. A place at the line's end other than its
    // own keeps off the lines too, as its own does on Whole path. Where none
    // is clear at the line's end, the name goes to the line's left end, and
    // where none is clear there either, it keeps its own place.
    // `at` anchors the name: its left edge, or its right with `end`.
    const place = (ats: number[], end: boolean, pref: boolean, baseline: (under: boolean) => number, offLines: (x0: number, under: boolean) => boolean) => {
      const box = (at: number) => (end ? at - nameW : at);
      const clear = (at: number, y: number) => dots.every((d) => clearOf(d, box(at), box(at) + nameW, y - RULE_LABEL_HEIGHT, y));
      const own = { at: ats[0], y: baseline(pref) };
      if (clear(own.at, own.y)) return own;
      for (const at of ats)
        for (const u of [pref, !pref]) {
          const y0 = baseline(u);
          const off = dots
            .map((d) => (u ? Math.max(y0, d.y + MARKER_CLEAR + RULE_LABEL_HEIGHT) : Math.min(y0, d.y - MARKER_CLEAR)))
            .filter((v) => v !== y0 && (u ? v - RULE_LABEL_HEIGHT - fiY : fiY - v) <= 2 * RULE_LABEL_GAP);
          for (const y of [y0, ...off]) {
            const x0 = box(at);
            const inPlot = x0 >= PAD_X && x0 + nameW <= W - PAD_X && y - RULE_LABEL_HEIGHT >= 0 && y <= baseY - 4;
            if (inPlot && clear(at, y) && offLines(x0, u)) return { at, y };
          }
        }
      return null;
    };
    const endBaseline = (u: boolean) => (u ? fiY + 14 : fiY - 5);
    const atEnd = fiX2 - PAD_X >= nameW && (!after || keepsTo(lines, x, fiX2 - nameW, fiX2, fiNumber, under));
    const end = atEnd ? place([fiX2, ...dots.map((d) => Math.min(fiX2, d.x - MARKER_CLEAR))], true, under, endBaseline, (x0, u) => keepsTo(lines, x, x0, x0 + nameW, fiNumber, u)) : null;
    if (end) fiName = { x: end.at, y: end.y, rule: false };
    else {
      // Over the lines, haloed, so only the dots are kept clear of.
      const above = fiY - RULE_LABEL_GAP - RULE_LABEL_HEIGHT >= 0;
      const ruleBaseline = (u: boolean) => (u ? fiY + RULE_LABEL_GAP + RULE_LABEL_HEIGHT : fiY - RULE_LABEL_GAP);
      const left = place([PAD_X, ...dots.map((d) => Math.max(PAD_X, d.x + MARKER_CLEAR))], false, !above, ruleBaseline, () => true);
      if (left) fiName = { x: left.at, y: left.y, rule: true };
      // Clear of the dots nowhere: its own place.
      else fiName = atEnd ? { x: fiX2, y: endBaseline(under), rule: false } : { x: PAD_X, y: ruleBaseline(!above), rule: true };
    }
  }
  // Already at FI the path runs from over the line, and the places above don't
  // look for it at a short line's left end: the name moves where it covers no
  // line, rule, tick or dot, else it is said under the chart.
  let fiUnnamed = false;
  if (fiName && fiY !== null && fiNumber !== null && (points[0].inHand ?? points[0].balance) >= fiNumber) {
    const nameW = labelWidth(FI_NAME);
    const drawn = [all, ...(recorded ? [recorded.recorded, ...(planShown ? [recorded.planned] : [])] : [])].map((qs) =>
      qs.flatMap((q) => (q.inHand === undefined ? [q.balance] : [q.balance, q.inHand]).map((v) => [x(q.age), y(v)] as const))
    );
    const rules = [stopAge > first ? x(stopAge) : null, recorded ? x(today) : null];
    const free = ({ x: at, y: base, rule }: NonNullable<typeof fiName>) => {
      const x0 = rule ? at : at - nameW;
      const x1 = x0 + nameW;
      const y0 = base - NAME_INK;
      return (
        x0 >= PAD_X &&
        x1 <= W - PAD_X &&
        y0 >= 0 &&
        base <= baseY &&
        rules.every((r) => r === null || r <= x0 || r >= x1) &&
        (base <= baseY - TICK || tickXs.every((k) => k.x <= x0 - PAST_GAP + 1e-6 || k.x >= x1 + PAST_GAP)) &&
        dots.every((d) => clearOf(d, x0, x1, base - RULE_LABEL_HEIGHT, base)) &&
        drawn.every((v) => v.every((a, i) => i === 0 || !entersBox(v[i - 1], a, x0 - LINE_CLEAR, x1 + LINE_CLEAR, y0 - LINE_CLEAR, base + LINE_CLEAR)))
      );
    };
    // Where it is, else by the left end, under or over, else past the line's
    // end, level with it: past an age's tick there too. A tick hard against
    // the name would read as one of its letters, so it keeps off those.
    const past = (from: number) => ({ x: from + PAST_GAP, y: Math.min(fiY + NAME_INK / 2, baseY - 1), rule: true });
    const nearTick = tickXs.filter((k) => k.x > fiX2 && k.x < fiX2 + 2 * PAST_GAP).map((k) => k.x);
    fiName =
      [
        fiName,
        { x: PAD_X, y: fiY + RULE_LABEL_GAP + RULE_LABEL_HEIGHT, rule: true },
        { x: PAD_X, y: fiY - RULE_LABEL_GAP, rule: true },
        past(Math.max(fiX2, ...nearTick)),
      ].find(free) ?? null;
    fiUnnamed = fiName === null;
  }
  // A mark whose age had no room: all of them are named under the chart, so none goes unsaid.
  const unnamed = after ? tickXs.some((t) => !labels.some((l) => l.label === t.short)) : false;
  const named = unnamed ? tickXs.map((t) => t.spelled ?? t.label) : [];
  return { x, y, baseY, line, area, marker, startDot, labels, named, ticks: tickXs, fiY, fiX2, fiName, fiUnnamed, planOff, stopX: stopAge > first ? x(stopAge) : null, recordedLine, plannedLine, todayX: recorded ? x(today) : null };
}

/** Why the saved plan's line isn't drawn, and what it would have shown: the
 *  most the two differed, and where the newest recorded day stands, in the
 *  Progress card's words (ahead, behind, level), which hide amounts leaves. */
function leftOutPlanWords(r: ProgressOverlay, off: { most: number; newest: number }, currency: string | null): string {
  const had = `Where your plan from ${dayName(r.savedDay)} had them isn’t drawn:`;
  if (off.most === 0) return `${had} it matched what was recorded.`;
  const stood = Math.round(off.newest) === 0 ? 'level with it' : `${wholeMoney(Math.abs(off.newest), currency)} ${off.newest > 0 ? 'ahead of' : 'behind'} it`;
  return `${had} at this chart’s scale too little of it would show beside the solid line. The two were at most ${wholeMoney(off.most, currency)} apart; ${onDay(dayName(r.days[r.days.length - 1]))} you were ${stood}.`;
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
  return (
    <div className="plan-path">
      <svg ref={drawnRef} className="chart-svg at-width" viewBox={`0 0 ${W} ${H}`} role="img" aria-label={spoken(summary(props, stopped, after))}>
        {/* The wash first, so the axis, the FI line and its label go over it. */}
        <ChartWash d={geo.area} />
        <line x1={PAD_X} x2={W - PAD_X} y1={geo.baseY} y2={geo.baseY} stroke="var(--border-subtle)" strokeWidth={1} />
        {geo.fiY !== null && (
          <>
            <line x1={PAD_X} x2={geo.fiX2} y1={geo.fiY} y2={geo.fiY} stroke="var(--text-3)" strokeWidth={1} />
            {/* Under the line where the path has crossed it (it runs above
                there) and there is room above the axis, over it otherwise. */}
            {geo.fiName && !geo.fiName.rule && (
              <text className="chart-xlabel" x={geo.fiName.x} y={geo.fiName.y} textAnchor="end">
                {FI_NAME}
              </text>
            )}
          </>
        )}
        <path d={geo.line} fill="none" stroke="var(--data)" strokeWidth={DOT_SIZE} strokeDasharray={DOT_GAP} strokeLinejoin="round" strokeLinecap="round" />
        {geo.stopX !== null && <line x1={geo.stopX} x2={geo.stopX} y1={PAD_TOP} y2={geo.baseY} stroke="var(--text-3)" strokeWidth={1} />}
        {geo.todayX !== null && <line x1={geo.todayX} x2={geo.todayX} y1={PAD_TOP} y2={geo.baseY} stroke="var(--border-subtle)" strokeWidth={1} />}
        {geo.plannedLine && <path d={geo.plannedLine} fill="none" stroke="var(--text-2)" strokeWidth={2} strokeDasharray="5 4" strokeLinejoin="round" strokeLinecap="round" />}
        {geo.recordedLine && <path d={geo.recordedLine} fill="none" stroke="var(--text-1)" strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />}
        {geo.startDot && <circle cx={geo.startDot.x} cy={geo.startDot.y} r={MARKER_R} fill="var(--data)" stroke="var(--canvas)" strokeWidth={2} />}
        {geo.marker && <circle cx={geo.marker.x} cy={geo.marker.y} r={MARKER_R} fill="var(--pos)" stroke="var(--canvas)" strokeWidth={2} />}
        {/* A short line's name, at its left end: over everything, haloed in
            the page's color, so no line crossing it hides the word. */}
        {geo.fiName?.rule && (
          <text className="chart-rule-label" x={geo.fiName.x} y={geo.fiName.y}>
            {FI_NAME}
          </text>
        )}
        {geo.ticks.map((t, i) => (
          <line key={i} x1={t.x} x2={t.x} y1={geo.baseY - TICK} y2={geo.baseY} stroke="var(--text-3)" strokeWidth={1} />
        ))}
        {geo.labels.map((t) => (
          <text key={t.label} className="chart-xlabel" x={t.x} y={H - 6} textAnchor={t.anchor}>
            {t.label}
          </text>
        ))}
      </svg>
      {geo.named.length > 0 && (
        <p className="helper">
          <Masked>{`Marked: ${geo.named.join(', ')}.`}</Masked>
        </p>
      )}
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
      <div className="as-of">
        {`At a steady ${pct(growth)} a year after inflation${walkWords ? `, with ${walkWords}` : withEvents || after?.withEvents ? ', with this plan’s items' : ''}. Real markets don’t move steadily; Drawdown shows how much that matters.`}
      </div>
      {geo.fiUnnamed && <div className="as-of">The thin level line on the chart is your FI number, which you’ve already reached.</div>}
      {leftOut && <div className="as-of">{leftOut}</div>}
      {after && after.runsOutAt !== null && <div className="as-of">{`On this steady path your invested assets run out at ${after.runsOutAt}.`}</div>}
      {recorded && (
        <div className="as-of">
          <Masked>
            {`Before today: your invested assets as recorded since ${dayName(recorded.from)} (the ${geo.planOff ? '' : 'thick '}solid line)${
              geo.planOff
                ? `, in each day’s money. ${leftOutPlanWords(recorded, geo.planOff, currency)}`
                : `, and where your plan from ${dayName(recorded.savedDay)} had them (the dashed line), in each day’s money.`
            } Progress, below, says more.`}
          </Masked>
        </div>
      )}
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
