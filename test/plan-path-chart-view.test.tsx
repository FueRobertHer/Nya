import { describe, expect, test } from 'bun:test';
import { renderToStaticMarkup } from 'react-dom/server';
import PlanPathChart, { wholeShown, type PathChartProps } from '@/components/PlanPathChart';
import { DrawnWidth } from '@/components/drawn-width';
import { projectBalance } from '@/lib/fire/fi';
import { FiCard } from '@/components/PlanTab';
import { leftOutText, wholeMoney } from '@/components/plan-text';
import { DEFAULT_PLAN } from '@/lib/fire/plan';
import type { PlanFigures } from '@/lib/fire/plan-figures';
import { planPath } from '@/lib/fire/path';
import type { LifeEvent } from '@/lib/fire/events';
import { figuresOf } from './plan-gen';

// The summary says each amount in full, in whole dollars, never "$1.2M".
const c = (n: number) => wholeMoney(n, 'USD');

// Your path's chart (rollout phase 8b): one line of invested assets from
// today to the stop age, the FI number as a flat line, a marker where the
// line reaches it, the stop age, a summary for a screen reader and a table
// of every year. Drawn at a phone's width.

const steady = (assets: number, savings: number, from: number, to: number) =>
  Array.from({ length: to - from + 1 }, (_, k) => ({ age: from + k, balance: projectBalance(assets, savings, 0.05, k) }));
const props = (over: Partial<PathChartProps> = {}): PathChartProps => ({
  points: steady(250_000, 30_000, 40, 65),
  today: 40,
  stopAge: 65,
  fiNumber: 1_000_000,
  fiAge: 52.9,
  growth: 0.05,
  currency: 'USD',
  ...over,
});
const draw = (p: PathChartProps, width = 320) =>
  renderToStaticMarkup(
    <DrawnWidth.Provider value={width}>
      <PlanPathChart {...p} />
    </DrawnWidth.Provider>
  );
// The FI number's line: the level one from the plot's left, by its end and height.
const FI_LINE = /<line x1="2" x2="([\d.]+)" y1="([\d.]+)" y2="\2" stroke="var\(--text-3\)" stroke-width="1"/;
const label = (html: string) => /role="slider"[^>]*? aria-label="([^"]*)"/.exec(html)?.[1].replace(/&#x27;/g, "'") ?? null;
const ages = (html: string) => [...html.matchAll(/<text class="chart-xlabel"[^>]*>([^<]*)<\/text>/g)].map((m) => m[1]);
// The lines before today: what was recorded, and the saved plan under it.
const RECORDED = /<path d="([^"]*)" fill="none" stroke="var\(--data\)" stroke-width="2"[^>]*>/;
const PLANNED = /<path d="([^"]*)" fill="none" stroke="var\(--text-3\)" stroke-width="1\.25"[^>]*>/;
const legend = (html: string) => [...html.matchAll(/<\/svg>([^<]*)<\/span>/g)].map((m) => m[1]);
const markers = (html: string) => (html.match(/<circle [^>]*fill="var\(--pos\)"/g) ?? []).length;
// Every dot: the marker, and the gold ones: today's where the path starts,
// then the one where the readout rests.
const dots = (html: string) => [...html.matchAll(/<circle cx="([\d.]+)" cy="([\d.]+)"[^>]*fill="var\(--(pos|data)\)"/g)].map((m) => ({ x: Number(m[1]), y: Number(m[2]), gold: m[3] === 'data' }));
const dotOf = (html: string) => /<circle cx="([\d.]+)" cy="([\d.]+)"[^>]*fill="var\(--pos\)"/.exec(html)!.slice(1).map(Number);

