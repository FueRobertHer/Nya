// components/plan-items.ts
//
// The Timeline's words (the tax plan's E2: components/PlanTimeline.tsx and
// components/PlanItemSheet.tsx): Add's templates in their four groups, the
// empty Timeline's chips, an item's start and end in words, each row's sub
// and amount, the points in time the card hangs its rows on, the name a copy
// made from an item takes, a refusal of itemRules with the items' names, and
// the sheet's "what is possible" lines. Kept apart from the components so
// the exact sentences are tested. Every amount goes through the `money` a
// caller gives (components/plan-text.ts wholeMoney), so hidden amounts stay
// hidden; a copy's name never holds one, since a name isn't masked.

import type { ItemAges } from '@/lib/fire/compile';
import { INCOME_KINDS, ITEM_LIMITS, ONCE_KINDS, onPath, type Anchor, type ItemKind, type PlanItem, type When } from '@/lib/fire/items';
import { fiNumber } from '@/lib/fire/fi';
import { PLAN_TO_AGE, stopOf } from '@/lib/fire/plan';
import type { PlanFigures } from '@/lib/fire/plan-figures';
import type { FiredResult, SimPlan } from '@/lib/fire/simulate';
import type { FirePlanV2 } from '@/lib/fire/plan-v2';
import { nameTaken, SCENARIO_NAME_MAX } from '@/lib/fire/plan-list';
import type { Unplaced } from '@/lib/fire/steady';
import { fiWhen, lifeChoiceText, type FiWhen } from './plan-fi-when';
import { EVENT_PART_TEXT, shortText } from './plan-scenario-text';

type Money = (n: number) => string;

/** What the words read of a plan: its items and the ages that place them. */
type Facts = Pick<FirePlanV2, 'items' | 'age' | 'partnerAge' | 'targetAge' | 'stopAtFi'>;

export type TemplateGroup = 'out' | 'in' | 'work' | 'milestones';

export const TEMPLATE_GROUPS: readonly { id: TemplateGroup; name: string }[] = [
  { id: 'out', name: 'Money out' },
  { id: 'in', name: 'Money in' },
  { id: 'work', name: 'Work' },
  { id: 'milestones', name: 'Milestones' },
];

/** One of the kinds a template's sheet asks between ("What it is"): a kind
 *  that is taxed its own way. */
export type KindChoice = { kind: ItemKind; name: string; note: string };

export type ItemTemplate = {
  id: string;
  group: TemplateGroup;
  /** The kind a new item takes: the first of `kinds` when it asks. */
  kind: ItemKind;
  /** Add's row, the chip and the sheet's title. */
  label: string;
  /** Add's line under the row: what it covers. */
  sub: string;
  /** The item's name, as the form starts it. */
  name: string;
  /** The kinds its sheet asks between, each with the name the form takes
   *  while the person hasn't typed their own. */
  kinds?: readonly KindChoice[];
};

/** Income's kinds: taxed apart (Social Security in part, the rest in full),
 *  so the sheet asks which. */
export const INCOME_CHOICES: readonly KindChoice[] = [
  { kind: 'social-security', name: 'Social Security', note: 'As your statement gives it' },
  { kind: 'pension', name: 'A pension', note: 'From a job you had' },
  { kind: 'other-income', name: 'Other income', note: 'Rent, a business, an annuity' },
];

/** Add to your Timeline's 8 templates (timeline.md), in their groups'
 *  order. A template fills in nothing but the item's name and its kind's
 *  direction: every amount, age and length is the person's own. A car, a
 *  child, a loan paid off and a career break have no row of their own: they
 *  are a cost, a change in spending and a change in pay. A milestone holds
 *  no money: it is a point items can start or end on. */
export const ITEM_TEMPLATES: readonly ItemTemplate[] = [
  { id: 'cost', group: 'out', kind: 'one-off', label: 'A cost', sub: 'Once or every few years: a car, a roof, a wedding', name: 'A cost' },
  { id: 'spending', group: 'out', kind: 'spending', label: 'A change in spending', sub: 'More or less a year: a child, a loan paid off, travel', name: 'A change in spending' },
  { id: 'home', group: 'out', kind: 'home', label: 'Buy a home', sub: 'A down payment, then what you spend from then', name: 'Buying a home' },
  { id: 'income', group: 'in', kind: 'social-security', label: 'Income', sub: 'A year: Social Security, a pension, rent', name: 'Social Security', kinds: INCOME_CHOICES },
  { id: 'windfall', group: 'in', kind: 'windfall', label: 'A windfall', sub: 'Once: an inheritance, a sale', name: 'A windfall' },
  { id: 'pay', group: 'work', kind: 'pay', label: 'A change in pay', sub: 'A raise, a pay cut or a break', name: 'A change in pay' },
  { id: 'part-time', group: 'work', kind: 'part-time', label: 'Part-time work', sub: 'In place of your job, or after you stop', name: 'Part-time work' },
  { id: 'milestone', group: 'milestones', kind: 'milestone', label: 'A milestone', sub: 'A point to watch for; items can start or end on it', name: 'A milestone' },
];

/** The empty Timeline's four chips, the rest in Add. */
export const CHIP_TEMPLATES: readonly ItemTemplate[] = ['income', 'part-time', 'home', 'cost'].map((id) => ITEM_TEMPLATES.find((t) => t.id === id)!);

/** The template each kind is shown with. Kinds no row makes any more (a car,
 *  a child, a loan paid off) open in the row that took their place and keep
 *  their kind. */
const TEMPLATE_FOR: Record<ItemKind, string> = {
  'one-off': 'cost',
  car: 'cost',
  spending: 'spending',
  child: 'spending',
  'loan-end': 'spending',
  home: 'home',
  'social-security': 'income',
  pension: 'income',
  'other-income': 'income',
  windfall: 'windfall',
  pay: 'pay',
  'part-time': 'part-time',
  milestone: 'milestone',
};

/** The template an item there is shown with. */
export function templateOf(x: PlanItem): ItemTemplate {
  return ITEM_TEMPLATES.find((t) => t.id === TEMPLATE_FOR[x.kind])!;
}

/** The helper in the item sheet: its template's, else its kind's (Income
 *  says the picked kind's). Today's words for each kind (the income and
 *  one-off sheets', and the life events' notes), with what E1 made false
 *  rewritten (part-time work counts before the stop once it says what it
 *  replaces, and its amount may be before tax). */
export const TEMPLATE_HELP: Record<string, string> = {
  cost: 'A one-off from your investments, once or every few years: a car, a roof, a wedding, tuition. In today’s money, after tax. For a car, count only what comes from your investments: a car loan’s payments are already in your measured spending. Counted in the stress test from where it starts, and in your FI date before then.',
  spending: 'How much more or less you would spend a year, for some years or for good: a child, travel, care for a parent, or a loan you will pay off, whose payments are in your measured spending until then. It changes what you save in its years too. A change for good that is already in effect when you stop working is part of your spending in retirement, and so of your FI number. Typing the plan’s own annual spending instead changes the FI number the same way, but leaves what you save as it is.',
  home: 'What you pay from your investments when you buy (0 if the down payment comes from cash the plan doesn’t count), and how your yearly spending changes from then: the mortgage, taxes and upkeep, less the rent you stop paying. A change for good that is already in effect when you stop working is part of your spending in retirement, and so of your FI number.',
  'social-security': 'A year, from the age it starts, as your statement gives it. Counted in the stress test from where it starts, and in your FI date before then.',
  pension: 'A year, from the age it starts. Counted in the stress test from where it starts, and in your FI date before then.',
  'other-income': 'Money in a year from anything but your job: rent from a property, a business, an annuity. Counted in the stress test from where it starts, and in your FI date before then.',
  windfall: 'Money that comes in once (an inheritance, a sale), after tax, added to your investments at that age. From where the stress test starts, it takes it as money in that year.',
  pay: 'Your own take-home pay, up or down: a raise, a pay cut, a new job, or a break for some years. It moves your FI date and what you’d have when you stop: it never changes your spending in retirement, or your FI number.',
  'part-time': 'Work in place of your job, or after you stop. Started before you stop, it also asks the take-home it replaces, so it counts in your FI date. The FI card’s Barista FI uses your plan’s own part-time income, not this.',
  milestone: 'A point on your path to watch for. It changes no figure: the Timeline says when you reach it, and items can start or end on it.',
};

