import { afterAll, afterEach, describe, expect, test } from 'bun:test';
import { installDom, trackRoots, FakeEvent, type FakeElement, fakeClock } from './mini-dom';

// The charts read by the keys as the net worth chart is
// (components/chart-keys.ts): Income vs spend, the cash forecast, the payoff
// plan, the plan's fan, the runway, the allocation's history, Your path and Drawdown's buckets. Each plot is
// a slider in the tab order, named by its summary and described by a line of
// help; the arrows move the readout a point at a time, exactly as a finger
// does, Home and End go to the ends, and Escape or leaving the plot puts it
// back where it rests. Escape with nothing moved is the page's, so a sheet
// around the chart still closes on it. The slider's value follows the point
// only once the keys rest, so it is said once.

const dom = installDom();

afterAll(() => {
  dom.uninstall();
});

const React = await import('react');
const { act } = React;
for (const k of Object.keys(require.cache)) if (/react-dom[\\/](?:client\.js|cjs[\\/]react-dom-client\.)/.test(k)) delete require.cache[k];
const { createRoot } = trackRoots(require('react-dom/client') as typeof import('react-dom/client'));
const { default: MonthFlowChart } = await import('@/components/MonthFlowChart');
const { default: ForecastChart, fmtDay } = await import('@/components/ForecastChart');
const { NO_INPUTS, PayoffPanel, monthLabel } = await import('@/components/DebtPayoff');
const { default: PlanFanChart } = await import('@/components/PlanFanChart');
const { default: RunwayChart } = await import('@/components/RunwayChart');
const { default: DrawdownChart } = await import('@/components/DrawdownChart');
const { default: PlanPathChart } = await import('@/components/PlanPathChart');
const { AllocationHistoryChart } = await import('@/components/AllocationCard');
const { reportDay } = await import('@/components/ReportView');
const { dayName } = await import('@/components/plan-text');
const { buildForecast } = await import('@/lib/forecast');
const { addMonths } = await import('@/lib/payoff');
const { formatMoney, MASK, setAmountsHidden } = await import('@/lib/format');
type Txn = import('@/components/MonthBreakdown').Txn;
type ForecastEvent = import('@/lib/forecast').ForecastEvent;
type DebtInstitutionInput = import('@/lib/payoff').DebtInstitutionInput;
type RunwayProjection = import('@/lib/report/runway').RunwayProjection;
type DrawdownYear = import('@/lib/fire/drawdown').DrawdownYear;
type SeriesDay = import('@/lib/allocation/series').SeriesDay;

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

// Income vs spend over five past days: pay on the first, and each day's
// spending a different amount, so each day's running total is its own.
const row = (date: string, amount: number, k: number): Txn =>
  ({
    transaction_id: `k${k}`,
    date,
    name: amount < 0 ? 'ACME CORP' : 'Whole Foods',
    amount,
    pending: false,
    account_name: 'Checking',
    institution_name: 'Chase',
    category: amount < 0 ? 'income' : 'groceries',
    iso_currency_code: 'USD',
  }) as Txn;
const SPENT = [100, 20, 30, 40, 50];
const ROWS: Txn[] = [row('2026-09-01', -1000, 0), ...SPENT.map((a, k) => row(`2026-09-0${k + 1}`, a, k + 1))];
const OUT = SPENT.map((_, k) => SPENT.slice(0, k + 1).reduce((s, a) => s + a, 0));

// The forecast: now and ten days.
const ev = (date: string, amount: number, name: string): ForecastEvent => ({ date, amount, name, source: amount < 0 ? 'bill' : 'income', ref: name });
const FORECAST = buildForecast(2400, [ev('2026-10-15', -1500, 'Rent')], '2026-10-09', 10, 0, 'USD');

// The payoff plan for one card, paying its minimum: it rests on the month it is done.
const START = '2026-10';
const CHASE: DebtInstitutionInput = {
  institution_name: 'Chase',
  liabilities: 'on',
  accounts: [
    {
      account_id: 'sapphire',
      name: 'Sapphire',
      mask: '4321',
      type: 'credit',
      subtype: 'credit card',
      balance: 4210.55,
      currency: 'USD',
      liability: { kind: 'credit', apr: 21.24, apr_label: 'Purchase APR', minimum_payment: 120 },
    },
  ],
};

