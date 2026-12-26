import { describe, expect, test, afterEach } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { renderToStaticMarkup } from 'react-dom/server';
import { RunwayView, SavedScenarios, lastsWords, scenarioToSave } from '@/components/RunwayReport';
import { runwayCaveatItems, whatIfWords } from '@/lib/report/runway-words';
import { reportDay, reportTime } from '@/components/ReportView';
import { parseRunwayScenario } from '@/lib/report/runway-scenarios';
import { YearOverYearView, pctWords } from '@/components/YearOverYearReport';
import { reportChoice } from '@/components/ReportsPage';
import { cashPosition } from '@/lib/forecast';
import { DEFAULT_WHAT_IF, RUNWAY_WINDOWS, buildRunwayInputs, projectRunway, type RunwayWhatIf } from '@/lib/report/runway';
import type { RunwayReport } from '@/lib/report/runway-read';
import { buildYearOverYear } from '@/lib/report/year-over-year';
import type { YearOverYearReport } from '@/lib/report/year-over-year-read';
import { MASK, formatMoney, setAmountsHidden } from '@/lib/format';
import { PLANNED, ROWS, TODAY, row } from './runway-fixture';
import { categoriesFor } from './category-fixture';

// The runway and year over year as the report page draws them
// (components/RunwayReport.tsx, components/YearOverYearReport.tsx): how long,
// both ways, and the day, as test/runway.test.ts works them by hand; what
// each is worked out from, listed; what each can't see, said; the what-if in
// words, never sent anywhere but as a scenario the person saves; amounts
// hidden when the switch says so; and where the page offers them.

