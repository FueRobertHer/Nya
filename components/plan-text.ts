// Formatting and wording for the Plan tab, kept apart from the components so
// the exact sentences beside each result can be tested (test/plan-tab.test.tsx).
// Imports nothing heavy: no engine, no data.

import type { RuleKind } from '@/lib/fire/rules';
import { PLAN_TO_AGE, formulasTake, type FiView } from '@/lib/fire/plan';
import { amountsHidden, formatDay, hiddenMoney, MINUS, trueMinus } from '@/lib/format';
import type { Method, Rebalance } from '@/lib/fire/simulate';
import type { PathAfter } from '@/lib/fire/path';
import type { BucketMove, HistoryMove } from '@/lib/fire/account-growth';

/** wholeMoney's formatter for each currency, made once: making one costs far
 *  more than writing a figure with it, and a chart or its table writes
 *  hundreds. */
const wholeFormats = new Map<string, Intl.NumberFormat>();

/** Whole currency units: plan figures are estimates, and cents would claim
 *  a precision they don't have. */
export function wholeMoney(n: number, currency: string | null): string {
  const value = Math.round(n) === 0 ? 0 : Math.round(n); // never "-$0"
  // Hidden amounts (lib/format.ts) are written as the formatters write them.
  if (amountsHidden()) return hiddenMoney(value, currency);
  if (currency) {
    try {
      let format = wholeFormats.get(currency);
      if (!format) wholeFormats.set(currency, (format = new Intl.NumberFormat(undefined, { style: 'currency', currency, maximumFractionDigits: 0, minimumFractionDigits: 0 })));
      return trueMinus(format.format(value));
    } catch {
      // An unknown code falls through to "$", like lib/format.ts.
    }
  }
  return (value < 0 ? `${MINUS}$` : '$') + Math.abs(value).toLocaleString(undefined, { maximumFractionDigits: 0 });
}

/** How many accounts grow at their own rate in a plan's growth (FiView
 *  ownRates), said after the rate: ", 2 accounts at their own"; nothing for none. */
export function ownRatesText(n: number): string {
  return n === 0 ? '' : n === 1 ? ', 1 account at its own' : `, ${n} accounts at their own`;
}

/** Said beside a detailed plan's steady rate where accounts grow at their own
 *  (FiView ownRates): from the stop on each tax bucket grows at its accounts'
 *  rate (lib/fire/bucket-growth.ts), so the total no longer follows the blend. */
export function apartWords(growth: number): string {
  return `from the stop on, taxable, tax-deferred, Roth and HSA money each grow at their own accounts’ rates, so together they drift from ${pct(growth)}`;
}

/** A fraction as a percent with no trailing zeros: 0.04 "4%", 0.035 "3.5%", 0.0425 "4.25%". */
export function pct(f: number, maxDigits = 2): string {
  return `${pctNumber(f, maxDigits)}%`;
}

/** The same number without its sign, as a percent field shows it: 0.035 "3.5", for a
 *  placeholder under a label that already says "%". */
export function pctNumber(f: number, maxDigits = 2): string {
  return String(Number((f * 100).toFixed(maxDigits)));
}

/** The rate to say of one worked out from a balance: a tenth of a percent, so every
 *  sentence says one rate. At the rate set (as near as "above what your FI number
 *  assumes" allows), that one, as set. */
export function saidRate(worked: number, set: number): number {
  return Math.abs(worked - set) <= set * 0.001 ? set : Number((worked * 100).toFixed(1)) / 100;
}

/** Whether to say a rate worked out from a balance is above the one set: it is, and the
 *  rate said reads above it too, so a sentence never reads "a 4% withdrawal rate, above
 *  the 4%", nor warns of a rate that only rounded up past the one set. */
export function saidAbove(worked: number, set: number): boolean {
  const reads = (f: number) => Number((f * 100).toFixed(2));
  return worked > set * 1.001 && reads(saidRate(worked, set)) > reads(set);
}

/**
 * A success rate as a percent that never rounds into a claim: "100%" only when
 * every start lasted, "0%" only when none did. 0.996 is ">99%" at whole
 * percents, not "100%", and 0.004 is "<1%".
 */
