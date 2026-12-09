import { afterAll, beforeEach, describe, expect, test } from 'bun:test';
import { installDom, trackRoots, click, type, type FakeElement } from './mini-dom';
import { buildReport, type Report, type ReportInput } from '@/lib/report/build';
import type { Period } from '@/lib/report/period';
import type { Txn } from '@/lib/transactions';
import { localDate } from '@/lib/local-date';

// The accountant's report's year, its address and the report on screen, kept
// in step (components/ReportsPage.tsx): the year the server chooses when the
// address names none, asked in one request; another year's skeleton, saying
// what is being made, in place of the report on screen; the address written
// from the report on screen only; a report that can't be made leaving the one
// on screen and its year. Used as a person would (react-dom/client over
// test/mini-dom.ts), each request answered here when the test says.

const dom = installDom();
const realFetch = globalThis.fetch;
afterAll(() => {
  globalThis.fetch = realFetch;
  dom.uninstall();
});

const React = await import('react');
const { act } = React;
for (const k of Object.keys(require.cache)) if (/react-dom[\\/](?:client\.js|cjs[\\/]react-dom-client\.)/.test(k)) delete require.cache[k];
const { createRoot } = trackRoots(require('react-dom/client') as typeof import('react-dom/client'));
const { default: ReportsPage } = await import('@/components/ReportsPage');

// The page's own calendar, so the years it offers are these whatever the day.
const TODAY = localDate();
const Y = Number(TODAY.slice(0, 4));

const row = (id: string, date: string, amount: number, currency: string): Txn => ({
  transaction_id: id,
  date,
  name: id,
  amount,
  pending: false,
  account_name: 'Checking',
  institution_name: 'Chase',
  category: 'general merchandise',
  iso_currency_code: currency,
  unofficial_currency_code: null,
  vendor_key: id,
  logo_url: null,
  category_icon_url: null,
  subcategory: null,
  category_confidence: null,
  transaction_code: null,
  payment_channel: null,
  datetime: null,
  website: null,
  check_number: null,
  account_owner: null,
  city: null,
  region: null,
  counterparty: null,
  payment_processor: null,
  payment_reference: null,
});

/** A year's report (or, with `range`, one on those days), as app/api/reports
 *  answers with it; `rows` dated in it. */
function made(year: number, opts: { rows?: Txn[]; currency?: string | null; range?: { start: string; end: string } } = {}): Report {
  const end = opts.range?.end ?? `${year}-12-31`;
  const period: Period = opts.range
    ? { kind: 'range', start: opts.range.start, end, through: end, today: TODAY, time_zone: 'UTC' }
    : { kind: 'year', start: `${year}-01-01`, end, through: end < TODAY ? end : TODAY, today: TODAY, time_zone: 'UTC' };
  const input: ReportInput = {
    period,
    generatedAt: new Date().toISOString(),
    rows: opts.rows ?? [],
    currency: opts.currency ?? null,
    sources: [],
    notes: [],
    manual: [],
    removed: [],
    removedUnreadable: 0,
    manualUnread: [],
    liveAccounts: [],
    links: new Map(),
    ownRead: { categories: true, names: true, exclusions: true },
    marked: null,
    markedUnreadable: false,
    hidden: false,
    healthUnread: false,
  };
  return JSON.parse(JSON.stringify(buildReport(input)));
}

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

/** The reports asked for, each waiting for its answer. */
type Asked = { url: string; query: URLSearchParams; answer: (r: Response) => void; drop: () => void };
let asked: Asked[] = [];
/** The accounts you stopped tracking, as app/api/connectors/ended lists
 *  them: a DELETE forgets them all. */
const STOPPED = { account_id: 'acc_old', name: 'Checking', institution_name: 'My Bank', connector: 'SimpleFIN', ended_at: '2026-03-01T12:00:00.000Z', kept: false };
let stoppedAccounts: (typeof STOPPED)[] = [];
(globalThis as any).fetch = (url: string, init?: RequestInit) =>
  new Promise<Response>((resolve, reject) => {
    const path = url.split('?')[0];
    if (path === '/api/reports') {
      asked.push({ url, query: new URLSearchParams(url.split('?')[1]), answer: resolve, drop: () => reject(new TypeError('Failed to fetch')) });
      return;
    }
    if (path === '/api/connectors/ended' && init?.method === 'DELETE') {
      stoppedAccounts = [];
      return resolve(json(200, { ok: true }));
    }
    if (path === '/api/connectors/ended') return resolve(json(200, { accounts: stoppedAccounts, unreadable: [], unrecognised: 0 }));
    if (path === '/api/runway-scenarios') return resolve(json(200, { scenarios: [], unreadable_ids: [], unrecognised_ids: [] }));
    resolve(json(500, { error: 'Not made here.' }));
  });