/** A milestone's amount worked out from a spending a year, and its line. */
export type WorkedOut = { amount: number; line: string };

/** The amount a spending a year needs, as the FI number works its own out
 *  (lib/fire/plan.ts fiView): with the plan's tax, and with the detailed
 *  model its health coverage and tax share too, at its withdrawal rate;
 *  to the nearest $1,000, said as about that. */
export function workedOutAmount(spending: number, f: Pick<PlanFigures, 'plan' | 'shares'>, money: Money): WorkedOut | null {
  const s = f.shares;
  const rate = f.plan.withdrawalRate;
  if (!(rate > 0)) return null;
  const amount = Math.round(fiNumber(s ? spending + s.h : spending, rate, s ? s.t : f.plan.taxRate) / 1000) * 1000;
  const pct = `${Math.round(rate * 1000) / 10}%`;
  const lead = s ? 'With health coverage and tax as in your FI number, at' : f.plan.taxRate > 0 ? 'With tax as in your FI number, at' : 'At';
  return { amount, line: `${lead} your ${pct} withdrawal rate: about ${money(amount)}.` };
}

/** What a break's amount is, under pay's when it is less. */
export const BREAK_HELP = 'For a break, what you would have saved each year of it, plus anything you would spend from savings, and its years under Ends. Once you have stopped working it changes nothing.';

const years = (n: number) => `${n} year${n === 1 ? '' : 's'}`;
/** To the nearest $1,000, said as about that. */
const roundK = (n: number) => Math.round(n / 1000) * 1000;

/** A share of the FI number: "Half your FI number", "60% of your FI number". */
export const shareWords = (percent: number) => (percent === 50 ? 'Half your FI number' : `${percent}% of your FI number`);
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
const lower = (s: string) => s.charAt(0).toLowerCase() + s.slice(1);

/** Kinds whose amount says whose it is (lib/fire/items.ts FIELDS). */
const OWNED: readonly ItemKind[] = [...INCOME_KINDS, 'pay'];

/** An item's title: its name, with whose once a partner is set (or the item
 *  is the partner's). */
export function itemTitle(x: PlanItem, plan: Pick<Facts, 'partnerAge'>): string {
  if (!OWNED.includes(x.kind)) return x.label;
  if (x.owner === 'partner') return `${x.label}, your partner`;
  return plan.partnerAge !== null ? `${x.label}, you` : x.label;
}

/** What an anchor is, said after "when" or "until": "you stop", "you reach
 *  FI", "Part-time work ends", "invested assets reach $2,000,000", "invested
 *  assets reach half your FI number", "you reach Coast FI". */
function anchorWords(a: Anchor, x: PlanItem, plan: Facts, money: Money): string {
  switch (a.at) {
    case 'age':
      return x.owner === 'partner' ? `your partner’s ${a.age}` : `${a.age}`;
    case 'stop':
      return 'you stop';
    case 'fi':
      return 'you reach FI';
    case 'item': {
      const other = plan.items.find((y) => y.id === a.id);
      if (other?.kind === 'milestone') return other.label;
      return `${other ? other.label : 'another item'} ${a.edge === 'start' ? 'starts' : 'ends'}`;
    }
    case 'balance':
      return `invested assets reach ${money(a.amount)}`;
    case 'share':
      return `invested assets reach ${lower(shareWords(a.percent))}`;
    case 'coast':
      return 'you reach Coast FI';
  }
}

/** Whether a start or an end is timed on reaching a milestone. */
export function onMilestone(w: When, plan: Pick<Facts, 'items'>): boolean {
  const a = w.anchor;
  return a.at === 'item' && plan.items.some((y) => y.id === a.id && y.kind === 'milestone');
}

/** When an item starts or stops, in words: "At 45", "When you stop", "2
 *  years before you stop", "1 year before FI", "When Part-time work ends". */
export function whenWords(w: When, x: PlanItem, plan: Facts, money: Money, until = false): string {
  const a = w.anchor;
  if (a.at === 'age') {
    const age = a.age + w.offset;
    const at = x.owner === 'partner' ? `your partner’s ${age}` : `${age}`;
    return until ? `Until ${at}` : `At ${at}`;
  }
  if (w.offset === 0) return `${until ? 'Until' : onMilestone(w, plan) ? 'At' : 'When'} ${anchorWords(a, x, plan, money)}`;
  const n = Math.abs(w.offset);
  const dir = w.offset < 0 ? 'before' : 'after';
  const what = a.at === 'fi' ? 'FI' : anchorWords(a, x, plan, money);
  return `${until ? 'Until ' : ''}${years(n)} ${dir} ${what}`;
}

/** How it ends, or repeats: "Until 55", "For good", "For 18 years", "Every 8
 *  years, 4 times"; null for something that happens once. */
export function endWords(x: PlanItem, plan: Facts, money: Money): string | null {
  if (x.kind === 'milestone') return null;
  if (ONCE_KINDS.includes(x.kind)) return x.every !== null && x.times !== null ? `Every ${x.every} years, ${x.times} times` : null;
  if (x.kind === 'loan-end') return 'For good';
  if (x.kind === 'home' && x.yearly === 0) return null;
  if (x.until === null) return 'For good';
  if ('years' in x.until) return `For ${years(x.until.years)}`;
  return whenWords(x.until, x, plan, money, true);
}

/** An amount's line under it, saying which way the money goes: "comes in a
 *  year", "spent a year", "more spent a year", "less pay a year", "spent
 *  once", "spent each time", "comes in once". */
export type ItemAmount = { amount: number; line: string };

/** Null for a milestone, which holds no money. */
export function itemAmount(x: PlanItem): ItemAmount | null {
  if (x.kind === 'milestone') return null;
  const yearly = x.yearly ?? 0;
  const spent = (v: number) => (v < 0 ? 'less spent a year' : 'more spent a year');
  switch (x.kind) {
    case 'spending':
      return { amount: Math.abs(yearly), line: spent(yearly) };
    case 'pay':
      return { amount: Math.abs(yearly), line: yearly < 0 ? 'less pay a year' : 'more pay a year' };
    case 'loan-end':
      return { amount: yearly, line: 'less spent a year' };
    case 'child':
      return { amount: yearly, line: 'spent a year' };
    case 'home':
      return (x.once ?? 0) > 0 || yearly === 0 ? { amount: x.once ?? 0, line: 'spent once' } : { amount: Math.abs(yearly), line: spent(yearly) };
    case 'car':
    case 'one-off':
      return { amount: x.once ?? 0, line: x.every !== null ? 'spent each time' : 'spent once' };
    case 'windfall':
      return { amount: x.once ?? 0, line: 'comes in once' };
    case 'social-security':
    case 'pension':
    case 'other-income':
    case 'part-time':
      return { amount: yearly, line: 'comes in a year' };
  }
}

/** Whether an item counts in the FI date: the walk has it, and it starts by
 *  then (the walk ends at FI, so income at 67 with FI around 52 moves nothing). */