export function successText(rate: number, digits = 0): string {
  if (rate >= 1) return '100%';
  if (rate <= 0) return '0%';
  const unit = 10 ** -digits;
  const v = Number((rate * 100).toFixed(digits));
  if (v >= 100) return `>${Number((100 - unit).toFixed(digits))}%`;
  if (v <= 0) return `<${unit}%`;
  return `${v}%`;
}

/** Progress toward a target, by the same rule: under the target never reads
 *  "100%" (0.996 is ">99%"); at or past it, the true share ("150%"). */
export function progressText(p: number): string {
  return p >= 1 ? `${Math.round(p * 100)}%` : successText(p);
}

/** "Oct 9, 2025" from "2025-10-09", a calendar day shown as it is, mid
 *  sentence: "today", "yesterday", "Oct 9" this year (lib/format.ts
 *  formatDay). After "on", through onDay. */
export function dayName(iso: string): string {
  return formatDay(iso, { sentence: true });
}

/** The same as a label, a table's cell or a line's start: "Today", "Oct 9". */
export function dayLabel(iso: string): string {
  return formatDay(iso);
}

/** "Oct 9, 2025", always with its year: a chart's axis, which names its ends
 *  the same way whatever today is. */
export function axisDay(iso: string): string {
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d)).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' });
}

/** What the market history is, said the same way everywhere. Shiller's
 *  stock series is the S&P Composite, which is the S&P 500 from its launch in
 *  1957, and his long rate is the 10-year Treasury from 1953, government bond
 *  yields before that (lib/fire/derive.ts). */
export const DATA_STOCKS = 'the S&P Composite (the S&P 500 since 1957) with dividends reinvested';
export const DATA_BONDS = 'long-term US government bonds (10-year Treasuries since 1953)';

/** "Nov 1965" from "1965-11". */
export function monthName(ym: string): string {
  const [y, m] = ym.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, 1)).toLocaleDateString(undefined, { month: 'short', year: 'numeric', timeZone: 'UTC' });
}

/** "about 12.4 years", "under a year". */
export function yearsText(n: number): string {
  if (n <= 0) return 'none';
  if (n < 1) return 'under a year';
  return `about ${Number(n.toFixed(1))} years`;
}

/** Years to FI as the Plan tab and the FI card on Home both show it
 *  (lib/fire/plan.ts FiView.yearsToFi): 0 is there, Infinity never. */
export function yearsToFiText(years: number | null): string {
  if (years === 0) return 'You’re there';
  if (years === Infinity) return 'Not at this rate';
  return years === null ? '--' : yearsText(years);
}

/** The oldest age the answer names (the oldest a plan's ages can be): FI
 *  later than that isn't said as an age. */
const OLDEST = 100;

/** The answer at the top of Your path, and Home's FI line from the same
 *  parts (rollout phase 8b): when FI comes, against the age you'd like to
 *  stop. The kind, the age and the years before the stop age are there for
 *  anything that says it another way. */
export type FiHeadline = {
  kind: 'age' | 'years' | 'there' | 'never' | 'later' | 'no-date' | 'unknown';
  /** "Around age 39", "In about 11.4 years", "You’re at FI"... */
  headline: string;
  /** Against the stop age ("16 years before you stop at 55"), or what
   *  follows from being there; null when there is nothing to say. */
  against: string | null;
  /** The FI age as the headline says it, rounded. */
  age: number | null;
  /** The stop age less that age: above zero before it, below after. */
  before: number | null;
  /** Which ages the answer is still missing. */
  ask: 'both' | 'age' | 'stop' | null;
  /** Reached, and then the projection runs out before the stop age (a
   *  plan's life events can do that): said under it. */
  runsOut: string | null;
};

const years = (n: number) => `${n} year${n === 1 ? '' : 's'}`;

/** Today's age and the stop the figures are at (FiView's stopAge, from
 *  lib/fire/stop.ts stopOf), whether the stop is "when I reach FI", and whether
 *  FI is the earliest stop that lasts (D9, a plan's `lastsIn`). */
export type StopAges = { age: number | null; stopAge: number | null; stopAtFi?: boolean; lasting?: boolean };