/** Every address the page wrote, in order. */
let written: string[] = [];
const win = globalThis.window as any;
win.history = { replaceState: (_s: unknown, _t: unknown, url: string) => void written.push(url) };

win.confirm = () => true;

beforeEach(() => {
  asked = [];
  written = [];
  stoppedAccounts = [];
});

const settle = (ms = 30) => act(async () => void (await new Promise((r) => setTimeout(r, ms))));
/** Settles until `done`, for an answer that takes more than one turn (a
 *  DELETE, the list read again, then the report asked again). */
async function until(done: () => boolean) {
  for (let i = 0; i < 50 && !done(); i++) await settle(10);
  if (!done()) throw new Error('it never came');
}

async function mount(search: string) {
  win.location.search = search;
  const host = dom.document.createElement('div');
  dom.document.body.appendChild(host);
  const root = createRoot(host as unknown as HTMLElement);
  await act(async () => root.render(<ReportsPage />));
  await settle();
  const all = (pred: (e: FakeElement) => boolean) => host.findAll(pred);
  const yearField = () => all((e) => e.tagName === 'SELECT')[0];
  const selects = () => all((e) => e.tagName === 'SELECT');
  /** The words of the year field's chosen option. */
  const year = () => yearField().options.find((o) => o.selected)?.textContent.trim();
  const status = () => all((e) => e.getAttribute('role') === 'status').map((e) => e.textContent.trim());
  /** Each alert's words, its severity (said to a screen reader) first. */
  const alert = () => all((e) => e.getAttribute('role') === 'alert').map((e) => e.textContent.replace(/\s+/g, ' ').trim());
  const heading = () => all((e) => e.tagName === 'H1' && e.textContent.includes('tax year summary')).map((e) => e.textContent.trim());
  const reportsAsked = () => asked.length;
  const button = (words: string) => all((e) => e.tagName === 'BUTTON' && e.textContent.trim() === words)[0];
  const tab = (words: string) => all((e) => e.getAttribute('role') === 'tab' && e.textContent.trim() === words)[0];
  /** The latest report asked, answered with `report` (or `status` and `body`). */
  const answer = async (body: Report | { error: string }, status = 'error' in body ? 500 : 200) => {
    const last = asked.at(-1)!;
    last.answer(json(status, 'error' in body ? body : { report: body }));
    await settle();
  };
  const drop = async () => {
    asked.at(-1)!.drop();
    await settle();
  };
  const pick = async (value: string) => {
    await act(async () => type(yearField(), value));
    await settle();
  };
  const press = async (el: FakeElement | undefined) => {
    if (!el) throw new Error('nothing to press');
    await act(async () => click(el));
    await settle();
  };
  /** Forget on the accounts you stopped tracking (its sheet open), and wait
   *  for the report it asks for again. */
  const forget = async () => {
    const button = dom.document.body.findAll((e) => e.tagName === 'BUTTON' && e.textContent.trim() === 'Forget')[0];
    if (!button) throw new Error('no Forget');
    const before = asked.length;
    await act(async () => click(button));
    await until(() => asked.length > before);
  };
  /** Whether the report on screen is dimmed as it is made again. */
  const dimmed = () => all((e) => e.getAttribute('class') === 'report-loading' && e.getAttribute('aria-busy') === 'true').length === 1;
  const field = (label: string) => all((e) => e.tagName === 'LABEL' && e.textContent.trim().startsWith(label))[0]?.findAll((e) => e.tagName === 'INPUT')[0];
  return { host, yearField, selects, year, status, alert, heading, reportsAsked, button, tab, answer, drop, pick, press, dimmed, field, forget, unmount: () => act(async () => root.unmount()) };
}