describe('the path chart', () => {
  test('one line to the stop age, the FI number, a marker where it is reached, and the ages: today, FI and the stop', () => {
    const html = draw(props());
    expect(html).toContain('viewBox="0 0 320 122"');
    expect(markers(html)).toBe(1);
    expect(html).toMatch(FI_LINE);
    expect(ages(html)).toEqual(['40', '53', 'stop 65']);
    expect(label(html)).toBe(
      `Invested assets grow from ${c(250_000)} at 40, reach the ${c(1_000_000)} FI number around 53, and are about ${c(projectBalance(250_000, 30_000, 0.05, 25))} at 65, growing a steady 5% a year after inflation.`
    );
    expect(html).toContain('At a steady 5% a year after inflation. Real markets don’t move steadily; Drawdown shows how much that matters.');
  });

  // All of it is projected: round dots, from a solid one at today.
  test('room for a second line of when at every point, only where a windfall’s words can’t fit on one', () => {
    const windfall = props({ currency: 'CAD', points: props().points.map((q) => (q.age === 65 ? { ...q, inHand: q.balance + 1_000_000 } : q)) });
    expect(draw(windfall, 288)).toContain('chart-readout-date two-lines');
    expect(draw(windfall, 600)).not.toContain('two-lines');
    expect(draw(props(), 288)).not.toContain('two-lines');
  });

  test('the path is round dots from a dot at today, which gives way to the marker where FI is now', () => {
    const html = draw(props());
    expect(html).toMatch(/<path d="[^"]*" fill="none" stroke="var\(--data\)" stroke-width="3" stroke-dasharray="0 6.5" stroke-linejoin="round" stroke-linecap="round"/);
    const [startX, startY] = /<path d="M([\d.]+),([\d.]+)[^"]*" fill="none" stroke="var\(--data\)"/.exec(html)!.slice(1).map(Number);
    const today = dots(html).filter((d) => d.gold);
    expect(today).toHaveLength(2);
    expect(today[0].x).toBeCloseTo(startX, 1);
    expect(today[0].y).toBeCloseTo(startY, 1);
    // FI two years off (25px here): both.
    const soon = draw(props({ points: steady(870_000, 30_000, 40, 65), fiAge: 42 }));
    expect(dots(soon).filter((d) => !d.gold)).toHaveLength(1);
    expect(dots(soon).filter((d) => d.gold && Math.abs(d.x - startX) < 0.1)).toHaveLength(1);
    const there = draw(props({ points: steady(2_000_000, 30_000, 40, 55), stopAge: 55, fiAge: 40 }));
    expect(dots(there).filter((d) => Math.abs(d.x - startX) < 0.1).map((d) => d.gold)).toEqual([false]);
  });

  // The wash (ChartWash) is drawn first, and the axis and the FI line go over it.
  test('the wash is drawn under the axis and the FI line', () => {
    const html = draw(props());
    const wash = html.indexOf('fill="url(#');
    expect(wash).toBeGreaterThanOrEqual(0);
    expect(html.indexOf('stroke="var(--border-subtle)"')).toBeGreaterThan(wash);
    expect(html.search(FI_LINE)).toBeGreaterThan(wash);
    expect(html.indexOf('stroke="var(--data)"')).toBeGreaterThan(wash);
  });

  test('an FI age too close to the stop age to label is left unlabelled, never drawn over it', () => {
    const html = draw(props({ points: steady(250_000, 30_000, 40, 55), stopAge: 55 }));
    expect(ages(html)).toEqual(['40', 'stop 55']);
    expect(markers(html)).toBe(1);
  });

  test('FI after the stop age: no marker, and the line ends at the stop age under the FI number', () => {
    const html = draw(props({ points: steady(250_000, 30_000, 40, 45), stopAge: 45 }));
    expect(markers(html)).toBe(0);
    expect(ages(html)).toEqual(['40', 'stop 45']);
    expect(label(html)).toContain(`stay under the ${c(1_000_000)} FI number, and are about ${c(projectBalance(250_000, 30_000, 0.05, 5))} at 45`);
  });

  test('already there: the marker is on the line where it starts, and the summary says so', () => {
    const html = draw(props({ points: steady(2_000_000, 30_000, 40, 55), stopAge: 55, fiAge: 40 }));
    expect(markers(html)).toBe(1);
    // The line starts at x 2 (its left padding), and so does the marker.
    expect(html).toMatch(/<path d="M2\.0,[\d.]+L/);
    expect(html).toContain('<circle cx="2"');
    expect(label(html)).toContain(`already above the ${c(1_000_000)} FI number`);
  });

  test('no FI number (no spending): the line alone, no FI line, label or marker', () => {
    const html = draw(props({ fiNumber: null, fiAge: null }));
    expect(html).not.toMatch(FI_LINE);
    expect(markers(html)).toBe(0);
    expect(ages(html)).toEqual(['40', 'stop 65']);
    expect(label(html)).toBe(`Invested assets grow from ${c(250_000)} at 40, and are about ${c(projectBalance(250_000, 30_000, 0.05, 25))} at 65, growing a steady 5% a year after inflation.`);
  });

  test('a path that stops before the stop age: the line ends there, the stop age still marked, and the summary says where', () => {
    const points = steady(100_000, -10_000, 40, 54);
    const html = draw(props({ points, stopAge: 55, fiAge: null }));
    expect(ages(html)).toEqual(['40', 'stop 55']);
    expect(label(html)).toContain('and the projection stops at 54, before 55');
  });

  test('with a plan’s items, it says so beside the steady growth', () => {
    const html = draw(props({ withEvents: true }));
    expect(label(html)).toContain('growing a steady 5% a year after inflation with this plan’s items.');
    expect(html).toContain('At a steady 5% a year after inflation, with this plan’s items.');
  });

  test('a line that rises over the FI number and falls back is never said to stay under it', () => {
    const html = draw(props({ points: [{ age: 40, balance: 900_000 }, { age: 41, balance: 1_100_000 }, { age: 42, balance: 800_000 }], stopAge: 42, fiAge: null }));
    expect(label(html)).not.toContain('stay under');
  });

  test('a windfall that reaches the FI number the day it comes: the line steps up at that age, and the marker is on the step (8d)', () => {
    // FI number $1,000,000; $653,750 at 42, and $400,000 in then.
    const gift: LifeEvent = { id: 'w', kind: 'windfall', label: 'Gift', atAge: 42, amount: 400_000 };
    const f = figuresOf({ ...DEFAULT_PLAN, age: 40, targetAge: 55, spending: 40_000, assets: 500_000, savings: 50_000 }, { spending: null, savings: null, assets: null }, [gift]) as PlanFigures;
    expect(f.view.fiAge).toBe(42);
    const p = planPath(f)!;
    const html = draw(props({ points: p.points, stopAge: 55, fiNumber: f.view.fiNumber, fiAge: f.view.fiAge, withEvents: true }));
    const [cx, cy] = dotOf(html);
    const fiY = Number(FI_LINE.exec(html)![2]);
    // On the FI number's line.
    expect(cy).toBeCloseTo(fiY, 6);
    // The line's points at that age: one at the balance before the windfall,
    // straight up to what is in hand, past the FI number (y grows down).
    const d = /<path d="(M[^"]+)" fill="none"/.exec(html)![1];
    const at = [...d.matchAll(/[ML]([\d.]+),([\d.]+)/g)].map((m) => [Number(m[1]), Number(m[2])]).filter(([x]) => Math.abs(x - cx) < 0.06);
    expect(at).toHaveLength(2);
    expect(at[0][1]).toBeGreaterThan(fiY);
    expect(at[1][1]).toBeLessThan(fiY);
    // The table says both.
    expect(html).toContain(`${wholeMoney(653_750, 'USD')}, then ${wholeMoney(1_053_750, 'USD')} once that year’s windfall is in and its costs are paid`);
  });

  test('every year in the table, the stop age marked', () => {
    const html = draw(props());
    const rows = [...html.matchAll(/<tr><td>([^<]*)<\/td>/g)].map((m) => m[1]);
    expect(rows).toHaveLength(26);
    expect(rows[0]).toBe('40');
    expect(rows[25]).toBe('65 (stop)');
    expect(html).toContain('<summary>Show as a table</summary>');
  });

  test('its shape is its width’s, so its text is 12px on a phone and on a wide card', () => {
    expect(draw(props(), 600)).toContain('viewBox="0 0 600 229"');
  });
});