/** `runsOutAt`: the age the steady projection can't go on at, when it can't
 *  before the stop age (lib/fire/path.ts); `noDate`: the walk can't get to
 *  FI at all (a cost it can't pay); `need`: what an answer not worked out
 *  waits for, said as the answer (figuresNeed), where the Plan draws it;
 *  `saving`: the date counts savings, so one after the stop rests on them going on. */
export function fiHeadline(
  view: { yearsToFi: number | null; fiAge: number | null },
  ages: StopAges,
  o: { noDate?: boolean; runsOutAt?: number | null; need?: string | null; saving?: boolean } = {}
): FiHeadline {
  // Under "stop when I reach FI" there is no stop age to ask for.
  const noStop = ages.stopAge === null && !ages.stopAtFi;
  const ask: FiHeadline['ask'] = ages.age === null && noStop ? 'both' : ages.age === null ? 'age' : noStop ? 'stop' : null;
  const base = { against: null, age: null, before: null, ask, runsOut: null };
  const y = view.yearsToFi;
  if (o.noDate) return { ...base, kind: 'no-date', headline: 'No FI date' };
  if (y === null) return { ...base, kind: 'unknown', headline: o.need ?? '--' };
  // At FI already; with D9 the stop found is today, which says a stop now
  // lasts in a share of starts, not that the FI number is reached.
  if (y === 0) return { ...base, kind: 'there', headline: ages.lasting ? 'You could stop now' : 'You’re at FI', against: o.runsOutAt != null ? `At these savings it runs out at ${o.runsOutAt}` : null };
  if (y === Infinity) return { ...base, kind: 'never', headline: ages.stopAtFi || ages.lasting ? `Not by ${Math.max(PLAN_TO_AGE, ages.age ?? 0)}` : 'Not reached at this savings rate' };
  const runsOut = o.runsOutAt != null ? `At these savings it runs out at ${o.runsOutAt}` : null;
  if (view.fiAge === null) {
    if (y >= OLDEST) return { ...base, kind: 'later', headline: `Not within ${OLDEST} years at this savings rate` };
    return { ...base, kind: 'years', headline: `In ${yearsText(y)}`, runsOut };
  }
  const age = Math.round(view.fiAge);
  if (age > OLDEST) return { ...base, kind: 'later', headline: `Not before age ${OLDEST} at this savings rate` };
  // The stop is FI's age: one answer for both (lib/fire/steady.ts).
  if (ages.stopAtFi) return { ...base, kind: 'age', headline: `FI and your stop: around ${age}`, age, before: 0, runsOut };
  const t = ages.stopAge;
  const before = t === null ? null : t - age;
  const against =
    t === null || before === null ? null : before > 0 ? `${years(before)} before you stop at ${t}` : before < 0 ? `${years(-before)} after you stop at ${t}${o.saving ? ', if you keep saving until then' : ''}` : `Right when you stop at ${t}`;
  return { ...base, kind: 'age', headline: `Around age ${age}`, against, age, before, runsOut };
}

/** Whether a plan answers with the earliest stop that lasts (D9): it has `lastsIn`,
 *  and its figures have what a search needs (an age, nothing refused or missing). */
export function asksLasting(plan: { lastsIn?: number; age: number | null } & Parameters<typeof formulasTake>[0], flat: { view: Pick<FiView, 'fiNumber' | 'spending' | 'savings' | 'assets'> } | { refused: string }): boolean {
  return plan.lastsIn !== undefined && plan.age !== null && !('refused' in flat) && figuresNeed(flat.view, formulasTake(plan)) === null;
}

/** How D9's answer was found, said under it in place of the steady path's line:
 *  the share of the stress test's starts by the plan's method, and the age the run
 *  lasts to. Says what the age is, never that it is better or safer. */
export function lastingText(found: { age: number | null; to: number | null; share: number }, method: 'historical' | 'monte-carlo', today: number | null): string {
  const pct = `${Math.round(found.share * 100)}%`;
  const of = method === 'historical' ? 'historical starts' : 'Monte Carlo runs';
  if (found.age === null) return `No stop by ${Math.max(PLAN_TO_AGE, today ?? 0)} lasts in at least ${pct} of ${of}.`;
  const to = found.to === null ? '' : ` to ${found.to}`;
  if (today !== null && found.age <= today) return `A stop now lasts${to} in at least ${pct} of ${of}.`;
  return `The earliest stop that lasts${to} in at least ${pct} of ${of}, from what you’d have then.`;
}