const ROOT = join(import.meta.dir, '..');
const text = (html: string) =>
  html
    .replace(/<[^>]+>/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&#x27;|&#39;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/\s+/g, ' ');

afterEach(() => setAmountsHidden(false));

const position = cashPosition([
  {
    institution_name: 'Chase',
    accounts: [
      { account_id: 'chk', name: 'Checking', type: 'depository', subtype: 'checking', balance: 7000, currency: 'USD' },
      { account_id: 'sav', name: 'Savings', type: 'depository', subtype: 'savings', balance: 5000, currency: 'USD' },
    ],
  },
]);

function runway(over: Partial<RunwayReport> = {}): RunwayReport {
  const built = buildRunwayInputs({ today: TODAY, position, rows: ROWS, planned: PLANNED, dismissed: [], short: [{ month: '2026-08', institutions: ['Citi'] }] });
  return {
    ...built,
    version: 1,
    time_zone: 'America/New_York',
    generated_at: '2026-10-22T15:00:00.000Z',
    cash_accounts: built.position.included.map((a) => ({ account_id: a.account_id, name: a.name, institution: a.institution, balance: a.balance, manual: a.manual, as_of: '2026-10-21' })),
    owed_on_cards: 600,
    stale_balances: [],
    gaps: RUNWAY_WINDOWS.map((months) => ({ months, gaps: [{ kind: 'stale' as const, item_id: 'item_citi', institution: 'Citi', since: '2026-08-20' }] })),
    data_as_of: '2026-10-22T13:00:00.000Z',
    notes: ['Cash inside investment accounts, such as a brokerage’s settlement or money market fund, isn’t counted: it is money waiting to be invested, days from being spent.'],
    ...over,
  };
}
const three = (over: Partial<RunwayWhatIf> = {}): RunwayWhatIf => ({ ...DEFAULT_WHAT_IF, months: 3, ...over });
/** The page's own formats (components/RunwayReport.tsx FORMATS). */
const PAGE = { day: reportDay, time: (iso: string) => reportTime(iso, 'America/New_York'), month: (m: string) => new Date(`${m}-01T00:00:00Z`).toLocaleDateString(undefined, { timeZone: 'UTC', month: 'short', year: 'numeric' }) };
const draw = (r: RunwayReport = runway(), w: RunwayWhatIf = three()) => renderToStaticMarkup(<RunwayView runway={r} projection={projectRunway(r, w)} />);

describe('the runway, drawn', () => {
  test('with a home currency it says what it converted, and lists a planned item with what it was', () => {
    const { ecbTable } = require('./fx-fixture') as typeof import('./fx-fixture');
    const fx = ecbTable({ home: 'USD', own: [{ currency: 'USD', rate: '0.8', quote: 'EUR', from: null, set_at: '2026-01-01T00:00:00.000Z' }] });
    const built = buildRunwayInputs({ today: TODAY, position, rows: ROWS, planned: PLANNED, dismissed: [], fx });
    const t = text(draw(runway({ ...built })));
    expect(t).toContain('Amounts in USD. Converted into USD at each day’s ECB rate, and your own rate for USD: 1 transaction in EUR.');
    expect(t).toContain('Paris trip: an expense of $1,125.00 (€900.00)');
  });

  test('how long, both ways, and the day, as worked by hand', () => {
    const t = text(draw());
    expect(t).toContain('Cash now $12,000.00');
    expect(t).toContain('Without income 3.0 months');
    expect(t).toContain('With your income 7.3 months');
    expect(t).toContain('If your income stopped, your cash would last 93 days, to around Jan 23, 2027; runs out around Jan 24, 2027.');
    expect(t).toContain('With your income, 225 days, to around Jun 4, 2027; runs out around Jun 5, 2027. An estimate.');
    expect(t).toContain('Worked out with spending over the last 3 full months and what you planned in.');
    // The chart: both lines, and the day each runs out marked.
    const chart = draw().slice(draw().indexOf('class="runway-chart"'));
    expect(chart.match(/<path d="M/g)?.length).toBe(2);
    expect(chart.match(/<circle /g)?.length).toBe(2);
    // On the page, its marks are ringed in the page's color.
    expect(chart.match(/stroke="var\(--canvas\)"/g)?.length).toBe(2);
  });

  // Paper hides the readout and the table, and the plot has no money on it.
  test('on paper the chart’s figures are in words, where both lines end, and the cash now only as the report has it', () => {
    const html = draw();
    const { chart } = projectRunway(runway(), three());
    const end = chart[chart.length - 1];
    const line = text(html.slice(html.indexOf('<p class="runway-print-figures">')).split('</p>')[0]);
    expect(line.trim()).toBe(`${reportDay(end.date)}, estimated: ${formatMoney(end.with, 'USD')} with income, ${formatMoney(end.without, 'USD')} without income.`);
    const css = readFileSync(join(ROOT, 'app', 'globals.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
    const print = css.indexOf('@media print');
    expect(css.slice(css.indexOf('@media screen {'), print)).toMatch(/\.runway-print-figures\s*\{\s*display: none;\s*\}/);
    expect(css.slice(print)).not.toContain('.runway-print-figures');
  });

  test('what it is worked out from, listed', () => {
    const t = text(draw());
    expect(t).toContain('$12,000.00 in Checking at Chase and Savings at Chase: $12,000.00.');
    expect(t).toContain('The oldest of these balances is from Oct 21, 2026.');
    expect(t).toContain('$9,200.00 over Jul 1, 2026 to Sep 30, 2026 (92 days), about $3,043.75 a month.');
    expect(t).toContain('Midas, Aug 15, 2026: $2,000.00');
    expect(t).toContain('$6,440.00 over the same days, about $2,130.63 a month: pay and other money in, refunds aside.');
    expect(t).toContain('Home Loans from Checking: $800.00, monthly, next around Nov 5, 2026');
    expect(t).toContain('Car registration: an expense of $300.00, once, next on Dec 1, 2026');
    expect(t).toContain('Tax refund: income of $1,000.00, once, next on Mar 15, 2027');
    expect(t).toContain('Bills already in your spending that come monthly or more often, rent among them, aren’t added again. Nothing here is saved.');
    expect(t).toContain('Money out as the Activity tab counts it: $9,200.00');
  });

  test('what it can’t see, said under the answer: every note in full, in amber', () => {
    const t = text(draw());
    expect(t).toContain('What it can’t see:');
    expect(t).toContain('Aug 2026 may be missing transactions from Citi, so the spending, and the income, may be low.');
    expect(t).toContain('Citi hasn’t synced since Aug 20, 2026, so this report may be missing some of its transactions.');
    expect(t).toContain("1 transaction in EUR isn't in these totals, which are in USD.");
    expect(t).toContain('Your cards owe $600.00: their charges are in the spending as they are made, but paying them off comes out of this cash, which this doesn’t take off.');
    expect(t).toContain('Cash inside investment accounts');
    // The window it reads: July isn't short.
    expect(text(draw(runway(), three({ months: 12 })))).toContain('Aug 2026 may be missing');
  });

  // The screen review: the answer first. The months are the report's hero, on
  // the page, with what it can't see right under them, then the cash and the
  // line with income, the chart, and the what-if.
  test('the months first, as the hero; then what it can’t see; then the cash, the line with income and the chart; then the what-if', () => {
    const html = renderToStaticMarkup(<RunwayView runway={runway()} projection={projectRunway(runway(), three())} controls={<div className="card no-print runway-controls">What-if</div>} />);
    expect(html).toContain('<section class="stack hero runway-hero" aria-labelledby="runway-hero-title"><div><h2 id="runway-hero-title" class="total-label">Without income</h2><div class="total-value">3.0 months</div>');
    expect(html).not.toMatch(/class="[^"]*\bcard\b[^"]*"[^>]*>(?:(?!What-if).)*runway-hero/);
    const order = ['runway-hero-title', '3.0 months', 'If your income stopped, your cash would last 93 days', 'notice-summary', 'Cash now', 'With your income', 'class="runway-chart"', 'What-if', 'What it is worked out from'].map((s) => html.indexOf(s));
    expect(order.every((at) => at >= 0)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
    // The what-if is in the first page, never a page of its own between two.
    const first = html.slice(0, html.indexOf('</section><section'));
    expect(first).toContain('What-if');
    // The strip is two figures now, the months being the hero.
    expect(html).toContain('<div class="report-bottom-line runway-bottom-line">');
    expect(html.match(/<div class="report-figure">/g)?.length).toBe(2);
  });

  test('on screen, every note a caution, two or more on one amber line that opens to each in full; on paper, every one in the box, in the same order', () => {
    const html = draw();
    const items = runwayCaveatItems(runway(), projectRunway(runway(), three()), PAGE);
    expect(items.length).toBeGreaterThan(1);
    expect(items.every((c) => c.level === 'caution')).toBe(true);
    // The screen: no critical notice, one gathered line in amber.
    const screen = html.slice(html.indexOf('<div class="no-print">'), html.indexOf('runway-print-caveats'));
    expect(screen).not.toContain('notice critical');
    expect(screen).toMatch(new RegExp(`<details class="notice-summary"><summary class="notice caution">.{0,600}${items.length} notes: months that may be short, a bank not syncing, another currency left out and \\d+ more`));
    for (const c of items) expect(text(screen)).toContain(text(c.text));
    // Paper: the box under the months, with every note as a line, in order.
    const paper = html.slice(html.indexOf('runway-print-caveats'));
    expect(paper.startsWith('runway-print-caveats report-status-short" role="note"><p class="report-headline">What it can’t see:</p>')).toBe(true);
    const lines = [...paper.slice(0, paper.indexOf('</ul>')).matchAll(/<li>(.*?)<\/li>/g)].map((m) => text(m[1]).trim());
    expect(lines).toEqual(items.map((c) => text(c.text).trim()));
    // Inside the hero, so the notices on the page keep their edge.
    expect(html.indexOf('runway-print-caveats')).toBeLessThan(html.indexOf('Cash now'));
  });

  test('one note is said in full; none says so, on screen and on paper', () => {
    const one = runway({ gaps: RUNWAY_WINDOWS.map((months) => ({ months, gaps: [] })), notes: [], owed_on_cards: 0 });
    const r1 = { ...one, windows: one.windows.map((w) => ({ ...w, short: [], left_out_text: null, transfers_out: 0, cash_out: 0, card_payments: [] })) };
    const lone = runwayCaveatItems(r1, projectRunway(r1, three()), { day: reportDay, time: (iso) => iso, month: (m) => m });
    const shared = { ...r1, shared_bills: 1 };
    const html1 = draw(shared);
    expect(lone).toEqual([]);
    expect(html1).toContain('<div class="notice caution">');
    expect(html1).not.toContain('notice-summary');
    expect(text(html1)).toContain('1 bill is shared with others: only your part of it is added on its dates, as your spending counts your part.');
    const none = text(draw(r1));
    expect(none.match(/Nothing is known to be missing from it\./g)?.length).toBe(2);
  });

  test('the read’s own notes keep their kinds, and a runway read before it sent them still says each', () => {
    const noted = runway({
      notes: ['Your accounts at Ally couldn’t be read, so any cash there isn’t in this.', 'Hidden accounts are left out, their balances and their transactions.'],
      note_items: [
        { text: 'Your accounts at Ally couldn’t be read, so any cash there isn’t in this.', level: 'caution', kind: 'accounts not read' },
        { text: 'Hidden accounts are left out, their balances and their transactions.', level: 'caution', kind: 'hidden accounts' },
      ],
    });
    const f = { day: reportDay, time: (iso: string) => iso, month: (m: string) => m };
    const kinds = runwayCaveatItems(noted, projectRunway(noted, three()), f).map((c) => c.kind);
    expect(kinds).toContain('accounts not read');
    expect(kinds).toContain('hidden accounts');
    const old = runwayCaveatItems(runway(), projectRunway(runway(), three()), f);
    expect(old.find((c) => c.text.startsWith('Cash inside investment accounts'))?.kind).toBe('what Nya can’t see');
    // Unread cash is a caution, as the box said it, never lowered or raised.
    expect(draw(noted)).not.toContain('notice critical');
  });

  test('the screen hides the paper’s box before any print rule, and the print rules size the months over the report’s headings', () => {
    const css = readFileSync(join(ROOT, 'app', 'globals.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
    const print = css.indexOf('@media print');
    const screen = css.indexOf('@media screen {');
    expect(screen).toBeGreaterThan(-1);
    expect(screen).toBeLessThan(print);
    const block = css.slice(screen, print);
    expect(block).toMatch(/\.runway-print-caveats\s*\{\s*display: none;\s*\}/);
    expect(block).toMatch(/\.runway-report \.report-first\s*\{[^}]*background: none/);
    // Its notices keep their edge on the page, with no hero to hold them too.
    expect(block).toMatch(/\.runway-report \.report-first \.notice:not\(\.critical\)\s*\{[^}]*border-color: var\(--border-subtle\)/);
    // Never hidden in print: no rule after the first print block names it.
    expect(css.slice(print)).not.toContain('.runway-print-caveats');
    expect(css.slice(print)).toMatch(/\.report \.runway-hero \.total-value\s*\{[^}]*font-size: 20pt/);
    expect(css.slice(print)).toMatch(/\.report \.runway-hero \.total-label\s*\{[^}]*font-size: 9pt/);
  });

  // Look and feel, step 4: gold beside coral is about 1.3:1, so without
  // income is dotted, and the legend shows each line's dash.
  test('its two lines differ by dash as well as color, and the legend shows each dash', () => {
    const html = draw();
    expect(html).toMatch(/<path[^>]*stroke="var\(--data\)"[^>]*stroke-dasharray="5 4"/);
    expect(html).toMatch(/<path[^>]*stroke="var\(--down\)"[^>]*stroke-dasharray="0 4"/);
    const samples = [...html.matchAll(/<svg class="chart-legend-line"[^>]*><line[^>]*stroke="([^"]+)"[^>]*stroke-dasharray="([^"]+)"/g)].map((m) => [m[1], m[2]]);
    expect(samples).toEqual([
      ['var(--data)', '5 4'],
      ['var(--down)', '0 4'],
      // Zero's rule, named here and not on the plot.
      ['var(--down)', 'none'],
    ]);
  });

  test('a what-if, in words and in the figures', () => {
    const t = text(draw(runway(), three({ lower_by: 304.38, income_until: '2026-12-31', planned: false, leave_out_one_offs: true })));
    expect(t).toContain('Worked out with spending over the last 3 full months, spending lower by $304.38 a month, income stopping after Dec 31, 2026, what you planned left out and one-offs left out.');
    expect(t).toContain('With income until Dec 31, 2026');
    expect(t).toContain('Left out as one-offs:');
    expect(t).toContain('Left out in this what-if.');
    expect(t).toContain('It stops after Dec 31, 2026 in this what-if.');
    expect(t).toContain('a month in this what-if');
  });

  test("a card's payment and a one-off named by the bank's own text read readably, in the list and the caveat", () => {
    const amex = ['07', '08', '09'].map((m) => row(`amex-${m}`, `2026-${m}-12`, 1500, { name: 'AMEX EPAYMENT *//', name_from_bank: true, category: 'loan payments', subcategory: 'credit card payment' }));
    const roof = row('roof', '2026-08-20', 6000, { name: 'ROOFING OF PORTLAND OR', name_from_bank: true, category: 'home improvement' });
    const built = buildRunwayInputs({ today: TODAY, position, rows: [...ROWS, ...amex, roof], planned: PLANNED, dismissed: [] });
    const t = text(draw(runway({ ...built })));
    expect(t).toContain('Amex Epayment from Checking looks like a card’s payment');
    expect(t).toContain('Amex Epayment from Checking: $4,500.00 over 3 payments');
    expect(t).toContain('Roofing of Portland OR, Aug 20, 2026: $6,000.00');
    expect(t).not.toContain('EPAYMENT');
  });

  test('what leaves cash unseen is said: a card Nya doesn’t see, transfers out and cash taken out, and the what-if that counts them', () => {
    const amex = ['07', '08', '09'].map((m) => row(`amex-${m}`, `2026-${m}-12`, 1500, { name: 'AMEX EPAYMENT', category: 'loan payments', subcategory: 'credit card payment' }));
    // Rent for a sublet paid by Zelle, and a move to a health savings account
    // in Nya, which isn't cash here; the move to savings arrived there.
    const moves = [
      row('zelle', '2026-09-08', 1000, { name: 'ZELLE TO J SMITH', category: 'transfer out', transaction_code: 'transfer' }),
      row('to-hsa', '2026-07-17', 250, { name: 'To HSA', category: 'transfer out', transaction_code: 'transfer' }),
      row('hsa-in', '2026-07-20', -250, { name: 'Contribution', account_name: 'Health', category: 'transfer in', transaction_code: 'transfer' }),
    ];
    const built = buildRunwayInputs({ today: TODAY, position, rows: [...ROWS, ...amex, ...moves], planned: PLANNED, dismissed: [] });
    const r = runway({ ...built });
    const t = text(draw(r));
    expect(t).toContain('AMEX EPAYMENT from Checking looks like a card’s payment, and no card in Nya shows it arriving, so its $4,500.00 over these months counts as spending here');
    expect(t).toContain('plus payments to cards Nya doesn’t see: $4,500.00');
    expect(t).toContain('AMEX EPAYMENT from Checking: $4,500.00 over 3 payments');
    expect(t).toContain('$13,700.00 over Jul 1, 2026 to Sep 30, 2026');
    expect(t).toContain(
      'Over these months, money went out of your checking and savings that isn’t in the spending: $1,000.00 in transfers no account in Nya shows arriving (a payment by Zelle or Venmo, a move to an account Nya doesn’t hold); $250.00 in transfers to your accounts in Nya that aren’t counted as cash here (a health savings account, an investment account); and $200.00 in cash taken out. Categorize what was spending as such, or count it in the what-if.'
    );
    // Never the move to savings, which arrived.
    expect(t).not.toContain('$2,000.00 in transfers');
    const counted = text(draw(r, three({ count_moved_out: true })));
    expect(counted).toContain('This what-if counts all of it as spending.');
    expect(counted).toContain('transfers out and cash taken out counted');
    expect(counted).toContain('a month in this what-if');
  });

  test('no spending to go by is said, never "doesn’t run out"', () => {
    const r = runway({ windows: runway().windows.map((w) => ({ ...w, transactions: 0, card_payments: [], spending: 0, money_out: 0, income: 0, money_in: 0 })) });
    const t = text(draw(r));
    expect(t).toContain('There are no transactions in these months to go by, so no runway is given');
    expect(t).toContain('Without income Not known');
    expect(t).not.toContain('Doesn’t run out');
    expect(t).not.toContain('Nothing is known to be missing');
    expect(draw(r)).not.toContain('runway-chart');
  });

  test('income that stopped on a day gone is labelled so, never as income', () => {
    const t = text(draw(runway(), three({ income_until: '2026-09-30' })));
    expect(t).toContain('Income stopped after Sep 30, 2026 3.0 months');
    expect(t).toContain('It stopped after Sep 30, 2026 in this what-if.');
    expect(t).not.toContain('With your income');
  });

  test('one-offs left out are said only where the window has some', () => {
    const none = runway({ windows: runway().windows.map((w) => ({ ...w, one_offs: [], one_offs_total: 0, one_offs_in: [], one_offs_in_total: 0 })) });
    expect(text(draw(none, three({ leave_out_one_offs: true })))).not.toContain('one-offs left out');
    expect(text(draw(runway(), three({ leave_out_one_offs: true })))).toContain('one-offs left out');
  });

  test('the outcomes in words: below zero now, more than ten years, covered', () => {
    const p = projectRunway(runway({ start: -5 }), three());
    expect(lastsWords(p.without_income, TODAY)).toEqual({ figure: 'None', words: 'below zero now' });
    const line = { ...p.without_income, outcome: 'beyond' as const, runs_out: null, days: null, months: null };
    expect(lastsWords(line, TODAY).figure).toBe('Over 10 years');
    expect(lastsWords({ ...line, outcome: 'covered' }, TODAY)).toEqual({ figure: 'Doesn’t run out', words: 'at this rate, what comes in covers what goes out' });
    expect(lastsWords({ ...line, outcome: 'no_cash' }, TODAY).figure).toBe('No cash');
    expect(lastsWords({ ...line, outcome: 'no_spending' }, TODAY).figure).toBe('Not known');
    expect(whatIfWords(DEFAULT_WHAT_IF, 'USD', reportDay)).toBe('Worked out with spending over the last 6 full months and what you planned in.');
  });

  test('with no cash, it says how to get one rather than a figure', () => {
    const empty = runway({ cash_accounts: [], start: 0, position: { ...position, included: [], balances: 0, start: 0 } });
    const t = text(draw(empty));
    expect(t).toContain('A runway starts from your checking, savings and cash on hand.');
    expect(t).not.toContain('Without income');
    // No hero, and its notes still in the first part, on the page, where
    // its notices keep their edge (the CSS test below).
    const html = draw(empty);
    expect(html).not.toContain('runway-hero');
    const first = html.slice(html.indexOf('report-first'), html.indexOf('</section>'));
    expect(first).toContain('class="notice caution"');
  });

  test('with amounts hidden: no figure, and the months and days stay, since they say no amount', () => {
    (globalThis as Record<string, unknown>).window ??= {};
    setAmountsHidden(true);
    const html = draw();
    delete (globalThis as Record<string, unknown>).window;
    const t = text(html);
    expect(t).not.toMatch(/\$\d/);
    expect(t).toContain(MASK);
    expect(t).toContain('Without income 3.0 months');
    expect(t).toContain('runs out around Jan 24, 2027');
    expect(html).toContain('<span class="visually-hidden">');
  });
});

describe('the saved scenarios', () => {
  const saved = { v: 1 as const, name: 'If I quit', months: 6 as const, lower_by: 250, currency: 'USD', income_until: '2026-12-31', planned: true, leave_out_one_offs: false, saved_at: '2026-10-01T00:00:00.000Z' };

  test('each with its settings in words, Apply and Delete; one that can’t be read can be deleted, a newer one is only counted', () => {
    const t = text(
      renderToStaticMarkup(
        <SavedScenarios list={{ scenarios: [{ id: 's1', ...saved }], unreadable_ids: ['bad'], unrecognised_ids: ['later'] }} currency="USD" busy={false} onApply={() => {}} onDelete={() => {}} />
      )
    );
    expect(t).toContain('If I quit');
    expect(t).toContain('Worked out with spending over the last 6 full months, spending lower by $250.00 a month, income stopping after Dec 31, 2026 and what you planned in.');
    expect(t.match(/Apply/g)?.length).toBe(1);
    // Delete is in each one's ⋯, never a first-level button (it asks in a sheet).
    expect(t).not.toContain('Delete');
    const html = renderToStaticMarkup(
      <SavedScenarios list={{ scenarios: [{ id: 's1', ...saved }], unreadable_ids: ['bad'], unrecognised_ids: ['later'] }} currency="USD" busy={false} onApply={() => {}} onDelete={() => {}} />
    );
    expect(html).toContain('aria-label="More for If I quit"');
    expect(html).toContain('aria-label="More for the scenario that can’t be read"');
    expect(t).toContain('A saved scenario that can’t be read');
    expect(t).toContain('One more was saved by a newer version of Nya');
    expect(text(renderToStaticMarkup(<SavedScenarios list={{ scenarios: [], unreadable_ids: [], unrecognised_ids: [] }} currency="USD" busy={false} onApply={() => {}} onDelete={() => {}} />))).toContain('None yet.');
    expect(text(renderToStaticMarkup(<SavedScenarios list={null} currency="USD" busy={false} onApply={() => {}} onDelete={() => {}} />))).toContain('aren’t loaded');
  });

  test('Save sends the what-if as worked out, its lower spending with the currency it was typed in, and the server takes it', () => {
    const lower = scenarioToSave('If I quit', three({ lower_by: 304.38, income_until: '2026-12-31' }), 'USD');
    expect(lower).toEqual({ name: 'If I quit', months: 3, lower_by: 304.38, income_until: '2026-12-31', planned: true, leave_out_one_offs: false, count_moved_out: false, currency: 'USD' });
    expect(parseRunwayScenario(lower, 0)).toMatchObject({ ok: { lower_by: 304.38, currency: 'USD' } });
    const none = scenarioToSave('As it is', DEFAULT_WHAT_IF, 'USD');
    expect(none.currency).toBeNull();
    expect('ok' in parseRunwayScenario(none, 0)).toBe(true);
  });

  test('a lower spending set in another currency isn’t applied to this one', () => {
    const t = text(
      renderToStaticMarkup(<SavedScenarios list={{ scenarios: [{ id: 's1', ...saved, currency: 'EUR' }], unreadable_ids: [], unrecognised_ids: [] }} currency="USD" busy={false} onApply={() => {}} onDelete={() => {}} />)
    );
    expect(t).not.toContain('lower by');
  });

  test('the what-if is never sent: the runway is asked for with the time zone alone, and only a scenario saved by name is written', () => {
    const src = readFileSync(join(ROOT, 'components', 'RunwayReport.tsx'), 'utf8');
    expect(src).toContain("fetch(`/api/reports/runway?tz=${encodeURIComponent(browserZone())}`)");
    const writes = [...src.matchAll(/fetch\(([^,)]+),\s*\{\s*method: '(\w+)'/g)].map((m) => [m[1], m[2]]);
    expect(writes).toEqual([
      ["'/api/runway-scenarios'", 'POST'],
      ["'/api/runway-scenarios'", 'DELETE'],
    ]);
    // No browser storage either.
    expect(src).not.toMatch(/localStorage|sessionStorage|indexedDB/);
  });
});

describe('year over year, drawn', () => {
  const { taxonomy } = categoriesFor({}, { words: ['food and drink', 'rent and utilities', 'income', 'general merchandise'] });
  const rows = [
    row('food-25', '2025-08-10', 650, { category: 'food and drink' }),
    row('food-26', '2026-08-10', 800, { category: 'food and drink' }),
    row('refund-26', '2026-09-09', -20),
    row('pay-25', '2025-01-15', -3000, { category: 'income' }),
    row('pay-26', '2026-01-15', -3200, { category: 'income' }),
    row('food-oct-25', '2025-10-10', 250, { category: 'food and drink' }),
    row('food-oct-26', '2026-10-05', 300, { category: 'food and drink' }),
  ];
  const report = (over: Partial<YearOverYearReport> = {}): YearOverYearReport => ({
    ...buildYearOverYear({ rows, taxonomy, currency: 'USD', today: TODAY, short: new Map([['2026-08', { uncertain: true, institutions: ['Citi'] }]]) }),
    version: 1,
    today: TODAY,
    time_zone: 'America/New_York',
    generated_at: '2026-10-22T15:00:00.000Z',
    gaps: [{ kind: 'stale', item_id: 'item_citi', institution: 'Citi', since: '2026-08-20' }],
    data_as_of: '2026-10-22T13:00:00.000Z',
    caveats: { hidden: true, scope: { investment: true, loans: false }, names_unread: false, notes: [] },
    ...over,
  });

  test('the years, this month, every month, and every group and category, with the change and the percent', () => {
    const t = text(renderToStaticMarkup(<YearOverYearView report={report()} />));
    expect(t).toContain('Jan 1, 2026 to Oct 22, 2026, against the same days of 2025.');
    expect(t).toContain('Money out $1,100.00 last year $900.00; +$200.00 (+22.2%)');
    expect(t).toContain('Money in $3,220.00 last year $3,000.00; +$220.00 (+7.3%)');
    expect(t).toContain('This year may be short of Citi.');
    expect(t).toContain('Oct 2026 so far');
    expect(t).toContain('Money out $300.00 last year $250.00; +$50.00 (+20.0%)');
    expect(t).toContain('Oct 2026 (to the 22nd)');
    expect(t).toContain('Aug 2026 $800.00 $650.00 +$150.00 +23.1% This year may be short of Citi');
    // A group, then its categories; new when last year had none.
    expect(t).toContain('Food $1,100.00 $900.00 +$200.00 +22.2% Food and drink $1,100.00 $900.00 +$200.00 +22.2%');
    expect(t).toContain('Shopping $20.00 $0.00 +$20.00 new');
    // What it can't see, first.
    expect(t).toContain('These figures may be incomplete:');
    expect(t).toContain('Citi hasn’t synced since Aug 20, 2026');
    expect(t).toContain('Hidden accounts are left out.');
    expect(t).toContain('Activity inside investment accounts, such as trades, dividends and interest, isn’t in it.');
  });

  // The screen review: "+$0.00 (0.0%)" read as a gain.
  test('a change that rounds to nothing says no change, and a month with nothing in either year stays blank', () => {
    const same = [...rows.filter((r) => r.transaction_id !== 'pay-26'), row('pay-26', '2026-01-15', -3000.004, { category: 'income' })];
    const t = text(renderToStaticMarkup(<YearOverYearView report={report({ ...buildYearOverYear({ rows: same, taxonomy, currency: 'USD', today: TODAY }) })} />));
    expect(t).not.toContain('+$0.00');
    expect(t).not.toMatch(/[^\d.]0\.0%/);
    expect(t).toContain('Money in $0.00 last year $0.00; no change');
    // By month: January's money in is the same (to a fraction of a cent); February has nothing either year.
    expect(t).toContain('Jan 2026 $3,000.00 $3,000.00 No change');
    expect(t).toMatch(/Feb 2026 \$0\.00 \$0\.00 Mar 2026/);
    // By group: no change, and no percent beside it.
    expect(t).toContain('Income $3,000.00 $3,000.00 No change Income $3,000.00 $3,000.00 No change Shopping');
  });

  test('with a home currency, the amounts are in it, what is in another converted, and it says so, never an amount', () => {
    const { ecbTable } = require('./fx-fixture') as typeof import('./fx-fixture');
    // 1 USD = 0.80 EUR every day, a rate of the person's own: 1 EUR is 1.25 USD.
    const fx = ecbTable({ home: 'USD', own: [{ currency: 'USD', rate: '0.8', quote: 'EUR', from: null, set_at: '2026-01-01T00:00:00.000Z' }] });
    const euros = [...rows, row('paris-26', '2026-09-20', 80, { category: 'food and drink', iso_currency_code: 'EUR' })];
    const converted = report({ ...buildYearOverYear({ rows: euros, taxonomy, currency: 'USD', today: TODAY, fx }) });
    expect(converted.year.this.money_out).toBe(1100 + 100);
    expect(converted.left_out.this).toEqual([]);
    const t = text(renderToStaticMarkup(<YearOverYearView report={converted} />));
    expect(t).toContain('Amounts in USD.');
    expect(t).toContain('Converted into USD at each day’s ECB rate, and your own rate for USD: 1 transaction in EUR.');
    expect(t).not.toContain('named below and left out');
    // Without one, as before.
    const plain = report({ ...buildYearOverYear({ rows: euros, taxonomy, currency: 'USD', today: TODAY }) });
    expect(plain.year.this.money_out).toBe(1100);
    expect(text(renderToStaticMarkup(<YearOverYearView report={plain} />))).toContain('1 other currency is named below and left out');
  });

  test('nothing in either year says so, rather than tables of zeros', () => {
    const empty = buildYearOverYear({ rows: [], taxonomy, currency: 'USD', today: TODAY });
    const t = text(renderToStaticMarkup(<YearOverYearView report={report({ ...empty, gaps: [], caveats: { hidden: false, scope: { investment: false, loans: false }, names_unread: false, notes: [] } })} />));
    expect(t).toContain('There are no transactions in either year to compare.');
    expect(t).toContain('Nothing is known to be missing from either year.');
    expect(t).not.toContain('By month');
  });

  test('the percent in words', () => {
    expect(pctWords({ this: 110, last: 100, change: 10, pct: 10 })).toBe('+10.0%');
    expect(pctWords({ this: 90, last: 100, change: -10, pct: -10 })).toBe('\u221210.0%');
    expect(pctWords({ this: 5, last: 0, change: 5, pct: null })).toBe('new');
    expect(pctWords({ this: 0, last: 0, change: 0, pct: null })).toBe('');
  });

  test('with amounts hidden: no figure, the percentages stay', () => {
    (globalThis as Record<string, unknown>).window ??= {};
    setAmountsHidden(true);
    const t = text(renderToStaticMarkup(<YearOverYearView report={report()} />));
    delete (globalThis as Record<string, unknown>).window;
    expect(t).not.toMatch(/\$\d/);
    expect(t).toContain('+22.2%');
  });
});

describe('where they are found', () => {
  test('the report page offers all three, and the address can ask for one', () => {
    expect(reportChoice('?report=runway')).toBe('runway');
    expect(reportChoice('?report=year-over-year')).toBe('year-over-year');
    expect(reportChoice('?kind=year&year=2025')).toBe('accountant');
    expect(reportChoice('?report=other')).toBe('accountant');
    const page = readFileSync(join(ROOT, 'components', 'ReportsPage.tsx'), 'utf8');
    for (const label of ['Accountant', 'Runway', 'Yearly']) expect(page).toContain(`label: '${label}'`);
    expect(page).toContain("{which === 'runway' && <RunwayReport />}");
  });

  test('the cash forecast points to the runway', () => {
    const forecast = readFileSync(join(ROOT, 'components', 'ForecastCard.tsx'), 'utf8');
    expect(forecast).toContain('href="/reports?report=runway"');
  });
});
