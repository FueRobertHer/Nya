import { describe, expect, test } from 'bun:test';
import { walkWords } from '@/components/plan-text';
import { planFigures, type PlanFigures } from '@/lib/fire/plan-figures';
import { ITEM_KINDS, type ItemKind, type PlanItem } from '@/lib/fire/items';
import { DEFAULT_PLAN_V2, type FirePlanV2 } from '@/lib/fire/plan-v2';
import {
  CHIP_TEMPLATES,
  ITEM_TEMPLATES,
  TEMPLATE_GROUPS,
  beforeStartText,
  coastNotReachedText,
  copyNameFor,
  countsInFiDate,
  endWords,
  everyRunText,
  itemAmount,
  itemCautions,
  itemRuleText,
  itemSentence,
  itemTitle,
  itemWhen,
  previewLines,
  reachesStart,
  rowSub,
  templateHelp,
  templateOf,
  timelinePoints,
  unplacedText,
  whenWords,
  whereItCountsText,
} from '@/components/plan-items';
import { fiWhen, lifeChoiceText } from '@/components/plan-fi-when';
import { wholeMoney } from '@/components/plan-text';
import { OFF, ON } from './plan-gen';

// The Timeline's words (components/plan-items.ts): its templates, an item's
// start, end and amount, the points it hangs rows on, a copy's name, and the
// item sheet's lines.

const money = (n: number) => wholeMoney(n, 'USD');
const m = { spending: null, savings: null, assets: null };
// FI number $1,000,000 (4%, no tax); $500,000 now and $50,000 a year at 5%:
// FI around 46.
const base: FirePlanV2 = { ...DEFAULT_PLAN_V2, age: 40, targetAge: 50, spending: 40_000, savings: 50_000, assets: 500_000, realReturn: 0.05, taxRate: 0 };

const mk = (id: string, kind: PlanItem['kind'], from: PlanItem['from'], set: Partial<PlanItem> = {}): PlanItem => ({
  id,
  label: id,
  kind,
  from,
  until: null,
  once: null,
  yearly: null,
  replaces: null,
  every: null,
  times: null,
  inflationAdjusted: true,
  owner: null,
  beforeTax: false,
  ...set,
});
const at = (age: number, offset = 0) => ({ anchor: { at: 'age' as const, age }, offset });
const on = (a: 'stop' | 'fi', offset = 0) => ({ anchor: { at: a }, offset });

const figures = (over: Partial<FirePlanV2>, count = OFF): PlanFigures => {
  const f = planFigures({ ...base, ...over }, m, { count });
  if ('refused' in f) throw new Error('refused');
  return f;
};

describe('an income given after tax, under a detailed plan', () => {
  const pension = { id: 'p', label: 'Pension', kind: 'pension', from: { anchor: { at: 'age', age: 60 }, offset: 0 }, until: null, once: null, yearly: 10_000, replaces: null, every: null, times: null, inflationAdjusted: true, owner: null, beforeTax: false } as const;
  const at = { start: 60, stop: 50, inFi: false, taxRate: 0.1 };

  test('asks for it before tax', () => {
    expect(itemCautions(pension, { ...at, detailed: true })).toContain('Give it before tax, so its tax and its part in your ACA income count.');
    expect(itemCautions({ ...pension, beforeTax: true }, { ...at, detailed: true })).toEqual([]);
  });

  test('part-time work says what it may hide', () => {
    expect(itemCautions({ ...pension, kind: 'part-time', replaces: 0 }, { ...at, detailed: true })).toContain('Given after tax, it may hide a year over the ACA limit.');
  });

  test('says nothing in the flat model, where every income is after tax', () => {
    expect(itemCautions(pension, at)).toEqual([]);
    expect(itemCautions({ ...pension, kind: 'part-time', replaces: 0 }, at)).toEqual([]);
  });
});

describe('what moved the walk', () => {
  test('its tax is said, alone or with what drew it', () => {
    expect(walkWords({ items: false, events: false, tax: true })).toBe('the tax on what you draw');
    expect(walkWords({ items: true, events: false, tax: true })).toBe('one-offs and income, and the tax on what they draw');
    expect(walkWords({ items: true, events: false })).toBe('one-offs and income');
    expect(walkWords({ items: false, events: false })).toBeNull();
  });
});