/** What moved the walk, in the words the answer, the At age row and the
 *  chart say it with (lib/fire/plan-figures.ts walkFrom): one-offs and
 *  income (a plan's, D15) apart from its life events, both
 *  joined when both. Null when nothing
 *  did. */
export function walkWords(from: { items: boolean; events: boolean; tax?: boolean }): string | null {
  const moved = from.items && from.events ? 'one-offs, income and this plan’s items' : from.items ? 'one-offs and income' : from.events ? EVENTS_WORDS : null;
  if (!from.tax) return moved;
  return moved ? `${moved}, and the tax on what they draw` : 'the tax on what you draw';
}

/** A plan's life events, as the walk's words name them. */
export const EVENTS_WORDS = 'this plan’s items';

/** What a headline's missing ages ask for, on a button that opens the Ages
 *  sheet. */
export function askAgesText(ask: NonNullable<FiHeadline['ask']>): string {
  return ask === 'both' ? 'Add your age and when you’d like to stop' : ask === 'age' ? 'Add your age' : 'Add when you’d like to stop';
}

/** Said in place of a figure the saved rates can't work out (lib/fire/plan.ts
 *  formulasTake), where the FI number says which and where to change them. */
export const ASSUMPTIONS_NEED = 'Needs other assumptions';

/** Said in place of a figure the spending isn't there for. */
export const SPENDING_NEED = 'Needs your annual spending';

/** What a figure resting on the FI number waits for, said as its value in
 *  place of "--" (the Plan's answer): other assumptions,
 *  the spending, or the invested assets or savings that aren't measured or
 *  aren't there. Null when nothing is missing. `takes`: the saved rates can
 *  be worked with. */
export function figuresNeed(view: Pick<FiView, 'fiNumber' | 'spending' | 'savings' | 'assets'>, takes: boolean): string | null {
  if (!takes) return ASSUMPTIONS_NEED;
  if (view.fiNumber === null) return SPENDING_NEED;
  return projectionNeed(view, takes);
}

/** What a balance projected from today's invested assets and savings waits
 *  for (the Plan's balance at the stop age, lib/fire/plan.ts projectFrom),
 *  which never rests on the spending: other assumptions, or the invested
 *  assets or savings that aren't measured or aren't there. Null when nothing
 *  is missing. */
export function projectionNeed(view: Pick<FiView, 'savings' | 'assets'>, takes: boolean): string | null {
  if (!takes) return ASSUMPTIONS_NEED;
  const assetsOff = view.assets.source === 'unmeasured';
  const savingsOff = view.savings.source === 'unmeasured';
  if (assetsOff && savingsOff) return 'Needs your invested assets and savings';
  if (assetsOff) return 'Needs your invested assets';
  if (savingsOff) return 'Needs your savings';
  if (view.assets.value === null && view.savings.value === null) return 'Needs your invested assets or savings';
  return null;
}

/** Coast FI's value when it isn't worked out: the ages it counts the years
 *  between first, then what the FI number needs. */
export function coastNeed(ages: StopAges, view: Pick<FiView, 'fiNumber' | 'spending' | 'savings' | 'assets'>, takes: boolean): string {
  if (!takes) return ASSUMPTIONS_NEED;
  if (ages.age === null && ages.stopAge === null && !ages.stopAtFi) return 'Needs your ages';
  if (ages.age === null) return 'Needs your age';
  if (ages.stopAge === null) return ages.stopAtFi ? `No stop by ${PLAN_TO_AGE}` : 'Needs your stop age';
  return figuresNeed(view, takes) ?? SPENDING_NEED;
}

/** What savings from bank data can't see, said the same way wherever a
 *  savings figure is shown. */
export const PAYROLL_NOTE =
  "Contributions taken from pay before it reaches a bank (a 401(k) Nya can't see, an employer's match) aren't in bank data.";

/** A savings rate as a whole percent, which can be below zero: "34%". */
export function savingsRateText(rate: number): string {
  const p = Math.round(rate * 100);
  return `${p === 0 ? 0 : p}%`;
}