// The plan's fan: ten years from 40.
const years = Array.from({ length: 11 }, (_, i) => i);
const BANDS = {
  p10: years.map((i) => 50_000 + i * 5_000),
  p25: years.map((i) => 80_000 + i * 8_000),
  p50: years.map((i) => 100_000 + i * 10_000),
  p75: years.map((i) => 120_000 + i * 12_000),
  p90: years.map((i) => 150_000 + i * 15_000),
};
const when = (i: number) => (i === 10 ? 'at the end (age 50)' : i === 0 ? 'at the start (age 40)' : `at age ${40 + i}`);

// The runway: five points from today.
const RUNWAY_DAYS = ['2026-10-29', '2026-11-28', '2026-12-28', '2027-01-27', '2027-02-26'];
const PROJECTION = {
  chart: RUNWAY_DAYS.map((date, i) => ({ date, with: 9000 - i * 500, without: 9000 - i * 2000 })),
  without_income: { runs_out: null },
  with_income: { runs_out: null },
} as unknown as RunwayProjection;

// The allocation's history: three recorded days.
const MIX_DAYS: SeriesDay[] = ['2026-10-01', '2026-10-08', '2026-10-15'].map((date, i) => ({
  date,
  classes: { us_stocks: 6000 + i * 100, bonds: 4000 },
  total: 10000 + i * 100,
  unlisted: 0,
  missing: [],
  left_out: [],
})) as unknown as SeriesDay[];

// Rent on the 15th is its lowest: the end of that day, point 7.
const LOW = FORECAST.days.findIndex((d) => d.date === '2026-10-15') + 1;

// Your path: two recorded months against the plan, the second today, then to
// the stop at 43 and on to 46.
const PATH = {
  points: [{ age: 40, balance: 300_000 }, { age: 41, balance: 400_000 }, { age: 42, balance: 500_000, inHand: 600_000 }, { age: 43, balance: 700_000 }],
  today: 40,
  stopAge: 43,
  fiNumber: 1_000_000,
  fiAge: null,
  growth: 0.05,
  currency: 'USD',
  recorded: {
    from: '2024-01-01',
    savedDay: '2024-01-01',
    recorded: [{ age: 38, balance: 200_000 }, { age: 39, balance: 210_000 }, { age: 40, balance: 300_000 }],
    planned: [{ age: 38, balance: 200_000.3 }, { age: 39, balance: 222_500 }, { age: 40, balance: 280_000 }],
    days: ['2024-01-01', '2025-01-01', '2026-01-01'],
  },
  after: { points: [{ age: 43, balance: 700_000 }, { age: 44, balance: 690_000 }, { age: 45, balance: 680_000 }, { age: 46, balance: 670_000 }], endAge: 46, runsOutAt: null, leftOut: { items: [], events: false }, withEvents: false },
  range: 'whole' as const,
  ticks: [{ age: 44, label: '44', short: '44' }, { age: 45, label: 'Social Security 45', short: '45' }],
};
// Drawdown's buckets: four years from 60, each closing where the next opens,
// with nothing in the HSA, which so has no part to say.
const bucketsAt = (i: number) => ({ taxable: 90_000 - i * 20_000, deferred: 500_000, roth: 200_000 + i * 10_000, hsa: 0 });
const DRAWN_YEARS = Array.from({ length: 4 }, (_, i) => ({ age: 60 + i, start: bucketsAt(i), end: bucketsAt(i + 1) })) as unknown as DrawdownYear[];
const drawdown = (years = DRAWN_YEARS) => <DrawdownChart years={years} marks={[]} money={(n) => formatMoney(n, 'USD')} />;