export function countsInFiDate(f: PlanFigures, i: number): boolean {
  if (!f.inWalk[i]) return false;
  const start = f.resolution.ages[i]?.start ?? null;
  const fi = fiWhen(f);
  if (start === null) return true;
  return fi.kind === 'age' ? start <= fi.age : fi.kind !== 'now';
}

/** A kind's help. */
export function templateHelp(id: string): string | undefined {
  return TEMPLATE_HELP[id];
}

/** Whether any of an item reaches the stress test, which starts at startAge: it
 *  starts there or later, a repeat lands there, or its years run on past it.
 *  A change in pay never does: the job ends when you stop. */
export function reachesStart(x: PlanItem, ages: { start: number; end: number | null }, startAge: number): boolean {
  if (x.kind === 'pay' || x.kind === 'milestone') return false;
  if (ages.start + (x.every ?? 0) * ((x.times ?? 1) - 1) >= startAge) return true;
  return !!x.yearly && (ages.end === null || ages.end > startAge);
}

/** A Timeline row's sub: how it starts when its point doesn't say it (an
 *  offset, a start before today, or a milestone it follows), how it ends or
 *  repeats (some years with the age they end at, from `end`, an age of yours:
 *  "For 14 years, to 52", "For 5 years, to your partner’s 40"), "before tax", and "counts in your FI date" exactly when the walk
 *  counts it. A milestone's is what reaches it (`reached`, a share's
 *  threshold when it was; `stop`, the stop as resolved). */
export function rowSub(x: PlanItem, plan: Facts, money: Money, at: { start: number | null; end?: number | null; inWalk: boolean; reached?: number | null; stop?: number | null }): string {
  if (x.kind === 'milestone') return milestoneWords(x, plan, money, at);
  const parts: string[] = [];
  const before = at.start !== null && plan.age !== null && at.start < plan.age;
  if (onMilestone(x.from, plan)) parts.push(`Starts ${lower(whenWords(x.from, x, plan, money))}`);
  else if (x.from.offset !== 0 || before) parts.push(whenWords(x.from, x, plan, money));
  const end = endWords(x, plan, money);
  const lasts = x.until !== null && 'years' in x.until && !ONCE_KINDS.includes(x.kind) && x.kind !== 'loan-end';
  const theirs = x.owner === 'partner' && plan.age !== null && plan.partnerAge !== null ? plan.age - plan.partnerAge : null;
  if (end) parts.push(lasts && at.end != null ? `${end}, to ${theirs !== null ? `your partner’s ${at.end - theirs}` : at.end}` : end);
  if (x.beforeTax) parts.push('before tax');
  if (at.inWalk) parts.push('counts in your FI date');
  return cap(parts.map(lower).join(' · '));
}

/** What reaches a milestone: "Invested assets reach $1,265,000", "At 55",
 *  "At your partner’s 55", "Half your FI number, about $943,000 then" (the
 *  threshold it was reached at, `reached`), "What you have grows to your FI
 *  number by 50 with nothing more added" (by `stop`, else the plan's own). */
export function milestoneWords(x: PlanItem, plan: Facts, money: Money, o: { reached?: number | null; stop?: number | null } = {}): string {
  const a = x.from.anchor;
  switch (a.at) {
    case 'balance':
      return `Invested assets reach ${money(a.amount)}`;
    case 'share':
      return o.reached != null ? `${shareWords(a.percent)}, about ${money(roundK(o.reached))} then` : shareWords(a.percent);
    case 'coast': {
      const stop = o.stop !== undefined ? o.stop : stopOf(plan);
      return `What you have grows to your FI number by ${stop ?? 'your stop'} with nothing more added`;
    }
    default:
      return whenWords(x.from, x, plan, money);
  }
}

/** Why Coast FI isn't reached by the stop, on its row and in its sheet. */
export function coastNotReachedText(f: Pick<PlanFigures, 'plan'> & Parameters<typeof fiWhen>[0]): string {
  const fi = fiWhen(f);
  const stop = stopOf(f.plan);
  // D9's FI date is a stop that lasts, not the year the FI number is reached.
  if (fi.kind === 'age' && f.resolution.searched !== 'lasts' && stop !== null && fi.age > stop) return `You reach FI around ${fi.age}, after your stop, so what you have never grows to it by then.`;
  return 'What you have doesn’t grow to your FI number by your stop with nothing more added.';
}

/** When an item comes and for how long, then what its amount is: "at 67", "for
 *  good", "before tax", "fixed". */
function whenParts(x: PlanItem, plan: Facts, money: Money): string[] {
  const parts = [lower(whenWords(x.from, x, plan, money))];
  const end = endWords(x, plan, money);
  if (end) parts.push(lower(end));
  if (x.beforeTax) parts.push('before tax');
  if (INCOME_KINDS.includes(x.kind) && !x.inflationAdjusted) parts.push('fixed');
  return parts;
}

/** The same under its name in a row beside its amount (itemAmount): "At 67 · for
 *  good · before tax". A home's row has what it costs once, so the change in
 *  spending after it is said here. */
export function itemWhen(x: PlanItem, plan: Facts, money: Money): string {
  const parts = whenParts(x, plan, money);
  if (x.kind === 'home' && (x.once ?? 0) > 0 && x.yearly) parts.push(`then spending ${money(Math.abs(x.yearly))} a year ${x.yearly < 0 ? 'less' : 'more'}`);
  return cap(parts.join(' · '));
}

/** An item in one line, for how a copy differs and Also change it in:
 *  "$18,000 comes in a year, at your partner’s 67, for good, before tax"; a
 *  milestone's is what reaches it, "when invested assets reach $1,265,000". */
export function itemSentence(x: PlanItem, plan: Facts, money: Money): string {
  const v = itemAmount(x);
  if (v === null) return onPath(x.from.anchor) ? lower(whenWords(x.from, x, plan, money)) : lower(milestoneWords(x, plan, money));
  let amount: string;
  if (x.kind === 'home') {
    const yearly = x.yearly ?? 0;
    amount = `${money(x.once ?? 0)} from your investments${yearly !== 0 ? `, then spending ${money(Math.abs(yearly))} a year ${yearly < 0 ? 'less' : 'more'}` : ''}`;
  } else {
    amount = `${money(v.amount)} ${v.line}`;
  }
  return [amount, ...whenParts(x, plan, money)].join(', ');
}

// ---------------------------------------------------------------------------
// The points in time.

/** One line of a point, with its own mark: today, FI, the stop, FI and the
 *  stop as one (stop when I reach FI), or any other age. */
export type TimelineLine = {
  kind: 'today' | 'fi' | 'stop' | 'both' | 'age';
  text: string;
  /** FI, already reached: not an FI that only rounds to today, nor D9's stop
   *  that lasts from today, which doesn't say the FI number is reached. */
  reached?: boolean;
};

export type TimelinePoint = {
  key: string;
  age: number;
  /** The years since the point before it, when they are GAP_YEARS or more:
   *  rows are evenly spaced, so a long gap is named. */
  gap: number | null;
  lines: TimelineLine[];
  /** The items under it, by their place in the plan. */
  items: number[];
};

/** What the steady path never reaches: off the line. */
export type TimelineOff = { key: string; label: string; items: number[] };

export const GAP_YEARS = 10;

export type TimelineLayout = {
  /** In order of the steady path's years, today first; a point with nothing
   *  under it is a marker (today, the stop, FI). */
  points: TimelinePoint[];
  /** FI, balances and milestones the steady path never reaches, last, with
   *  their items: a milestone's, it and what is timed on it. */
  notReached: TimelineOff[];
  /** Items that can't be placed, in the order they were added. */
  unplaced: number[];
};

/** Why FI isn't on the line, naming it: "FI: not before age 100 at this
 *  savings rate", "No FI date: a cost it can't pay from its investments". With
 *  D9 no stop lasts, whatever the savings, so it says by when, as the card does. */
