'use client';

// Single-series net-worth-over-time line chart. Dependency-free inline SVG.
//
// Follows the house dataviz specs: 2px round-capped line in --data (gold),
// a wash under it that fades to nothing (ChartWash), >=8px end-dot with a 2px surface ring, muted
// text tokens for all labels (never the series color), no legend for a
// single series. Every net worth chart (Home's hero, an account's sheet, a
// shared net worth) is drawn at its own width (components/drawn-width.ts),
// so its months are 12px, with no gridlines and no money on the plot (the
// screen review after step 5): its scale is in the readout, in the SVG's
// label (current, low and high) and in "Show as a table". Touch/pointer
// scrubbing snaps a crosshair to the nearest day; the readout lives in a row
// above the plot instead of a floating tooltip, since on a phone the finger
// covers exactly the point being read.
//
// Time ranges (lib/chart-range.ts): buttons under the plot pick a fixed range,
// and with nothing scrubbed the readout shows how much the range moved. Two
// fingers (or a mouse drag) MEASURE instead: the change between two days.
// Explanations of the lines sit behind an info button, not under every chart.
//
// Estimated points carry `estimated: true` and draw as a dashed segment, with
// an "estimated" readout suffix so the region reads as what it is: an
// estimate, not a recorded balance. They are either reconstructed from
// transaction history (see /api/backfill) or, in the net-worth total, a
// straight line across days nothing was recorded (bridgeInteriorEstimates in
// lib/history.ts). A segment joining two points more than a day apart draws
// dashed too, even between real points: every day it spans is unmeasured.
// When the range has no recorded stretch at all (no segment joins two
// recorded points, however far apart, as in a history estimated up to a
// recorded today), dashes would set nothing apart: the line is drawn solid,
// and the readout, the label and the info say once that it is estimated,
// so an estimate never reads as recorded. The look can change with the
// range: a range that reaches a recorded stretch is dashed and solid again.
// A run of recorded points that is dashed only for the days between them
// (a shared net worth, one point a week) stays dashed, whatever estimates
// sit among them.
//
// A month's end from a brokerage's own record (`entered`, imported from
// Vanguard's Performance page, lib/investment-months.ts) is a real balance,
// on the next month's 1st: a segment touching one draws solid across the
// month or less to the next point, since the record says where the balance
// was at each end, and the dashed note leaves it out. Longer, it is days
// with no data like any other. Scrubbed or in the table it reads "End of
// Mar 2022", and the info says where it comes from (`months`).
//
// Notes on the timeline (#50, lib/timeline-notes.ts) mark their days: a
// dotted rule and a small marker, never a change to the line, so a step (an
// account that closed, a house bought) stays as it happened and says what it
// was. Scrubbing to a marked day puts its note in the readout, on the date's
// own line and cut to fit it, so the readout never grows under the finger;
// the whole note is in the list. For keyboard and screen reader, the notes in
// the range are listed under the chart as buttons that select their day, and
// the selection is announced.
//
// The plot is also a slider (role="slider", in the tab order): its name is
// the summary in words, the left and right arrows move it a point at a time,
// Home and End go to the ends, and Escape or leaving it (blur) brings back
// the latest day. It moves exactly what a pointer's scrub moves (the hero's
// figure, or the readout elsewhere). Its value (aria-valuenow and
// aria-valuetext) follows the day only once the keys rest (SETTLE_MS), so a
// screen reader says the new figure once movement stops, not at every step.
//
// As Home's hero (`hero`, look and feel step 5) it runs edge to edge under
// the figure, its months kept inside the page's gutter and the today dot
// ringed in the page; a pointer's scrub moves the hero's figure
// (components/hero-scrub.ts) instead of the readout, which keeps the range's
// change. Elsewhere (an account's sheet, a shared net worth) it keeps to its
// card, in the shape it has always had, and the readout reads the day under
// the finger.
//
// As Accounts > Investments' hero (`outside`) the hero holds the readout: the
// figure is the returns, so the chart draws no readout row or split line,
// it draws its info into the hero (components/hero-scrub.ts HeroInfo), after
// the hero's own lines, to open under its figure from its button, and a scrub or
// a measure goes to the hero with the grey line's value there. The hero's
// figures follow its range, so the range is the hero's too (`range`,
// `ranges`, `onRange`). Its lines are named at their ends (`lineNames`), each
// over or under its own line all along the name, placed from the plot's own
// geometry so no line runs through a name and neither meets the other, the
// dot or the months. A grey name with no room is left out, and with no
// room for Balance neither is drawn; the info names what the plot doesn't.
// The grey line is named where it ends at zero or above, by the runs it is
// drawn in (it stops at zero and starts again there).
//
// ALL TIME. On an investment account's sheet with deposits and withdrawals
// that can be carried (`allTime`, with `baselineFrom`), or months from its
// brokerage that start when it opened (`allTime`, the line starting on their
// $0.00 entered point), the grey line is its deposits less withdrawals since
// it opened, so All is all time: the readout
// reads from $0.00 when the account opened to the last recorded day the
// line reaches, its split line the deposits and withdrawals and the returns
// there, and a scrubbed day all time to that day. From the totals, the
// readout's day also gives the total return on what was deposited
// (lib/returns-rate.ts totalReturn): the totals don't say when the money went
// in, so it is never a year's. Every other range counts from its start.