describe('the year the report opens on, with none in the address', () => {
  test('chosen by the server in one request; the field, the address and the report claim no year until the report says which', async () => {
    const v = await mount('');
    // One request, naming no year: the server chooses (lib/report/default-year.ts).
    expect(v.reportsAsked()).toBe(1);
    expect(asked[0].query.get('kind')).toBe('year');
    expect(asked[0].query.has('year')).toBe(false);
    // While it is chosen: the field names none, the skeleton says what is made, the address is untouched.
    expect(v.yearField().getAttribute('disabled')).not.toBeNull();
    expect(v.year()).toBe('Choosing a year…');
    expect(v.status()).toEqual(['Making the report']);
    expect(v.heading()).toEqual([]);
    expect(written).toEqual([]);
    expect(v.button('Print or save as PDF')?.getAttribute('disabled')).not.toBeNull();

    // The server chose this year (last year had too few months).
    await v.answer(made(Y));
    expect(v.reportsAsked()).toBe(1);
    expect(v.year()).toBe(`${Y} (so far)`);
    expect(v.yearField().getAttribute('disabled')).toBeNull();
    expect(v.heading()).toEqual([`${Y} tax year summary`]);
    expect(v.status()).toEqual([]);
    expect(written).toEqual([`/reports?kind=year&year=${Y}`]);
    expect(v.button('Print or save as PDF')?.getAttribute('disabled')).toBeNull();
    await v.unmount();
  });

  test('the server choosing last year: the same, its year shown', async () => {
    const v = await mount('');
    await v.answer(made(Y - 1));
    expect(v.year()).toBe(String(Y - 1));
    expect(v.heading()).toEqual([`${Y - 1} tax year summary`]);
    expect(written).toEqual([`/reports?kind=year&year=${Y - 1}`]);
    expect(v.reportsAsked()).toBe(1);
    await v.unmount();
  });

  test('a year in the address is asked for as it is', async () => {
    const v = await mount(`?kind=year&year=${Y - 2}`);
    expect(asked.map((a) => a.query.get('year'))).toEqual([String(Y - 2)]);
    expect(v.year()).toBe(String(Y - 2));
    expect(v.yearField().getAttribute('disabled')).toBeNull();
    expect(v.status()).toEqual([`Making the ${Y - 2} report`]);
    await v.unmount();
  });
});

describe('another year', () => {
  test('the report on screen gives way to the new one’s skeleton; the address follows the report on screen', async () => {
    const v = await mount(`?kind=year&year=${Y - 1}`);
    await v.answer(made(Y - 1));
    expect(written).toEqual([`/reports?kind=year&year=${Y - 1}`]);

    await v.pick(String(Y - 2));
    expect(asked.at(-1)!.query.get('year')).toBe(String(Y - 2));
    // Its figures aren't shown under the new year: the skeleton says what is made.
    expect(v.year()).toBe(String(Y - 2));
    expect(v.heading()).toEqual([]);
    expect(v.status()).toEqual([`Making the ${Y - 2} report`]);
    expect(v.button('Print or save as PDF')?.getAttribute('disabled')).not.toBeNull();
    // The address waits for the report.
    expect(written).toEqual([`/reports?kind=year&year=${Y - 1}`]);

    await v.answer(made(Y - 2));
    expect(v.heading()).toEqual([`${Y - 2} tax year summary`]);
    expect(v.status()).toEqual([]);
    expect(written.at(-1)).toBe(`/reports?kind=year&year=${Y - 2}`);
    await v.unmount();
  });

  test('an answer to an earlier choice that comes back later is never shown', async () => {
    const v = await mount(`?kind=year&year=${Y - 1}`);
    await v.answer(made(Y - 1));
    await v.pick(String(Y - 2));
    const earlier = asked.at(-1)!;
    await v.pick(String(Y - 3));
    await v.answer(made(Y - 3));
    earlier.answer(json(200, { report: made(Y - 2) }));
    await settle();
    expect(v.year()).toBe(String(Y - 3));
    expect(v.heading()).toEqual([`${Y - 3} tax year summary`]);
    expect(written.at(-1)).toBe(`/reports?kind=year&year=${Y - 3}`);
    await v.unmount();
  });

  test('made again in another currency, for the same year: the report stays, dimmed and busy', async () => {
    const both = [row('usd', `${Y - 1}-03-03`, 20, 'USD'), row('eur', `${Y - 1}-03-04`, 10, 'EUR'), row('usd2', `${Y - 1}-04-04`, 5, 'USD')];
    const v = await mount(`?kind=year&year=${Y - 1}`);
    await v.answer(made(Y - 1, { rows: both }));
    const currency = v.selects()[1];
    expect(currency.options.map((o) => o.getAttribute('value'))).toEqual(['USD', 'EUR']);
    await act(async () => type(currency, 'EUR'));
    await settle();
    expect(asked.at(-1)!.query.get('currency')).toBe('EUR');
    const busy = v.host.findAll((e) => e.getAttribute('aria-busy') === 'true' && e.getAttribute('class') === 'report-loading');
    expect(busy).toHaveLength(1);
    expect(v.heading()).toEqual([`${Y - 1} tax year summary`]);
    await v.answer(made(Y - 1, { rows: both, currency: 'EUR' }));
    // Chosen by the person, the currency is kept in the address.
    expect(written.at(-1)).toBe(`/reports?kind=year&year=${Y - 1}&currency=EUR`);
    await v.unmount();
  });

  test('another currency that can’t be made: the report stays in its own, and says so', async () => {
    const both = [row('usd', `${Y - 1}-03-03`, 20, 'USD'), row('eur', `${Y - 1}-03-04`, 10, 'EUR'), row('usd2', `${Y - 1}-04-04`, 5, 'USD')];
    const v = await mount(`?kind=year&year=${Y - 1}`);
    await v.answer(made(Y - 1, { rows: both }));
    await act(async () => type(v.selects()[1], 'EUR'));
    await settle();
    await v.drop();
    expect(v.alert()).toEqual([`Critical: The ${Y - 1} report in EUR couldn’t be made. Check your connection and try again. It is still shown in USD.`]);
    expect(v.selects()[1].options.find((o) => o.selected)?.getAttribute('value')).toBe('USD');
    expect(v.dimmed()).toBe(false);
    expect(written).toEqual([`/reports?kind=year&year=${Y - 1}`]);
    await v.unmount();
  });
});