function fiNotText(when: FiWhen, f: PlanFigures): string {
  if (when.kind === 'never' && f.resolution.searched === 'lasts') return `FI: not by ${Math.max(PLAN_TO_AGE, f.plan.age ?? 0)}`;
  const said = lifeChoiceText(when, { kind: 'none' });
  return when.kind === 'never' || when.kind === 'said' ? `FI: ${lower(said)}` : said;
}

/** The age FI is said at, as the answer rounds it, or why there is none. */
function fiAt(f: PlanFigures): { age: number | null; now: boolean; when: FiWhen } {
  const when = fiWhen(f);
  if (when.kind === 'age') return { age: when.age, now: false, when };
  if (when.kind === 'now') return { age: null, now: true, when };
  return { age: null, now: false, when };
}

/** The Timeline's points (timeline.md "The points"): each year that names
 *  something, FI and the stop each a line of its own, then one line for the
 *  rest joined with " · " (balance anchors, item edges, then a plain age
 *  only when nothing else names it), each item under the year it starts.
 *  Today is always there: the line starts at it. With no age there are no
 *  points, and every item is listed in the order it was added. */
export function timelinePoints(plan: FirePlanV2, f: PlanFigures | null, money: Money): TimelineLayout {
  const all = plan.items.map((_, i) => i);
  if (plan.age === null || !f) return { points: [], notReached: [], unplaced: all };
  const today = plan.age;
  const res = f.resolution;
  const stop = res.stop;
  const fi = fiAt(f);
  const shift = plan.partnerAge !== null ? today - plan.partnerAge : null;

  type Year = { items: number[]; balances: string[]; edges: string[]; partner: boolean; mark: boolean };
  const byYear = new Map<number, Year>();
  const year = (age: number): Year => {
    let y = byYear.get(age);
    if (!y) byYear.set(age, (y = { items: [], balances: [], edges: [], partner: false, mark: false }));
    return y;
  };
  const todayItems: number[] = [];
  const unplaced: number[] = [];
  const notReached = new Map<string, TimelineOff>();
  const fiNot = () => {
    let p = notReached.get('fi');
    if (!p) notReached.set('fi', (p = { key: 'fi-not', label: fiNotText(fi.when, f), items: [] }));
    return p;
  };

  /** The milestone an item waits on, through what it is timed on, if any,
   *  and only one the steady path never reaches: an item that waits on
   *  something else along the way stays under Not placed yet, saying what. */
  const milestoneOf = (x: PlanItem): PlanItem | null => {
    const seen = new Set<string>();
    let y: PlanItem | undefined = x;
    while (y && !seen.has(y.id)) {
      if (y.kind === 'milestone') {
        const j = plan.items.indexOf(y);
        return res.ages[j] == null && res.why[j] === 'not-reached' ? y : null;
      }
      seen.add(y.id);
      const a: Anchor = y.from.anchor;
      y = a.at === 'item' ? plan.items.find((o) => o.id === a.id) : undefined;
    }
    return null;
  };
  const neverReached = (m: PlanItem) => {
    const key = `milestone:${m.id}`;
    // Coast FI is checked only until the stop.
    const by = m.from.anchor.at === 'coast' ? (stop !== null ? `your stop at ${stop}` : 'your stop') : `${PLAN_TO_AGE}`;
    let p = notReached.get(key);
    if (!p) notReached.set(key, (p = { key, label: `${m.label} · not by ${by}`, items: [] }));
    return p;
  };

  plan.items.forEach((x, i) => {
    const ages: ItemAges = res.ages[i] ?? null;
    const why: Unplaced | null = res.why[i] ?? null;
    const a = x.from.anchor;
    const mark = why === 'not-reached' ? milestoneOf(x) : null;
    if (ages === null) {
      if (mark && onPath(mark.from.anchor)) {
        neverReached(mark).items.push(i);
      } else if (why === 'not-reached' && a.at === 'balance') {
        const key = `balance:${a.amount}`;
        let p = notReached.get(key);
        if (!p) notReached.set(key, (p = { key, label: `Invested assets reach ${money(a.amount)} · not by ${PLAN_TO_AGE}`, items: [] }));
        p.items.push(i);
      } else if ((why === 'waits-on-fi' || why === 'not-reached') && a.at === 'fi') {
        fiNot().items.push(i);
      } else {
        unplaced.push(i);
      }
      return;
    }
    if (ages.start <= today) {
      todayItems.push(i);
      return;
    }
    const y = year(ages.start);
    y.items.push(i);
    // A milestone's row says what reaches it, so its point says only the age,
    // and only when no balance names that year.
    if (x.kind === 'milestone' && onPath(a)) y.mark = true;
    else if (x.from.offset === 0 && a.at === 'balance') {
      const label = `Invested assets reach ${money(a.amount)} · ${ages.start} on your steady path`;
      if (!y.balances.includes(label)) y.balances.push(label);
    }
    // On a milestone, its own point says it.
    if (x.from.offset === 0 && a.at === 'item' && !onMilestone(x.from, plan)) {
      const other = plan.items.find((o) => o.id === a.id);
      const label = `${other ? other.label : 'Another item'} ${a.edge === 'start' ? 'starts' : 'ends'} at ${ages.start}`;
      if (!y.edges.includes(label)) y.edges.push(label);
    }
    if (a.at === 'age' && x.owner === 'partner') y.partner = true;
  });

  // The markers: the stop and FI, always, in the future; past, they join Today.
  const stopFuture = stop !== null && stop > today;
  const fiFuture = fi.age !== null && fi.age > today;
  if (stopFuture) year(stop!);
  if (fiFuture) year(fi.age!);
  const noFi = fi.when.kind === 'never' || fi.when.kind === 'short' || fi.when.kind === 'said';
  if (noFi && !plan.stopAtFi) fiNot();

  const todayLines: TimelineLine[] = [{ kind: 'today', text: `Today, ${today}` }];
  const stopped = stop !== null && stop <= today;
  if (stopped) todayLines.push({ kind: 'stop', text: stop < today ? `You stopped at ${stop}` : `You stop at ${stop}` });
  // D9's stop found is today: said only while the stop is still to come, as
  // "You stop at 40" says it already.
  const couldStop = fi.when.kind === 'now' && fi.when.lasting;
  if ((fi.now || (fi.age !== null && fi.age <= today)) && !(couldStop && stopped)) todayLines.push({ kind: 'fi', text: couldStop ? 'You could stop now' : 'You’re at FI', reached: fi.now && !couldStop });
  const points: TimelinePoint[] = [{ key: 'today', age: today, gap: null, lines: todayLines, items: todayItems }];

  // A milestone leads its point, what is timed on it under it.
  const first = (i: number) => (plan.items[i].kind === 'milestone' ? 0 : 1);
  todayItems.sort((p, q) => first(p) - first(q));
  for (const y of byYear.values()) y.items.sort((p, q) => first(p) - first(q));
  for (const p of notReached.values()) p.items.sort((p1, q) => first(p1) - first(q));

  for (const age of [...byYear.keys()].sort((p, q) => p - q)) {
    const y = byYear.get(age)!;
    const lines: TimelineLine[] = [];
    const isStop = stopFuture && age === stop;
    const isFi = fiFuture && age === fi.age;
    if (isStop && plan.stopAtFi) lines.push({ kind: 'both', text: `You stop at FI, around ${age}` });
    else {
      if (isFi) lines.push({ kind: 'fi', text: `FI around ${age}` });
      if (isStop) lines.push({ kind: 'stop', text: `You stop at ${age}` });
    }
    const parts = [...y.balances];
    if (y.mark && y.balances.length === 0) parts.push(`${age} on your steady path`);
    parts.push(...y.edges);
    if (parts.length === 0 && lines.length === 0) parts.push(y.partner && shift !== null ? `At ${age} · your partner’s ${age - shift}` : `At ${age}`);
    if (parts.length > 0) lines.push({ kind: 'age', text: parts.join(' · ') });
    const since = age - points[points.length - 1].age;
    points.push({ key: `age:${age}`, age, gap: since >= GAP_YEARS ? since : null, lines, items: y.items });
  }
  // Under stop when I reach FI with no answer, the stop isn't placed either.
  if (plan.stopAtFi && stop === null && noFi) {
    notReached.set('fi', { ...fiNot(), label: `You stop at FI: ${lower(lifeChoiceText(fi.when, { kind: 'none' }))}` });
  }
  // FI first: the others are timed on their own amounts.
  const off = [...notReached.values()].sort((p, q) => Number(q.key === 'fi-not') - Number(p.key === 'fi-not'));
  return { points, notReached: off, unplaced };
}