describe('templates', () => {
  test('8 in four groups, each with a line on what it covers, four as chips', () => {
    expect(ITEM_TEMPLATES).toHaveLength(8);
    expect(TEMPLATE_GROUPS.map((g) => [g.name, ITEM_TEMPLATES.filter((t) => t.group === g.id).map((t) => t.label)])).toEqual([
      ['Money out', ['A cost', 'A change in spending', 'Buy a home']],
      ['Money in', ['Income', 'A windfall']],
      ['Work', ['A change in pay', 'Part-time work']],
      ['Milestones', ['A milestone']],
    ]);
    for (const t of ITEM_TEMPLATES) expect([t.id, t.sub.length > 0]).toEqual([t.id, true]);
    expect(CHIP_TEMPLATES.map((t) => t.label)).toEqual(['Income', 'Part-time work', 'Buy a home', 'A cost']);
    // Income asks which kind; a new one starts as Social Security.
    const income = ITEM_TEMPLATES.find((t) => t.id === 'income')!;
    expect([income.kind, income.name, income.kinds?.map((c) => [c.kind, c.name])]).toEqual([
      'social-security',
      'Social Security',
      [
        ['social-security', 'Social Security'],
        ['pension', 'A pension'],
        ['other-income', 'Other income'],
      ],
    ]);
  });

  test('every kind opens in a row: a car is a cost, a child or a loan paid off a change in spending, a break a change in pay', () => {
    const shown: Record<ItemKind, string> = {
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
    for (const kind of ITEM_KINDS) expect([kind, templateOf(mk('x', kind, at(45))).id]).toEqual([kind, shown[kind]]);
    expect(templateOf(mk('b', 'pay', at(45), { yearly: -20_000, until: { years: 1 } })).id).toBe('pay');
  });
});

describe('an item in words', () => {
  const plan = { ...base, partnerAge: 38, items: [mk('pt', 'part-time', on('stop'), { until: at(55), yearly: 20_000 })] };

  test('starts', () => {
    const x = plan.items[0];
    expect(whenWords(at(45), x, plan, money)).toBe('At 45');
    expect(whenWords(on('stop'), x, plan, money)).toBe('When you stop');
    expect(whenWords(on('stop', -2), x, plan, money)).toBe('2 years before you stop');
    expect(whenWords(on('fi', -1), x, plan, money)).toBe('1 year before FI');
    expect(whenWords(on('fi'), x, plan, money)).toBe('When you reach FI');
    expect(whenWords({ anchor: { at: 'item', id: 'pt', edge: 'end' }, offset: 0 }, x, plan, money)).toBe('When pt ends');
    expect(whenWords({ anchor: { at: 'balance', amount: 2_000_000 }, offset: 0 }, x, plan, money)).toBe('When invested assets reach $2,000,000');
    expect(whenWords(at(67), { ...x, owner: 'partner' }, plan, money)).toBe('At your partner’s 67');
  });

  test('ends and repeats', () => {
    expect(endWords(plan.items[0], plan, money)).toBe('Until 55');
    expect(endWords(mk('c', 'child', at(42), { until: { years: 18 }, yearly: 1 }), plan, money)).toBe('For 18 years');
    expect(endWords(mk('s', 'spending', at(42), { yearly: 1 }), plan, money)).toBe('For good');
    expect(endWords(mk('car', 'car', at(42), { once: 1, every: 8, times: 4 }), plan, money)).toBe('Every 8 years, 4 times');
    expect(endWords(mk('w', 'windfall', at(42), { once: 1 }), plan, money)).toBeNull();
    expect(endWords(mk('l', 'loan-end', at(42), { yearly: 1 }), plan, money)).toBe('For good');
  });

  test('a title says whose once a partner is set', () => {
    const ss = mk('ss', 'social-security', at(67), { yearly: 18_000, label: 'Social Security' });
    expect(itemTitle(ss, { partnerAge: null })).toBe('Social Security');
    expect(itemTitle(ss, { partnerAge: 38 })).toBe('Social Security, you');
    expect(itemTitle({ ...ss, owner: 'partner' }, { partnerAge: null })).toBe('Social Security, your partner');
    expect(itemTitle(mk('h', 'home', at(45), { once: 1 }), { partnerAge: 38 })).toBe('h');
  });

  test('amounts and their lines say which way the money goes', () => {
    // Money in.
    expect(itemAmount(mk('ss', 'social-security', at(67), { yearly: 18_000 }))).toEqual({ amount: 18_000, line: 'comes in a year' });
    expect(itemAmount(mk('pt', 'part-time', on('stop', 0), { yearly: 30_000 }))).toEqual({ amount: 30_000, line: 'comes in a year' });
    expect(itemAmount(mk('w', 'windfall', at(50), { once: 50_000 }))).toEqual({ amount: 50_000, line: 'comes in once' });
    // Money out: a child no longer reads like income.
    expect(itemAmount(mk('kid', 'child', at(38), { yearly: 9_000 }))).toEqual({ amount: 9_000, line: 'spent a year' });
    expect(itemAmount(mk('roof', 'one-off', at(50), { once: 12_000 }))).toEqual({ amount: 12_000, line: 'spent once' });
    expect(itemAmount(mk('car', 'car', at(42), { once: 30_000, every: 8, times: 4 }))).toEqual({ amount: 30_000, line: 'spent each time' });
    expect(itemAmount(mk('h', 'home', at(45), { once: 100_000, yearly: -6_000 }))).toEqual({ amount: 100_000, line: 'spent once' });
    expect(itemAmount(mk('h', 'home', at(45), { once: 0, yearly: 6_000 }))).toEqual({ amount: 6_000, line: 'more spent a year' });
    // Changes: spending and pay each say which.
    expect(itemAmount(mk('s', 'spending', at(42), { yearly: 5_000 }))).toEqual({ amount: 5_000, line: 'more spent a year' });
    expect(itemAmount(mk('s', 'spending', at(42), { yearly: -3_000 }))).toEqual({ amount: 3_000, line: 'less spent a year' });
    expect(itemAmount(mk('loan', 'loan-end', at(42), { yearly: 4_800 }))).toEqual({ amount: 4_800, line: 'less spent a year' });
    expect(itemAmount(mk('p', 'pay', at(42), { yearly: 5_000 }))).toEqual({ amount: 5_000, line: 'more pay a year' });
    expect(itemAmount(mk('p', 'pay', at(42), { yearly: -10_000 }))).toEqual({ amount: 10_000, line: 'less pay a year' });
  });

  test('a row’s sub: an offset, the end, before tax, and counts in your FI date', () => {
    const x = mk('pt', 'part-time', on('stop', -2), { until: at(55), yearly: 20_000, beforeTax: true });
    expect(rowSub(x, plan, money, { start: 48, inWalk: true })).toBe('2 years before you stop · until 55 · before tax · counts in your FI date');
    expect(rowSub(mk('s', 'spending', at(45), { yearly: 1 }), plan, money, { start: 45, inWalk: false })).toBe('For good');
    // Before today, the start is said.
    expect(rowSub(mk('w', 'windfall', at(35), { once: 1 }), plan, money, { start: 35, inWalk: false })).toBe('At 35');
  });

  test('a sentence for every kind', () => {
    expect(itemSentence(mk('ss', 'social-security', at(67), { yearly: 18_000, owner: 'partner', beforeTax: true }), plan, money)).toBe('$18,000 comes in a year, at your partner’s 67, for good, before tax');
    expect(itemSentence(mk('pen', 'pension', on('stop', 5), { yearly: 12_000, inflationAdjusted: false }), plan, money)).toBe('$12,000 comes in a year, 5 years after you stop, for good, fixed');
    expect(itemSentence(mk('h', 'home', at(45), { once: 100_000, yearly: -6_000 }), plan, money)).toBe('$100,000 from your investments, then spending $6,000 a year less, at 45, for good');
    expect(itemSentence(mk('car', 'car', on('fi', -1), { once: 40_000, every: 8, times: 3 }), plan, money)).toBe('$40,000 spent each time, 1 year before FI, every 8 years, 3 times');
    expect(itemSentence(mk('roof', 'one-off', on('stop', 2), { once: 30_000 }), plan, money)).toBe('$30,000 spent once, 2 years after you stop');
  });

  test('beside its amount in a row, when it comes; a home says what it changes after', () => {
    expect(itemWhen(mk('ss', 'social-security', at(67), { yearly: 18_000, owner: 'partner', beforeTax: true }), plan, money)).toBe('At your partner’s 67 · for good · before tax');
    expect(itemWhen(mk('pen', 'pension', on('stop', 5), { yearly: 12_000, inflationAdjusted: false }), plan, money)).toBe('5 years after you stop · for good · fixed');
    expect(itemWhen(mk('h', 'home', at(45), { once: 100_000, yearly: -6_000 }), plan, money)).toBe('At 45 · for good · then spending $6,000 a year less');
    // With nothing spent once, its amount is the yearly one: said there, not twice.
    expect(itemWhen(mk('h', 'home', at(45), { once: 0, yearly: -6_000 }), plan, money)).toBe('At 45 · for good');
  });
});

// D9 with today as the stop found: worked out on the plan's own runs, so here
// a plan at FI already, its answer marked as the earliest stop that lasts.
describe('a stop now that lasts', () => {
  const rich = { ...base, assets: 5_000_000 };
  const now = figures({ assets: 5_000_000 });
  const lasts: PlanFigures = { ...now, resolution: { ...now.resolution, searched: 'lasts' } };

  test('it is now either way, and says which', () => {
    expect(fiWhen(now)).toEqual({ kind: 'now', lasting: false });
    expect(fiWhen(lasts)).toEqual({ kind: 'now', lasting: true });
  });

  test('against your plan: a stop, never at FI, and “as in your plan” only where both say the same', () => {
    expect(lifeChoiceText(fiWhen(lasts), fiWhen(lasts))).toBe('You could stop now, as in your plan');
    expect(lifeChoiceText(fiWhen(lasts), fiWhen(now))).toBe('You could stop now');
    expect(lifeChoiceText(fiWhen(now), fiWhen(lasts))).toBe('You’re at FI');
    expect(lifeChoiceText(fiWhen(now), fiWhen(now))).toBe('You’re at FI, as in your plan');
  });

  test('the Timeline’s today says it too, but not beside a stop that is today already', () => {
    expect(timelinePoints(rich, lasts, money).points.map(said)[0]).toBe('Today, 40 | You could stop now');
    expect(timelinePoints(rich, now, money).points.map(said)[0]).toBe('Today, 40 | You’re at FI');
    const atFi = figures({ assets: 5_000_000, stopAtFi: true });
    expect(atFi.resolution.stop).toBe(40);
    const atFiLasts: PlanFigures = { ...atFi, resolution: { ...atFi.resolution, searched: 'lasts' } };
    expect(timelinePoints({ ...rich, stopAtFi: true }, atFiLasts, money).points.map(said)[0]).toBe('Today, 40 | You stop at 40');
    expect(timelinePoints({ ...rich, stopAtFi: true }, atFi, money).points.map(said)[0]).toBe('Today, 40 | You stop at 40 | You’re at FI');
  });
});

/** A point's lines as they read, one after the other. */
const said = (p: { lines: { text: string }[] }) => p.lines.map((l) => l.text).join(' | ');

describe('the points', () => {
  test('today, the stop, FI and ages, in order, each item under its start', () => {
    const items = [
      mk('home', 'home', at(45), { once: 0, yearly: 0 }),
      mk('pt', 'part-time', on('stop'), { until: at(55), yearly: 20_000 }),
      mk('ss', 'social-security', at(67), { yearly: 18_000, owner: 'partner' }),
      mk('w', 'windfall', at(38), { once: 1_000 }),
    ];
    const plan = { ...base, partnerAge: 38, items };
    const f = figures({ partnerAge: 38, items });
    expect(fiWhen(f)).toEqual({ kind: 'age', age: 46 });
    const layout = timelinePoints(plan, f, money);
    expect(layout.points.map((p) => [said(p), p.items])).toEqual([
      ['Today, 40', [3]],
      ['At 45', [0]],
      ['FI around 46', []],
      ['You stop at 50', [1]],
      ['At 69 · your partner’s 67', [2]],
    ]);
    expect(layout.notReached).toEqual([]);
    expect(layout.unplaced).toEqual([]);
  });

  test('under stop when I reach FI, the stop and FI are one point', () => {
    const items = [mk('pt', 'part-time', on('stop'), { until: at(60), yearly: 20_000 })];
    const f = figures({ stopAtFi: true, items });
    const layout = timelinePoints({ ...base, stopAtFi: true, items }, f, money);
    expect(layout.points.map(said)).toEqual(['Today, 40', `You stop at FI, around ${f.resolution.stop}`]);
    expect(layout.points[1].lines[0].kind).toBe('both');
  });

  test('today is always there, and a gap of 10 years or more is named, not 9', () => {
    const items = [mk('a', 'one-off', at(59), { once: 1 }), mk('b', 'one-off', at(69), { once: 1 })];
    const plan = { ...base, items };
    const { points } = timelinePoints(plan, figures({ items }), money);
    expect(points.map((p) => [p.age, p.gap])).toEqual([[40, null], [46, null], [50, null], [59, null], [69, 10]]);
    expect(points[0].items).toEqual([]);
  });

  test('FI and the stop in one year are two lines, FI first, and what else names the year is a third', () => {
    const items = [mk('m', 'milestone', { anchor: { at: 'share', percent: 100 }, offset: 0 })];
    const f = figures({ targetAge: 46, items });
    const at46 = timelinePoints({ ...base, targetAge: 46, items }, f, money).points.find((p) => p.age === 46)!;
    expect(at46.lines).toEqual([{ kind: 'fi', text: 'FI around 46' }, { kind: 'stop', text: 'You stop at 46' }, ...(at46.items.length > 0 ? [{ kind: 'age' as const, text: '46 on your steady path' }] : [])]);
  });

  test('FI past age 100, or never, is said off the line, first, naming FI', () => {
    const far = mk('far', 'spending', { anchor: { at: 'balance', amount: 900_000_000 }, offset: 0 }, { yearly: 1_000 });
    const f = figures({ items: [far] });
    const late: PlanFigures = { ...f, view: { ...f.view, yearsToFi: 65, fiAge: 105 } };
    const layout = timelinePoints(f.plan, late, money);
    expect(layout.notReached.map((p) => p.label)).toEqual(['FI: not before age 100 at this savings rate', 'Invested assets reach $900,000,000 · not by 95']);
    expect(layout.points.map(said).join()).not.toContain('FI');
    const never: PlanFigures = { ...f, view: { ...f.view, yearsToFi: Infinity, fiAge: null } };
    expect(timelinePoints(f.plan, never, money).notReached[0].label).toBe('FI: not reached at this savings rate');
  });

  test('the check is for an FI number reached: not one that rounds to today, nor a stop that lasts from today', () => {
    const f = figures({});
    const fiLine = (over: Partial<PlanFigures['view']>, searched?: 'lasts') => {
      const g: PlanFigures = { ...f, view: { ...f.view, ...over }, resolution: { ...f.resolution, ...(searched && { searched }) } };
      const layout = timelinePoints(f.plan, g, money);
      return layout.points[0].lines.find((l) => l.kind === 'fi') ?? layout.notReached[0].label;
    };
    expect(fiLine({ yearsToFi: 0, fiAge: 40 })).toEqual({ kind: 'fi', text: 'You’re at FI', reached: true });
    expect(fiLine({ yearsToFi: 0.4, fiAge: 40.4 })).toEqual({ kind: 'fi', text: 'You’re at FI', reached: false });
    expect(fiLine({ yearsToFi: 0, fiAge: 40 }, 'lasts')).toEqual({ kind: 'fi', text: 'You could stop now', reached: false });
    expect(fiLine({ yearsToFi: Infinity, fiAge: null }, 'lasts')).toBe('FI: not by 95');
  });

  test('a balance never reached is last, and an item waiting on it with no age is unplaced', () => {
    const items = [mk('t', 'spending', { anchor: { at: 'balance', amount: 900_000_000 }, offset: 0 }, { yearly: 1_000 })];
    const f = figures({ items });
    const layout = timelinePoints({ ...base, items }, f, money);
    expect(layout.notReached.map((p) => [p.label, p.items])).toEqual([['Invested assets reach $900,000,000 · not by 95', [0]]]);
    expect(timelinePoints({ ...base, age: null, items }, null, money)).toEqual({ points: [], notReached: [], unplaced: [0] });
  });

  test('an item on the stop with no stop waits on it', () => {
    const items = [mk('roof', 'one-off', on('stop'), { once: 1_000 })];
    const plan = { ...base, targetAge: null, items };
    const f = figures({ targetAge: null, items });
    const layout = timelinePoints(plan, f, money);
    expect(layout.unplaced).toEqual([0]);
    expect(unplacedText(items[0], f.resolution.why[0], plan)).toBe('Waits on your stop: set it in Household.');
  });
});

describe('how long a row lasts', () => {
  test('some years say the age they end at; an end that names itself, or is for good, is as it was', () => {
    const kid = mk('kid', 'child', at(40), { yearly: 9_000, until: { years: 14 } });
    const plan = { ...base, items: [kid] };
    expect(rowSub(kid, plan, money, { start: 40, end: 54, inWalk: true })).toBe('For 14 years, to 54 · counts in your FI date');
    expect(rowSub(kid, plan, money, { start: null, end: null, inWalk: false })).toBe('For 14 years');
    // A partner's is in their age, as an end at an age is said.
    expect(rowSub({ ...kid, kind: 'part-time', owner: 'partner' }, { ...plan, partnerAge: 38 }, money, { start: 40, end: 54, inWalk: false })).toBe('For 14 years, to your partner’s 52');
    expect(rowSub({ ...kid, until: at(54) }, plan, money, { start: 40, end: 54, inWalk: false })).toBe('Until 54');
    expect(rowSub({ ...kid, kind: 'other-income', until: null }, plan, money, { start: 40, end: null, inWalk: false })).toBe('For good');
  });
});

describe('where it counts', () => {
  test('one line for each place, the FI date counting one-offs and income (D15)', () => {
    expect(whereItCountsText(50)).toEqual(['Your FI date counts costs, windfalls, changes in pay, work that starts before you stop and other money in, until you reach it.', 'The stress test counts costs, windfalls and income, from 50, where it starts.']);
    expect(whereItCountsText(null)[1]).toBe('The stress test counts costs, windfalls and income, from where it starts.');
  });

  test('part-time before the stress test starts, by what it replaces and the start', () => {
    const pt = mk('pt', 'part-time', at(45), { until: at(55), yearly: 20_000, replaces: 30_000 });
    expect(beforeStartText(pt, { start: 'fi-number' }, 50)).toBe('Its years before 50 count in your FI date, not in the stress test, which starts at 50.');
    expect(beforeStartText({ ...pt, replaces: null }, { start: 'fi-number' }, 50)).toBeNull();
    expect(beforeStartText(pt, { start: 'assets' }, 40)).toBeNull();
  });

  test('every run, by where the stress test starts', () => {
    expect(everyRunText(58, { start: 'fi-number' })).toBe('Starts at 58 in every run, as on your steady path: the stress test starts from your FI number, not your own path.');
    expect(everyRunText(58, { start: 'assets' })).toContain('each run’s path differs from the steady one');
  });

  test('the Honesty cautions', () => {
    const pt = mk('pt', 'part-time', at(45), { until: at(55), yearly: 20_000 });
    expect(itemCautions(pt, { start: 45, stop: 50, inFi: false, taxRate: 0 })).toEqual(['Say what take-home it replaces, so it counts in your FI date.']);
    expect(itemCautions({ ...pt, replaces: 0, beforeTax: true }, { start: 45, stop: 50, inFi: true, taxRate: 0.15 })).toEqual([
      'In your FI date after 15% tax, your plan’s rate on withdrawals. It may keep less: give its take-home for a closer date.',
    ]);
    expect(itemCautions({ ...pt, replaces: 0 }, { start: 45, stop: 50, inFi: true, taxRate: 0 })).toEqual([]);
  });
});

describe('copies and refusals', () => {
  const home = ITEM_TEMPLATES.find((t) => t.id === 'home')!;
  const pt = ITEM_TEMPLATES.find((t) => t.id === 'part-time')!;
  test('a copy’s name: the template, its start, never an amount', () => {
    const plan = { ...base, items: [] };
    const named = (t: typeof home, x: PlanItem) => ({ ...x, label: t.name });
    expect(copyNameFor(home, named(home, mk('h', 'home', at(38), { once: 100_000 })), plan, [])).toBe('Buy a home at 38');
    expect(copyNameFor(pt, named(pt, mk('p', 'part-time', at(50), { until: at(55) })), plan, [])).toBe('Part-time work from 50');
    expect(copyNameFor(pt, named(pt, mk('p', 'part-time', on('stop'), { until: at(55) })), plan, [])).toBe('Part-time work when you stop');
    expect(copyNameFor(home, named(home, mk('h', 'home', on('fi'))), plan, [])).toBe('Buy a home when you reach FI');
    expect(copyNameFor(home, named(home, mk('h', 'home', { anchor: { at: 'balance', amount: 2_000_000 }, offset: 0 })), plan, [])).toBe('Buy a home at a balance');
    expect(copyNameFor(ITEM_TEMPLATES.find((t) => t.id === 'spending')!, mk('s', 'spending', on('stop', -2), { label: 'A change in spending' }), plan, [])).toBe('A change in spending before you stop');
    expect(copyNameFor(home, named(home, mk('h', 'home', on('stop', -2))), plan, [])).toBe('Buy a home 2 years before you stop');
    expect(copyNameFor(home, named(home, mk('h', 'home', at(38))), plan, [{ id: 'a', name: 'Buy a home at 38' }, { id: 'b', name: 'buy a home at 38 (2)' }])).toBe('Buy a home at 38 (3)');
  });

  test('a copy’s name takes the item’s own name, once it has one', () => {
    const t = ITEM_TEMPLATES.find((x) => x.id === 'spending')!;
    expect(copyNameFor(t, mk('x', 'spending', at(67), { label: 'Travel', yearly: 1 }), base, [])).toBe('Travel at 67');
    expect(copyNameFor(t, mk('x', 'spending', at(67), { label: t.name, yearly: 1 }), base, [])).toBe('A change in spending at 67');
    // Income's names say what it is: a pension stays a pension, never Income.
    const income = ITEM_TEMPLATES.find((x) => x.id === 'income')!;
    expect(copyNameFor(income, mk('x', 'pension', at(65), { label: 'A pension', yearly: 1 }), base, [])).toBe('A pension at 65');
    expect(copyNameFor(income, mk('x', 'social-security', at(67), { label: income.name, yearly: 1 }), base, [])).toBe('Social Security at 67');
  });

  test('a refusal names the items', () => {
    const plan = { items: [mk('a', 'spending', at(40), { label: 'Travel' }), mk('b', 'car', at(40), { label: 'A car' })] };
    expect(itemRuleText('items[0] and items[1] wait on each other', plan)).toBe('“Travel” and “A car” wait on each other.');
    expect(itemRuleText('items[1].until is before its start', plan)).toBe('“A car” is before its start.');
  });
});

describe('counts in your FI date', () => {
  const money2 = (x: PlanItem, over = {}) => rowSub(x, { ...base, items: [x], ...over }, money, { start: null, inWalk: countsInFiDate(figures({ items: [x], ...over }, ON), 0) });

  test('what the walk has, by the time you reach FI: income at 67 with FI around 46 moves nothing', () => {
    expect(money2(mk('x', 'other-income', at(45), { yearly: 1_000 }))).toContain('ounts in your FI date');
    expect(money2(mk('x', 'other-income', at(67), { yearly: 1_000 }))).not.toContain('ounts in your FI date');
    // Already at FI: nothing moves it.
    expect(money2(mk('x', 'one-off', at(45), { once: 1_000 }), { assets: 5_000_000 })).not.toContain('ounts in your FI date');
    // With no FI on the walk, it is what the search is looking through.
    expect(money2(mk('x', 'one-off', at(45), { once: 1_000 }), { savings: 0, assets: 1_000, spending: 90_000 })).toContain('ounts in your FI date');
  });
});

describe('what is possible', () => {
  test('a cost before FI moves it; the steady path and the FI date as rows', () => {
    const roof = mk('roof', 'home', at(43), { once: 100_000, yearly: 0 });
    const before = figures({});
    const after = figures({ items: [roof] });
    const p = previewLines({ draft: { ok: roof }, before, after, without: null, where: 'plan', money, startAge: 50, most: null, savings: 50_000, runsOutAt: null });
    expect(p.rows[0]).toEqual({ key: 'On your steady path', value: 'From 43' });
    expect(p.rows[1].key).toBe('Your FI date');
    expect(p.rows[1].value).toMatch(/^From around \d+ to around \d+$/);
    expect(p.lines[0]).toBe('Starts at 43, before your FI date, so it counts in your FI date.');
  });

  test('waiting on figures, and a balance checked each year', () => {
    const p = previewLines({ draft: { error: 'x', missing: true }, before: null, after: null, without: null, where: 'copy', money, startAge: null, most: null, savings: null, runsOutAt: null });
    expect(p.lines).toEqual(['Fill in the figures to see how it moves this copy’s FI age.']);
    const t = mk('t', 'spending', { anchor: { at: 'balance', amount: 900_000_000 }, offset: 0 }, { yearly: 1_000 });
    const q = previewLines({ draft: { ok: t }, before: figures({}), after: figures({ items: [t] }), without: null, where: 'plan', money, startAge: 50, most: { amount: 3_547_000, age: 95 }, savings: null, runsOutAt: null });
    expect(q.rows[0]).toEqual({ key: 'On your steady path', value: 'It never starts' });
    expect(q.lines).toContain('On your steady path invested assets start a year with at most $3,547,000, at 95, so it never starts.');
    expect(q.lines).toContain('Checked on the balance at the start of each year, and started once, so the spending it adds can’t switch it off again.');
  });

  const preview = (x: PlanItem, count = OFF) =>
    previewLines({ draft: { ok: x }, before: figures({}, count), after: figures({ items: [x] }, count), without: null, where: 'plan', money, startAge: 50, most: null, savings: 50_000, runsOutAt: null });
  // FI around 46, the stress test from 50.
  const NEITHER = 'It comes after you reach FI and before 50, where the stress test starts, so it counts in neither your FI date nor the stress test.';

  test('after FI, it says where it counts by where the stress test starts, as its row does', () => {
    const cost = mk('c', 'one-off', at(48), { once: 1_000 });
    for (const count of [OFF, ON]) {
      const p = preview(cost, count);
      expect(p.lines).toContain(NEITHER);
      expect(p.warnings).toEqual(['Before 50, where the stress test starts, so it isn’t counted anywhere.']);
    }
    expect(preview(mk('c', 'one-off', at(52), { once: 1_000 })).lines).toContain('It starts after you reach FI, so it counts in the stress test, not in your FI date or your FI number.');
    // Its years past the start count there; one over by then doesn't.
    expect(preview(mk('s', 'spending', at(48), { yearly: 1_000, until: { years: 5 } })).lines).not.toContain(NEITHER);
    expect(preview(mk('s', 'spending', at(47), { yearly: 1_000, until: { years: 2 } })).lines).toContain(NEITHER);
    expect(preview(mk('p', 'pay', at(48), { yearly: 1_000 })).lines).toContain('It starts after you reach FI, and a change in pay ends when you stop, so it counts in neither your FI date nor the stress test.');
  });

  test('before FI, as the app counts, the row and the sheet both say the FI date', () => {
    const p = preview(mk('c', 'one-off', at(44), { once: 1_000 }), ON);
    expect(p.warnings).toEqual(['Before 50, where the stress test starts, so it counts in your FI date, not in the stress test.']);
    expect(preview(mk('c', 'one-off', at(44), { once: 1_000 }), OFF).warnings).toEqual(['Before 50, where the stress test starts, so it isn’t counted anywhere.']);
  });

  test('before today, it says so; only a balance is already true', () => {
    const past = preview(mk('c', 'one-off', at(35), { once: 1_000 }));
    expect(past.rows[0]).toEqual({ key: 'On your steady path', value: 'At 35, before today' });
    expect(past.warnings).toEqual(['Before today, so it isn’t counted: your measured figures may already count it.']);
    expect(preview(mk('s', 'spending', at(35), { yearly: 1_000 })).rows[0].value).toBe('From 35, before today');
    const met = preview(mk('s', 'spending', { anchor: { at: 'balance', amount: 1_000 }, offset: 0 }, { yearly: 1_000 }));
    expect(met.rows[0].value).toBe('Already true today: it starts now');
  });

  test('income before tax is cautioned only where the FI date has it', () => {
    const rent = mk('r', 'other-income', at(45), { yearly: 12_000, beforeTax: true });
    expect(preview(rent, OFF).cautions).toEqual([]);
    expect(preview(rent, ON).cautions[0]).toContain('In your FI date after');
  });

  test('a kind’s help says it counts in the FI date before the stress test starts', () => {
    for (const id of ['cost', 'social-security', 'pension', 'other-income']) expect(templateHelp(id)).toContain('and in your FI date before then.');
    expect(templateHelp('nothing')).toBeUndefined();
  });

  test('what reaches the stress test: its start, a repeat, or years that run on past it', () => {
    const on = (x: PlanItem, end: number | null) => reachesStart(x, { start: 50, end }, 55);
    expect(on(mk('p', 'part-time', at(50), { yearly: 1_000 }), 60)).toBe(true);
    expect(on(mk('p', 'part-time', at(50), { yearly: 1_000 }), 55)).toBe(false);
    expect(on(mk('c', 'one-off', at(50), { once: 1_000 }), null)).toBe(false);
    expect(on(mk('c', 'one-off', at(50), { once: 1_000, every: 5, times: 2 }), null)).toBe(true);
    expect(on(mk('c', 'one-off', at(50), { once: 1_000, every: 4, times: 2 }), null)).toBe(false);
    expect(on(mk('h', 'home', at(50), { once: 1_000, yearly: 0 }), null)).toBe(false);
    expect(on(mk('h', 'home', at(50), { once: 1_000, yearly: 500 }), null)).toBe(true);
    expect(on(mk('n', 'pay', at(50), { yearly: 500 }), null)).toBe(false);
    expect(reachesStart(mk('c', 'one-off', at(60), { once: 1_000 }), { start: 60, end: null }, 55)).toBe(true);
  });

  test('a change in pay says what you’d save', () => {
    const pay = mk('pay', 'pay', at(45), { yearly: -20_000 });
    const p = previewLines({ draft: { ok: pay }, before: figures({}, ON), after: figures({ items: [pay] }, ON), without: null, where: 'plan', money, startAge: 50, most: null, savings: 50_000, runsOutAt: null });
    expect(p.rows).toContainEqual({ key: 'You’d save', value: '$30,000 a year, not $50,000' });
  });
});

describe('a milestone in words', () => {
  const lean = mk('lean', 'milestone', { anchor: { at: 'balance', amount: 1_265_000 }, offset: 0 }, { label: 'Lean FI' });
  const fifty = mk('fifty', 'milestone', at(50), { label: 'At fifty' });
  const travel = mk('travel', 'spending', { anchor: { at: 'item', id: 'lean', edge: 'start' }, offset: 0 }, { yearly: 5_000, label: 'Travel more' });
  const plan = { ...base, items: [lean, fifty, travel] };

  test('it is reached, never starts, and has no amount, end or sentence of money', () => {
    expect(rowSub(lean, plan, money, { start: 47, inWalk: true })).toBe('Invested assets reach $1,265,000');
    expect(rowSub(fifty, plan, money, { start: 50, inWalk: true })).toBe('At 50');
    expect([itemAmount(lean), endWords(lean, plan, money), reachesStart(lean, { start: 47, end: null }, 40)]).toEqual([null, null, false]);
    expect(itemSentence(lean, plan, money)).toBe('when invested assets reach $1,265,000');
    expect(itemSentence(fifty, plan, money)).toBe('at 50');
    expect(templateOf(lean).id).toBe('milestone');
    expect(templateHelp('milestone')).toContain('It changes no figure');
  });

  test('what is timed on it says it by name, as a start and in a copy’s name', () => {
    expect(whenWords(travel.from, travel, plan, money)).toBe('At Lean FI');
    expect(rowSub(travel, plan, money, { start: 47, inWalk: false })).toBe('Starts at Lean FI · for good');
    expect(whenWords({ anchor: { at: 'item', id: 'lean', edge: 'start' }, offset: 2 }, travel, plan, money)).toBe('2 years after Lean FI');
    const spending = ITEM_TEMPLATES.find((t) => t.id === 'spending')!;
    expect(copyNameFor(spending, { ...travel, label: spending.name }, plan, [])).toBe('A change in spending at Lean FI');
  });

  test('a milestone reached keeps what waits on something else under Not placed yet, saying what', () => {
    const m = mk('m', 'milestone', { anchor: { at: 'balance', amount: 600_000 }, offset: 0 }, { label: 'M' });
    const y = mk('y', 'spending', { anchor: { at: 'item', id: 'm', edge: 'start' }, offset: 0 }, { yearly: 1_000, label: 'Y', until: { anchor: { at: 'balance', amount: 900_000_000 }, offset: 0 } });
    const x = mk('x', 'one-off', { anchor: { at: 'item', id: 'y', edge: 'end' }, offset: 0 }, { once: 1_000, label: 'X' });
    const f = figures({ items: [m, y, x] });
    const { notReached, unplaced } = timelinePoints(f.plan, f, money);
    expect([notReached, unplaced]).toEqual([[], [2]]);
    expect(unplacedText(x, f.resolution.why[2], f.plan)).toBe('Waits on Y, which never ends on your steady path.');
  });

  test('a point names a milestone’s age once, after any other balance that year', () => {
    const at44 = mk('b', 'spending', { anchor: { at: 'balance', amount: 800_000 }, offset: 0 }, { yearly: 1 });
    const m = mk('m', 'milestone', { anchor: { at: 'balance', amount: 810_000 }, offset: 0 }, { label: 'M' });
    const f = figures({ items: [at44, m] });
    const [b, mark] = f.resolution.ages as { start: number }[];
    expect(mark.start).toBe(b.start);
    const labels = timelinePoints(f.plan, f, money).points.map(said);
    expect(labels).toContain(`Invested assets reach $800,000 · ${b.start} on your steady path`);
    const alone = figures({ items: [m] });
    expect(timelinePoints(alone.plan, alone, money).points.map(said)).toContain(`${mark.start} on your steady path`);
  });

  test('one never reached: its followers wait on it, under its own point, last', () => {
    const far = { ...lean, from: { anchor: { at: 'balance' as const, amount: 900_000_000 }, offset: 0 } };
    const f = figures({ items: [far, travel] });
    expect(unplacedText(travel, f.resolution.why[1], f.plan)).toBe('Waits on Lean FI, which isn’t reached on your steady path.');
    const { notReached, unplaced } = timelinePoints(f.plan, f, money);
    expect([notReached.map((x) => [x.label, x.items]), unplaced]).toEqual([[['Lean FI · not by 95', [0, 1]]], []]);
  });
});

describe('a share of the FI number and Coast FI in words', () => {
  // FI number $1,000,000; $500,000 now and $50,000 a year at 5%, stop at 50.
  const share = (percent: number, label = 'Share') => mk('share', 'milestone', { anchor: { at: 'share', percent }, offset: 0 }, { label });
  const coast = mk('coast', 'milestone', { anchor: { at: 'coast' }, offset: 0 }, { label: 'Coast FI' });
  const more = mk('more', 'spending', { anchor: { at: 'item', id: 'share', edge: 'start' }, offset: 0 }, { yearly: 10_000, label: 'Travel more' });

  test('its row says the share, and the amount it was reached at; Coast FI says by when', () => {
    const plan = { ...base, items: [share(50, 'Halfway'), share(60), coast] };
    expect(rowSub(plan.items[0], plan, money, { start: 40, inWalk: false, reached: 500_000 })).toBe('Half your FI number, about $500,000 then');
    expect(rowSub(plan.items[1], plan, money, { start: null, inWalk: false })).toBe('60% of your FI number');
    expect(rowSub(coast, plan, money, { start: 43, inWalk: false })).toBe('What you have grows to your FI number by 50 with nothing more added');
    expect(rowSub(coast, { ...plan, stopAtFi: true, targetAge: null }, money, { start: null, inWalk: false, stop: 48 })).toBe('What you have grows to your FI number by 48 with nothing more added');
    expect([itemSentence(plan.items[1], plan, money), itemSentence(coast, plan, money)]).toEqual(['when invested assets reach 60% of your FI number', 'when you reach Coast FI']);
    expect(whenWords(more.from, more, { ...plan, items: [share(60), more] }, money)).toBe('At Share');
    expect(copyNameFor(ITEM_TEMPLATES.find((t) => t.id === 'spending')!, { ...more, label: 'A change in spending' }, { ...plan, items: [share(60), more] }, [])).toBe('A change in spending at Share');
  });

  test('on the Timeline: under the age it is reached; Coast FI not reached by the stop comes last, saying why', () => {
    const f = figures({ items: [share(60), coast] });
    expect(f.resolution.ages).toEqual([{ start: 42, end: null }, { start: 43, end: null }]);
    expect(f.resolution.reachedAt).toEqual([600_000, 1_000_000 / 1.05 ** 7]);
    const labels = timelinePoints(f.plan, f, money).points.map((p) => [said(p), p.items]);
    expect(labels).toContainEqual(['42 on your steady path', [0]]);
    expect(labels).toContainEqual(['43 on your steady path', [1]]);
    const early = figures({ targetAge: 45, items: [coast, { ...more, from: { anchor: { at: 'item', id: 'coast', edge: 'start' }, offset: 0 } }] });
    expect(timelinePoints(early.plan, early, money).notReached.map((p) => [p.label, p.items])).toEqual([['Coast FI · not by your stop at 45', [0, 1]]]);
    expect(coastNotReachedText(early)).toBe('You reach FI around 46, after your stop, so what you have never grows to it by then.');
    // D9's FI date is the earliest stop that lasts, not when the FI number is reached: never given as why.
    const lasting = { ...early, resolution: { ...early.resolution, searched: 'lasts' as const } };
    expect(fiWhen(lasting)).toEqual({ kind: 'age', age: 46 });
    expect(coastNotReachedText(lasting)).toBe('What you have doesn’t grow to your FI number by your stop with nothing more added.');
    expect(unplacedText(early.plan.items[1], early.resolution.why[1], early.plan)).toBe('Waits on Coast FI, which isn’t reached on your steady path.');
  });

  test('with no FI number, it and what is timed on it wait on one', () => {
    expect(unplacedText(share(60), 'no-fi-number', base)).toBe('Waits on your FI number, which isn’t worked out.');
  });

  test('What’s possible: where it falls, how it is checked, and the FI number it moved', () => {
    const lines = (items: PlanItem[], over: Partial<FirePlanV2> = {}) => {
      const after = figures({ ...over, items });
      return previewLines({ draft: { ok: items[0] }, before: figures(over), after, without: null, where: 'plan', money, startAge: 50, most: null, savings: 50_000, runsOutAt: null, milestone: true });
    };
    const alone = lines([share(60)]);
    expect(alone.rows).toEqual([
      { key: 'On your steady path', value: '42, 8 years before you stop at 50' },
      { key: 'Your FI date', value: 'Stays around 46' },
    ]);
    expect(alone.lines).toEqual(['Checked on the balance at the start of each year against your FI number as it stands then, and reached once, so a cost after it can’t undo it.', 'To time an item on it, pick Share under that item’s Starts or Ends.']);
    const moved = lines([share(60), more]);
    expect(moved.lines[0]).toBe('Reached at about $600,000. Your FI number has since moved to $1,250,000.');
    const late = lines([coast], { targetAge: 45 });
    expect(late.rows[0]).toEqual({ key: 'On your steady path', value: 'Not by your stop at 45' });
    expect(late.lines).toEqual([
      'You reach FI around 46, after your stop, so what you have never grows to it by then.',
      'Checked on the balance at the start of each year until you stop, and reached once, so a cost after it can’t undo it.',
      'To time an item on it, pick Coast FI under that item’s Starts or Ends.',
    ]);
  });
});