const PATH_SAYS = [
  '$200,000 recorded, Jan 1, 2024 · level with your plan',
  '$210,000 recorded, Jan 1, 2025 · $12,500 behind your plan',
  `$300,000 recorded, ${dayName('2026-01-01')} · $20,000 ahead of your plan`,
  '$400,000 projected, at 41 · 40% of your FI number',
  '$500,000 projected, at 42 · $600,000 after windfall and costs',
  '$700,000 projected, at 43, your stop · 70% of your FI number',
  '$690,000 projected, at 44 · after you stop',
  '$680,000 projected, at 45 · Social Security',
  '$670,000 projected, at 46 · after you stop',
];

/** Each chart, the point it rests on, and what its readout says at a point. */
const CHARTS: { name: string; node: () => React.ReactNode; rest: 'first' | 'last' | number; at: (i: number) => string }[] = [
  {
    name: 'Income vs spend',
    node: () => <MonthFlowChart txns={ROWS} from="2026-09-01" to="2026-09-05" currency="USD" />,
    rest: 'last',
    at: (i) => formatMoney(OUT[i], 'USD'),
  },
  {
    name: 'the cash forecast',
    node: () => <ForecastChart forecast={FORECAST} currency="USD" threshold={0} />,
    rest: LOW,
    at: (i) => (i === 0 ? 'now' : i === 1 ? 'end of today, estimated' : `end of ${fmtDay(FORECAST.days[i - 1].date)}, estimated`),
  },
  {
    name: 'the payoff plan',
    node: () => <PayoffPanel institutions={[CHASE]} inputs={NO_INPUTS} onChange={() => {}} startMonth={START} />,
    rest: 'last',
    at: (i) => (i === 0 ? 'owed now' : `owed in ${monthLabel(addMonths(START, i))}`),
  },
  {
    name: 'the plan’s fan',
    node: () => <PlanFanChart bands={BANDS} startAge={40} currency="USD" />,
    rest: 'last',
    at: when,
  },
  {
    name: 'the runway',
    node: () => <RunwayChart projection={PROJECTION} currency="USD" />,
    rest: 'first',
    at: (i) => (i === 0 ? 'now' : `${reportDay(RUNWAY_DAYS[i])}, estimated`),
  },
  {
    name: 'the allocation’s history',
    node: () => <AllocationHistoryChart days={MIX_DAYS} currency="USD" answer={{ accounts: [] }} nameOf={(id) => id} />,
    rest: 'last',
    at: (i) => dayName(MIX_DAYS[i].date),
  },
  {
    name: 'Your path',
    node: () => <PlanPathChart {...PATH} />,
    rest: 5,
    at: (i) => PATH_SAYS[i].split(/ (?:recorded|projected), /)[1],
  },
  {
    name: 'Drawdown’s buckets',
    node: () => drawdown(),
    rest: 'last',
    at: (i) => `at ${60 + i}`,
  },
];

afterEach(() => setAmountsHidden(false));

function mount(node: React.ReactNode) {
  const host = dom.document.createElement('div');
  dom.document.body.appendChild(host);
  // Unmounted after the test, by trackRoots (test/mini-dom.ts).
  const root = createRoot(host as unknown as HTMLElement);
  act(() => root.render(node));
  const plot = () => host.findAll((e) => e.tagName.toLowerCase() === 'svg' && e.getAttribute('role') === 'slider')[0];
  return {
    host,
    plot,
    rerender: (next: React.ReactNode) => act(() => root.render(next)),
    /** The readout over the plot, as one line. */
    readout: () =>
      host
        .findAll((e) => (e.getAttribute('class') ?? '').split(' ').includes('chart-readout'))[0]
        .textContent.replace(/\s+/g, ' ')
        .trim(),
    /** A key pressed on the focused plot; the event, to see what it did. */
    key: (k: string) => {
      const e = Object.assign(new FakeEvent('keydown'), { key: k });
      act(() => {
        plot().dispatchEvent(e);
      });
      return e;
    },
    /** Focus leaving the plot. */
    blur: () =>
      act(() => {
        plot().dispatchEvent(new FakeEvent('focusout'));
      }),
    said: () => [plot().getAttribute('aria-valuenow'), plot().getAttribute('aria-valuetext')],
  };
}