/** Why an item isn't placed, under Not placed yet, or on its row. */
export function unplacedText(x: PlanItem, why: Unplaced | null, plan: Facts): string | null {
  switch (why) {
    case 'waits-on-stop':
      return plan.stopAtFi ? `Waits on your stop: no FI by ${PLAN_TO_AGE}, so nothing is simulated.` : 'Waits on your stop: set it in Household.';
    case 'waits-on-fi':
      return `Waits on FI, which isn’t reached by ${PLAN_TO_AGE}.`;
    case 'no-age':
      return 'Not placed: add your age.';
    case 'no-fi-number':
      return 'Waits on your FI number, which isn’t worked out.';
    case 'no-years':
      return 'Ends before it starts, so it runs no years.';
    case 'not-reached': {
      const a = x.from.anchor;
      if (a.at === 'item') {
        const other = plan.items.find((y) => y.id === a.id);
        if (other?.kind === 'milestone') return `Waits on ${other.label}, which isn’t reached on your steady path.`;
        return `Waits on ${other ? other.label : 'another item'}, which never ${a.edge === 'start' ? 'starts' : 'ends'} on your steady path.`;
      }
      return `Not reached on your steady path by ${PLAN_TO_AGE}.`;
    }
    default:
      return null;
  }
}

/** The Timeline's What counts where?, one line for each place its kinds count. */
export function whereItCountsText(startAge: number | null): readonly [string, string] {
  const from = startAge === null ? 'where it starts' : `${startAge}, where it starts`;
  return ['Your FI date counts costs, windfalls, changes in pay, work that starts before you stop and other money in, until you reach it.', `The stress test counts costs, windfalls and income, from ${from}.`];
}

/** Part-time work's years before the stress test starts, in words that are
 *  true since E1: with what it replaces said, they count in your FI date;
 *  without it, the caution says what to do, and this says nothing. From
 *  today's assets the stress test starts today, so nothing comes before it. */
export function beforeStartText(x: PlanItem, plan: Pick<FirePlanV2, 'start'>, startAge: number | null): string | null {
  if (x.kind !== 'part-time') return EVENT_PART_TEXT['before-start'];
  if (x.replaces === null || plan.start === 'assets' || startAge === null) return null;
  return `Its years before ${startAge} count in your FI date, not in the stress test, which starts at ${startAge}.`;
}

/** An item note's words, for its row and its sheet. */
export function notePartText(x: PlanItem, part: keyof typeof EVENT_PART_TEXT, plan: Pick<FirePlanV2, 'start'>, startAge: number | null): string | null {
  return part === 'before-start' ? beforeStartText(x, plan, startAge) : EVENT_PART_TEXT[part];
}

/** A row's note from the figures (lib/fire/plan-figures.ts itemNotes), in
 *  the words its kind had before E2: a cost's and income's as the Income and
 *  one-off expenses card said them, the rest as the life events' did (with
 *  part-time's before-start as beforeStartText has it). `at` is where it
 *  starts; `end` where the stress test ends. */
export function rowNoteText(
  x: PlanItem,
  part: keyof typeof EVENT_PART_TEXT,
  o: { plan: Pick<FirePlanV2, 'start' | 'age'>; at: number | null; startAge: number | null; end: number | null; inFi: boolean; runs: boolean }
): string | null {
  const money = x.kind === 'one-off' || (INCOME_KINDS.includes(x.kind) && x.kind !== 'part-time');
  // Where the simulation has a cost or income, so only when it runs: waiting
  // on spending or a balance, "add your age" would be the wrong ask.
  if (money && !o.runs) return null;
  if (money && part === 'no-age') return 'Not in the simulation: add your age.';
  if (x.kind === 'one-off') {
    if (part === 'before-start') {
      if (o.startAge === null) return 'Not in the simulation: add your age.';
      if (o.plan.age !== null && o.at !== null && o.at < o.plan.age) return 'Before today, so it isn’t counted: your measured figures may already count it.';
      return o.inFi ? `Before ${o.startAge}, where the stress test starts, so it counts in your FI date, not in the stress test.` : `Before ${o.startAge}, where the stress test starts, so it isn’t counted anywhere.`;
    }
    if (part === 'after-end') return `After the plan ends${o.end !== null ? ` at ${o.end}` : ''}: only the grid’s longer columns reach it.`;
  }
  return notePartText(x, part, o.plan, o.startAge);
}

/** Two part-time items for one person are refused between fixed ages
 *  (lib/fire/items.ts itemRules). On an anchor that moves they can still meet,
 *  and both count there (lib/fire/compile.ts), so each says so, by where the
 *  steady path has them. Only from today, since years gone count nowhere, and
 *  only where both do count: both in the FI date, or the years in the
 *  stress test. An item that runs no years meets nothing. */
function overlapText(x: PlanItem, f: PlanFigures, i: number, startAge: number | null): string | null {
  const ages = f.resolution.ages[i];
  if (x.kind !== 'part-time' || !ages) return null;
  const clash = f.plan.items.find((y, j) => {
    const o = f.resolution.ages[j];
    if (j === i || y.kind !== 'part-time' || (y.owner === 'partner') !== (x.owner === 'partner') || !o) return false;
    const from = Math.max(ages.start, o.start, f.plan.age ?? -Infinity);
    const to = Math.min(ages.end ?? Infinity, o.end ?? Infinity);
    if (from >= to) return false;
    return (countsInFiDate(f, i) && countsInFiDate(f, j)) || (startAge !== null && to > startAge);
  });
  return clash ? `It overlaps “${clash.label}” on your steady path. Both count in those years. If one takes over from the other, start it when the other ends.` : null;
}

/** What the compile says of an item, the same in its row and its sheet. */
export function itemWarnings(x: PlanItem, f: PlanFigures, i: number): string[] {
  const sim = 'sim' in f.engine ? f.engine : null;
  const startAge = sim ? sim.startAge : null;
  const end = sim && sim.startAge !== null ? sim.startAge + sim.sim.years : null;
  const at = f.resolution.ages[i]?.start ?? null;
  const inFi = countsInFiDate(f, i);
  const said = f.itemNotes.filter((n) => n.id === x.id).flatMap((n) => rowNoteText(x, n.part, { plan: f.plan, at, startAge, end, inFi, runs: sim !== null }) ?? []);
  const overlap = overlapText(x, f, i, startAge);
  return [...new Set(overlap ? [...said, overlap] : said)];
}

/** Whether an item is placed by the steady path in every run of the
 *  stress test (on FI or a balance, or timed by one of those). */