// D9: a plan that answers with the earliest stop that lasts. The fixture's
// line reaches the FI number at 52.9; the stop found is a whole age, after
// that (as in 95% of starts), before it (80%), today, or past the line.
describe('the earliest stop that lasts', () => {
  const at = (fiAge: number, over: Partial<PathChartProps> = {}) => draw(props({ fiAge, lasting: true, ...over }));
  /** The line's point at an age (a year a point from 40, no windfall). */
  const onLine = (html: string, age: number) => {
    const d = /<path d="([^"]*)" fill="none" stroke="var\(--data\)"/.exec(html)![1];
    const m = [...d.matchAll(/[ML]([\d.]+),([\d.]+)/g)][age - 40];
    return { x: +m[1], y: +m[2] };
  };
  const dot = (html: string) => {
    const m = /<circle cx="([\d.]+)" cy="([\d.]+)"[^>]*fill="var\(--pos\)"/.exec(html)!;
    return { x: +m[1], y: +m[2] };
  };
  const fiY = (html: string) => Number(FI_LINE.exec(html)![2]);
  const near = (a: { x: number; y: number }, b: { x: number; y: number }) => {
    expect(Math.abs(a.x - b.x)).toBeLessThan(0.1);
    expect(Math.abs(a.y - b.y)).toBeLessThan(0.1);
  };

  test('after the line reaches the FI number: the marker on the line at that age, over the number, and both ages said', () => {
    const html = at(54);
    expect(markers(html)).toBe(1);
    near(dot(html), onLine(html, 54));
    expect(dot(html).y).toBeLessThan(fiY(html));
    expect(ages(html)).toEqual(['40', '54', 'stop 65']);
    expect(label(html)).toContain(`reach the ${c(1_000_000)} FI number around 53, and are about`);
    expect(label(html)).toEndWith('a year after inflation. The earliest stop that lasts is around 54.');
  });

  test('before the line reaches it: on the line, under the number, never on it', () => {
    const html = at(51);
    near(dot(html), onLine(html, 51));
    expect(dot(html).y).toBeGreaterThan(fiY(html));
    expect(ages(html)).toEqual(['40', '51', 'stop 65']);
    expect(label(html)).toContain(`reach the ${c(1_000_000)} FI number around 53`);
    expect(label(html)).toEndWith(' The earliest stop that lasts is around 51.');
  });

  test('a line that never reaches the number', () => {
    const html = at(48, { points: steady(250_000, 30_000, 40, 50), stopAge: 50 });
    near(dot(html), onLine(html, 48));
    expect(label(html)).toContain(`stay under the ${c(1_000_000)} FI number`);
    expect(label(html)).toEndWith(' The earliest stop that lasts is around 48.');
  });

  test('today: the marker where the line starts, and a stop now lasts', () => {
    const html = at(40);
    near(dot(html), onLine(html, 40));
    expect(ages(html)).toEqual(['40', 'stop 65']);
    expect(label(html)).toContain(`reach the ${c(1_000_000)} FI number around 53`);
    expect(label(html)).toEndWith(' A stop now lasts.');
  });

  test('a stop the year money comes in: the marker at the end of its step, what that stop draws from', () => {
    const gift: LifeEvent = { id: 'w', kind: 'windfall', label: 'Gift', atAge: 42, amount: 400_000 };
    const f = figuresOf({ ...DEFAULT_PLAN, age: 40, targetAge: 55, spending: 40_000, assets: 500_000, savings: 50_000 }, { spending: null, savings: null, assets: null }, [gift]) as PlanFigures;
    const p = planPath(f)!;
    const html = draw(props({ points: p.points, stopAge: 55, fiNumber: f.view.fiNumber, fiAge: 42, lasting: true, withEvents: true }));
    const d = /<path d="(M[^"]+)" fill="none"/.exec(html)![1];
    const step = [...d.matchAll(/[ML]([\d.]+),([\d.]+)/g)].map((m) => ({ x: +m[1], y: +m[2] })).filter((q) => Math.abs(q.x - dot(html).x) < 0.06);
    expect(step).toHaveLength(2);
    near(dot(html), step[1]);
  });

  // A cost that takes the line back under the number: it reaches it where it
  // stays over it, as the walk's FI date does, or not at all.
  const dips = (balances: number[]) => balances.map((balance, i) => ({ age: 40 + i, balance }));
  test('a line that goes over the number and back under: no reaching said', () => {
    const points = dips([900_000, 995_000, 1_090_000, 1_200_000, 784_000, 874_000]);
    for (const fiAge of [45, 44]) {
      const html = at(fiAge, { points, stopAge: 45 });
      near(dot(html), onLine(html, fiAge));
      expect(label(html)).not.toContain('reach the');
      expect(label(html)).toEndWith(` The earliest stop that lasts is around ${fiAge}.`);
    }
  });

  test('over, back under, then over for good: it reaches the number where it stays', () => {
    const html = at(42, { points: dips([900_000, 1_050_000, 800_000, 950_000, 1_100_000, 1_200_000]), stopAge: 45 });
    expect(label(html)).toContain(`reach the ${c(1_000_000)} FI number around 43,`);
  });

  test('a windfall that takes the line over the number: reached on its step', () => {
    const gift: LifeEvent = { id: 'w', kind: 'windfall', label: 'Gift', atAge: 42, amount: 400_000 };
    const f = figuresOf({ ...DEFAULT_PLAN, age: 40, targetAge: 55, spending: 40_000, assets: 500_000, savings: 50_000 }, { spending: null, savings: null, assets: null }, [gift]) as PlanFigures;
    const html = draw(props({ points: planPath(f)!.points, stopAge: 55, fiNumber: f.view.fiNumber, fiAge: 44, lasting: true, withEvents: true }));
    expect(label(html)).toContain(`reach the ${wholeMoney(f.view.fiNumber!, 'USD')} FI number around 42,`);
  });

  test('the stop found is the stop typed: nothing said of after it', () => {
    expect(label(at(65))).toEndWith(' The earliest stop that lasts is around 65.');
  });

  test('past the stop the chart ends at: no marker, and the summary says where it is', () => {
    const html = at(70);
    expect(markers(html)).toBe(0);
    expect(label(html)).toEndWith(' The earliest stop that lasts is around 70, after your stop at 65.');
  });
});