const pass = fakeClock();
const settle = () => pass(600);
const last = (plot: FakeElement) => Number(plot.getAttribute('aria-valuemax')) - 1;

for (const c of CHARTS) {
  describe(`${c.name}, by the keys`, () => {
    test('the plot is a slider in the tab order, named by its summary and told how to use it', () => {
      const v = mount(c.node());
      const plot = v.plot();
      expect(plot.getAttribute('tabindex')).toBe('0');
      expect(plot.getAttribute('aria-label')!.length).toBeGreaterThan(20);
      const help = v.host.findAll((e) => e.getAttribute('id') === plot.getAttribute('aria-describedby'))[0];
      expect(help.getAttribute('class')).toBe('visually-hidden');
      expect(help.textContent).toStartWith('Left and right arrows move from');
      expect(help.textContent).toContain('Home and End go to');
      expect(help.textContent).toContain('Escape goes back to');
      expect(plot.getAttribute('aria-valuemin')).toBe('1');
      expect(plot.getAttribute('aria-valuenow')).toBe(c.rest === 'first' ? '1' : c.rest === 'last' ? plot.getAttribute('aria-valuemax') : String(c.rest + 1));
      expect(plot.getAttribute('aria-valuetext')!.length).toBeGreaterThan(0);
    });

    test('the arrows move the readout a point at a time, Home and End go to the ends, and other keys are the page’s', () => {
      const v = mount(c.node());
      const end = last(v.plot());
      expect(v.key('Home').defaultPrevented).toBe(true);
      expect(v.readout()).toContain(c.at(0));
      // Past the first point it stays there.
      v.key('ArrowLeft');
      expect(v.readout()).toContain(c.at(0));
      v.key('ArrowRight');
      expect(v.readout()).toContain(c.at(1));
      v.key('ArrowUp');
      expect(v.readout()).toContain(c.at(2));
      v.key('ArrowDown');
      expect(v.readout()).toContain(c.at(1));
      v.key('End');
      expect(v.readout()).toContain(c.at(end));
      v.key('ArrowLeft');
      expect(v.readout()).toContain(c.at(end - 1));
      expect(v.key('Tab').defaultPrevented).toBe(false);
    });

    test('Escape puts it back where it rests, and is the page’s when nothing moved; leaving the plot puts it back too', () => {
      const v = mount(c.node());
      const resting = v.readout();
      const untouched = v.key('Escape');
      expect(untouched.defaultPrevented).toBe(false);
      expect(untouched.propagationStopped).toBe(false);
      v.key('Home');
      v.key('ArrowRight');
      expect(v.readout()).toContain(c.at(1));
      const esc = v.key('Escape');
      expect(esc.defaultPrevented).toBe(true);
      expect(esc.propagationStopped).toBe(true);
      expect(v.readout()).toBe(resting);
      // Nothing moved now: a sheet around it closes on the next.
      expect(v.key('Escape').propagationStopped).toBe(false);
      v.key('Home');
      v.blur();
      expect(v.readout()).toBe(resting);
    });
  });
}

// The chart is under its readout, so a line more on a day than at rest moves
// it down under the finger, as the forecast's what-if and the runway did.
describe('the readout is as tall on every point as at rest', () => {
  const WHAT_IF = buildForecast(2400, [ev('2026-10-15', -1500, 'Rent'), { ...ev('2026-10-12', -300, 'Sofa'), source: 'what-if' }], '2026-10-09', 10, 0, 'USD');
  for (const [name, node] of [
    ['the forecast under a what-if', () => <ForecastChart forecast={FORECAST} whatIf={WHAT_IF} currency="USD" threshold={0} />],
    ['the runway', () => <RunwayChart projection={PROJECTION} currency="USD" />],
    ['Income vs spend', () => <MonthFlowChart txns={ROWS} from="2026-09-01" to="2026-09-05" currency="USD" />],
  ] as const)
    test(`${name}: one line of figures, then one of when`, () => {
      const v = mount(node());
      const lines = () => {
        const readout = v.host.findAll((e) => (e.getAttribute('class') ?? '').split(' ').includes('chart-readout'))[0];
        expect(readout.getAttribute('class')).toContain('chart-readout-stable');
        return readout.findAll((e) => e.getAttribute('class') === 'chart-readout-date').length;
      };
      expect(lines()).toBe(1);
      const end = last(v.plot());
      v.key('Home');
      for (let i = 0; i <= end; i++, v.key('ArrowRight')) expect(lines()).toBe(1);
    });
});