export function onSteadyPath(x: PlanItem, plan: Facts, seen = new Set<string>()): boolean {
  if (seen.has(x.id)) return false;
  seen.add(x.id);
  const ends = x.until !== null && !('years' in x.until) && !ONCE_KINDS.includes(x.kind) ? [x.from, x.until] : [x.from];
  return ends.some((w) => {
    const a = w.anchor;
    if (a.at === 'fi' || onPath(a)) return true;
    if (a.at !== 'item') return false;
    const y = plan.items.find((o) => o.id === a.id);
    return !!y && onSteadyPath(y, plan, seen);
  });
}

/** The every-run note (timeline.md "Otherwise the steady-path year in every
 *  run"), its reason by where the stress test starts. */
export function everyRunText(start: number | null, plan: Pick<FirePlanV2, 'start'>, perRun = false): string | null {
  if (perRun) return 'The stress test goes by each run’s own balance for this.';
  if (start === null) return null;
  const why =
    plan.start === 'fi-number'
      ? 'the stress test starts from your FI number, not your own path'
      : plan.start === 'custom'
        ? 'the stress test starts from the balance you typed, not your own path'
        : plan.start === 'at-stop'
          ? 'your FI date and what comes before your stop are the steady path’s, not each run’s'
          : 'the stress test starts from today’s assets, so each run’s path differs from the steady one';
  return `Starts at ${start} in every run, as on your steady path: ${why}.`;
}

/** The Honesty table's cautions on an item (screens.md): part-time work
 *  before you stop that doesn't say what it replaces, and income before FI
 *  given before tax. */
export function itemCautions(x: PlanItem, at: { start: number | null; stop: number | null; inFi: boolean; taxRate: number; detailed?: boolean }): string[] {
  const out: string[] = [];
  if (at.detailed && !x.beforeTax && (x.kind === 'pension' || x.kind === 'social-security' || x.kind === 'other-income')) out.push('Give it before tax, so its tax and its part in your ACA income count.');
  if (at.detailed && !x.beforeTax && x.kind === 'part-time') out.push('Given after tax, it may hide a year over the ACA limit.');
  if (x.kind === 'part-time' && x.replaces === null && at.start !== null && at.stop !== null && at.start < at.stop) out.push('Say what take-home it replaces, so it counts in your FI date.');
  if (INCOME_KINDS.includes(x.kind) && x.beforeTax && at.inFi) {
    out.push(`In your FI date after ${Math.round(at.taxRate * 1000) / 10}% tax, ${at.detailed ? 'your plan’s tax after you stop' : 'your plan’s rate on withdrawals'}. It may keep less: give its take-home for a closer date.`);
  }
  return out;
}

// ---------------------------------------------------------------------------
// Copies and refusals.

/** The copy's name for an item tried in one: the template's words with its
 *  start ("Buy a home at 38", "Part-time work when you stop", "… at a
 *  balance" for a balance), never an amount, cut at a word to the 40 a
 *  name holds, with " (2)", " (3)"... when another plan has it already. */
export function copyNameFor(template: ItemTemplate, x: PlanItem, plan: Facts, others: readonly { id: string; name: string }[]): string {
  const a = x.from.anchor;
  const n = Math.abs(x.from.offset);
  const dir = x.from.offset < 0 ? 'before' : 'after';
  // The item's own name, once it has one: the template's says what it is,
  // unless it asks between kinds, whose names already say it.
  const what = x.label !== template.name || template.kinds ? x.label : template.label;
  let when: string;
  // Too long with the years, "before you stop" says enough.
  const by = (where: string) => (x.from.offset === 0 ? `when ${where === 'FI' ? 'you reach FI' : where}` : `${what} ${years(n)} ${dir} ${where}`.length <= SCENARIO_NAME_MAX ? `${years(n)} ${dir} ${where}` : `${dir} ${where}`);
  switch (a.at) {
    case 'age':
      when = `${x.kind === 'part-time' ? 'from' : 'at'} ${x.owner === 'partner' ? 'your partner’s ' : ''}${a.age + x.from.offset}`;
      break;
    case 'stop':
      when = by('you stop');
      break;
    case 'fi':
      when = by('FI');
      break;
    case 'balance':
      when = 'at a balance';
      break;
    case 'share':
      when = 'at a share of FI';
      break;
    case 'coast':
      when = 'at Coast FI';
      break;
    case 'item': {
      const other = plan.items.find((y) => y.id === a.id);
      when = other?.kind === 'milestone' ? `at ${other.label}` : `when ${other ? other.label : 'another item'} ${a.edge === 'start' ? 'starts' : 'ends'}`;
      break;
    }
  }
  const base = `${what} ${when}`;
  const first = fit(base, SCENARIO_NAME_MAX);
  if (!nameTaken(others, first)) return first;
  for (let k = 2; ; k++) {
    const tail = ` (${k})`;
    const name = fit(base, SCENARIO_NAME_MAX - tail.length) + tail;
    if (!nameTaken(others, name)) return name;
  }
}

/** A name cut to `max` characters at a word's end. */
function fit(s: string, max: number): string {
  if (s.length <= max) return s;
  const cut = s.slice(0, max + 1);
  const end = cut.lastIndexOf(' ');
  return (end > 0 ? cut.slice(0, end) : s.slice(0, max)).replace(/[\s,·]+$/, '');
}

/** A refusal of the plan's checks with its items named: "items[2] and
 *  items[4] wait on each other" as "“Part-time work” and “A car” wait on
 *  each other." */
export function itemRuleText(error: string, plan: Pick<FirePlanV2, 'items'>): string {
  const named = error.replace(/items\[(\d+)\](?:\.[a-z]+)?/g, (_, i: string) => {
    const x = plan.items[Number(i)];
    return x ? `“${x.label}”` : 'an item';
  });
  return `${cap(named)}${/[.!?]$/.test(named) ? '' : '.'}`;
}

/** Whether the plan holds as many items as it can. */
export const itemsFull = (plan: Pick<FirePlanV2, 'items'>) => plan.items.length >= ITEM_LIMITS.items;

export const ITEMS_FULL_TEXT = `A plan holds up to ${ITEM_LIMITS.items} items: remove one to add another.`;

// ---------------------------------------------------------------------------
// What is possible: the item sheet's lines, as the draft is typed.

export type PreviewInput = {
  /** The draft as it would be saved, or why it can't be yet. */
  draft: { ok: PlanItem } | { error: string; missing?: true };
  /** The plan as saved (with the item as it was, for one there). */
  before: PlanFigures | null;
  /** The plan with the draft in it; null while it can't be worked out. */
  after: PlanFigures | 'refused' | null;
  /** A detailed plan's search for it is under way. */
  working?: boolean;
  /** It couldn't be run. */
  failed?: boolean;
  /** The plan without the item, for an item on FI ("without it, FI would
   *  be around 53"). */
  without: PlanFigures | null;
  /** In a copy, the lines say "this copy". */
  where: 'plan' | 'copy';
  money: Money;
  /** Where the stress test starts, with the draft in. */
  startAge: number | null;
  /** The steady path's highest balance and its age, with the draft in. */
  most: { amount: number; age: number } | null;
  /** The steady path's balances, with the draft in. */
  points?: readonly { age: number; balance: number }[];
  /** Measured or typed savings a year, for a change in pay. */
  savings: number | null;
  /** The age the steady path with the draft runs out at, if it does. */
  runsOutAt: number | null;
  /** Where it falls across the runs, for a start that waits on a run's own balance. */
  across?: AcrossAnswer | null;
  /** The draft is a milestone, which moves no FI age: the lines before it can
   *  be worked out say where it falls instead. */
  milestone?: boolean;
};

/** Across history, while it is worked out and once it has been. */
export type AcrossAnswer = { working: true } | { fired: FiredResult; startAge: number };

/** The item's start when it waits on a run's own balance: what to run, to say where it
 *  falls across the runs. Only when the stress test starts from what you'd have at the
 *  stop, and the steady path hasn't fired it by then. */