describe('the answer over the chart', () => {
  const card = (f: PlanFigures) =>
    renderToStaticMarkup(
      <FiCard
        plan={f.plan}
        view={f.view}
        unread={[]}
        assets={{ total: 0, accounts: [], unknown: 0, caveats: [], currency: 'USD', leftOut: [] } as never}
        currencyNote={null}
        money={(n) => wholeMoney(n, 'USD')}
        path={planPath(f)}
        currency="USD"
      />
    )
      .replace(/<[^>]+>/g, ' ')
      .replace(/\s+/g, ' ');

  test('a plan that reaches FI and then runs out before the stop age says both (review of 8b)', () => {
    // A $250,000 one-year drop in spending at 41 lifts it to FI around 42;
    // then $50,000 a year out runs it down before 80.
    const drop: LifeEvent = { id: 'd', kind: 'spending', label: 'Drop', fromAge: 41, yearly: -250_000, years: 1 };
    const f = figuresOf({ ...DEFAULT_PLAN, age: 40, targetAge: 80, spending: 30_000, assets: 600_000, savings: -50_000 }, { spending: null, savings: null, assets: null }, [drop]) as PlanFigures;
    const p = planPath(f)!;
    expect(f.short).toBeNull();
    expect(p.short).not.toBeNull();
    const text = card(f);
    expect(text).toContain(`Financial independence Around age ${Math.round(f.view.fiAge!)}`);
    expect(text).toContain(`At these savings it runs out at ${40 + p.short!.year} (below).`);
  });

  test('a windfall that takes it to FI, then savings below zero that run it out, says both (8d)', () => {
    // FI number $750,000; $207,750 at 42, $600,000 in then, $60,000 a year out.
    const gift: LifeEvent = { id: 'w', kind: 'windfall', label: 'Gift', atAge: 42, amount: 600_000 };
    const f = figuresOf({ ...DEFAULT_PLAN, age: 40, targetAge: 80, spending: 30_000, assets: 300_000, savings: -60_000 }, { spending: null, savings: null, assets: null }, [gift]) as PlanFigures;
    const p = planPath(f)!;
    expect([f.short, f.view.yearsToFi]).toEqual([null, 2]);
    expect(p.short?.kind).toBe('savings');
    const text = card(f);
    expect(text).toContain('Financial independence Around age 42');
    expect(text).toContain(`At these savings it runs out at ${40 + p.short!.year} (below).`);
  });

  test('one that never runs out says nothing of it', () => {
    const f = figuresOf({ ...DEFAULT_PLAN, age: 40, targetAge: 55, spending: 40_000, assets: 250_000, savings: 30_000 }, { spending: null, savings: null, assets: null }, []) as PlanFigures;
    expect(card(f)).not.toContain('runs out');
  });
});

