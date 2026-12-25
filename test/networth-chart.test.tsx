import { afterAll, beforeAll, describe, expect, setSystemTime, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { renderToStaticMarkup } from 'react-dom/server';
import NetWorthChart from '@/components/NetWorthChart';
import { DrawnWidth, MIN_LABEL_GAP, labelWidth } from '@/components/drawn-width';
import { contributionBaseline } from '@/lib/growth';

// Days are said as the design system says them (lib/format.ts formatDay):
// without their year in this one, on a today held still.
beforeAll(() => setSystemTime(new Date('2026-10-29T12:00:00')));
afterAll(() => setSystemTime());

type P = { date: string; value: number; estimated?: boolean };

/** Each drawn line segment run as dashed or solid, in order. */
function runs(points: P[]): ('dashed' | 'solid')[] {
  const html = renderToStaticMarkup(<NetWorthChart points={points} />);
  return [...html.matchAll(/<path [^>]*stroke-width="2"[^>]*>/g)].map((m) =>
    m[0].includes('stroke-dasharray') ? 'dashed' : 'solid'
  );
}

// The chart must not change height as figures change or arrive: the split line
// keeps its row whenever a split can appear at all, so nothing below it moves.
describe('NetWorthChart layout stability', () => {
  const pts = [
    { date: '2026-09-01', value: 1000 },
    { date: '2026-09-02', value: 1600 },
    { date: '2026-09-03', value: 1650 },
  ];

  test('holds the split row while the transactions load', () => {
    const html = renderToStaticMarkup(<NetWorthChart points={pts} reserveSplit />);
    expect(html).toContain('chart-readout-split');
  });

  test('keeps the row when the baseline is there but has nothing to say for the range', () => {
    const html = renderToStaticMarkup(<NetWorthChart points={pts} baselineFor={() => null} />);
    expect(html).toContain('chart-readout-split');
  });

  test('puts the date on its own line under the figure, so a long one cannot push the chart', () => {
    const html = renderToStaticMarkup(<NetWorthChart points={pts} />);
    expect(html).toContain('chart-readout chart-readout-stable');
    expect(html).toContain('chart-readout-date');
  });

  test('adds no row to a chart that can never show a split', () => {
    expect(renderToStaticMarkup(<NetWorthChart points={pts} />)).not.toContain('chart-readout-split');
  });
});

describe('NetWorthChart segment styles', () => {
  test('consecutive real days draw solid, with no caption', () => {
    const points = [
      { date: '2026-09-01', value: 1 },
      { date: '2026-09-02', value: 2 },
    ];
    expect(runs(points)).toEqual(['solid']);
    expect(renderToStaticMarkup(<NetWorthChart points={points} />)).not.toContain('Dashed: estimated');
  });

  test('a segment touching an estimated point draws dashed', () => {
    expect(
      runs([
        { date: '2026-09-01', value: 1 },
        { date: '2026-09-02', value: 2, estimated: true },
        { date: '2026-09-03', value: 3 },
        { date: '2026-09-04', value: 4 },
      ])
    ).toEqual(['dashed', 'solid']);
  });

  // Nothing was measured on the days it spans, even though both ends are real.
  test('a segment that skips days draws dashed, and gets the caption', () => {
    const points = [
      { date: '2026-08-30', value: 1 },
      { date: '2026-08-31', value: 2 },
      { date: '2026-09-24', value: 3 },
    ];
    expect(runs(points)).toEqual(['solid', 'dashed']);
    expect(renderToStaticMarkup(<NetWorthChart points={points} />)).toContain('Dashed: estimated');
  });
});

describe('NetWorthChart deposits, withdrawals and returns', () => {
  const points = [
    { date: '2026-09-01', value: 1000 },
    { date: '2026-09-02', value: 1600 },
    { date: '2026-09-03', value: 1650 },
  ];
  const baseline = [
    { date: '2026-09-01', value: 1000, in: 0, out: 0 },
    { date: '2026-09-02', value: 1500, in: 500, out: 0 },
    { date: '2026-09-03', value: 1500, in: 500, out: 0 },
  ];

  test('draws the baseline and says how the change splits', () => {
    const html = renderToStaticMarkup(<NetWorthChart points={points} baselineFor={() => baseline} />);
    expect(html).toContain('class="chart-baseline"');
    expect(html).toContain('Sep 1 to Sep 3: $500.00 deposits · +$150.00 returns');
    expect(html).toContain('Grey line: the balance on Sep 1 plus deposits less withdrawals since. The gap above it is your returns.');
  });

  // Each part that moved, and none that didn't: growth always.
  test('says withdrawals apart from deposits', () => {
    const html = renderToStaticMarkup(
      <NetWorthChart
        points={points}
        baselineFor={() => [
          { date: '2026-09-01', value: 1000, in: 0, out: 0 },
          { date: '2026-09-02', value: 1450, in: 500, out: 50 },
          { date: '2026-09-03', value: 1450, in: 500, out: 50 },
        ]}
      />
    );
    expect(html).toContain('Sep 1 to Sep 3: $500.00 deposits · $50.00 withdrawals · +$200.00 returns');
  });

  test('draws nothing extra without a baseline', () => {
    const html = renderToStaticMarkup(<NetWorthChart points={points} />);
    expect(html).not.toContain('chart-baseline');
    expect(html).not.toContain('returns');
  });
});

// With the money in and out the person set (lib/money-in-out.ts), the grey
// line is their net money in by each day: the gap above it is growth since
// the account started, and the line stops at zero when more had come out.
describe('NetWorthChart with deposits and withdrawals set', () => {
  const points = [
    { date: '2026-09-01', value: 150_000 },
    { date: '2026-09-02', value: 152_600 },
    { date: '2026-09-03', value: 152_650 },
  ];
  const net = [
    { date: '2026-09-01', value: 140_000, in: 146_000, out: 6000 },
    { date: '2026-09-02', value: 140_500, in: 146_500, out: 6000 },
    { date: '2026-09-03', value: 140_500, in: 146_500, out: 6000 },
  ];
  /** The y of each point on the grey line, and of the plot's floor. */
  function heights(html: string): { line: number[]; floor: number } {
    const d = html.match(/class="chart-baseline" d="([^"]*)"/)?.[1] ?? '';
    const line = [...d.matchAll(/[ML][\d.]+,([\d.]+)/g)].map((m) => Number(m[1]));
    const floor = Number(html.match(/,([\d.]+)Z"/)![1]);
    return { line, floor };
  }

  test('the line is deposits less withdrawals, and the range splits as it does without totals', () => {
    const html = renderToStaticMarkup(<NetWorthChart points={points} baselineFor={() => net} baselineFrom="2026-08-15" />);
    expect(html).toContain('class="chart-baseline"');
    expect(html).toContain('Sep 1 to Sep 3: $500.00 deposits · +$2,150.00 returns');
    expect(html).toContain('Grey line: your deposits less withdrawals by each day, from your totals for Aug 15. The gap above it is your returns so far.');
    expect(html).not.toContain('count from');
  });

  // The line starts after an estimated stretch: its parts count from there,
  // so the stretch's own change leads.
  test('a line that starts inside the range says where its figures count from', () => {
    const html = renderToStaticMarkup(
      <NetWorthChart points={[{ date: '2026-08-30', value: 149_000, estimated: true }, ...points]} baselineFor={() => net} baselineFrom="2026-08-15" />
    );
    expect(html).toContain('Sep 1 to Sep 3: +$2,650.00, with $500.00 deposits and +$2,150.00 returns');
    expect(html).toContain('Deposits, withdrawals and returns for the range count from Sep 1, the first recorded day.');
  });

  test('more out than in: the line stops at zero, on the plot’s floor, and says from when', () => {
    const ira = [
      { date: '2026-09-01', value: 2000, in: 100_000, out: 98_000 },
      { date: '2026-09-02', value: -2000, in: 100_000, out: 102_000 },
      { date: '2026-09-03', value: -2000, in: 100_000, out: 102_000 },
    ];
    const html = renderToStaticMarkup(<NetWorthChart points={points} baselineFor={() => ira} baselineFrom="2026-08-15" />);
    expect(html).toContain('It stops at zero on Sep 2: from then on, more had come out than gone in.');
    const { line, floor } = heights(html);
    // From Sep 1 down to zero partway to Sep 2, and no further.
    expect(line).toHaveLength(2);
    expect(Math.max(...line)).toBeCloseTo(floor, 1);
  });

  test('below zero all through the range: no line, and the reason', () => {
    const below = net.map((b) => ({ ...b, value: -1000 - b.value / 1000, out: b.in + 1000 + b.value / 1000 }));
    const html = renderToStaticMarkup(<NetWorthChart points={points} baselineFor={() => below} baselineFrom="2026-08-15" />);
    expect(html).not.toContain('class="chart-baseline"');
    expect(html).toContain('No grey line for this range: all through it, more had come out than gone in, so deposits less withdrawals were below zero.');
    expect(html).not.toContain('Grey line:');
  });

  // The activity known only to an earlier day: the line ends with it, and
  // what it says is about the days it has.
  test('a line that ends before the range does draws and says only its own days', () => {
    const ends = (values: number[]) => () => values.map((value, i) => ({ date: points[i].date, value, in: 100, out: 100 - value }));
    const early = renderToStaticMarkup(<NetWorthChart points={points} baselineFor={ends([140_000, 140_500])} baselineFrom="2026-08-15" />);
    const { line, floor } = heights(early);
    expect(line).toHaveLength(2);
    expect(Math.max(...line)).toBeLessThan(floor);
    const below = renderToStaticMarkup(<NetWorthChart points={points} baselineFor={ends([-10, -20])} baselineFrom="2026-08-15" />);
    expect(below).not.toContain('class="chart-baseline"');
    expect(below).toContain('No grey line for this range');
    const stays = renderToStaticMarkup(<NetWorthChart points={points} baselineFor={ends([50, -20])} baselineFrom="2026-08-15" />);
    expect(stays).toContain('It stops at zero on Sep 2: from then on, more had come out than gone in.');
    expect(heights(stays).line).toHaveLength(2);
  });
});

// An investment account's sheet with totals carried (components/
// AccountSparkline.tsx): All is all time, from $0.00 when the account opened.
describe('NetWorthChart all time', () => {
  const points = [
    { date: '2026-09-01', value: 150_000 },
    { date: '2026-09-02', value: 152_600 },
    { date: '2026-09-03', value: 152_650 },
  ];
  const net = [
    { date: '2026-09-01', value: 140_000, in: 146_000, out: 6000 },
    { date: '2026-09-02', value: 140_500, in: 146_500, out: 6000 },
    { date: '2026-09-03', value: 140_500, in: 146_500, out: 6000 },
  ];

  test('the readout is the balance from $0.00, its split the net and the returns', () => {
    const html = renderToStaticMarkup(<NetWorthChart points={points} baselineFor={() => net} baselineFrom="2026-08-15" allTime rangeSet="investment" />);
    expect(html).toContain('<span class="chart-readout-value">+$152,650.00</span><span class="chart-readout-what">change in balance</span>');
    // The returns on everything deposited, withdrawals not taken off:
    // $12,150.00 on $146,500.00 (on the net, $140,500.00, it would read
    // +8.6%). The percentage alone, so the line fits a phone.
    expect(html).toContain('<span class="chart-readout-date">All time · +8.3% total return</span>');
    expect(html).toContain('All time: +$140,500.00 deposits &amp; withdrawals · +$12,150.00 returns');
    expect(html).toContain('All time starts at $0.00, when the account opened, and counts from your totals for Aug 15.');
    expect(html).toContain(
      'Total return: your investment returns as a share of everything deposited since the account opened, with withdrawals not taken off. It isn’t a yearly rate: Nya doesn’t know when the money before its records went in.'
    );
    expect(html).not.toMatch(/\ba year\b/);
    expect(html).not.toContain('count from Sep 1');
  });

  // The activity known only to Sep 2: measured there, and said.
  test('to the last recorded day the line reaches', () => {
    const early = () => net.slice(0, 2);
    const html = renderToStaticMarkup(<NetWorthChart points={points} baselineFor={early} baselineFrom="2026-08-15" allTime />);
    expect(html).toContain('<span class="chart-readout-date">All time, to Sep 2 · +8.3% total return</span>');
    expect(html).toContain('All time: +$140,500.00 deposits &amp; withdrawals · +$12,100.00 returns');
  });

  test('the total return: below zero with a minus, and none with nothing deposited', () => {
    const lost = [{ date: '2026-09-01', value: 150_000 }, { date: '2026-09-03', value: 130_000 }];
    const down = renderToStaticMarkup(<NetWorthChart points={lost} baselineFor={() => [net[0], net[2]]} baselineFrom="2026-08-15" allTime />);
    // −$10,500.00 on $146,500.00 (on the net, −7.5%).
    expect(down).toContain('<span class="chart-readout-date">All time · −7.2% total return</span>');
    // Only withdrawals typed (or a net typed as one): nothing to divide by.
    const out = net.map((b) => ({ ...b, value: -6000, in: 0 }));
    const none = renderToStaticMarkup(<NetWorthChart points={points} baselineFor={() => out} baselineFrom="2026-08-15" allTime />);
    expect(none).toContain('<span class="chart-readout-date">All time</span>');
    expect(none).not.toContain('total return');
  });

  test('only on All, and only with totals carried', () => {
    // Since Jul 1, so a month back from Sep 3 is a range of its own.
    const longer = [{ date: '2026-07-01', value: 120_000 }, ...points];
    const lineFor = (shown: P[]) => [{ date: '2026-07-01', value: 120_000, in: 126_000, out: 6000 }, ...net].filter((b) => shown.some((p) => p.date === b.date));
    const ranged = renderToStaticMarkup(
      <NetWorthChart points={longer} baselineFor={lineFor} baselineFrom="2026-06-15" allTime rangeSet="investment" initialRange="1M" />
    );
    expect(ranged).toContain('chart-readout-split');
    expect(ranged).not.toContain('All time');
    const uncarried = renderToStaticMarkup(<NetWorthChart points={points} baselineFor={() => net} allTime />);
    expect(uncarried).not.toContain('All time');
  });
});

describe('NetWorthChart split on estimated points', () => {
  // An estimated value has no market movement in it, so no growth figure;
  // the summary falls back to the last real point.
  test('summarises to the last real point, not a trailing estimate', () => {
    const html = renderToStaticMarkup(
      <NetWorthChart
        points={[
          { date: '2026-09-01', value: 1000 },
          { date: '2026-09-02', value: 1100 },
          { date: '2026-09-03', value: 5000, estimated: true },
        ]}
        baselineFor={() => [
          { date: '2026-09-01', value: 1000, in: 0, out: 0 },
          { date: '2026-09-02', value: 1000, in: 0, out: 0 },
          { date: '2026-09-03', value: 1000, in: 0, out: 0 },
        ]}
      />
    );
    // Shorter than the range: that stretch's own change leads, so its parts
    // add up to a figure on screen.
    expect(html).toContain('Sep 1 to Sep 2: +$100.00, with +$100.00 returns');
    expect(html).not.toContain('+$4,000.00 returns');
  });
});

describe('NetWorthChart currency', () => {
  test('prints an account in its own currency', () => {
    const html = renderToStaticMarkup(
      <NetWorthChart
        currency="EUR"
        points={[
          { date: '2026-09-01', value: 1000 },
          { date: '2026-09-02', value: 1100 },
        ]}
        baselineFor={() => [
          { date: '2026-09-01', value: 1000, in: 0, out: 0 },
          { date: '2026-09-02', value: 1000, in: 0, out: 0 },
        ]}
      />
    );
    expect(html).toContain('€');
    expect(html).not.toContain('$');
  });
});

describe('NetWorthChart when the baseline stops early', () => {
  // Flows known only to an earlier day: the summary runs to that day rather
  // than vanishing because the last point has no baseline.
  test('summarises to the last day the baseline reaches', () => {
    const html = renderToStaticMarkup(
      <NetWorthChart
        points={[
          { date: '2026-09-01', value: 1000 },
          { date: '2026-09-02', value: 1100 },
          { date: '2026-09-03', value: 1200 },
        ]}
        baselineFor={() => [
          { date: '2026-09-01', value: 1000, in: 0, out: 0 },
          { date: '2026-09-02', value: 1000, in: 0, out: 0 },
        ]}
      />
    );
    expect(html).toContain('Sep 1 to Sep 2: +$100.00, with +$100.00 returns');
  });
});

// Notes on the timeline (#50): a marker on each noted day, the note in the
// readout on scrub, and a list under the chart for a keyboard and a screen
// reader. The line itself never changes: a cliff stays a cliff.
describe('NetWorthChart notes on the timeline', () => {
  const pts: P[] = [
    { date: '2026-09-01', value: 5000 },
    { date: '2026-09-02', value: 5000 },
    { date: '2026-09-03', value: 1000 },
    { date: '2026-09-04', value: 1000 },
  ];
  const notes = [
    { date: '2026-09-03', text: 'Ally Savings closed: moved to Chase' },
    { date: '2026-09-03', text: 'Bought the house' },
    { date: '2025-01-01', text: 'Before the chart begins' },
  ];
  const lines = (h: string) => [...h.matchAll(/<path [^>]*stroke-width="2"[^>]*>/g)].map((m) => m[0]);

  test('a noted day gets one marker, and a button under the chart that a keyboard reaches', () => {
    const html = renderToStaticMarkup(<NetWorthChart points={pts} notes={notes} />);
    expect(html.match(/class="chart-note-mark"/g)).toHaveLength(1);
    // Neutral: orange means something needs you, and a note doesn't.
    expect(html).not.toContain('var(--warn)');
    expect(html).toContain('aria-label="Notes on this chart"');
    expect(html).toMatch(/<button type="button" class="chart-note-btn" aria-pressed="false"><span class="chart-note-day">Sep 3<\/span> Ally Savings closed: moved to Chase; Bought the house<\/button>/);
    // Only the notes in the range shown.
    expect(html).not.toContain('Before the chart begins');
    // The chart's own label says so, and the info says what the dotted lines are.
    expect(html).toContain('One note is marked, listed below the chart.');
    expect(html).toContain('Dotted lines mark your notes');
    // The announcement waits for a note to be chosen.
    expect(html).toContain('<p class="visually-hidden" aria-live="polite"></p>');
  });

  test('the line is untouched: the cliff stays a cliff', () => {
    expect(lines(renderToStaticMarkup(<NetWorthChart points={pts} notes={notes} />))).toEqual(lines(renderToStaticMarkup(<NetWorthChart points={pts} />)));
  });

  test('a note on a day with no point marks the first point after it, where its step shows', () => {
    const gap: P[] = [
      { date: '2026-09-01', value: 5000 },
      { date: '2026-09-05', value: 1000 },
    ];
    const html = renderToStaticMarkup(<NetWorthChart points={gap} notes={[{ date: '2026-09-03', text: 'Closed' }]} />);
    expect(html.match(/class="chart-note-mark"/g)).toHaveLength(1);
    expect(html).toContain('Sep 3</span> Closed');
  });

  test('on scrub the note keeps to the date’s one line, cut to fit, so the chart never moves under the finger', () => {
    // The suite can't scrub or lay a page out: this holds the rules the
    // readout relies on (a note of 110 characters moved the chart 44px at 320px
    // before them), and the markup that uses them.
    const css = readFileSync(join(import.meta.dir, '..', 'app', 'globals.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
    expect(css).toMatch(/\.chart-readout-noted \{[^}]*display: flex;[^}]*white-space: nowrap;/);
    expect(css).toMatch(/\.chart-readout-note \{[^}]*overflow: hidden;[^}]*text-overflow: ellipsis;/);
    const source = readFileSync(join(import.meta.dir, '..', 'components', 'NetWorthChart.tsx'), 'utf8');
    expect(source).toContain('<span className="chart-readout-date chart-readout-noted">');
    expect(source).toContain('<span className="chart-readout-note">');
  });

  test('no notes: no list, no markers, nothing announced', () => {
    const html = renderToStaticMarkup(<NetWorthChart points={pts} notes={[]} />);
    expect(html).not.toContain('chart-notes');
    expect(html).not.toContain('chart-note-mark');
    expect(html).not.toContain('Dotted lines');
  });
});

describe('NetWorthChart time ranges', () => {
  /** One point a day, rising by one a day from `start`. */
  function daily(first: string, last: string, start = 100) {
    const out: P[] = [];
    for (let t = Date.parse(`${first}T00:00:00Z`); t <= Date.parse(`${last}T00:00:00Z`); t += 86_400_000) {
      out.push({ date: new Date(t).toISOString().slice(0, 10), value: start + out.length });
    }
    return out;
  }
  const year = daily('2025-08-03', '2026-09-24');

  test('opens a balance on the past 6 months, with the change over it', () => {
    const html = renderToStaticMarkup(<NetWorthChart points={year} />);
    expect(html).toContain('Past 6 months');
    // Mar 24 to Sep 24 is 184 days; the first shown value is 100 + 233.
    expect(html).toContain('+$184.00 (+55.3%)');
    expect(html).toMatch(/role="radio" aria-checked="true"[^>]*>6M</);
  });

  // Its change includes money added, so a percentage would read as a return.
  test('an investment shows no percentage', () => {
    const html = renderToStaticMarkup(<NetWorthChart points={year} rangeSet="investment" />);
    expect(html).toMatch(/chart-readout-value">\+\$[\d,.]+</);
  });

  // Investments gives an account's returns; its own chart's figure has its
  // deposits in it, so it says what it is beside it.
  test('an investment names its figure: the change in balance', () => {
    const html = renderToStaticMarkup(<NetWorthChart points={year} rangeSet="investment" />);
    expect(html).toMatch(/chart-readout-value">\+\$[\d,.]+<\/span><span class="chart-readout-what">change in balance<\/span><span class="chart-readout-date">Year to date</);
  });

  test('any other account’s figure is left unnamed', () => {
    expect(renderToStaticMarkup(<NetWorthChart points={year} />)).not.toContain('chart-readout-what');
    expect(renderToStaticMarkup(<NetWorthChart points={year} owed />)).not.toContain('chart-readout-what');
  });

  test('opens an investment on year to date, and offers no 3Y or 5Y yet', () => {
    const html = renderToStaticMarkup(<NetWorthChart points={year} rangeSet="investment" />);
    expect(html).toContain('Year to date');
    expect(html).toMatch(/role="radio" aria-checked="true"[^>]*>YTD</);
    expect(html).not.toContain('>3Y<');
    expect(html).not.toContain('>5Y<');
  });

  test('a preview opens on all of it', () => {
    expect(renderToStaticMarkup(<NetWorthChart points={year} initialRange="ALL" />)).toContain('Since Aug 3, 2025');
  });

  test('a debt shows no percentage', () => {
    expect(renderToStaticMarkup(<NetWorthChart points={year} owed />)).toContain('+$184.00<');
  });

  test('a change from an estimated start is marked approximate', () => {
    const points = year.map((p) => ({ ...p, estimated: p.date < '2026-07-12' }));
    const html = renderToStaticMarkup(<NetWorthChart points={points} />);
    expect(html).toContain('≈ +$184.00');
    expect(html).toContain('≈: the change starts or ends on an estimated balance.');
  });

  // So money added and growth count from the start of the range.
  test('the baseline is computed from the range shown', () => {
    const seen: string[] = [];
    renderToStaticMarkup(
      <NetWorthChart
        points={year}
        rangeSet="investment"
        baselineFor={(shown) => {
          seen.push(shown[0].date);
          return null;
        }}
      />
    );
    expect(seen).toEqual(['2026-01-01']);
  });

  test('the explanations are behind the info button, closed', () => {
    const html = renderToStaticMarkup(<NetWorthChart points={year} />);
    expect(html).toContain('aria-label="About this chart"');
    expect(html).toMatch(/class="chart-info" hidden=""/);
  });

  // Every month that fits: Mar 24 to Sep 24 on a 340-wide card has room for
  // each month start (the screen review found six months labelled twice).
  test('the axis is labelled at every month that fits, not only its two ends', () => {
    const html = renderToStaticMarkup(<NetWorthChart points={year} />);
    const labels = [...html.matchAll(/class="chart-xlabel"[^>]*>([^<]*)</g)].map((m) => m[1]);
    expect(labels).toEqual(['Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep']);
  });
});

// The screen review after step 5: a history that is an estimate from end to
// end (a demo's, estimated up to a recorded today) was dashed throughout and
// never looked solid. With no recorded stretch to set apart, it is drawn
// solid and says once, in words, that it is estimated.
describe('NetWorthChart estimated throughout', () => {
  function days(n: number, est: (i: number) => boolean, step = 1): P[] {
    return Array.from({ length: n }, (_, i) => ({
      date: new Date(Date.parse('2026-09-01T00:00:00Z') + i * step * 86_400_000).toISOString().slice(0, 10),
      value: 1000 + i,
      ...(est(i) ? { estimated: true } : {}),
    }));
  }
  const readDate = (html: string) => html.match(/<span class="chart-readout-date">([^<]*)</)?.[1];
  const label = (html: string) => html.match(/<svg [^>]*role="slider" [^>]*aria-label="([^"]*)"/)?.[1] ?? '';

  test('every day estimated: one solid line, and the readout, the label and the info say so', () => {
    const points = days(20, () => true);
    expect(runs(points)).toEqual(['solid']);
    const html = renderToStaticMarkup(<NetWorthChart points={points} />);
    expect(readDate(html)).toBe('Since Sep 1 · estimated');
    expect(label(html)).toContain('Estimated, not recorded.');
    expect(html).toContain('Estimated, not recorded. No stretch of this range is recorded, so the line is solid.');
    expect(html).not.toContain('Dashed: estimated');
  });

  test('estimated up to a recorded last day: solid, and the words keep that day out', () => {
    const points = days(20, (i) => i < 19);
    expect(runs(points)).toEqual(['solid']);
    const html = renderToStaticMarkup(<NetWorthChart points={points} />);
    expect(readDate(html)).toBe('Since Sep 1 · estimated');
    expect(label(html)).toContain('Estimated, not recorded, except Sep 20.');
  });

  test('a recorded stretch: dashed and solid as before, and the range is not called estimated', () => {
    const points = days(20, (i) => i < 10);
    expect(runs(points)).toEqual(['dashed', 'solid']);
    const html = renderToStaticMarkup(<NetWorthChart points={points} />);
    expect(readDate(html)).toBe('Since Sep 1');
    expect(html).not.toContain('Estimated, not recorded');
    expect(html).toContain('Dashed: estimated');
  });

  test('every day recorded: solid, and nothing says estimated', () => {
    const html = renderToStaticMarkup(<NetWorthChart points={days(20, () => false)} />);
    expect(readDate(html)).toBe('Since Sep 1');
    expect(html).not.toContain('stimated');
  });

  // A shared net worth is one point a week (lib/share-views.ts): every
  // segment skips days, so a few estimated weeks must not turn it solid.
  test('recorded points a week apart with some estimated weeks stay dashed, and the range is not called estimated', () => {
    const points = days(12, (i) => i >= 3 && i < 6, 7);
    expect(runs(points)).toEqual(['dashed']);
    const html = renderToStaticMarkup(<NetWorthChart points={points} />);
    expect(readDate(html)).not.toContain('estimated');
    expect(html).not.toContain('Estimated, not recorded');
  });

  // The same weekly line read on a Monday: 25 recorded Sundays, the 26th
  // estimated, and Monday's own point. Its one segment over consecutive days
  // (Sunday to Monday) touches the estimate, but recorded weeks are joined
  // all along it: it stays dashed and is never called estimated.
  test('25 recorded weeks, an estimated Sunday and a recorded Monday stay dashed, and the range is not called estimated', () => {
    const sundays = Array.from({ length: 26 }, (_, i) => ({
      date: new Date(Date.parse('2026-05-03T00:00:00Z') + i * 7 * 86_400_000).toISOString().slice(0, 10),
      value: 1000 + i,
      ...(i === 25 ? { estimated: true } : {}),
    }));
    const points = [...sundays, { date: '2026-10-26', value: 1100 }];
    expect(runs(points)).toEqual(['dashed']);
    const html = renderToStaticMarkup(<NetWorthChart points={points} />);
    expect(readDate(html)).not.toContain('estimated');
    expect(html).not.toContain('Estimated, not recorded');
  });

  // A day bridged between two recorded ones is a straight line, not worked
  // out from transactions: the words say only that it is estimated.
  test('the words hold for a bridged day too: estimated, not recorded, never "from transactions"', () => {
    const html = renderToStaticMarkup(<NetWorthChart points={days(20, () => true)} />);
    expect(html).not.toContain('from transactions, not recorded');
  });
});

// Home's hero (look and feel, step 5): edge to edge, drawn at its own width,
// no gridlines and no money on its plot, its months spaced by their widths.
// Since the screen review, a chart elsewhere (an account's) takes the same
// rules in its card's shape.
describe('NetWorthChart as the hero', () => {
  function daily(first: string, last: string, start = 100) {
    const out: P[] = [];
    for (let t = Date.parse(`${first}T00:00:00Z`); t <= Date.parse(`${last}T00:00:00Z`); t += 86_400_000) {
      out.push({ date: new Date(t).toISOString().slice(0, 10), value: start + out.length });
    }
    return out;
  }
  const year = daily('2025-08-03', '2026-09-24');
  const at = (width: number, node: React.ReactNode) => renderToStaticMarkup(<DrawnWidth.Provider value={width}>{node}</DrawnWidth.Provider>);

  test('drawn at its width, with no gridline and no money tick on the plot', () => {
    const html = at(352, <NetWorthChart hero points={year} />);
    // at-width: its months take the 12px rule (.at-width .chart-xlabel).
    expect(html).toMatch(/class="chart-svg at-width hero-chart( draw-in)?"/);
    expect(html).toContain('viewBox="0 0 352 140"');
    expect(html).not.toContain('chart-tick');
    expect(html).not.toContain('stroke="var(--border-subtle)"');
    // Its wash, from --data-wash at the line's height to nothing at the
    // plot's floor (ChartWash), drawn with its own gradient, and the today dot
    // ringed in the page it stands on.
    const wash = /<linearGradient id="([^"]+)" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="var\(--data-wash\)"><\/stop><stop offset="1" stop-color="var\(--data-wash\)" stop-opacity="0"><\/stop><\/linearGradient><path d="[^"]*" fill="url\(#([^)"]+)\)"><\/path>/.exec(html)!;
    expect(wash[1]).toBe(wash[2]);
    expect(html).not.toContain('opacity="0.12"');
    expect(html).toMatch(/<circle [^>]*fill="var\(--data\)"[^>]*stroke="var\(--canvas\)"/);
  });

  // The outside UX review of Dec 8: "Over past month", "Over year to date"
  // and "Over since Dec 9, 2025" read badly. The range's own words read
  // alone, on the hero as on an account's chart.
  test('the readout says the range in its own words, with nothing before them', () => {
    const readDate = (node: React.ReactNode) => at(352, node).match(/<span class="chart-readout-date">([^<]*)</)?.[1];
    expect(readDate(<NetWorthChart hero points={year} initialRange="1M" />)).toBe('Past month');
    expect(readDate(<NetWorthChart hero points={year} initialRange="YTD" />)).toBe('Year to date');
    expect(readDate(<NetWorthChart hero points={year} initialRange="ALL" />)).toBe('Since Aug 3, 2025');
    expect(readDate(<NetWorthChart points={year} initialRange="1M" />)).toBe('Past month');
  });

  // The light accent review: an estimate is told by its dash at full
  // strength. Faded to 75%, the gold read as khaki at 3.1:1 on the page.
  test('an estimated stretch is dashed, never faded', () => {
    const points = year.map((p, i) => (i > year.length - 30 ? { ...p, estimated: true } : p));
    const html = at(352, <NetWorthChart hero points={points} />);
    const lines = [...html.matchAll(/<path [^>]*stroke="var\(--data\)"[^>]*>/g)].map((m) => m[0]);
    expect(lines.some((l) => l.includes('stroke-dasharray="5 4"'))).toBe(true);
    expect(lines.filter((l) => l.includes('opacity'))).toEqual([]);
  });

  test('its months keep inside the gutter and never overlap, at a phone’s width and a wide one', () => {
    for (const width of [352, 760]) {
      const html = at(width, <NetWorthChart hero points={year} />);
      const labels = [...html.matchAll(/<text class="chart-xlabel" x="([\d.]+)"[^>]*text-anchor="(start|middle|end)"[^>]*>([^<]*)</g)].map((m) => {
        const x = Number(m[1]);
        const w = labelWidth(m[3]);
        const from = m[2] === 'start' ? x : m[2] === 'end' ? x - w : x - w / 2;
        return [from, from + w] as const;
      });
      expect(labels.length).toBeGreaterThanOrEqual(5);
      for (const [from, to] of labels) {
        expect(from).toBeGreaterThanOrEqual(16);
        expect(to).toBeLessThanOrEqual(width - 16);
      }
      for (let i = 1; i < labels.length; i++) expect(labels[i][0] - labels[i - 1][1]).toBeGreaterThanOrEqual(MIN_LABEL_GAP);
    }
  });

  // The fixture ends Sep 24, so its six months start Mar 24, and every month
  // start whose day lies outside the gutter is labelled: a step of one month.
  // Apr 1 is 15.5px in at 320, inside the gutter, and 17.9px in at 375.
  test('six months get a label for every month start outside the gutter, at a phone’s width', () => {
    const months = (width: number) => [...at(width, <NetWorthChart hero points={year} />).matchAll(/class="chart-xlabel"[^>]*>([^<]*)</g)].map((m) => m[1]);
    expect(months(320)).toEqual(['May', 'Jun', 'Jul', 'Aug', 'Sep']);
    expect(months(375)).toEqual(['Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep']);
  });

  // A year's months are about 30px apart at 375: too close for every one with
  // room to spare, so every second month, evenly; on a wide screen, all twelve.
  test('a year takes every second month on a phone and every month on a wide screen, evenly stepped', () => {
    const months = (width: number) =>
      [...at(width, <NetWorthChart hero points={year} initialRange="1Y" />).matchAll(/class="chart-xlabel"[^>]*>([^<]*)</g)].map((m) => m[1]);
    expect(months(320)).toEqual(['Nov', '2026', 'Mar', 'May', 'Jul', 'Sep']);
    expect(months(375)).toEqual(['Nov', '2026', 'Mar', 'May', 'Jul', 'Sep']);
    expect(months(760)).toEqual(['Oct', 'Nov', 'Dec', '2026', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep']);
  });

  // Twelve years on a phone: every second year fits once the last label,
  // pushed in from the edge, is left out rather than failing the step (it
  // gave 2015, 2020 and 2025 when it did).
  test('twelve years on a phone take every second year, an edge label that would crowd left out', () => {
    const long = daily('2014-01-01', '2026-10-27');
    const years = (width: number, hero: boolean) =>
      [...at(width, <NetWorthChart hero={hero} points={long} initialRange="ALL" />).matchAll(/class="chart-xlabel"[^>]*>([^<]*)</g)].map((m) => m[1]);
    expect(years(320, true)).toEqual(['2016', '2018', '2020', '2022', '2024']);
    expect(years(280, false)).toEqual(['2016', '2018', '2020', '2022', '2024', '2026']);
  });

  test('every point is behind Show as a table, rendered only once it is opened', () => {
    const html = at(352, <NetWorthChart hero points={year} />);
    expect(html).toContain('<summary>Show as a table</summary>');
    expect(html).not.toContain('<table>');
  });

  // The screen review: the account's chart printed "-$2K" on its line. Every
  // net worth chart now takes the hero's rules, in its card's shape.
  test('an account’s chart: drawn at its width in the card’s shape, no money on the plot, months spaced, and a table', () => {
    const html = at(352, <NetWorthChart points={year} />);
    expect(html).toContain('class="chart-svg at-width"');
    expect(html).toContain(`viewBox="0 0 352 ${Math.round((352 * 150) / 340)}"`);
    expect(html).not.toContain('chart-tick');
    expect(html).not.toContain('stroke="var(--border-subtle)"');
    expect(html).toMatch(/<circle [^>]*stroke="var\(--surface\)"/);
    const labels = [...html.matchAll(/<text class="chart-xlabel" x="([\d.]+)"[^>]*text-anchor="(start|middle|end)"[^>]*>([^<]*)</g)].map((m) => {
      const x = Number(m[1]);
      const w = labelWidth(m[3]);
      const from = m[2] === 'start' ? x : m[2] === 'end' ? x - w : x - w / 2;
      return [from, from + w] as const;
    });
    expect(labels).toHaveLength(6);
    for (const [from, to] of labels) {
      expect(from).toBeGreaterThanOrEqual(0);
      expect(to).toBeLessThanOrEqual(352);
    }
    for (let i = 1; i < labels.length; i++) expect(labels[i][0] - labels[i - 1][1]).toBeGreaterThanOrEqual(MIN_LABEL_GAP);
    expect(html).toContain('<summary>Show as a table</summary>');
    expect(html).not.toContain('<table>');
  });
});

// A month's end from Vanguard's Performance page (`entered`, lib/investment-
// months.ts): solid, though a month apart, since the record says where the
// balance was at each end; and the info says so.
describe('months from a brokerage’s record', () => {
  const MONTHS = { source: 'Vanguard’s Performance page', firm: 'Vanguard', first_recorded: '2026-05-15', activity_from: '2026-06-01', entered_to: '2026-05-01', joined: true };
  const entered = ['2026-01-01', '2026-02-01', '2026-03-01', '2026-04-01', '2026-05-01'].map((date, i) => ({ date, value: 10_000 + i * 1000, entered: true }));
  const recorded: P[] = [];
  for (let t = Date.parse('2026-05-15T00:00:00Z'); t <= Date.parse('2026-10-28T00:00:00Z'); t += 86_400_000)
    recorded.push({ date: new Date(t).toISOString().slice(0, 10), value: 15_000 + recorded.length });
  const words = (html: string) => html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
  const chart = (points: P[], extra: Partial<Parameters<typeof NetWorthChart>[0]> = {}) =>
    renderToStaticMarkup(<NetWorthChart points={points} rangeSet="investment" initialRange="ALL" months={MONTHS} {...extra} />);
  const runsOf = (html: string) => [...html.matchAll(/<path [^>]*stroke-width="2"[^>]*>/g)].map((m) => (m[0].includes('stroke-dasharray') ? 'dashed' : 'solid'));

  test('each month’s end draws solid, and straight on to the first recorded day', () => {
    expect(runsOf(chart([...entered, ...recorded]))).toEqual(['solid']);
    // The same balances, not from a record: dashed across the days between.
    expect(runsOf(chart([...entered.map(({ date, value }) => ({ date, value })), ...recorded]))).toContain('dashed');
  });

  test('the info says where the line is the record’s', () => {
    expect(words(chart([...entered, ...recorded]))).toContain(
      'Before May 15, the first recorded day, the balance is each month’s end from Vanguard’s Performance page, joined by straight lines.'
    );
  });

  test('months that stop over a month before the first recorded day: said until their last end, and dashed across the days with no data', () => {
    const early = { ...MONTHS, entered_to: '2026-03-01', joined: false };
    const points = [...entered.slice(0, 3), ...recorded];
    expect(words(chart(points, { months: early }))).toContain('Until Mar 1, the balance is each month’s end from Vanguard’s Performance page, joined by straight lines.');
    expect(runsOf(chart(points, { months: early }))).toEqual(['solid', 'dashed', 'solid']);
  });

  test('a range after the record says nothing of it', () => {
    expect(words(chart([...entered, ...recorded], { initialRange: '1M' }))).not.toContain('each month’s end');
  });

  test('deposits and withdrawals before Nya’s activity: said to be drawn at each month’s middle', () => {
    const flows = [
      { date: '2026-01-16', amount: 500 },
      { date: '2026-03-16', amount: 500 },
      { date: '2026-06-03', amount: 250 },
    ];
    const baselineFor = (shown: P[]) => contributionBaseline(shown, flows, '2026-01-01', '2026-10-28');
    expect(words(chart([...entered, ...recorded], { baselineFor }))).toContain(
      'Vanguard gives one figure a month, so until Jun 1, when Nya’s activity starts, each month’s deposits and withdrawals are drawn at its middle.'
    );
    // Not where the range starts after it.
    expect(words(chart([...entered, ...recorded], { initialRange: '1M', baselineFor }))).not.toContain('drawn at its middle');
  });

  // From $0.00 on Jan 1, when the account opened: $1,000 in each month to
  // April, then the balance Nya recorded.
  const opened = entered.map((p, i) => ({ ...p, value: i * 1000 }));
  const flows = ['2026-01-16', '2026-02-16', '2026-03-16', '2026-04-16'].map((date) => ({ date, amount: 1000 }));
  const baselineFor = (shown: P[]) => contributionBaseline(shown, flows, '2026-01-01', '2026-10-28');

  test('months that start at $0.00 make All all time, with no totals', () => {
    const html = chart([...opened, ...recorded], { baselineFor, allTime: true });
    expect(html).toContain('<span class="chart-readout-value">+$15,166.00</span>');
    expect(html).toContain('<span class="chart-readout-date">All time</span>');
    expect(html).toContain('All time: +$4,000.00 deposits &amp; withdrawals · +$11,166.00 returns');
    expect(words(html)).toContain('Grey line: your deposits less withdrawals by each day, from $0.00 when the account opened. The gap above it is your returns so far.');
    expect(words(html)).not.toContain('counts from your totals');
    // Months give one net a month, so no total return on the sheet from them.
    expect(words(html)).not.toContain('total return');
  });

  test('not from months that start on a balance, nor without all time asked for', () => {
    const balance = chart([...entered, ...recorded], { baselineFor, allTime: true });
    expect(balance).not.toContain('All time');
    expect(words(balance)).toContain('Grey line: the balance on Jan 1 plus deposits less withdrawals since.');
    expect(chart([...opened, ...recorded], { baselineFor })).not.toContain('All time');
    expect(chart([...opened, ...recorded], { baselineFor, allTime: true, initialRange: '1M' })).not.toContain('All time');
  });
});

// Accounts > Investments names its two lines at their ends, inside the plot
// (components/NetWorthChart.tsx `lineNames`); Home's hero and a card's chart
// name none.
describe('NetWorthChart line names', () => {
  const points = [
    { date: '2026-09-01', value: 1000 },
    { date: '2026-09-15', value: 1400 },
    { date: '2026-09-30', value: 1800 },
  ];
  const base = [
    { date: '2026-09-01', value: 1000, in: 0, out: 0 },
    { date: '2026-09-15', value: 1100, in: 100, out: 0 },
    { date: '2026-09-30', value: 1200, in: 200, out: 0 },
  ];
  const baselineFor = () => base;
  const NAMES = { balance: 'Balance', grey: 'Deposits & withdrawals' };
  const at = (width: number, node: React.ReactNode) => renderToStaticMarkup(<DrawnWidth.Provider value={width}>{node}</DrawnWidth.Provider>);
  const named = (html: string) =>
    [...html.matchAll(/<text class="chart-rule-label" x="([\d.]+)" y="([\d.]+)" text-anchor="end">([^<]+)<\/text>/g)].map((m) => ({ name: m[3].replace('&amp;', '&'), x: Number(m[1]), y: Number(m[2]) }));
  const investments = (b: (() => typeof base) | (() => null)) => (
    <NetWorthChart points={points} baselineFor={b} hero outside={{ info: [] }} lineNames={NAMES} rangeSet="investment" ranges={['ALL']} range="ALL" onRange={() => {}} />
  );

  // The drawn lines, as their runs from each path's d (M and L only): a
  // grey line below zero ends at zero and starts again there.
  const drawn = (html: string) =>
    [...html.matchAll(/<path (class="chart-baseline" )?d="([^"]+)" fill="none"/g)].flatMap((m) =>
      m[2]
        .split('M')
        .filter(Boolean)
        .map((run) => [...run.matchAll(/([\d.]+),([\d.]+)/g)].map((q) => [Number(q[1]), Number(q[2])] as const))
    );
  // Whether a line runs through a box, sampled every half pixel across it.
  const through = (line: readonly (readonly [number, number])[], box: { l: number; r: number; t: number; b: number }) =>
    line.slice(1).some(([x1, y1], i) => {
      const [x0, y0] = line[i];
      for (let x = Math.max(x0, box.l); x <= Math.min(x1, box.r); x += 0.5) {
        const yy = x1 === x0 ? y1 : y0 + ((y1 - y0) * (x - x0)) / (x1 - x0);
        if (yy >= box.t && yy <= box.b) return true;
      }
      return false;
    });
  // Rising to a dot at the top (the board), and falling under a rising grey line.
  const months = Array.from({ length: 11 }, (_, i) => `2025-${String(i + 1).padStart(2, '0')}-01`);
  const series = (vals: number[], greys: number[]) => ({
    points: months.map((date, i) => ({ date, value: vals[i] })),
    base: months.map((date, i) => ({ date, value: greys[i], in: greys[i], out: 0 })),
  });
  const SHAPES = [
    { points, base },
    series([0, 40e3, 90e3, 150e3, 200e3, 260e3, 310e3, 360e3, 410e3, 460e3, 506e3], [0, 38e3, 80e3, 130e3, 170e3, 215e3, 250e3, 290e3, 320e3, 355e3, 381e3]),
    series([500e3, 498e3, 490e3, 485e3, 470e3, 460e3, 455e3, 450e3, 452e3, 455e3, 458e3], [500e3, 501e3, 502e3, 503e3, 504e3, 505e3, 506e3, 507e3, 508e3, 509e3, 510e3]),
  ];

  test('each at its end, inside the plot, clear of the other and of both lines, at a phone’s widths', () => {
    for (const shape of SHAPES) {
      for (const w of [320, 375, 390]) {
        const html = at(
          w,
          <NetWorthChart points={shape.points} baselineFor={() => shape.base} hero outside={{ info: [] }} lineNames={NAMES} rangeSet="investment" ranges={['ALL']} range="ALL" onRange={() => {}} />
        );
        const names = named(html);
        expect(names.map((n) => n.name)).toEqual(['Deposits & withdrawals', 'Balance']);
        // A 12px line's box by its width, as the chart places it.
        const [g, b] = names.map((n) => ({ l: n.x - labelWidth(n.name), r: n.x, t: n.y - 11, b: n.y + 3 }));
        expect(g.r + 4 <= b.l || b.r + 4 <= g.l || g.b + 2 <= b.t || b.b + 2 <= g.t).toBe(true);
        const lines = drawn(html);
        expect(lines.length).toBeGreaterThanOrEqual(2);
        for (const box of [g, b]) {
          expect(box.t).toBeGreaterThanOrEqual(0);
          // Above the months (the hero's plot ends 20px over its foot).
          expect(box.b).toBeLessThanOrEqual(120);
          expect(box.l).toBeGreaterThanOrEqual(2);
          // Clear of the end dot and its ring.
          expect(box.r).toBeLessThanOrEqual(w - 8 - 6);
          for (const line of lines) expect(through(line, box)).toBe(false);
        }
      }
    }
  });

  test('a grey line that dips below zero, or one just under a balance at its high: no name across either line', () => {
    const weeks = Array.from({ length: 12 }, (_, i) => new Date(Date.UTC(2026, 0, 5 + 7 * i)).toISOString().slice(0, 10));
    const shape = (gold: number[], grey: number[]) => ({
      points: weeks.map((date, i) => ({ date, value: gold[i] })),
      base: weeks.map((date, i) => ({ date, value: grey[i], in: Math.max(0, grey[i]), out: 0 })),
    });
    // Below zero for two weeks: drawn to zero and from it again.
    const dip = shape([10e3, 10e3, 10e3, 10e3, 10e3, 10e3, 10e3, 10e3, 2e3, 2e3, 12e3, 12.5e3], [10e3, 10e3, 10e3, 10e3, 10e3, 10e3, 10e3, 10e3, -5e3, -5e3, 12e3, 12e3]);
    // The balance on a plateau at the top, the grey line a few pixels under
    // it: no room for Balance, so neither is drawn (the info says both).
    const plateau = shape([1e3, 5e3, 9e3, 10e3, 10e3, 10e3, 10e3, 10e3, 10e3, 10e3, 10e3, 10e3], Array(12).fill(9.4e3));
    for (const w of [320, 375, 390]) {
      for (const [shown, s, want] of [
        ['dip', dip, ['Deposits & withdrawals', 'Balance']],
        ['plateau', plateau, []],
      ] as const) {
        const html = at(
          w,
          <NetWorthChart points={s.points} baselineFor={() => s.base} hero outside={{ info: [] }} lineNames={NAMES} rangeSet="investment" ranges={['ALL']} range="ALL" onRange={() => {}} />
        );
        const names = named(html);
        expect([shown, names.map((n) => n.name)]).toEqual([shown, [...want]]);
        const lines = drawn(html);
        if (shown === 'dip') expect(lines.length).toBe(3);
        for (const n of names) {
          const box = { l: n.x - labelWidth(n.name), r: n.x, t: n.y - 11, b: n.y + 3 };
          for (const line of lines) expect(through(line, box)).toBe(false);
        }
      }
    }
  });

  test('the grey one only while its line is drawn, and said in the plot’s name', () => {
    const html = at(390, investments(baselineFor));
    expect(html).toContain('A second line is Deposits &amp; withdrawals.');
    const alone = at(390, investments(() => null));
    expect(named(alone).map((n) => n.name)).toEqual(['Balance']);
    expect(alone).not.toContain('A second line');
  });

  test('none on Home’s hero or a card’s chart', () => {
    expect(named(at(390, <NetWorthChart points={points} baselineFor={baselineFor} hero />))).toEqual([]);
    expect(named(at(340, <NetWorthChart points={points} baselineFor={baselineFor} />))).toEqual([]);
  });
});