// The sample or swatch before a figure is only drawn, so its name is in words.
test('each figure in a readout of several says which line it is', () => {
  const WHAT_IF = buildForecast(2400, [ev('2026-10-12', -300, 'Sofa')], '2026-10-09', 10, 0, 'USD');
  for (const [node, names] of [
    [<ForecastChart forecast={FORECAST} whatIf={WHAT_IF} currency="USD" threshold={0} />, ['With the purchase', 'Forecast']],
    [<RunwayChart projection={PROJECTION} currency="USD" />, ['With income', 'Without income']],
    [<MonthFlowChart txns={ROWS} from="2026-09-01" to="2026-09-05" currency="USD" />, ['In', 'Out']],
    [<PayoffPanel institutions={[CHASE]} inputs={NO_INPUTS} onChange={() => {}} startMonth={START} />, ['Minimums only']],
  ] as const) {
    const v = mount(node);
    v.key('Home');
    for (const name of names) expect(v.readout()).toMatch(new RegExp(`${name}: \\$[\\d,]+`));
  }
});

describe('the value is said once the keys rest', () => {
  test('Income vs spend: what came in and went out through the day, after the keys stop', async () => {
    const v = mount(CHARTS[0].node());
    const [now, text] = v.said();
    expect(now).toBe('5');
    expect(text).toContain(`out ${formatMoney(240, 'USD')}`);
    v.key('ArrowLeft');
    v.key('ArrowLeft');
    // Moving: the value still says where it was.
    expect(v.said()[0]).toBe('5');
    await settle();
    expect(v.said()[0]).toBe('3');
    expect(v.said()[1]).toStartWith(`In ${formatMoney(1000, 'USD')}, out ${formatMoney(150, 'USD')}, through `);
    v.key('Escape');
    await settle();
    expect(v.said()[0]).toBe('5');
  });

  test('the cash forecast: from the lowest, as the readout says it, a day’s end at a time', async () => {
    const v = mount(CHARTS[1].node());
    expect(v.said()).toEqual([String(LOW + 1), `${formatMoney(FORECAST.lowest.balance, 'USD')} lowest, around ${fmtDay('2026-10-15')}, estimated`]);
    v.key('ArrowRight');
    await settle();
    expect(v.said()).toEqual([String(LOW + 2), `${formatMoney(FORECAST.days[LOW].balance, 'USD')} end of ${fmtDay(FORECAST.days[LOW].date)}, estimated`]);
    v.key('Home');
    await settle();
    expect(v.said()).toEqual(['1', `${formatMoney(2400, 'USD')} now`]);
  });

  test('the plan’s fan: the median and the middle 80% at an age', async () => {
    const v = mount(CHARTS[3].node());
    expect(v.said()[1]).toContain('at the end (age 50)');
    v.key('Home');
    await settle();
    expect(v.said()[0]).toBe('1');
    expect(v.said()[1]).toBe('Median $100,000 at the start (age 40), middle 80% $50,000 to $150,000');
  });

  test('Your path: a recorded day against the plan, then a year of the path, as the readout has it', async () => {
    const v = mount(CHARTS[6].node());
    expect(v.said()).toEqual(['6', '$700,000 projected at 43, at a steady 5% a year after inflation']);
    v.key('Home');
    // Still where it rested, whole, while the keys move.
    expect(v.said()[1]).toStartWith('$700,000 projected at 43');
    for (let i = 0; i < PATH_SAYS.length; i++) {
      await settle();
      expect(v.said()).toEqual([String(i + 1), PATH_SAYS[i]]);
      v.key('ArrowRight');
    }
    v.key('Escape');
    expect(v.readout()).toBe('$700,000projectedat 43, at a steady 5% a year after inflation');
  });

  test('Drawdown’s buckets: the total at an age and each bucket held, as the readout has them, masked with the amounts hidden', async () => {
    const v = mount(drawdown());
    const usd = (n: number) => formatMoney(n, 'USD');
    expect(v.said()).toEqual(['5', `${usd(750_000)} at 64: Taxable ${usd(10_000)}, Tax-deferred ${usd(500_000)}, Roth ${usd(240_000)}`]);
    v.key('Home');
    await settle();
    expect(v.said()).toEqual(['1', `${usd(790_000)} at 60: Taxable ${usd(90_000)}, Tax-deferred ${usd(500_000)}, Roth ${usd(200_000)}`]);
    expect(v.readout()).toBe(`${usd(790_000)}at 60Taxable: ${usd(90_000)}Tax-deferred: ${usd(500_000)}Roth: ${usd(200_000)}`);
    // Fewer years under a point left near the end: read at the last.
    v.key('End');
    v.rerender(drawdown(DRAWN_YEARS.slice(0, 2)));
    expect(v.readout()).toContain('at 62');
    // Every bucket empty from the start: a total, and no list after it.
    const none = { taxable: 0, deferred: 0, roth: 0, hsa: 0 };
    const empty = mount(drawdown([{ age: 60, start: none, end: none }] as unknown as DrawdownYear[]));
    expect(empty.said()[1]).toBe(`${usd(0)} at 61`);
    setAmountsHidden(true);
    expect(mount(drawdown()).readout()).not.toMatch(/\d{3}/);
  });

  test('Your path: the year it runs out is said so, by the keys and at rest once the stop has come', () => {
    const after = { ...PATH.after, endAge: 95, runsOutAt: 46 };
    const v = mount(<PlanPathChart {...PATH} after={after} />);
    v.key('End');
    expect(v.readout()).toBe('$670,000projectedat 46 · runs out that year');
    const stopped = mount(<PlanPathChart {...PATH} points={[{ age: 43, balance: 700_000 }]} today={43} recorded={null} after={after} />);
    expect(stopped.readout()).toBe('$670,000projectedat 46 · runs out that year');
  });

  test('Your path: today’s start is its own place when the day recorded says another figure, or a windfall comes today', () => {
    for (const [start, says] of [
      [{ age: 40, balance: 900_000 }, '$900,000investedtoday, at 40 · 90% of your FI number'],
      [{ age: 40, balance: 300_000, inHand: 350_000 }, '$300,000investedtoday, at 40 · $350,000 after windfall and costs'],
    ] as const) {
      const v = mount(<PlanPathChart {...PATH} points={[start, ...PATH.points.slice(1)]} />);
      expect(v.readout()).toStartWith('$700,000projectedat 43');
      v.key('Home');
      v.key('ArrowRight');
      v.key('ArrowRight');
      expect(v.readout()).toStartWith('$300,000recorded');
      v.key('ArrowRight');
      expect(v.readout()).toBe(says);
    }
  });

  test('Your path, amounts hidden: which side of the plan is said, and no figure', async () => {
    setAmountsHidden(true);
    const v = mount(CHARTS[6].node());
    for (const k of ['Home', ...PATH_SAYS.slice(1).map(() => 'ArrowRight')]) {
      v.key(k);
      expect(v.readout()).not.toMatch(/\d,\d{3}/);
    }
    v.key('Home');
    v.key('ArrowRight');
    expect(v.readout()).toContain('behind your plan');
  });

  test('hidden amounts are said as hidden, never as bullets', async () => {
    setAmountsHidden(true);
    const v = mount(CHARTS[0].node());
    v.key('Home');
    await settle();
    const text = v.said()[1]!;
    expect(text).toContain('hidden');
    expect(text).not.toContain(MASK);
  });
});