// Whole path (the tax plan's P, D13): the same line on past the stop to the
// plan's end, with a switch under the plot between the two ranges. The ages
// are the plan's own: the switch names its stop age, whatever it is.
describe('Whole path', () => {
  const none = { spending: null, savings: null, assets: null };
  const base = { ...DEFAULT_PLAN, age: 41, targetAge: 50, spending: 60_000, savings: 50_000, assets: 595_000 };
  const chartOf = (p: typeof base, over: Partial<PathChartProps> = {}) => {
    const f = figuresOf(p, none) as PlanFigures;
    const path = planPath(f)!;
    const chart: PathChartProps = {
      points: path.points,
      today: p.age,
      stopAge: p.targetAge,
      fiNumber: f.view.fiNumber,
      fiAge: f.view.fiAge,
      growth: f.view.growth,
      currency: 'USD',
      after: path.after,
      range: 'whole',
      onRange: () => {},
      ...over,
    };
    return { f, path, chart };
  };
  const whole = (p: typeof base, over: Partial<PathChartProps> = {}, width = 320) => {
    const made = chartOf(p, over);
    return { ...made, html: draw(made.chart, width) };
  };
  // Where an age is across the plot at 320px, from the first age to the last.
  const xAt = (age: number, first: number, last: number) => 2 + ((age - first) / (last - first)) * 316;
  const near = (a: number, b: number) => expect(Math.abs(a - b)).toBeLessThan(0.06);
  const fiLine = (html: string) => FI_LINE.exec(html)!.slice(1).map(Number);
  const svg = (html: string) => html.slice(html.indexOf('<svg'), html.indexOf('</svg>') + 6);

  test('marks with no room for their ages are all named behind the info button; with room, none are', () => {
    const { chart } = whole(base);
    const marks = [
      { age: 59.5, label: '59½', short: '59½' },
      { age: 65, label: '65', short: '65' },
      { age: 67, label: 'Social Security 67', short: '67' },
      { age: 75, label: 'RMD age 75', short: '75' },
    ];
    const narrow = draw({ ...chart, ticks: marks }, 320);
    expect(narrow).toContain('Marked: 59½, 65, Social Security 67, RMD age 75.');
    // No marks, or one with room: nothing to name.
    expect(draw({ ...chart, ticks: null }, 320)).not.toContain('Marked:');
    expect(draw({ ...chart, ticks: [{ age: 75, label: 'RMD age 75', short: '75' }] }, 320)).not.toContain('Marked:');
  });

  test('to the plan’s end: the wash under all of it, the FI number’s line over the saving years only, the stop’s rule, and its ages', () => {
    const { html, path } = whole(base);
    expect(path.after!.endAge).toBe(95);
    const stopX = xAt(50, 41, 95);
    const [x2] = fiLine(html);
    near(x2, stopX);
    // The wash runs on to the end.
    const area = /<path d="M[^"]+L([\d.]+),\d+L2\.0,\d+Z" fill="url\(#[^)]+\)"/.exec(html)!;
    near(Number(area[1]), 318);
    // The stop's rule, and no marker: FI comes after the stop.
    expect(html).toContain(`<line x1="${stopX}" x2="${stopX}" y1="8" y2="98" stroke="var(--text-3)"`);
    expect(markers(html)).toBe(0);
    expect(ages(html)).toEqual(['41', 'stop 50', '95']);
    // The stop after its rule.
    expect(html).toContain(`x="${stopX + 4}" y="116" text-anchor="start">stop 50</text>`);
    // The line runs on to the end.
    const line = /<path d="(M[^"]+)" fill="none" stroke="var\(--data\)"/.exec(html)![1];
    near(Number(/L([\d.]+),[\d.]+$/.exec(line)![1]), 318);
  });

  test('with Progress’s lines before today, they stay, and today joins the ages', () => {
    const recorded = {
      from: '2026-01-02',
      savedDay: '2026-01-02',
      recorded: [
        { age: 39, balance: 450_000 },
        { age: 41, balance: 595_000 },
      ],
      planned: [
        { age: 39, balance: 450_000 },
        { age: 41, balance: 570_000 },
      ],
      days: ['2024-11-01', '2026-11-01'],
    };
    const { html } = whole({ ...base, targetAge: 65 }, { recorded });
    // What was recorded is solid, over the plan's thin line, and the path ahead
    // is dots.
    expect(RECORDED.exec(html)![0]).not.toContain('stroke-dasharray');
    expect(html.search(PLANNED)).toBeGreaterThan(-1);
    expect(html.search(PLANNED)).toBeLessThan(html.search(RECORDED));
    // The start's age stays, as To 50's does; today is too close to it.
    expect(ages(html)).toEqual(['39', '50', 'stop 65', '95']);
    const longer = { ...recorded, recorded: [{ age: 30, balance: 100_000 }, recorded.recorded[1]], planned: [{ age: 30, balance: 100_000 }, recorded.planned[1]] };
    expect(ages(whole({ ...base, targetAge: 65 }, { recorded: longer }).html)).toEqual(['30', 'today 41', '50', 'stop 65', '95']);
  });

  test('a stop near the plan’s end: “stop 80” before its rule, clear of the end', () => {
    const { html } = whole({ ...base, targetAge: 80, horizon: 5 });
    const stopX = xAt(80, 41, 85);
    expect(html).toContain(`x="${stopX - 4}" y="116" text-anchor="end">stop 80</text>`);
    expect(ages(html)).toEqual(['41', '50', 'stop 80', '85']);
  });

  test('the switch names the plan’s own stop age; To 50 and no range are today’s chart', () => {
    for (const stop of [50, 62]) {
      const { html, chart } = whole({ ...base, targetAge: stop });
      expect(html).toContain('<div class="segmented compact chart-range-switch" role="radiogroup" aria-label="Range">');
      expect(html).toContain(`aria-checked="false" tabindex="-1">To ${stop}</button>`);
      expect(html).toContain('aria-checked="true" tabindex="0">Whole path</button>');
      const to = draw({ ...chart, range: 'stop' });
      expect(to).toContain(`aria-checked="true" tabindex="0">To ${stop}</button>`);
      const today = draw({ ...chart, after: undefined, range: undefined, onRange: undefined });
      expect(svg(to)).toBe(svg(today));
      expect(today).not.toContain('radiogroup');
    }
    // Nothing to switch to without the years after the stop.
    const { chart } = whole(base);
    expect(draw({ ...chart, after: null })).not.toContain('radiogroup');
  });

  test('its summary says the saving years, then the years after; its table every year to the end', () => {
    const { html, path } = whole(base);
    const end = path.after!.points.at(-1)!.balance;
    expect(label(html)).toBe(
      `Invested assets grow from ${c(595_000)} at 41, stay under the ${c(1_500_000)} FI number, and are about ${c(path.points.at(-1)!.balance)} at 50, then, drawing your spending, about ${c(end)} at 95, at a steady 5% a year after inflation.`
    );
    expect(label(html)).not.toContain('reach the');
    const rows = [...html.matchAll(/<tr><td>([^<]*)<\/td>/g)].map((m) => m[1]);
    expect(rows).toHaveLength(55);
    expect(rows[9]).toBe('50 (stop)');
    expect(rows[54]).toBe('95');
  });

  test('behind the info button: what the FI number leaves out, on Whole path only', () => {
    const ss = { id: 's', label: 'Social Security', amount: 24_000, fromAge: 67, inflationAdjusted: true };
    const { html, chart } = whole({ ...base, income: [ss] });
    expect(html).toContain('<p>Your FI number leaves out Social Security from 67; this path counts it.</p>');
    expect(draw({ ...chart, range: 'stop' })).not.toContain('leaves out');
  });

  // The review of P: one that can't pay its first year after the stop.
  test('one that runs out the year it stops: Whole path still drawn, to the end, with the switch and the age', () => {
    const { html, path, chart } = whole({ ...base, savings: 0, assets: 30_000 });
    expect(path.after!.points).toHaveLength(1);
    expect(path.after!.runsOutAt).toBe(50);
    expect(html).toContain('role="radiogroup"');
    expect(ages(html).at(-1)).toBe('95');
    expect(html).toContain('<div class="as-of">On this steady path your invested assets run out at 50.</div>');
    expect(label(html)).toContain('then, drawing your spending, run out at 50,');
    // To 50 is today's chart.
    expect(draw({ ...chart, range: 'stop' })).not.toContain('run out at');
    // Once the stop has come, one point is nothing to draw, as before.
    const past = whole({ ...base, age: 60, assets: 30_000 });
    expect(past.path.points).toHaveLength(1);
    expect(past.path.after!.points).toHaveLength(1);
    expect(wholeShown(past.path.points, past.path.after, 'whole')).toBe(false);
  });

  test('one that runs out says the age, neutrally, and its summary ends there', () => {
    const { html, path } = whole({ ...base, spending: 150_000 });
    const at = path.after!.runsOutAt!;
    expect(html).toContain(`<div class="as-of">On this steady path your invested assets run out at ${at}.</div>`);
    expect(html).not.toContain('warn');
    expect(label(html)).toContain(`then, drawing your spending, run out at ${at}, at a steady 5% a year after inflation.`);
  });

  test('once the stop has come: the drawdown from today, with no switch and no FI number', () => {
    const { html, path } = whole({ ...base, age: 60, assets: 2_000_000 });
    expect(path.points).toHaveLength(1);
    expect(html).not.toContain('radiogroup');
    expect(html).not.toMatch(FI_LINE);
    expect(html).toContain('var(--data-wash)');
    expect(ages(html)).toEqual(['60', '95']);
    expect(label(html)).toBe(`Invested assets go from ${c(2_000_000)} at 60, drawing your spending, to about ${c(path.after!.points.at(-1)!.balance)} at 95, at a steady 5% a year after inflation.`);
    // Asked for the stop's range, there is none to show: still the drawdown.
    expect(svg(draw({ ...whole({ ...base, age: 60, assets: 2_000_000 }).chart, range: 'stop' }))).toBe(svg(html));
    // One that runs out says so in its summary.
    const short = whole({ ...base, age: 60 });
    expect(label(short.html)).toBe(`Invested assets go from ${c(595_000)} at 60, drawing your spending, and run out at ${short.path.after!.runsOutAt}, at a steady 5% a year after inflation.`);
  });
});