export function waitingStart(f: PlanFigures, id: string): { sim: SimPlan; trigger: number; offset: number; startAge: number } | null {
  if (f.plan.start !== 'at-stop' || !('sim' in f.engine) || !f.engine.sim.conditional || f.engine.startAge === null) return null;
  const edge = f.resolution.perRun?.edges[f.plan.items.findIndex((y) => y.id === id)]?.start;
  if (edge === undefined || typeof edge === 'number') return null;
  return { sim: f.engine.sim, trigger: edge.trigger, offset: edge.offset, startAge: f.engine.startAge };
}

/** "It starts in 74% of runs, by 62 in half of those; in 26% of runs it never does";
 *  for a milestone, "It is reached in 74% of runs, ...". */
export function acrossText({ fired, startAge }: { fired: FiredResult; startAge: number }, reached = false): string {
  const [is, never] = reached ? ['is reached', 'is never reached'] : ['starts', 'never starts'];
  if (fired.fired === 0 || fired.byHalf === null) return `It ${never}, in any run`;
  const by = startAge + fired.byHalf;
  if (fired.fired === fired.runs) return `It ${is} in every run, by ${by} in half of them`;
  // Some and not all stay so, whatever the rounding says.
  const share = Math.min(99, Math.max(1, Math.round((fired.fired / fired.runs) * 100)));
  return `It ${is} in ${share}% of runs, by ${by} in half of those; in ${100 - share}% of runs it ${reached ? 'never is' : 'never does'}`;
}

export type PreviewLines = {
  /** The steady path's start and end, the FI date, and for pay what you'd
   *  save: key and value rows. */
  rows: { key: string; value: string }[];
  /** The sentence that moves as it is typed, and the rest. */
  lines: string[];
  /** The Honesty table's cautions. */
  cautions: string[];
  /** What the compile says of it, in its row's words. */
  warnings: string[];
};

/** FI in the sheet's words: "around 53", "now", or the answer's own. */
function fiWords(when: FiWhen): string {
  if (when.kind === 'age') return `around ${when.age}`;
  if (when.kind === 'now') return 'now';
  return lifeChoiceText(when, { kind: 'none' }).replace(/^./, (c) => c.toLowerCase());
}

/** Where a milestone falls against the stop: "49, 1 year before you stop at
 *  50", "At 55, 5 years after you stop at 50". */
function againstStop(start: number, stop: number | null): string {
  if (stop === null) return '';
  if (start === stop) return `, when you stop at ${stop}`;
  return `, ${start < stop ? `${years(stop - start)} before` : `${years(start - stop)} after`} you stop at ${stop}`;
}

/** A milestone's What's possible: where the steady path reaches it, across the
 *  runs when that is after the stop, that it moves no FI date, and how items
 *  are timed on it. */
function milestoneLines(p: PreviewInput, x: PlanItem, f: PlanFigures): PreviewLines {
  const i = f.plan.items.findIndex((y) => y.id === x.id);
  const ages = i >= 0 ? (f.resolution.ages[i] ?? null) : null;
  const why = i >= 0 ? (f.resolution.why[i] ?? null) : null;
  const today = f.plan.age;
  const a = x.from.anchor;
  // On the steady path's balance: an amount, a share of the FI number or Coast FI.
  const balance = onPath(a);
  const stop = f.resolution.stop;
  const rows: { key: string; value: string }[] = [];
  const lines: string[] = [];
  const key = 'On your steady path';
  if (ages) {
    const at = balance ? `${ages.start}` : `At ${ages.start}`;
    if (today !== null && ages.start <= today && balance) rows.push({ key, value: 'Already reached today' });
    else if (today !== null && ages.start < today) rows.push({ key, value: `${at}, before today` });
    else rows.push({ key, value: `${at}${againstStop(ages.start, stop)}` });
  } else if (why === 'not-reached' && a.at === 'coast') {
    rows.push({ key, value: stop !== null ? `Not by your stop at ${stop}` : 'Not by your stop' });
    lines.push(coastNotReachedText(f));
  } else if (why === 'not-reached' && balance) {
    rows.push({ key, value: `Not by ${PLAN_TO_AGE}` });
    if (p.most) lines.push(`On your steady path invested assets start a year with at most ${p.money(p.most.amount)}, at ${p.most.age}, so it isn’t reached.`);
  } else {
    const text = unplacedText(x, why, f.plan);
    if (text) rows.push({ key, value: text.replace(/\.$/, '') });
  }
  if (p.across) rows.push({ key: f.plan.method === 'historical' ? 'Across history' : 'Across simulated runs', value: 'working' in p.across ? 'Working it out' : acrossText(p.across, true) });
  // It moves nothing, so the date is the plan's.
  const fi = fiWhen(f);
  const whose = p.where === 'copy' ? 'this copy’s' : 'your';
  if (fi.kind === 'age') rows.push({ key: `${cap(whose)} FI date`, value: `Stays around ${fi.age}` });
  else if (fi.kind !== 'none' && fi.kind !== 'not-run') rows.push({ key: `${cap(whose)} FI date`, value: cap(fiWords(fi)) });
  // A share's FI number moved after it was reached, by anything placed since.
  const reached = i >= 0 ? (f.resolution.reachedAt?.[i] ?? null) : null;
  if (a.at === 'share' && reached !== null && f.view.fiNumber !== null && roundK(reached) !== roundK((a.percent / 100) * f.view.fiNumber)) {
    lines.push(`Reached at about ${p.money(roundK(reached))}. Your FI number has since moved to ${p.money(f.view.fiNumber)}.`);
  }
  if (a.at === 'balance') lines.push('Checked on the balance at the start of each year, and reached once, so a cost after it can’t undo it.');
  else if (a.at === 'share') lines.push('Checked on the balance at the start of each year against your FI number as it stands then, and reached once, so a cost after it can’t undo it.');
  else if (a.at === 'coast') lines.push('Checked on the balance at the start of each year until you stop, and reached once, so a cost after it can’t undo it.');
  // Last, since only the first line is said as it changes, and this one
  // changes only with the name.
  lines.push(balance ? `To time an item on it, pick ${x.label} under that item’s Starts or Ends.` : 'Items timed on it move together when you change the age.');
  return { rows, lines, cautions: [], warnings: [] };
}