export const RULE_NAMES: Record<RuleKind, string> = {
  constant: 'Constant (the 4% rule)',
  percent: 'Percent of portfolio',
  guardrails: 'Guardrails (Guyton-Klinger)',
  vpw: 'VPW (variable percentage)',
  'floor-ceiling': 'Floor and ceiling',
};

/** What each rule does, in a sentence or two (lib/fire/rules.ts has the exact definitions). */
export function ruleText(kind: RuleKind, opts: { rate: number; floor: number; ceiling: number; expectedReturn: number }): string {
  const r = pct(opts.rate);
  switch (kind) {
    case 'constant':
      return `The first year withdraws ${r} of the starting balance, and every later year the same amount in today's dollars, whatever the market does.`;
    case 'percent':
      return `Every year withdraws ${r} of the balance at the start of that year. It never runs out, but spending rises and falls with the market.`;
    case 'guardrails':
      return `Starts at ${r}, then keeps the amount steady in today's dollars, except: after a losing year it skips the raise for inflation while the withdrawal is above ${r} of the balance; above 120% of that rate it cuts 10% (not in the last 15 years); below 80% it raises 10%.`;
    case 'vpw':
      return `Each year withdraws the share an annuity would pay over the years left, at ${pct(opts.expectedReturn)} expected growth after inflation (from your mix). Spending moves with the market, and the balance ends near zero by design.`;
    case 'floor-ceiling':
      return `Every year withdraws ${r} of the balance, but never less than ${pct(opts.floor, 0)} or more than ${pct(opts.ceiling, 0)} of the first year's amount, in today's dollars.`;
  }
}

export const METHOD_NAMES: Record<Method, string> = {
  historical: 'Historical cycles',
  'monte-carlo': 'Monte Carlo',
};

export const REBALANCE_TEXT: Record<Rebalance, string> = {
  annual: 'rebalanced every year',
  monthly: 'rebalanced every month',
  none: 'never rebalanced',
};

/** What Whole path counts that the FI number leaves out (lib/fire/path.ts
 *  PathAfter.leftOut), behind the chart's info button: up to three by name, then how many
 *  more. Null when it leaves out nothing. */
export function leftOutText(leftOut: PathAfter['leftOut']): string | null {
  const names = leftOut.items.map((i) => `${i.label} ${i.kind === 'income' ? 'from' : 'at'} ${i.age}`);
  if (leftOut.events) names.push('this plan’s items after you stop');
  if (names.length === 0) return null;
  const shown = names.length > 3 ? [...names.slice(0, 3), `${names.length - 3} more`] : names;
  const list = shown.length <= 2 ? shown.join(' and ') : `${shown.slice(0, -1).join(', ')} and ${shown[shown.length - 1]}`;
  // A plan's life events are many, whatever else there is.
  return `Your FI number leaves out ${list}; this path counts ${names.length > 1 || leftOut.events ? 'them' : 'it'}.`;
}

/** The definition shown beside every success rate. */
export function successDefinition(years: number): string {
  return `It counts as lasting if every year’s withdrawal is paid in full, for all ${years} years.`;
}

/** A gap as the points a year said for it: to a tenth, or a hundredth where a
 *  tenth rounds to nothing; 0 where that does too, said as unmoved. */
export function gapPoints(gap: number): number {
  const p = Math.abs(gap) * 100;
  const tenth = Math.round(p * 10) / 10;
  return tenth > 0 ? tenth : Math.round(p * 100) / 100;
}

const HELD_NAMES: Record<BucketMove['bucket'], string> = { taxable: 'taxable', deferred: 'tax-deferred', deferred457: '457(b)', roth: 'Roth', hsa: 'HSA' };
const way = (gap: number) => (gap > 0 ? 'higher' : 'lower');
const pointsOf = (n: number, aYear: boolean) => `${n} ${n === 1 ? 'point' : 'points'}${aYear ? ' a year' : ''}`;
const andList = (parts: string[]) => (parts.length <= 2 ? parts.join(' and ') : `${parts.slice(0, -1).join(', ')} and ${parts[parts.length - 1]}`);

/** The buckets that move, the first with its unit: "taxable 1 point a year
 *  higher, tax-deferred 0.3 lower". */