describe('what Whole path counts that the FI number leaves out', () => {
  const item = (label: string, age: number, kind: 'income' | 'expense' = 'income') => ({ label, age, kind });
  test('up to three by name, then how many more; a plan’s items', () => {
    expect(leftOutText({ items: [], events: false })).toBeNull();
    expect(leftOutText({ items: [item('Social Security', 67)], events: false })).toBe('Your FI number leaves out Social Security from 67; this path counts it.');
    expect(leftOutText({ items: [item('Pension', 50), item('Roof', 60, 'expense'), item('Social Security', 67)], events: false })).toBe(
      'Your FI number leaves out Pension from 50, Roof at 60 and Social Security from 67; this path counts them.'
    );
    expect(leftOutText({ items: [item('A', 50), item('B', 51), item('C', 52), item('D', 53)], events: true })).toBe('Your FI number leaves out A from 50, B from 51, C from 52 and 2 more; this path counts them.');
    expect(leftOutText({ items: [], events: true })).toBe('Your FI number leaves out this plan’s items after you stop; this path counts them.');
  });
});

// #409: the lines are named in a legend, never on the plot, where a name
// covered the path, the stop's rule or an age's mark.
describe('the legend and the info button', () => {
  const recorded = {
    from: '2024-01-01',
    savedDay: '2024-01-01',
    recorded: [{ age: 38, balance: 200_000 }, { age: 40, balance: 250_000 }],
    planned: [{ age: 38, balance: 200_000 }, { age: 40, balance: 250_000 }],
    days: ['2024-01-01', '2026-01-01'],
  };

  test('only the lines drawn are named, and none on the plot', () => {
    expect(legend(draw(props()))).toEqual(['Projected', 'FI number']);
    expect(legend(draw(props({ fiNumber: null, fiAge: null })))).toEqual(['Projected']);
    const both = draw(props({ recorded }));
    expect(legend(both)).toEqual(['Recorded', 'Your plan', 'Projected', 'FI number']);
    expect(both).not.toMatch(/<text[^>]*>FI number</);
  });

  test('the plan’s line is drawn where the recorded one is right on it, and the info says it is covered', () => {
    const html = draw(props({ recorded }));
    expect(PLANNED.exec(html)![1]).toBe(RECORDED.exec(html)![1]);
    expect(html).toContain('where the two match, Recorded covers it');
  });

  test('at rest a dot is where the readout reads: the stop, unless FI’s marker is there', () => {
    const gold = (html: string) => [...html.matchAll(/<circle cx="([\d.]+)"[^>]*fill="var\(--data\)"/g)].map((m) => Number(m[1]));
    const html = draw(props());
    const stopX = Number(/x="([\d.]+)"[^>]*>stop 65</.exec(html)![1]);
    expect(gold(html).at(-1)).toBe(stopX);
    const met = draw(props({ fiNumber: props().points.at(-1)!.balance, fiAge: 65 }));
    expect(gold(met)).not.toContain(stopX);
    expect(markers(met)).toBe(1);
  });

  test('what qualifies the chart is there, closed until the button opens it', () => {
    const html = draw(props({ recorded }));
    const info = /<div id="([^"]*)" class="chart-info" hidden="">([\s\S]*?)<\/div>/.exec(html)!;
    expect(html).toContain(`aria-expanded="false" aria-controls="${info[1]}"`);
    expect(info[2]).toContain('Real markets don’t move steadily');
    expect(info[2]).toContain('Your plan is where the one you saved on');
    expect(html).not.toContain('class="as-of"');
  });

  test('at rest the readout is the balance at the stop, and how it is projected', () => {
    const html = draw(props({ recorded }));
    expect(html).toContain(`<span class="chart-readout-value">${c(projectBalance(250_000, 30_000, 0.05, 25))}</span>`);
    expect(html).toContain('at 65, at a steady 5% a year after inflation</span>');
  });
});