describe('made again, for the same report', () => {
  const usd = () => [row('usd', `${Y - 1}-03-03`, 20, 'USD')];

  test('after forgetting an account: the report on screen, its currency left to the server as it was', async () => {
    stoppedAccounts = [STOPPED];
    const v = await mount(`?kind=year&year=${Y - 1}&stopped`);
    await v.answer(made(Y - 1, { rows: usd() }));
    expect(written).toEqual([`/reports?kind=year&year=${Y - 1}`]);
    await v.forget();
    expect(asked.at(-1)!.query.get('year')).toBe(String(Y - 1));
    expect(asked.at(-1)!.query.has('currency')).toBe(false);
    expect(v.dimmed()).toBe(true);
    await v.answer(made(Y - 1, { rows: usd() }));
    expect(written.at(-1)).toBe(`/reports?kind=year&year=${Y - 1}`);
    await v.unmount();
  });

  test('made again after forgetting an account, and failing: the report shown said to be from before the change', async () => {
    stoppedAccounts = [STOPPED];
    const v = await mount(`?kind=year&year=${Y - 1}&stopped`);
    await v.answer(made(Y - 1, { rows: usd() }));
    await v.forget();
    await v.drop();
    expect(v.alert()).toEqual([`Critical: The ${Y - 1} report couldn’t be made again. Check your connection and try again. The one shown was made before your change.`]);
    expect(v.heading()).toEqual([`${Y - 1} tax year summary`]);
    expect(v.dimmed()).toBe(false);
    await v.unmount();
  });

  test('forgetting an account while another year is made: that year asked again, never the one it replaces', async () => {
    stoppedAccounts = [STOPPED];
    const v = await mount(`?kind=year&year=${Y - 1}&stopped`);
    await v.answer(made(Y - 1, { rows: usd() }));
    await v.pick(String(Y - 2));
    await v.forget();
    expect(asked.at(-1)!.query.get('year')).toBe(String(Y - 2));
    expect(v.year()).toBe(String(Y - 2));
    expect(v.status()).toEqual([`Making the ${Y - 2} report`]);
    await v.answer(made(Y - 2));
    expect(v.heading()).toEqual([`${Y - 2} tax year summary`]);
    await v.unmount();
  });

  test('another currency for a range whose days were edited since: the range on screen, dimmed, the edited days kept as typed', async () => {
    const range = { start: `${Y - 1}-03-01`, end: `${Y - 1}-04-30` };
    const both = [row('usd', `${Y - 1}-03-03`, 20, 'USD'), row('eur', `${Y - 1}-03-04`, 10, 'EUR'), row('usd2', `${Y - 1}-04-04`, 5, 'USD')];
    const v = await mount(`?kind=range&start=${range.start}&end=${range.end}`);
    await v.answer(made(Y - 1, { rows: both, range }));
    await act(async () => type(v.field('From')!, `${Y - 1}-02-01`));
    await act(async () => type(v.selects()[0], 'EUR'));
    await settle();
    const q = asked.at(-1)!.query;
    expect([q.get('start'), q.get('end'), q.get('currency')]).toEqual([range.start, range.end, 'EUR']);
    expect(v.dimmed()).toBe(true);
    expect(v.selects()).toHaveLength(1);
    expect(v.field('From')!.value).toBe(`${Y - 1}-02-01`);
    await v.unmount();
  });
});