/** What the sheet says the draft does (timeline.md "What is possible"). */
export function previewLines(p: PreviewInput): PreviewLines {
  const whose = p.where === 'copy' ? 'this copy’s' : 'your';
  if ('error' in p.draft) {
    if (p.milestone) return { rows: [], lines: [p.draft.missing ? 'Fill in the figures to see where it falls.' : 'Once the figures are in range, this says where it falls.'], cautions: [], warnings: [] };
    return { rows: [], lines: [p.draft.missing ? `Fill in the figures to see how it moves ${whose} FI age.` : `Once the figures are in range, this says how they move ${whose} FI age.`], cautions: [], warnings: [] };
  }
  if (p.after === 'refused') return { rows: [], lines: ['With this item, the figures can’t be worked out: its lasting change takes your spending in retirement below zero.'], cautions: [], warnings: [] };
  // A detailed plan's search takes a moment, and what it finds replaces this.
  if (p.working) return { rows: [], lines: ['Working it out'], cautions: [], warnings: [] };
  if (p.failed) return { rows: [], lines: [`Tax on this plan couldn’t be worked out on this page, so this can’t say ${p.milestone ? 'where it falls' : `how it moves ${whose} FI age`}.`], cautions: [], warnings: [] };
  if (!p.after) return { rows: [], lines: [], cautions: [], warnings: [] };
  const x = p.draft.ok;
  const f = p.after;
  if (x.kind === 'milestone') return milestoneLines(p, x, f);
  const i = f.plan.items.findIndex((y) => y.id === x.id);
  const ages = i >= 0 ? (f.resolution.ages[i] ?? null) : null;
  const why = i >= 0 ? (f.resolution.why[i] ?? null) : null;
  const today = f.plan.age;
  const after = fiWhen(f);
  const before = fiWhen(p.before);
  const stop = f.resolution.stop;
  const a = x.from.anchor;
  const rows: { key: string; value: string }[] = [];
  const lines: string[] = [];

  if (f.short) {
    const s = shortText(f.short, f.plan.age, p.money);
    lines.push(`With this item, ${s.charAt(0).toLowerCase()}${s.slice(1)}`);
  }

  // On the steady path: where it starts and ends.
  if (ages) {
    let start: string;
    if (today !== null && ages.start <= today && a.at !== 'age') start = 'Already true today: it starts now';
    else if (today !== null && ages.start < today) start = `${ONCE_KINDS.includes(x.kind) ? 'At' : 'From'} ${ages.start}, before today`;
    else if (a.at === 'balance' && x.from.offset === 0) start = `From ${ages.start}, when invested assets reach ${p.money(a.amount)}`;
    else start = `From ${ages.start}`;
    const end = ONCE_KINDS.includes(x.kind) ? '' : ages.end === null ? (x.until === null || x.kind === 'loan-end' ? '' : ', to the plan’s end: its end isn’t reached') : `, until ${ages.end}`;
    rows.push({ key: 'On your steady path', value: `${start}${end}` });
  } else if (why === 'not-reached' && a.at === 'balance') {
    const most = p.most;
    rows.push({ key: 'On your steady path', value: 'It never starts' });
    if (most) lines.push(`On your steady path invested assets start a year with at most ${p.money(most.amount)}, at ${most.age}, so it never starts.`);
  } else {
    const text = unplacedText(x, why, f.plan);
    if (text) rows.push({ key: 'On your steady path', value: text.replace(/\.$/, '') });
  }

  if (p.across) rows.push({ key: f.plan.method === 'historical' ? 'Across history' : 'Across simulated runs', value: 'working' in p.across ? 'Working it out' : acrossText(p.across) });

  // The FI date, before and with it.
  if (after.kind === 'age' && before.kind === 'age') {
    rows.push({ key: `${cap(whose)} FI date`, value: after.age === before.age ? `Stays around ${before.age}` : `From around ${before.age} to around ${after.age}` });
  } else if (after.kind !== 'none' && after.kind !== 'not-run') {
    rows.push({ key: `${cap(whose)} FI date`, value: cap(fiWords(after)) });
  }

  // A change in pay: what you'd save from then.
  if (x.kind === 'pay' && p.savings !== null && x.yearly !== null && ages) {
    rows.push({ key: 'You’d save', value: `${p.money(Math.max(0, p.savings + x.yearly))} a year, not ${p.money(p.savings)}` });
  }

  // Part-time work before the stop: what it pays, less what it replaces. Begun
  // before today it is in the saving this would be measured against.
  if (x.kind === 'part-time' && p.savings !== null && x.yearly !== null && x.replaces !== null && ages && stop !== null && ages.start < stop && today !== null && ages.start >= today) {
    const pays = x.yearly * (x.beforeTax ? 1 - (f.shares?.t ?? f.plan.taxRate) : 1);
    rows.push({ key: 'You’d save', value: `${p.money(Math.max(0, p.savings + pays - x.replaces))} a year, not ${p.money(p.savings)}` });
  }

  // Where it counts this time.
  const fiAge = after.kind === 'age' ? after.age : null;
  if (ages) {
    const inWalk = i >= 0 && countsInFiDate(f, i);
    const starts = `Starts at ${ages.start}`;
    if (a.at === 'fi') {
      const without = p.without ? fiWhen(p.without) : null;
      if (fiAge !== null && x.from.offset < 0 && today !== null && fiAge - today < -x.from.offset) {
        lines.push(`Starts now: FI is less than ${years(-x.from.offset)} away.`);
      } else if (fiAge !== null) {
        const off = x.from.offset;
        const rel = off === 0 ? 'the year you reach FI' : `${years(Math.abs(off))} ${off < 0 ? 'before' : 'after'} FI at around ${fiAge}`;
        const was = without && without.kind === 'age' ? `; without it, FI would be around ${without.age}` : '';
        lines.push(`${starts}, ${rel}${was}. It moves when FI does.`);
        if (off === 0 && (x.once ?? 0) > 0 && without && without.kind === 'age' && fiAge > without.age) {
          lines.push(`Your FI date is ${fiAge}: the first age at which, after the ${p.money(x.once ?? 0)} at FI, you’re still at your FI number.`);
        }
      }
    } else if (inWalk) {
      lines.push(`${starts}, ${fiAge === ages.start ? 'the year you reach FI' : `before ${fiAge !== null ? 'your FI date' : 'you reach FI'}`}, so it counts in ${whose} FI date${x.kind === 'pay' ? ' every year until you reach it' : ''}.`);
    } else if (fiAge !== null && ages.start >= fiAge && !INCOME_KINDS.includes(x.kind)) {
      const there = x.kind !== 'pay' && (p.startAge === null || reachesStart(x, ages, p.startAge));
      if (x.kind === 'pay') lines.push('It starts after you reach FI, and a change in pay ends when you stop, so it counts in neither your FI date nor the stress test.');
      else if (there) lines.push(`It starts after you reach FI, so it counts in the stress test, not in your FI date or your FI number.`);
      else lines.push(`It comes after you reach FI and before ${p.startAge}, where the stress test starts, so it counts in neither your FI date nor the stress test.`);
      // Still saving, a cost can undo what reaching FI meant.
      const next = p.points?.find((q) => q.age === ages.start + 1);
      const fiNumber = f.view.fiNumber;
      if (ONCE_KINDS.includes(x.kind) && (x.once ?? 0) > 0 && (stop === null || ages.start < stop) && next && fiNumber !== null && next.balance < fiNumber) {
        lines.push(`At ${ages.start} it takes you back under your FI number${there ? ': the stress test counts it' : ''}.`);
      }
    } else if (x.kind === 'part-time' && stop !== null && ages.start >= stop) {
      lines.push(`Starts ${ages.start === stop ? 'when you stop' : `at ${ages.start}, after you stop`}: income in the stress test. Your FI date, which assumes full-time work until then, ${after.kind === 'age' ? `stays around ${after.age}` : 'doesn’t move'}.`);
    } else if (p.startAge !== null && ages.start >= p.startAge) {
      lines.push(`${starts}, from where the stress test starts, so it counts there.`);
    }
  }
  if (a.at === 'balance') lines.push('Checked on the balance at the start of each year, and started once, so the spending it adds can’t switch it off again.');

  if (p.runsOutAt !== null) lines.push(`On ${p.where === 'copy' ? 'this copy’s' : 'this'} steady path your invested assets run out at ${p.runsOutAt}.`);
  const perRun = i >= 0 && !!f.resolution.perRun?.edges[i];
  if ((ages || perRun) && onSteadyPath(x, f.plan)) {
    const every = everyRunText(ages?.start ?? null, f.plan, perRun);
    if (every) lines.push(every);
  }
  if (why === 'no-years') lines.push('Ends before it starts, so it runs no years.');

  const cautions = itemCautions(x, { start: ages?.start ?? null, stop, inFi: i >= 0 && countsInFiDate(f, i), taxRate: f.shares?.t ?? f.plan.taxRate, detailed: !!f.detail && !('failed' in f.detail) });
  return { rows, lines, cautions, warnings: i >= 0 ? itemWarnings(x, f, i) : [] };
}