function movedList(buckets: readonly BucketMove[], aYear: boolean): string[] {
  const out: string[] = [];
  for (const b of buckets) {
    const n = gapPoints(b.gap);
    if (n > 0) out.push(`${HELD_NAMES[b.bucket]} ${out.length === 0 ? pointsOf(n, aYear) : n} ${way(b.gap)}`);
  }
  return out;
}

const nothingMoves = (m: HistoryMove) => gapPoints(m.together) === 0 && (m.buckets ?? []).every((b) => gapPoints(b.gap) === 0);

/** Moved a point a year or more higher, as said: the stress test's line is a
 *  caution instead. Lower is a harder test, so it stays a line. */
export const historyFar = (m: HistoryMove) => m.on && m.together > 0 && gapPoints(m.together) >= 1;

/** What the caution adds to historyLine's words, for historical starts or
 *  Monte Carlo runs. */
export const historyFarText = (runs: boolean) =>
  runs ? 'Every run does far better than the history it’s drawn from, and a rate from a few strong years rarely repeats.' : 'Every start does far better than it did, and a rate from a few strong years rarely repeats.';

/** The stress test's line on its history and your accounts' own growth, under
 *  what counts as lasting: as it ran, or what it is moved by (by bucket with tax
 *  worked out, then together). */
export function historyLine(m: HistoryMove): string {
  if (nothingMoves(m)) return `History as it ran: your accounts’ own growth comes to the plan’s ${pct(m.rate)}.`;
  if (!m.on) return `History as it ran: your accounts’ own growth (${pct(m.blend)} together) counts only in the steady years. Assumptions can move history by it.`;
  const n = gapPoints(m.together);
  if (!m.buckets) return `History moved ${pointsOf(n, true)} ${way(m.together)} by your accounts’ own growth: ${pct(m.blend)} together, against the plan’s ${pct(m.rate)}.`;
  const list = movedList(m.buckets, true);
  const together = n === 0 ? 'unmoved together' : `${list.length === 0 ? pointsOf(n, true) : n} ${way(m.together)} together`;
  return `History moved by your accounts’ own growth: ${[...list, together].join(', ')}.`;
}

/** The note under History as it ran, in Assumptions, for historical starts or
 *  Monte Carlo runs. */
export function historyAsItRanNote(runs: boolean): string {
  return `${runs ? 'Every run is drawn from the market as it was' : 'Every start lives through the market as it was'}, for your mix. Your accounts’ own growth counts only in the steady years.`;
}

/** The note under Moved by their rates, in Assumptions, at the plan's rate as
 *  typed: null while it isn't a rate. */
export function historyMovedNote(m: HistoryMove | null): string {
  const tail = ' A point a year can move the answer by 10 points or more.';
  if (m === null) return `Every year of history moves by your accounts’ gap from the plan’s rate.${tail}`;
  if (nothingMoves(m)) return `Your accounts grow at the plan’s ${pct(m.rate)} together, so nothing moves.${tail}`;
  if (!m.buckets) return `Every year of history ${pointsOf(gapPoints(m.together), false)} ${way(m.together)}: your accounts grow ${pct(m.blend)} together, against the plan’s ${pct(m.rate)}.${tail}`;
  const still = m.buckets.filter((b) => gapPoints(b.gap) === 0).map((b) => HELD_NAMES[b.bucket]);
  const parts = [...movedList(m.buckets, false), ...(still.length > 0 ? [`${andList(still)} unmoved`] : [])];
  return `Every year of history moves by your accounts’ gap from the plan’s ${pct(m.rate)}: ${parts.join(', ')}.${tail}`;
}

/** The short label every result keeps (rollout 6d); the full statement,
 *  HYPOTHETICAL, is said once, in About these numbers. */
export const HYPOTHETICAL_LABEL = 'Hypothetical, from US history: not a prediction, and not advice.';

/** The same under the stress test's figure, always on screen: what it rests on
 *  is in How this is worked out. */
export const HYPOTHETICAL_HERO = 'Hypothetical: not a prediction, and not advice.';

/** The statement about every result, said once, in About these numbers. */
export const HYPOTHETICAL =
  "These results are hypothetical. They show how this plan would have fared in US market history from 1871 to 2023, or in sequences resampled from it, in today's dollars. They are not a prediction and not advice.";