describe('a report that can’t be made', () => {
  test('leaves the one on screen, with its year back in the field and the address, and says which couldn’t be made', async () => {
    const v = await mount(`?kind=year&year=${Y - 1}`);
    await v.answer(made(Y - 1));

    await v.pick(String(Y - 2));
    await v.drop();
    expect(v.alert()).toEqual([`Critical: The ${Y - 2} report couldn’t be made. Check your connection and try again. The ${Y - 1} report is still shown.`]);
    expect(v.year()).toBe(String(Y - 1));
    expect(v.heading()).toEqual([`${Y - 1} tax year summary`]);
    expect(v.host.findAll((e) => e.getAttribute('class') === 'report-loading')).toEqual([]);
    expect(written).toEqual([`/reports?kind=year&year=${Y - 1}`]);

    // The server's own words, then the same.
    await v.pick(String(Y - 2));
    await v.answer({ error: 'Failed to make the report' });
    expect(v.alert()).toEqual([`Critical: Failed to make the report. The ${Y - 1} report is still shown.`]);
    expect(v.year()).toBe(String(Y - 1));

    // An answer with no words of its own: said plainly, not blamed on the connection.
    await v.pick(String(Y - 2));
    asked.at(-1)!.answer(json(502, {}));
    await settle();
    expect(v.alert()).toEqual([`Critical: The ${Y - 2} report couldn’t be made. The ${Y - 1} report is still shown.`]);

    // Choosing the year again asks again.
    await v.pick(String(Y - 2));
    await v.answer(made(Y - 2));
    expect(v.alert()).toEqual([]);
    expect(v.heading()).toEqual([`${Y - 2} tax year summary`]);
    expect(written.at(-1)).toBe(`/reports?kind=year&year=${Y - 2}`);
    await v.unmount();
  });

  test('a check the form failed while another report was made is gone once that report is on screen', async () => {
    // Range days that end before they start, kept from the address as a draft.
    const v = await mount(`?kind=year&year=${Y - 1}&start=${Y - 1}-03-01&end=${Y - 1}-02-01`);
    await v.answer(made(Y - 1));
    await v.pick(String(Y - 2));
    await v.press(v.host.findAll((e) => e.getAttribute('role') === 'radio' && e.textContent.trim() === 'Date range')[0]);
    expect(v.alert()).toEqual(['Critical: The range ends before it starts.']);
    await v.answer(made(Y - 2));
    expect(v.heading()).toEqual([`${Y - 2} tax year summary`]);
    expect(v.alert()).toEqual([]);
    await v.unmount();
  });

  test('the first one: no report, no address written, and the field open to any year', async () => {
    const v = await mount('');
    await v.answer({ error: 'Failed to make the report' });
    expect(v.alert()).toEqual(['Critical: Failed to make the report']);
    expect(v.heading()).toEqual([]);
    expect(v.status()).toEqual([]);
    expect(written).toEqual([]);
    expect(v.yearField().getAttribute('disabled')).toBeNull();
    expect(v.year()).toBe('Choose a year');
    expect(v.button('Print or save as PDF')?.getAttribute('disabled')).not.toBeNull();

    await v.pick(String(Y - 1));
    expect(asked.at(-1)!.query.get('year')).toBe(String(Y - 1));
    await v.answer(made(Y - 1));
    expect(v.heading()).toEqual([`${Y - 1} tax year summary`]);
    expect(written).toEqual([`/reports?kind=year&year=${Y - 1}`]);
    await v.unmount();
  });
});

describe('another report chosen while the accountant’s is made', () => {
  test('its answer never takes the address from Runway; back on Accountant, the address names it', async () => {
    const v = await mount('');
    await v.press(v.tab('Runway'));
    expect(written).toEqual(['/reports?report=runway']);
    await v.answer(made(Y - 1));
    expect(written).toEqual(['/reports?report=runway']);
    await v.press(v.tab('Accountant'));
    expect(written.at(-1)).toBe(`/reports?kind=year&year=${Y - 1}`);
    expect(v.reportsAsked()).toBe(1);
    await v.unmount();
  });
});