import { useCallback, useContext, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { formatDay, formatMoney, MINUS, onDay, roundsToNothing, signedPercent, spoken } from '@/lib/format';
import { totalReturn } from '@/lib/returns-rate';
import { ChartWash } from './ChartWash';
import { Masked } from './HideAmounts';
import { Segmented } from './Segmented';
import { MIN_LABEL_GAP as LABEL_GAP, labelWidth, useDrawnWidth } from './drawn-width';
import { HeroInfo, HeroScrub, type HeroReading } from './hero-scrub';
import { useWide } from './wide';
import {
  availableRanges,
  axisTickLadder,
  initialRange,
  rangeLabel,
  RANGE_TEXT,
  sliceRange,
  touchGesture,
  type RangeKey,
  type RangeSet,
} from '@/lib/chart-range';
import { JOINED_DAYS } from '@/lib/investment-months';

export type HistoryPoint = { date: string; value: number; estimated?: boolean; entered?: boolean };
/** Where an account's entered points come from, for the info: the record
 *  ("Vanguard’s Performance page"), the firm, the first day Nya recorded a
 *  balance, the first day of its own activity, before which each month's
 *  deposits and withdrawals are one figure at its middle, and the last
 *  entered point's day, joined straight on to the first recorded day or not
 *  (lib/investment-months.ts `applied`). */
export type MonthsInfo = { source: string; firm: string; first_recorded: string; activity_from: string; entered_to: string; joined: boolean };
/** The grey line by date (lib/growth.ts BaselinePoint): its value, and the
 *  money in and out it holds, whose changes between two points say what
 *  moved between them. */
type Baseline = { date: string; value: number; in: number; out: number }[] | null;
/** A note on the timeline: its day, and what it says. */
export type ChartNote = { date: string; text: string };

/** The plot's box, at the width it is drawn at: `inset` is how far in from
 *  either side the months keep. */
type Frame = { W: number; H: number; left: number; right: number; top: number; bottom: number; inset: number; hero: boolean };
/** A card's chart keeps the shape it has always had (150 to 340), its
 *  months inside its own box, which sits inside the card's padding. */
const cardFrame = (W: number): Frame => ({ W, H: Math.round((W * 150) / 340), left: 8, right: 10, top: 8, bottom: 20, inset: 0, hero: false });
/** The hero's line runs from the screen's edge to the today dot's ring (4 +
 *  2), 120px of plot over 20 for the months, which keep to the page's
 *  gutter, in line with the text above. */
const heroFrame = (W: number, H = 140): Frame => ({ W, H, left: 2, right: 8, top: 8, bottom: 20, inset: 16, hero: true });
/** Home's chart in the wide layout: taller, by its width, as its placeholder is
 *  (app/globals.css .home-skeleton-plot). */
const wideHeroHeight = (W: number) => Math.round(Math.min(300, Math.max(220, W * 0.36)));
/** How far sideways a finger on the hero goes before it scrubs, in CSS
 *  pixels: less, and it may be the start of a scroll. */
const SIDEWAYS = 6;
/** How long the day on the plot rests before the slider's value follows it,
 *  so a screen reader says the figure once, when movement stops. */
const SETTLE_MS = 500;
const DAY_MS = 24 * 60 * 60 * 1000;
/** The gap a step of month labels needs between neighbours, edge to edge,
 *  to be chosen: twice the least, since a label drawn in Red Hat at 12px can
 *  run wider than labelWidth's estimate. */
const AXIS_GAP = 2 * LABEL_GAP;

// Every figure prints in the series' own currency. No currency (a shared
// net-worth total, which has none of its own) formats as "$", as it always
// did; Home's hero passes the currency its figure is in.

// Signed, for growth and a change: "+$1,200.00" / "−$80.00".
function signed(n: number, currency?: string | null): string {
  return (n < 0 ? MINUS : '+') + formatMoney(Math.abs(n), currency);
}

/** A day as the readout says it: "Today", "Sep 3", "Sep 3, 2025" outside this
 *  year (lib/format.ts formatDay); `sentence` for the middle of one. */
function fmtDay(iso: string, sentence = false): string {
  return formatDay(iso, { sentence });
}

/** A point's day as a scrub or the table says it: a month's end from a
 *  brokerage's record, on the next month's 1st, reads "End of Mar 2022". */
function pointDay(p: HistoryPoint, sentence = false): string {
  if (!p.entered) return fmtDay(p.date, sentence);
  const month = new Date(Date.parse(`${p.date}T00:00:00Z`) - DAY_MS).toLocaleDateString('en-US', { month: 'short', year: 'numeric', timeZone: 'UTC' });
  return `${sentence ? 'the end' : 'End'} of ${month}`;
}

/** A point on the plot, in its own units. */
type Pt = readonly [number, number];
/** A line as it is drawn: its runs, each joined point to point (the grey
 *  line starts again where it comes back above zero). */
type Line = readonly (readonly Pt[])[];
/** What a name covers: a 12px line by its width, from its baseline. */
type Box = { l: number; r: number; t: number; b: number };
const nameBox = (x: number, y: number, text: string): Box => ({ l: x - labelWidth(text), r: x, t: y - 11, b: y + 3 });
type Place = { x: number; y: number };
/** Where the lines' names go, each null with no room for it, then said in
 *  the info instead. */
type NamePlaces = { balance: Place | null; grey: Place | null; unnamed: { balance: boolean; grey: boolean } };

/** A run's height at `x`, between its points; null off its ends. */
function heightAt(run: readonly Pt[], x: number): number | null {
  for (let i = 1; i < run.length; i++) {
    const [x0, y0] = run[i - 1];
    const [x1, y1] = run[i];
    if (x >= x0 && x <= x1) return x1 === x0 ? y1 : y0 + ((y1 - y0) * (x - x0)) / (x1 - x0);
  }
  return null;
}

/** The line's heights across a box's width, wherever it runs there. */
function heightsUnder(line: Line, l: number, r: number): number[] {
  return line.flatMap((run) =>
    [heightAt(run, l), heightAt(run, r), ...run.filter(([px]) => px > l && px < r).map(([, py]) => py)].filter((v): v is number => v !== null)
  );
}

/** Whether the line runs through the box, by any of its runs. */
function runsThrough(line: Line, b: Box): boolean {
  return line.some((run) => {
    const ys = heightsUnder([run], b.l, b.r);
    return ys.length > 0 && Math.max(...ys) >= b.t - 1 && Math.min(...ys) <= b.b + 1;
  });
}

const apart = (a: Box, b: Box) => a.r + 4 <= b.l || b.r + 4 <= a.l || a.b + 2 <= b.t || b.b + 2 <= a.t;
const at = (x: number, y: number): Place => ({ x, y: Math.round(y * 10) / 10 });

/** A name by a line, its right end at `x`: over the line or under it, all
 *  along the name's width, so the line never runs through it. Null where
 *  the line doesn't run. */
function byLine(line: Line, x: number, text: string, side: 'over' | 'under'): Place | null {
  const ys = heightsUnder(line, x - labelWidth(text), x);
  if (ys.length === 0) return null;
  return at(x, side === 'over' ? Math.min(...ys) - 6 : Math.max(...ys) + 15);
}

/** The lines' names at their ends. The balance's under its line where it
 *  ends, else over it, sliding left from the end dot a step at a time where
 *  neither fits; the grey line's over its own end, else under it, else the
 *  same short of the balance's name. Each by its own line and never across
 *  the other, inside the plot, clear of each other and of the dot's ring
 *  (4 + 2, so 9 short of the dot). A name with no room is left out, and
 *  with no room for the balance's, neither is drawn. */
function placeNames(gold: Line, grey: Line | null, text: { balance: string; grey: string }, plot: { left: number; floor: number }): NamePlaces {
  const inside = (b: Box) => b.t >= 0 && b.b <= plot.floor && b.l >= plot.left;
  const end = gold[gold.length - 1];
  const dotX = end[end.length - 1][0];
  const hasGrey = !!grey && grey.some((run) => run.length > 0);
  const balances = [0, 12, 24, 36]
    .flatMap((k) => (['under', 'over'] as const).map((side) => byLine(gold, dotX - 9 - k, text.balance, side)))
    .filter((c): c is Place => {
      if (!c) return false;
      const b = nameBox(c.x, c.y, text.balance);
      return inside(b) && !(grey && runsThrough(grey, b));
    });
  const greyFor = (bal: Place) => {
    if (!grey || !hasGrey) return null;
    const balBox = nameBox(bal.x, bal.y, text.balance);
    const last = grey[grey.length - 1];
    const endX = last[last.length - 1][0] - 9;
    for (const x of [endX, balBox.l - 6].filter((x) => x <= endX)) {
      for (const side of ['over', 'under'] as const) {
        const c = byLine(grey, x, text.grey, side);
        if (!c) continue;
        const b = nameBox(c.x, c.y, text.grey);
        if (inside(b) && apart(b, balBox) && !runsThrough(gold, b)) return c;
      }
    }
    return null;
  };
  for (const bal of balances) {
    const g = greyFor(bal);
    if (g) return { balance: bal, grey: g, unnamed: { balance: false, grey: false } };
  }
  const balance = balances[0] ?? null;
  return { balance, grey: null, unnamed: { balance: !balance, grey: hasGrey } };
}

// The hero's line draws in once a page load: the first time Home's chart is
// shown (on its own data, after the skeleton), never again as tabs or
// ranges change. Server and first client render agree (it is false on both),
// so the class is there from the start and nothing flashes.
let heroDrawn = false;

export default function NetWorthChart({
  points: allPoints,
  label = 'Net worth',
  baselineFor,
  baselineFrom = null,
  currency,
  rangeSet = 'balance',
  initialRange: forcedRange,
  owed = false,
  percent = true,
  reserveSplit = false,
  notes,
  hero = false,
  outside = null,
  lineNames = null,
  ranges: givenRanges,
  range: givenRange,
  onRange,
  allTime = false,
  months = null,
  rangeNote = null,
}: {
  points: HistoryPoint[];
  label?: string;
  /** ISO currency of the series (an account's), for every figure the chart prints. */
  currency?: string | null;
  /** The balance at the start of the points given plus net money in since, by
   *  date (lib/growth.ts), drawn as a thin grey line; the balance above it is
   *  growth. Called with the points of the selected range, so the split counts
   *  from the range's start. Must be stable (useCallback). */
  baselineFor?: ((points: HistoryPoint[]) => Baseline) | null;
  /** The day of the money in and out totals the line is carried from, when it
   *  is the account's net money in on each day rather than a balance plus
   *  what moved since (lib/growth.ts usableTotals). */
  baselineFrom?: string | null;
  /** Which ranges to offer: months for balances, years for investments. */
  rangeSet?: RangeSet;
  /** Open on this range instead of the set's usual one (a preview shows All). */
  initialRange?: RangeKey;
  /** A debt: its change has no percentage, which would read as a return.
   *  Nor does an investment's: its change includes money added, and the
   *  added and growth line says how much of it is growth. */
  owed?: boolean;
  /** Give the change a percentage (net worth's). An account's balance chart
   *  says none: a checking account's balance swings with each paycheck and
   *  bill, so "+142%" says nothing about how it is doing. */
  percent?: boolean;
  /** Keep the added-and-growth line's space even while it has nothing to say
   *  (the account's transactions are still loading): it appears in the same
   *  place instead of pushing the chart down when they arrive. */
  reserveSplit?: boolean;
  /** Notes on the timeline, marked on their days (see the header). */
  notes?: readonly ChartNote[];
  /** Home's hero: edge to edge, its scrub moving the figure above (see the
   *  header). */
  hero?: boolean;
  /** Accounts > Investments' hero, which holds the readout (see the header):
   *  its own lines for the info, which the chart draws before its own into
   *  the hero's node (HeroInfo). Only with `hero`. */
  outside?: { info: readonly string[] } | null;
  /** The lines' names, drawn at their ends inside the plot (see the header):
   *  the balance's, and the grey line's while it is drawn. Accounts >
   *  Investments' only; Home's hero has none. */
  lineNames?: { balance: string; grey: string } | null;
  /** The ranges to offer, the one shown and a pick, when the screen's figures
   *  follow the range (Accounts > Investments); otherwise the chart keeps its
   *  own. All three or none. */
  ranges?: RangeKey[];
  range?: RangeKey;
  onRange?: (key: RangeKey) => void;
  /** All is all time (see the header): the grey line is carried from the
   *  totals (`baselineFrom`), or starts on a brokerage's $0.00 when the
   *  account opened. */
  allTime?: boolean;
  /** Where the entered points come from (see the header), for the info. */
  months?: MonthsInfo | null;
  /** Optional short caption shown directly below the range switcher (e.g.
   *  when a multi-account chart starts later than the chosen range). */
  rangeNote?: ReactNode;
}) {
  const svgRef = useRef<SVGSVGElement | null>(null);
  // Home's line draws in, never Investments'.
  const homeHero = hero && !outside;
  const [drawIn] = useState(() => homeHero && !heroDrawn);
  useEffect(() => {
    if (homeHero) heroDrawn = true;
  }, [homeHero]);
  // Drawn at its own width, in the hero's frame or a card's.
  const [drawnRef, drawnW] = useDrawnWidth<SVGSVGElement>();
  const tall = useWide() && homeHero;
  const frame = useMemo(() => (hero ? heroFrame(drawnW, tall ? wideHeroHeight(drawnW) : undefined) : cardFrame(drawnW)), [hero, tall, drawnW]);
  const { W, H } = frame;
  // The SVG itself is the one measured: the hero's is wider than its box, by
  // the bleed.
  const plotRef = useCallback(
    (el: SVGSVGElement | null) => {
      svgRef.current = el;
      drawnRef(el);
    },
    [drawnRef],
  );
  const report = useContext(HeroScrub);
  // A pointer on the plot (a finger, a pen, a mouse over it): only its day
  // moves the hero's figure, never one a note chosen from the list selects.
  const [scrubbing, setScrubbing] = useState(false);
  // The table renders its rows only while it is open.
  const [tableOpen, setTableOpen] = useState(false);
  const [activeState, setActive] = useState<number | null>(null);
  const [measureState, setMeasure] = useState<[number, number] | null>(null);
  const [picked, setPicked] = useState<RangeKey | null>(forcedRange ?? null);
  const [showInfo, setShowInfo] = useState(false);
  // The note last chosen from the list, for the announcement.
  const [chosenNote, setChosenNote] = useState<number | null>(null);
  // The day the slider's value says (null: the latest), once the day on the
  // plot has rested SETTLE_MS (see the header).
  const [settled, setSettled] = useState<number | null>(null);
  const infoId = useId();
  const keysId = useId();
  // Pointers down on the plot (id -> clientX), and where a mouse drag began.
  const pointers = useRef(new Map<number, number>());
  const dragFrom = useRef<number | null>(null);
  // Where the first finger or pen went down, to tell a scrub from a scroll.
  const touchFrom = useRef<{ x: number; y: number } | null>(null);

  const ownRanges = useMemo(() => availableRanges(allPoints, rangeSet), [allPoints, rangeSet]);
  const ranges = givenRanges ?? ownRanges;
  const range =
    givenRange ??
    (picked && ranges.includes(picked) ? picked : initialRange(ranges, rangeSet, allPoints[allPoints.length - 1]?.date ?? ''));
  const points = useMemo(() => sliceRange(allPoints, range), [allPoints, range]);

  // Scrubbed and measured days are indices into `points`: new points (a
  // reload, or another range) make them point at other days, or past the end.
  // Cleared here, during render, so this render never reads a stale one.
  const [gesturePoints, setGesturePoints] = useState(points);
  let active = activeState;
  let measure = measureState;
  if (gesturePoints !== points) {
    setGesturePoints(points);
    setActive(null);
    setMeasure(null);
    setChosenNote(null);
    setSettled(null);
    active = null;
    measure = null;
  }
  useEffect(() => {
    const t = setTimeout(() => setSettled(active), SETTLE_MS);
    return () => clearTimeout(t);
  }, [active]);
  const baseline = useMemo(() => (baselineFor ? baselineFor(points) : null), [baselineFor, points]);

  // Geometry depends only on the data -- memoized so per-pointermove
  // re-renders during scrubbing don't recompute every path.
  const geo = useMemo(() => {
    // points arrive date-sorted ascending from the API
    const ts = points.map((p) => new Date(`${p.date}T00:00:00Z`).getTime());
    const vals = points.map((p) => p.value);
    // Aligned to the balance points by date; null before the baseline starts.
    const byDate = new Map((baseline ?? []).map((b) => [b.date, b] as const));
    const base = points.map((p) => byDate.get(p.date)?.value ?? null);
    const baseIn = points.map((p) => byDate.get(p.date)?.in ?? null);
    const baseOut = points.map((p) => byDate.get(p.date)?.out ?? null);
    // The line is drawn only at zero and above: below it, more has come out
    // than gone in, and the scale goes no lower than zero for that. Where it
    // reaches zero the plot's floor is zero, so it lands on the floor.
    const known = base.filter((b): b is number => b !== null);
    const drawn = known.some((b) => b >= 0);
    const touchesZero = drawn && known.some((b) => b <= 0);
    const inRange = [...vals, ...(drawn ? known.map((b) => Math.max(0, b)) : [])];
    const minT = ts[0];
    const maxT = ts[ts.length - 1];
    let lo = Math.min(...inRange);
    let hi = Math.max(...inRange);
    if (lo === hi) {
      // Flat series: open up a band so the line sits mid-chart.
      const bump = Math.abs(lo) * 0.05 + 1;
      lo -= bump;
      hi += bump;
    }
    const padV = (hi - lo) * 0.06;
    lo -= padV;
    hi += padV;
    if (touchesZero && Math.min(...vals) >= 0) lo = 0;

    const { left, right, top, bottom } = frame;
    const spanT = maxT - minT || 1;
    const x = (t: number) => left + ((t - minT) / spanT) * (W - left - right);
    const y = (v: number) => top + (1 - (v - lo) / (hi - lo)) * (H - top - bottom);

    const xs = ts.map(x);
    const pt = (i: number) => `${xs[i].toFixed(1)},${y(vals[i]).toFixed(1)}`;

    // Split the line into solid (real) and dashed (estimated) runs. A segment
    // touching an estimated point draws dashed, so the style changes exactly
    // at the boundary between reconstructed and recorded history. So does one
    // that skips days: a solid line across a three-week hole would claim
    // three weeks of measurements that were never taken.
    //
    // Unless no stretch of the range is recorded (`uniform`, see the header):
    // no segment, of any length, joins two recorded points. A segment between
    // two recorded points is recorded at both its ends, so a line of recorded
    // points a week apart never qualifies through an estimated week (or an
    // estimated Sunday beside a recorded Monday). Then the line is one solid
    // run, said in words instead.
    // A month's end from a brokerage's record is a real balance at its day,
    // so the month or less between it and the next point isn't unmeasured.
    const gaps = points.map(
      (p, i) => i > 0 && ts[i] - ts[i - 1] > DAY_MS && !((p.entered || points[i - 1].entered) && ts[i] - ts[i - 1] <= JOINED_DAYS * DAY_MS)
    );
    const touches = (i: number) => !!(points[i].estimated || points[i - 1].estimated);
    let recordedSegment = false;
    for (let i = 1; i < points.length; i++) if (!touches(i)) recordedSegment = true;
    const uniform = points.length > 1 && !recordedSegment;
    const runs: { est: boolean; d: string }[] = [];
    const hasGap = gaps.some(Boolean);
    for (let i = 1; i < points.length; i++) {
      const est = !uniform && (touches(i) || gaps[i]);
      const prev = runs[runs.length - 1];
      if (prev && prev.est === est) prev.d += `L${pt(i)}`;
      else runs.push({ est, d: `M${pt(i - 1)}L${pt(i)}` });
    }

    // The baseline has a value for every point from its start to its end,
    // which can be before the last point (the activity known only to an
    // earlier day). Drawn at zero and above only: a stretch below zero ends
    // where the line crosses zero, and one that comes back starts again there.
    const baseStart = base.findIndex((b) => b !== null);
    let baseEnd = base.length - 1;
    while (baseEnd >= 0 && base[baseEnd] === null) baseEnd--;
    let basePath = '';
    // The same, as points, for placing the lines' names.
    const baseRuns: Pt[][] = [];
    if (baseStart >= 0) {
      const at = (px: number, v: number) => `${px.toFixed(1)},${y(v).toFixed(1)}`;
      for (let i = baseStart; i <= baseEnd; i++) {
        const b = base[i] as number;
        if (i === baseStart) {
          if (b >= 0) {
            basePath += `M${at(xs[i], b)}`;
            baseRuns.push([[xs[i], y(b)]]);
          }
          continue;
        }
        const prev = base[i - 1] as number;
        if (prev >= 0 && b >= 0) {
          basePath += `L${at(xs[i], b)}`;
          baseRuns[baseRuns.length - 1].push([xs[i], y(b)]);
        } else if (prev >= 0) {
          const cx = xs[i - 1] + ((xs[i] - xs[i - 1]) * prev) / (prev - b);
          basePath += `L${at(cx, 0)}`;
          baseRuns[baseRuns.length - 1].push([cx, y(0)]);
        } else if (b >= 0) {
          const cx = xs[i - 1] + ((xs[i] - xs[i - 1]) * -prev) / (b - prev);
          basePath += `M${at(cx, 0)}L${at(xs[i], b)}`;
          baseRuns.push([
            [cx, y(0)],
            [xs[i], y(b)],
          ]);
        }
      }
    }

    // Time axis: 12px labels at recognisable dates, each kept inside the
    // frame's inset (the hero's page gutter; a card's own box), anchored so
    // none runs past it. Of the ladder of whole steps (every month, every
    // two...), the densest whose labels all sit AXIS_GAP apart by their
    // widths, so every month that fits is labelled and they stay evenly
    // spaced; a label whose day falls outside the inset is left out, not
    // moved, and a step left with none is passed over. Where no step fits,
    // the sparsest, dropping any label that would crowd the one before it.
    type XTick = { x: number; label: string; anchor: 'start' | 'middle' | 'end' };
    const fromX = Math.max(frame.inset, left);
    const toX = Math.min(W - frame.inset, W - right);
    const place = (step: { date: string; label: string }[], drop: boolean): XTick[] | null => {
      const out: XTick[] = [];
      let lastEnd = -Infinity;
      for (const t of step) {
        const tx = x(Date.parse(`${t.date}T00:00:00Z`));
        if (tx < fromX || tx > toX) continue;
        const w = labelWidth(t.label);
        const anchor = tx - w / 2 < frame.inset ? 'start' : tx + w / 2 > W - frame.inset ? 'end' : 'middle';
        const from = anchor === 'start' ? tx : anchor === 'end' ? tx - w : tx - w / 2;
        if (from - lastEnd < AXIS_GAP) {
          // An end label, pushed in from the edge, that crowds the one
          // before it is left out: the step is still evenly spaced. So is a
          // first label pushed in from the start, when it crowds this one.
          if (anchor === 'end') continue;
          if (out.length === 1 && out[0].anchor === 'start') out.pop();
          else if (!drop) return null;
          else continue;
        }
        lastEnd = from + w;
        out.push({ x: tx, label: t.label, anchor });
      }
      return out;
    };
    const ladder = axisTickLadder(points[0].date, points[points.length - 1].date);
    let xTicks: XTick[] = [];
    for (const step of ladder) {
      const fits = place(step, false);
      if (fits && fits.length > 0) {
        xTicks = fits;
        break;
      }
    }
    if (xTicks.length === 0 && ladder.length > 0) xTicks = place(ladder[ladder.length - 1], true) ?? [];

    const outline = points.map((_, i) => `${i === 0 ? 'M' : 'L'}${pt(i)}`).join('');
    const baseY = H - bottom;
    const area = `${outline}L${xs[xs.length - 1].toFixed(1)},${baseY}L${xs[0].toFixed(1)},${baseY}Z`;
    return { vals, xs, y, runs, uniform, area, baseY, xTicks, hasGap, base, baseIn, baseOut, basePath, baseRuns, baseStart, baseEnd };
  }, [points, baseline, frame, W, H]);

  // The notes in the range, a day each (several notes on one day join), each
  // at the point on its day, or the first one after it: where its step shows.
  const marked = useMemo(() => {
    if (!notes || notes.length === 0 || points.length === 0) return [];
    const first = points[0].date;
    const lastDay = points[points.length - 1].date;
    const byDay = new Map<string, string[]>();
    for (const n of notes) if (n.date >= first && n.date <= lastDay) byDay.set(n.date, [...(byDay.get(n.date) ?? []), n.text]);
    return [...byDay]
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
      .map(([date, texts]) => ({ date, text: texts.join('; '), index: Math.max(0, points.findIndex((p) => p.date >= date)) }));
  }, [notes, points]);
  /** The note text on a point, if any. */
  const noteOn = (i: number) => {
    const here = marked.filter((m) => m.index === i);
    return here.length > 0 ? here.map((m) => m.text).join('; ') : null;
  };

  const { vals, xs, y, runs, uniform, area, baseY, xTicks, hasGap, base, baseIn, baseOut, basePath, baseRuns, baseStart, baseEnd } = geo;
  const last = points.length - 1;
  const hasEstimated = points.some((p) => p.estimated) || hasGap;
  // Dates carry the year outside this one (formatDay), so "Mar 3" is never
  // ambiguous; `dayIn` is the same in the middle of a sentence.
  const day = (i: number) => fmtDay(points[i].date);
  const dayIn = (i: number) => fmtDay(points[i].date, true);
  // A line drawn solid because none of it is recorded says so in words,
  // true to the days that are: a recorded today, or a few recorded days.
  let estimatedWords = '';
  if (uniform) {
    const recorded = points.flatMap((p, i) => (p.estimated ? [] : [i]));
    const except = recorded.length === 0 ? '' : recorded.length === 1 ? `, except ${dayIn(recorded[0])}` : `, except ${recorded.length} recorded days`;
    // Not "from transactions": a day bridged between two others is a
    // straight line across days with no data (lib/history.ts).
    estimatedWords = `Estimated, not recorded${except}.`;
  }

  /**
   * Money in, money out and growth between two points, or null. From the
   * baseline's start to a point says what the line counts from there: with
   * totals, the gap above the line is growth since the account started, so
   * a point's own gap is not the range's.
   *
   * Null on an estimated point: that value is the balance walked back from
   * whenever backfill last ran, with no market movement in it, so "growth"
   * there would be whatever the walk left behind. The summary with nothing
   * scrubbed uses the last REAL point for the same reason.
   */
  function splitBetween(i: number, j: number): { in: number; out: number; growth: number } | null {
    const bi = base[i];
    const bj = base[j];
    if (bi === null || bj === null || points[i].estimated || points[j].estimated) return null;
    return { in: (baseIn[j] as number) - (baseIn[i] as number), out: (baseOut[j] as number) - (baseOut[i] as number), growth: vals[j] - vals[i] - (bj - bi) };
  }
  /** Its parts as the readout says them, those that round to nothing left
   *  out but returns: "$8,000.00 deposits", "$500.00 withdrawals",
   *  "+$6,312.75 returns". */
  function splitParts(s: { in: number; out: number; growth: number }): string[] {
    return [
      ...(roundsToNothing(s.in, currency ?? null) ? [] : [`${formatMoney(s.in, currency)} deposits`]),
      ...(roundsToNothing(s.out, currency ?? null) ? [] : [`${formatMoney(s.out, currency)} withdrawals`]),
      `${signed(s.growth, currency)} returns`,
    ];
  }
  /** "+$2,340.00 (+4.1%)", marked approximate when it starts or ends on an
   *  estimate. No percentage for a debt or an investment (see `owed`), for
   *  one account (`percent`), or from a zero or negative start. */
  function change(i: number, j: number): { text: string; approx: boolean } {
    const d = vals[j] - vals[i];
    const pct = percent && !owed && rangeSet !== 'investment' && vals[i] > 0 ? ` (${d < 0 ? MINUS : '+'}${Math.abs((d / vals[i]) * 100).toFixed(1)}%)` : '';
    const approx = !!(points[i].estimated || points[j].estimated);
    return { text: `${approx ? '≈ ' : ''}${signed(d, currency)}${pct}`, approx };
  }

  // The last real point the baseline reaches: it can stop short of the end
  // when the flows are only known up to an earlier day.
  let lastReal = last;
  while (lastReal > 0 && (points[lastReal].estimated || base[lastReal] === null)) lastReal--;
  // All time, on All only, to the last recorded day the line reaches.
  const lastBase = base[lastReal];
  // From the totals, or from the $0.00 the months start at: never from a
  // line that starts on a balance, which would count it as deposits.
  const opensAtZero = baseStart === 0 && !!points[0].entered && vals[0] === 0;
  const whole =
    range === 'ALL' && allTime && (baselineFrom || opensAtZero) && lastBase !== null && !points[lastReal].estimated
      ? { net: lastBase, returns: vals[lastReal] - lastBase, to: lastReal < last ? points[lastReal].date : null }
      : null;
  // From the totals: the returns on every deposit since the account opened,
  // the line's money in there (see the header). Not from months alone.
  const wholeTotal = whole && baselineFrom ? totalReturn(whole.returns, baseIn[lastReal] ?? 0) : null;
  const rangeChange = change(0, last);

  /** All time to a point: the grey line there is the net deposits and
   *  withdrawals since the account opened, and the balance above it the
   *  returns (see the header). */
  function wholeTo(i: number): string {
    const b = base[i];
    if (b === null || points[i].estimated) return '';
    return `${signed(b, currency)} deposits & withdrawals · ${signed(vals[i] - b, currency)} returns`;
  }

  let splitText = '';
  if (measure) {
    const s = splitBetween(measure[0], measure[1]);
    if (s) splitText = splitParts(s).join(' · ');
  } else if (active !== null && whole) {
    splitText = wholeTo(active);
  } else if (active !== null) {
    const s = baseStart >= 0 && active >= baseStart ? splitBetween(baseStart, active) : null;
    if (s) splitText = splitParts(s).join(' · ');
  } else if (whole) {
    splitText = `All time: ${signed(whole.net, currency)} deposits & withdrawals · ${signed(whole.returns, currency)} returns`;
  } else {
    const s = baseStart >= 0 ? splitBetween(baseStart, lastReal) : null;
    if (s) {
      const from = `${day(baseStart)} to ${day(lastReal)}: `;
      // Counted over a shorter stretch than the range, the parts can't add up
      // to the range's change above, so that stretch's own change leads.
      if (baseStart > 0 || lastReal < last) {
        const parts = splitParts(s);
        const list = parts.length === 1 ? parts[0] : `${parts.slice(0, -1).join(', ')} and ${parts[parts.length - 1]}`;
        splitText = `${from}${signed(vals[lastReal] - vals[baseStart], currency)}, with ${list}`;
      } else splitText = `${from}${splitParts(s).join(' · ')}`;
    }
  }

  // The lines' names at their ends (see the header), from the plot's own
  // geometry: the gold line's points, and the grey line's runs as drawn,
  // named where it ends at zero or above. Once a plot, not each scrub.
  const names = useMemo(() => {
    if (!lineNames) return null;
    const gold = [xs.map((px, i): Pt => [px, y(vals[i])])];
    const named = !!basePath && baseEnd >= 0 && (base[baseEnd] as number) >= 0;
    return placeNames(gold, named ? baseRuns : null, lineNames, { left: frame.left, floor: baseY });
  }, [lineNames, xs, y, vals, basePath, baseRuns, base, baseEnd, frame.left, baseY]);
  // What the plot couldn't name, said first in the info.
  const unnamedLine =
    names && lineNames && (names.unnamed.balance || names.unnamed.grey)
      ? names.unnamed.balance && names.unnamed.grey
        ? `The gold line is ${lineNames.balance}, and the grey line is ${lineNames.grey}.`
        : names.unnamed.balance
          ? `The gold line is ${lineNames.balance}.`
          : `The grey line is ${lineNames.grey}.`
      : null;

  const info: string[] = [];
  // Outside the chart, the hero says what its lines are and where they
  // count from; where the grey line stops is still said here.
  if (months && !outside && points.some((p) => p.entered))
    info.push(
      `${months.joined ? `Before ${fmtDay(months.first_recorded, true)}, the first recorded day,` : `Until ${fmtDay(months.entered_to, true)},`} the balance is each month’s end from ${months.source}, joined by straight lines.`
    );
  if (baseStart >= 0) {
    // Below zero the line isn't drawn (see geo): said, with the day it
    // stopped when it went below once and stayed there.
    const shown = base.slice(baseStart, baseEnd + 1) as number[];
    const below = shown.findIndex((b) => b < 0);
    const stays = below > 0 && shown.slice(below).every((b) => b < 0);
    const firstRecorded = points.slice(0, baseStart).every((p) => p.estimated);
    const none = !shown.some((b) => b >= 0);
    const more =
      baselineFrom || whole || outside ? 'more had come out than gone in' : `more had come out than the balance ${onDay(dayIn(baseStart))} and deposits since`;
    const greyName = lineNames?.grey ?? null;
    if (none)
      info.push(
        `${greyName ? `${greyName} isn’t drawn for this range` : 'No grey line for this range'}: all through it, ${more}${baselineFrom || whole ? ', so deposits less withdrawals were below zero' : ''}.`
      );
    else {
      if (!outside)
        info.push(
          baselineFrom
            ? `Grey line: your deposits less withdrawals by each day, from your totals for ${fmtDay(baselineFrom, true)}. The gap above it is your returns so far.`
            : whole
              ? `Grey line: your deposits less withdrawals by each day, from ${formatMoney(0, currency)} when the account opened. The gap above it is your returns so far.`
              : `Grey line: the balance ${onDay(dayIn(baseStart))} plus deposits less withdrawals since. The gap above it is your returns.`
        );
      if (!outside && months && points[baseStart].date < months.activity_from)
        info.push(`${months.firm} gives one figure a month, so until ${fmtDay(months.activity_from, true)}, when Nya’s activity starts, each month’s deposits and withdrawals are drawn at its middle.`);
      if (stays) info.push(`${greyName ?? 'It'} stops at zero ${onDay(dayIn(baseStart + below))}: from then on, ${more}.`);
      else if (below >= 0) info.push(`${greyName ?? 'It'} stops at zero on the days ${more}.`);
    }
    if (outside) {
      // The hero's lines say it.
    } else if (baselineFrom && whole) {
      info.push(`All time starts at ${formatMoney(0, currency)}, when the account opened, and counts from your totals for ${fmtDay(baselineFrom, true)}.`);
      if (wholeTotal)
        info.push(
          'Total return: your investment returns as a share of everything deposited since the account opened, with withdrawals not taken off. It isn’t a yearly rate: Nya doesn’t know when the money before its records went in.'
        );
    }
    else if (baselineFrom && baseStart > 0)
      info.push(`Deposits, withdrawals and returns for the range count from ${dayIn(baseStart)}${firstRecorded ? ', the first recorded day' : ''}.`);
  }
  if (uniform) info.push(`${estimatedWords} No stretch of this range is recorded, so the line is solid.`);
  else if (hasEstimated) info.push('Dashed: estimated, from transactions or across days with no data.');
  // Only where the readout gives the range's change.
  if (rangeChange.approx && !outside && !whole) info.push('≈: the change starts or ends on an estimated balance.');
  if (marked.length > 0) info.push('Dotted lines mark your notes: touch the day to read one, or pick it from the list below.');
  info.push('Touch with two fingers, or drag with a mouse, to compare two days.');

  function indexAt(clientX: number): number {
    const svg = svgRef.current;
    if (!svg) return 0;
    const rect = svg.getBoundingClientRect();
    const px = ((clientX - rect.left) / rect.width) * W;
    let best = 0;
    let bestDist = Infinity;
    for (let i = 0; i < xs.length; i++) {
      const d = Math.abs(xs[i] - px);
      if (d < bestDist) {
        bestDist = d;
        best = i;
      }
    }
    return best;
  }

  // Touch and pen: one finger scrubs, two measure between them.
  function fromTouches() {
    const g = touchGesture([...pointers.current.values()].map(indexAt));
    setActive(g.active);
    setMeasure(g.measure);
  }

  function onPointerDown(e: React.PointerEvent<SVGSVGElement>) {
    // Only the main mouse button; a right-click opens the menu, not a drag.
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    setChosenNote(null);
    // A mouse scrubs at once. A finger or a pen on the hero may be starting
    // to scroll the page (pan-y), which the browser cancels a few pixels
    // later: it moves the figure only once it goes sideways (onPointerMove).
    if (e.pointerType === 'mouse') setScrubbing(true);
    else if (pointers.current.size === 0) touchFrom.current = { x: e.clientX, y: e.clientY };
    // Captured by the chart itself, for every kind of pointer: otherwise a
    // touch is captured by the dot or crosshair it landed on, which is
    // replaced as it moves, and a finger lifted off the chart would never
    // report its pointerup and stay "down" for good.
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // No active pointer to capture (a synthetic event): nothing to keep.
    }
    if (e.pointerType === 'mouse') {
      e.preventDefault(); // no text selection while dragging
      dragFrom.current = indexAt(e.clientX);
      setMeasure(null);
      setActive(dragFrom.current);
      return;
    }
    pointers.current.set(e.pointerId, e.clientX);
    fromTouches();
  }

  function onPointerMove(e: React.PointerEvent<SVGSVGElement>) {
    if (e.pointerType === 'mouse') {
      const i = indexAt(e.clientX);
      // A drag begun before the points changed started on another chart.
      if (dragFrom.current !== null && dragFrom.current > last) dragFrom.current = null;
      if (dragFrom.current !== null && e.buttons & 1) {
        // Dragging with the button held: measure from where it went down.
        const g = touchGesture([dragFrom.current, i]);
        setMeasure(g.measure);
        setActive(g.active);
      } else {
        setActive(i);
      }
      setScrubbing(true);
      return;
    }
    if (!pointers.current.has(e.pointerId)) return;
    pointers.current.set(e.pointerId, e.clientX);
    fromTouches();
    // Sideways past a few pixels: a scrub, not the start of a scroll.
    const from = touchFrom.current;
    if (from && !scrubbing) {
      const dx = Math.abs(e.clientX - from.x);
      if (dx >= SIDEWAYS && dx > Math.abs((e.clientY ?? from.y) - from.y)) setScrubbing(true);
    }
  }

  function onPointerEnd(e: React.PointerEvent<SVGSVGElement>) {
    if (e.pointerType === 'mouse') {
      dragFrom.current = null;
      setMeasure(null);
      return;
    }
    if (!pointers.current.delete(e.pointerId)) return; // already ended
    fromTouches();
    if (pointers.current.size === 0) {
      setScrubbing(false);
      touchFrom.current = null;
    }
  }

  function onPointerLeave(e: React.PointerEvent<SVGSVGElement>) {
    // A captured mouse drag keeps its events; a plain hover ends here. Touch
    // ends in onPointerEnd.
    if (e.pointerType === 'mouse' && dragFrom.current === null) {
      setActive(null);
      setScrubbing(false);
    }
  }

  /** Back to the latest day: nothing scrubbed, measured or chosen. */
  function backToToday() {
    setActive(null);
    setMeasure(null);
    setChosenNote(null);
    setScrubbing(false);
  }

  // The keys move the day as a pointer's scrub does (see the header).
  function onKeyDown(e: React.KeyboardEvent<SVGSVGElement>) {
    const from = measure ? measure[1] : (active ?? last);
    let to: number;
    switch (e.key) {
      case 'ArrowLeft':
      case 'ArrowDown':
        to = Math.max(0, from - 1);
        break;
      case 'ArrowRight':
      case 'ArrowUp':
        to = Math.min(last, from + 1);
        break;
      case 'Home':
        to = 0;
        break;
      case 'End':
        to = last;
        break;
      case 'Escape':
        // Nothing to put back: the key is the page's (a sheet closes).
        if (active === null && measure === null) return;
        e.preventDefault();
        e.stopPropagation();
        backToToday();
        return;
      default:
        return;
    }
    e.preventDefault();
    setMeasure(null);
    setChosenNote(null);
    setActive(to);
    setScrubbing(true);
  }

  function onBlur() {
    // A finger or a mouse drag still on the plot ends by its own events.
    if (pointers.current.size > 0 || dragFrom.current !== null) return;
    backToToday();
  }

  function pickRange(key: RangeKey) {
    if (onRange) onRange(key);
    else setPicked(key);
    setActive(null);
    setMeasure(null);
    setChosenNote(null);
    setScrubbing(false);
  }

  /** A note chosen from the list: its day is scrubbed to, and announced. */
  function chooseNote(i: number) {
    setMeasure(null);
    setActive(marked[i].index);
    setChosenNote(i);
    setScrubbing(false);
  }

  // The hero's figure follows a pointer's or the keys' day (never a
  // measurement's, which is too long for its line, nor a note chosen from the
  // list), in the same frame as the plot; gone when the pointer or the keys
  // let go (Escape, blur), or the chart is.
  const heroDay = hero && scrubbing && !measure && active !== null && points[active] ? active : null;
  const heroNote = heroDay === null ? null : noteOn(heroDay);
  // Outside the chart, a measure goes to the hero too, its first day in `from`.
  const m0 = hero && outside && measure && points[measure[1]] ? measure[0] : null;
  const m1 = m0 === null || !measure ? null : measure[1];
  const reading = useMemo((): HeroReading | null => {
    if (m0 !== null && m1 !== null) {
      return {
        value: vals[m1],
        day: pointDay(points[m1]),
        date: points[m1].date,
        estimated: !!points[m1].estimated,
        note: null,
        base: base[m1],
        from: { value: vals[m0], base: base[m0], day: pointDay(points[m0]), estimated: !!points[m0].estimated },
      };
    }
    if (heroDay === null) return null;
    return {
      value: vals[heroDay],
      day: pointDay(points[heroDay]),
      date: points[heroDay].date,
      estimated: !!points[heroDay].estimated,
      note: heroNote,
      base: base[heroDay],
    };
  }, [m0, m1, heroDay, heroNote, vals, base, points]);
  useLayoutEffect(() => {
    if (!hero || !report) return;
    report(reading);
    return () => report(null);
  }, [hero, report, reading]);
  // In the hero, the readout keeps the range's change while a pointer moves
  // the figure; a note chosen from the list still reads its day here.
  const readActive = hero && scrubbing ? null : active;

  let readValue: string;
  let readDate: string;
  let readNote: string | null = null;
  // On an investment account's chart, what the figure is, beside it: its
  // change in balance (deposits in it), or a day's balance, so it isn't read
  // as the returns Investments gives it; those are in the line under it.
  let readWhat: string | null = rangeSet === 'investment' ? 'change in balance' : null;
  if (measure) {
    readValue = change(measure[0], measure[1]).text;
    readDate = `${pointDay(points[measure[0]])} to ${pointDay(points[measure[1]])}`;
  } else if (readActive !== null) {
    readValue = formatMoney(vals[readActive], currency);
    if (readWhat) readWhat = 'balance';
    readNote = noteOn(readActive);
    readDate = `${pointDay(points[readActive])}${points[readActive].estimated ? ' · estimated' : ''}`;
  } else if (whole) {
    // From $0.00 when the account opened: its balance, measured.
    readValue = signed(whole.net + whole.returns, currency);
    readDate = whole.to ? `All time, to ${fmtDay(whole.to, true)}` : 'All time';
    // The percentage alone, so the line fits a phone and keeps its height as a
    // day is scrubbed; the info says what it divides by.
    if (wholeTotal) readDate += ` · ${signedPercent(wholeTotal.value)} total return`;
  } else {
    readValue = rangeChange.text;
    // The range's own words, which read alone ("Past month", "Since Dec 9,
    // 2025"); "estimated" said once here when the line is solid for being
    // all an estimate.
    readDate = `${rangeLabel(range, points[0].date, points[last].date)}${uniform ? ' · estimated' : ''}`;
  }

  // The slider's value: the day the plot rested on, said as the figure, its
  // day, and what it is ("estimated", a note), as the hero's line says them.
  const said = settled !== null && settled <= last ? settled : last;
  const saidNote = noteOn(said);
  const valueText = spoken(
    `${formatMoney(vals[said], currency)} ${points[said].entered ? `at ${pointDay(points[said], true)}` : onDay(dayIn(said))}${points[said].estimated ? ', estimated' : ''}${saidNote ? `. ${saidNote}` : ''}`
  );

  const infoLines = outside ? [...(unnamedLine ? [unnamedLine] : []), ...outside.info, ...info] : info;
  // Under the hero's figure, in its node (HeroInfo), where it has one.
  const heroInfo = useContext(HeroInfo);
  const infoParas = infoLines.map((n) => (
    <p key={n}>
      <Masked>{n}</Masked>
    </p>
  ));
  const heroRangeReadout = hero && !outside && !measure && readActive === null && !whole;

  return (
    <div>
      {!outside && (
        <div className={`chart-readout chart-readout-stable${heroRangeReadout ? ' hero-range-readout' : ''}`}>
          <span className="chart-readout-value">
            <Masked>{readValue}</Masked>
          </span>
          {readWhat && <span className="chart-readout-what">{readWhat}</span>}
          {readNote ? (
            <span className="chart-readout-date chart-readout-noted">
              <span className="chart-readout-day">{readDate}</span>
              <span className="chart-readout-note">{`\u00a0·\u00a0${readNote}`}</span>
            </span>
          ) : (
            <span className="chart-readout-date">{readDate}</span>
          )}
          <button
            type="button"
            className="chart-info-btn"
            aria-label="About this chart"
            aria-expanded={showInfo}
            aria-controls={infoId}
            onClick={() => setShowInfo((s) => !s)}
          >
            <svg viewBox="0 0 16 16" aria-hidden="true">
              <circle cx="8" cy="8" r="6.5" fill="none" stroke="currentColor" strokeWidth="1.3" />
              <circle cx="8" cy="5" r="0.9" fill="currentColor" />
              <path d="M8 7.2v4.3" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
            </svg>
          </button>
        </div>
      )}
      {/* The line keeps its height whenever the chart can show it at all, so
          scrubbing to a day without a split (or the data arriving late) moves
          nothing below it. */}
      {!outside && (splitText || reserveSplit || baselineFor) && (
        <div className="chart-readout-split">{splitText ? <Masked>{splitText}</Masked> : <>&nbsp;</>}</div>
      )}

      <svg
        ref={plotRef}
        className={hero ? `chart-svg at-width hero-chart${drawIn ? ' draw-in' : ''}` : 'chart-svg at-width'}
        viewBox={`0 0 ${W} ${H}`}
        role="slider"
        tabIndex={0}
        aria-label={spoken(
          `${label} from ${dayIn(0)} to ${dayIn(last)}. Currently ${formatMoney(vals[last], currency)}. Low ${formatMoney(Math.min(...vals), currency)}, high ${formatMoney(Math.max(...vals), currency)}.${lineNames && basePath ? ` A second line is ${lineNames.grey}.` : ''}${marked.length > 0 ? ` ${marked.length === 1 ? 'One note is' : `${marked.length} notes are`} marked, listed below the chart.` : ''}${uniform ? ` ${estimatedWords}` : ''}`
        )}
        aria-describedby={keysId}
        aria-valuemin={1}
        aria-valuemax={points.length}
        aria-valuenow={said + 1}
        aria-valuetext={valueText}
        onKeyDown={onKeyDown}
        onBlur={onBlur}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerEnd}
        onPointerCancel={onPointerEnd}
        onLostPointerCapture={onPointerEnd}
        onPointerLeave={onPointerLeave}
      >
        {/* No gridlines and no money on the plot: the scale is in the
            readout, the label and the table. */}
        <ChartWash d={area} />
        {/* the measured stretch: the wash between its two days, in a deeper
            gold over the wash */}
        {measure && (
          <path
            d={`M${xs[measure[0]].toFixed(1)},${baseY}${xs
              .slice(measure[0], measure[1] + 1)
              .map((mx, k) => `L${mx.toFixed(1)},${y(vals[measure[0] + k]).toFixed(1)}`)
              .join('')}L${xs[measure[1]].toFixed(1)},${baseY}Z`}
            fill="var(--data)"
            opacity={0.16}
          />
        )}
        {basePath && (
          <path
            className="chart-baseline"
            d={basePath}
            fill="none"
            stroke="var(--text-2)"
            strokeWidth={1.25}
            strokeLinejoin="round"
            strokeLinecap="round"
          />
        )}
        {runs.map((run, i) => (
          <path
            key={i}
            d={run.d}
            fill="none"
            stroke="var(--data)"
            strokeWidth={2}
            strokeLinejoin="round"
            strokeLinecap="round"
            strokeDasharray={run.est ? '5 4' : undefined}
          />
        ))}

        {/* notes: a dotted rule on each marked day, and a small marker at
            its foot; the chosen one's in full. Neutral, not --warn: a note
            asks for nothing. The line itself is untouched. */}
        {marked.map((m) => {
          const on = active === m.index;
          return (
            <g key={m.date} className="chart-note-mark" opacity={on ? 1 : 0.6}>
              <line x1={xs[m.index]} x2={xs[m.index]} y1={frame.top} y2={baseY} stroke="var(--text-2)" strokeWidth={1} strokeDasharray="1 3" />
              <path d={`M${xs[m.index].toFixed(1)},${baseY - 7}l3.5,3.5l-3.5,3.5l-3.5,-3.5Z`} fill="var(--text-2)" />
            </g>
          );
        })}

        {/* crosshairs: one while scrubbing, two while measuring */}
        {(measure ?? (active !== null ? [active] : [])).map((i) => (
          <line key={i} x1={xs[i]} x2={xs[i]} y1={frame.top} y2={baseY} stroke="var(--border-strong)" strokeWidth={1} />
        ))}

        {/* end-dot (or the active or measured dots) with a 2px ring in what
            is behind it: the card, or the page under the hero */}
        {(measure ?? [active ?? last]).map((i) => (
          <circle key={i} cx={xs[i]} cy={y(vals[i])} r={4} fill="var(--data)" stroke={hero ? 'var(--canvas)' : 'var(--surface)'} strokeWidth={2} />
        ))}

        {/* the lines' names at their ends, over everything, haloed in what is
            behind them (.chart-rule-label) */}
        {names && lineNames && (
          <>
            {names.grey && (
              <text className="chart-rule-label" x={names.grey.x} y={names.grey.y} textAnchor="end">
                {lineNames.grey}
              </text>
            )}
            {names.balance && (
              <text className="chart-rule-label" x={names.balance.x} y={names.balance.y} textAnchor="end">
                {lineNames.balance}
              </text>
            )}
          </>
        )}

        {/* time axis */}
        {xTicks.map((t) => (
          <text key={t.x} className="chart-xlabel" x={t.x} y={H - 6} textAnchor={t.anchor}>
            {t.label}
          </text>
        ))}
      </svg>
      <p id={keysId} className="visually-hidden">
        Left and right arrows move from day to day, Home and End go to the first and last day, and Escape goes back to the latest.
      </p>

      {ranges.length > 1 && (
        <Segmented compact className="chart-range-switch" label="Time range" value={range} onChange={pickRange} options={ranges.map((key) => [key, RANGE_TEXT[key]] as const)} />
      )}
      {rangeNote}

      {/* The notes in the range, for a keyboard and a screen reader: each
          selects its day, as scrubbing to it does. */}
      {marked.length > 0 && (
        <ul className="chart-notes" aria-label="Notes on this chart">
          {marked.map((m, i) => (
            <li key={m.date}>
              <button type="button" className="chart-note-btn" aria-pressed={active === m.index} onClick={() => chooseNote(i)} onFocus={() => chooseNote(i)}>
                <span className="chart-note-day">{fmtDay(m.date)}</span> {m.text}
              </button>
            </li>
          ))}
        </ul>
      )}
      <p className="visually-hidden" aria-live="polite">
        {chosenNote !== null && marked[chosenNote] && points[marked[chosenNote].index]
          ? spoken(`${fmtDay(marked[chosenNote].date)}: ${marked[chosenNote].text}. ${label} ${formatMoney(vals[marked[chosenNote].index], currency)} ${onDay(dayIn(marked[chosenNote].index))}.`)
          : ''}
      </p>

      {/* The plot has no money on it: every point in the range, newest
          first, for anyone who can't read the line. Its rows render only
          while it is open, and through Masked each time (never memoized as
          text), so hide amounts masks them. */}
      <details className="plan-table-view" onToggle={(e) => setTableOpen(e.currentTarget.open)}>
        <summary>Show as a table</summary>
        {tableOpen && (
          <table>
            <caption className="visually-hidden">{label} by day</caption>
            <thead>
              <tr>
                <th scope="col">Day</th>
                <th scope="col" className="num">{label}</th>
              </tr>
            </thead>
            <tbody>
              {points
                .map((p, i) => (
                  <tr key={p.date}>
                    <td>
                      {pointDay(p)}
                      {p.estimated ? ' · estimated' : ''}
                    </td>
                    <td className="num">
                      <Masked>{formatMoney(p.value, currency)}</Masked>
                    </td>
                  </tr>
                ))
                .reverse()}
            </tbody>
          </table>
        )}
      </details>

      {/* In the markup even while closed (hidden), so it is one tap to show and
          the page never shifts while loading it. The hero opens its own. */}
      {outside ? (
        heroInfo && createPortal(infoParas, heroInfo)
      ) : (
        <div id={infoId} className="chart-info" hidden={!showInfo}>
          {infoParas}
        </div>
      )}
    </div>
  );
}
