import { afterAll, describe, expect, test } from 'bun:test';
import { installDom, trackRoots, click, FakeElement, FakeEvent } from './mini-dom';
import { categoriesFor } from './category-fixture';

// Spending's one period (rollout phase 5c,
// docs/design/information-architecture.md#activity), used as a person would
// (react-dom/client over test/mini-dom.ts): chips set its length, the bar's
// month (or a column of Net by month) its end, and every card sums it. A pick
// from the cash flow lists the period's rows on Transactions, which stays on
// the bar's month.

const dom = installDom();
afterAll(() => dom.uninstall());

const React = await import('react');
const { act } = React;
for (const k of Object.keys(require.cache)) if (/react-dom[\\/](?:client\.js|cjs[\\/]react-dom-client\.)/.test(k)) delete require.cache[k];
const { createRoot } = trackRoots(require('react-dom/client') as typeof import('react-dom/client'));
const { default: MonthBreakdown } = await import('@/components/MonthBreakdown');
const { localDate, localMonth } = await import('@/lib/local-date');
const { addMonths } = await import('@/lib/rollover');
const { periodCaption, periodEnding } = await import('@/lib/cash-flow');
const { formatMoney, setAmountsHidden, signedMoney } = await import('@/lib/format');
const { textWidth } = await import('@/lib/sankey');
type Txn = import('@/components/MonthBreakdown').Txn;

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

// The pick's effect scrolls the list into view; the fake DOM has no layout.
(FakeElement.prototype as unknown as { scrollIntoView: () => void }).scrollIntoView = () => {};

const today = localDate();
const month = localMonth();
const back = (n: number) => addMonths(month, -n);
const { taxonomy } = categoriesFor({ groceries: 700 }, { words: ['groceries', 'income'], groups: { groceries: 'Food' } });

let n = 0;
const row = (date: string, name: string, amount: number, category: string | null): Txn =>
  ({
    transaction_id: `p${++n}`,
    date,
    name,
    amount,
    pending: false,
    account_name: 'Checking',
    institution_name: 'Chase',
    category,
    iso_currency_code: 'USD',
    vendor_key: name.toLowerCase(),
    logo_url: null,
    category_icon_url: null,
    subcategory: null,
    category_confidence: null,
    transaction_code: null,
    payment_channel: 'in store',
    datetime: null,
    website: null,
    check_number: null,
    account_owner: null,
    city: 'Austin',
    region: 'TX',
    counterparty: null,
    payment_processor: null,
    payment_reference: null,
  }) as Txn;

// Groceries in each of four months, so each length sums a different total.
const ROWS: Txn[] = [
  row(`${month}-01`, 'ACME CORP', -3100, 'income'),
  row(`${month}-01`, 'Whole Foods', 400, 'groceries'),
  row(`${back(1)}-10`, 'Trader Joes', 200, 'groceries'),
  { ...row(`${back(2)}-10`, 'Farmers market', 20, 'groceries'), tags: ['food'] },
  row(`${back(3)}-10`, 'Corner shop', 7, 'groceries'),
];

type Props = Partial<React.ComponentProps<typeof MonthBreakdown>>;
function mount(props: Props = {}) {
  const host = dom.document.createElement('div');
  dom.document.body.appendChild(host);
  const root = createRoot(host as unknown as HTMLElement);
  const render = (p: Props) =>
    act(() =>
      root.render(<MonthBreakdown txns={ROWS} notes={[]} loading={false} taxonomy={taxonomy} onRecategorize={() => {}} onRename={() => {}} segment="spending" {...p} />)
    );
  let shown: Props = props;
  render(shown);
  const all = (test: (e: FakeElement) => boolean) => host.findAll(test);
  const radios = () => all((e) => e.getAttribute('role') === 'radio');
  const chip = (label: string) => radios().find((e) => e.textContent === label)!;
  return {
    host,
    all,
    rerender: (p: Props) => render((shown = { ...shown, ...p })),
    group: () => all((e) => e.getAttribute('role') === 'radiogroup')[0] ?? null,
    radios,
    chip,
    checked: () => radios().filter((e) => e.getAttribute('aria-checked') === 'true').map((e) => e.textContent),
    // The In / Out / Net strip's Out (components/MonthFigures.tsx), as the totals sum it.
    out: () => all((e) => e.getAttribute('class') === 'summary-row')[0]?.findAll((e) => (e.getAttribute('class') ?? '').startsWith('summary-value'))[1]?.textContent ?? null,
    text: () => host.textContent,
    button: (label: string) => all((e) => e.getAttribute('aria-label') === label)[0],
    unmount: () => act(() => root.unmount()),
  };
}

const key = (el: FakeElement, k: string) => {
  const e = new FakeEvent('keydown');
  e.key = k;
  act(() => {
    el.dispatchEvent(e);
  });
};

const caption = (key: Parameters<typeof periodEnding>[0], end = month) => periodCaption(periodEnding(key, end), today);
const money = (v: number) => formatMoney(v, 'USD');
// Money out, as the strip over the panel writes it: with its minus.
const spent = (v: number) => signedMoney(-v, 'USD');

describe('Spending’s period', () => {
  test('four lengths as a labelled radio group of the underline switch, 1M first; the cash flow has no control of its own', () => {
    const v = mount();
    expect(v.radios().map((e) => e.textContent)).toEqual(['1M', '3M', '12M', 'YTD']);
    // Names start with the words shown (WCAG 2.5.3), then say them in full.
    expect(v.radios().map((e) => e.getAttribute('aria-label'))).toEqual(['1M, 1 month', '3M, 3 months', '12M, 12 months', 'YTD, year to date']);
    // The underline switch, across the width as every switch is.
    expect(v.group()!.getAttribute('class')).toBe('segmented spending-period');
    expect(v.checked()).toEqual(['1M']);
    const longName = new Date(`${month}-01T00:00:00`).toLocaleDateString(undefined, { month: 'long', year: 'numeric' });
    expect(v.group()!.getAttribute('aria-label')).toBe(`Period ending ${longName}`);
    expect(v.radios().map((e) => e.getAttribute('tabindex'))).toEqual(['0', '-1', '-1', '-1']);
    // The only list is the bar's month (components/MonthStepper.tsx).
    expect(v.all((e) => e.tagName === 'SELECT' && (e.parentNode as FakeElement | null)?.getAttribute('class') !== 'month-stepper-name')).toHaveLength(0);
    v.unmount();
  });

  test('every card sums the period: a longer one counts the months before', () => {
    const v = mount({ tags: [{ id: 'food', name: 'Food run', color: 'blue', created_at: '2026-01-01T00:00:00.000Z' }] });
    expect(v.out()).toBe(spent(400));
    act(() => click(v.chip('3M')));
    expect(v.checked()).toEqual(['3M']);
    expect(v.out()).toBe(spent(620));
    // Each card says the period it sums, and so does the strip over them,
    // now that it is longer than the bar's month.
    const three = caption('last-3-months');
    const [strip] = v.all((e) => e.getAttribute('class') === 'month-figures');
    expect(strip.findAll((e) => e.getAttribute('class') === 'month-figures-caption')[0]?.textContent).toBe(`In and out, ${three}`);
    for (const card of ['Income vs spend', 'Top spending']) {
      const [header] = v.all((e) => e.getAttribute('class') === 'inst-header' && e.textContent.startsWith(card));
      expect([card, header?.textContent.includes(three)]).toEqual([card, true]);
    }
    // The rows under Top spending sum what its header names.
    expect(v.text()).toContain(`By tagFood run ${money(20)}`);
    expect(v.text()).toContain(`By placeAustin, TX ${money(620)}`);
    expect(v.text()).toContain(`In store ${money(620)}`);
    // Income vs spend runs from the period's first day.
    const [chart] = v.all((e) => (e.getAttribute('class') ?? '').split(' ').includes('chart-svg'));
    const first = new Date(`${back(2)}-01T12:00:00Z`).toLocaleDateString(undefined, { month: 'short', day: 'numeric', timeZone: 'UTC', ...(back(2).slice(0, 4) !== today.slice(0, 4) ? { year: 'numeric' as const } : {}) });
    expect(chart.getAttribute('aria-label')).toContain(`for ${first} to`);
    act(() => click(v.chip('12M')));
    expect(v.out()).toBe(spent(627));
    v.unmount();
  });

  test('the arrow keys move between the lengths and choose as they go', () => {
    const v = mount();
    key(v.chip('1M'), 'ArrowRight');
    expect(v.checked()).toEqual(['3M']);
    expect(dom.document.activeElement).toBe(v.chip('3M'));
    key(v.chip('3M'), 'ArrowDown');
    expect(v.checked()).toEqual(['12M']);
    key(v.chip('12M'), 'End');
    expect(v.checked()).toEqual(['YTD']);
    key(v.chip('YTD'), 'ArrowUp');
    expect(v.checked()).toEqual(['12M']);
    key(v.chip('12M'), 'Home');
    expect(v.checked()).toEqual(['1M']);
    v.unmount();
  });

  test('the bar’s month ends the period and keeps its length; so does a column of Net by month', () => {
    const v = mount();
    act(() => click(v.chip('3M')));
    act(() => click(v.button('Earlier month')));
    expect(v.checked()).toEqual(['3M']);
    // Last month and the two before it: no Whole Foods.
    expect(v.out()).toBe(spent(227));
    expect(v.text()).toContain(caption('last-3-months', back(1)));
    // Net by month: the end month pressed, the others in the period marked.
    const cols = () => v.all((e) => (e.getAttribute('class') ?? '').startsWith('trend-col'));
    const pressed = () => cols().filter((e) => e.getAttribute('aria-pressed') === 'true').length;
    expect(pressed()).toBe(1);
    expect(cols().filter((e) => e.getAttribute('class') === 'trend-col in-period')).toHaveLength(2);
    // A column moves the end, as the arrows do.
    act(() => click(cols()[cols().length - 1]));
    expect(v.checked()).toEqual(['3M']);
    expect(v.out()).toBe(spent(620));
    expect(pressed()).toBe(1);
    v.unmount();
  });

  test('Net by month’s columns are as wide as the widest month’s compact signed figure at 12px; hidden, the same whatever the figures are', () => {
    const column = (rows: Txn[]) => {
      const v = mount({ txns: rows });
      const [trend] = v.all((e) => e.getAttribute('class') === 'trend-row');
      const px = (trend.style as unknown as { getPropertyValue: (k: string) => string }).getPropertyValue('--trend-col');
      const labels = v.all((e) => e.getAttribute('class') === 'trend-val').map((e) => e.textContent);
      v.unmount();
      return { px, labels };
    };
    const usd = column(ROWS);
    expect(usd.px).toMatch(/^\d+px$/);
    // Compact signed labels (+$1.2K, −$450) fit inside their column width.
    expect(usd.labels.length).toBeGreaterThan(0);
    for (const s of usd.labels) {
      expect(s).toMatch(/^(?:[+\u2212])?\$\d+(?:\.\d+)?[KMB]?$/);
      expect(parseInt(usd.px, 10)).toBeGreaterThanOrEqual(textWidth(s, 12));
    }
    // Sub-$1,000 fractional nets round to whole currency units, and a tiny
    // negative net rounding to zero omits the leading +.
    const fractional = column([
      row(`${back(0)}-02`, 'Pay', -608.69, 'income'),
      row(`${back(1)}-02`, 'Pay', -100, 'income'),
      row(`${back(1)}-03`, 'Shop', 100.3, 'food and drink'),
    ]);
    expect(fractional.labels).toContain('+$609');
    expect(fractional.labels).toContain('$0');
    expect(fractional.labels).not.toContain('+$608.7');
    expect(fractional.labels).not.toContain('+$0');
    // While amounts are hidden every label is the same mask, so the
    // columns say nothing of a figure's size.
    setAmountsHidden(true);
    try {
      expect(column(ROWS.map((t) => ({ ...t, amount: t.amount * 100 }))).px).toBe(column(ROWS).px);
      const hiddenZero = column([
        row(`${back(0)}-02`, 'Pay', -608.69, 'income'),
        row(`${back(1)}-02`, 'Pay', -100, 'income'),
        row(`${back(1)}-03`, 'Shop', 100.3, 'food and drink'),
      ]);
      expect(hiddenZero.px).toBe(column(ROWS).px);
      expect(hiddenZero.labels).toEqual(['−$••••hidden', '+$••••hidden']);
    } finally {
      setAmountsHidden(false);
    }
  });

  test('a pick lists the period’s rows on Transactions, which stays on the month; choosing a length ends it', () => {
    let segment = 'spending' as 'spending' | 'transactions';
    const v = mount({ onSegment: (s) => v.rerender({ segment: (segment = s as typeof segment) }) });
    act(() => click(v.chip('3M')));
    const [groceries] = v.all((e) => e.getAttribute('class') === 'cash-flow-show' && e.textContent.startsWith('Groceries'));
    act(() => click(groceries));
    expect(segment).toBe('transactions');
    const [shown] = v.all((e) => e.getAttribute('class') === 'flow-shown');
    expect(shown.textContent).toContain(caption('last-3-months'));
    expect(v.text()).toContain('Farmers market');
    expect(v.text()).not.toContain('Corner shop');
    // Transactions' own figures are still the month's.
    expect(v.out()).toBe(spent(400));
    // Back on Spending, the length is kept; choosing one ends the pick.
    v.rerender({ segment: 'spending' });
    expect(v.checked()).toEqual(['3M']);
    act(() => click(v.chip('1M')));
    v.rerender({ segment: 'transactions' });
    expect(v.all((e) => e.getAttribute('class') === 'flow-shown')).toHaveLength(0);
    v.unmount();
  });

  test('without categories, the In / Out / Net card sums the period and says what may be missing from it', () => {
    const v = mount({ taxonomy: null, notes: ['Your rules couldn’t be read'] });
    act(() => click(v.chip('3M')));
    expect(v.out()).toBe(spent(620));
    expect(v.text()).toContain('Your rules couldn’t be read.');
    // With categories, the cash flow says it, and the card doesn't again.
    v.rerender({ taxonomy });
    expect(v.text().split('Your rules couldn’t be read').length - 1).toBe(1);
    v.unmount();
  });

  test('top of Spending shows a compact Reports quick link beside the period selector', () => {
    const v = mount();
    const [topRow] = v.all((e) => e.getAttribute('class') === 'spending-top-row');
    expect(topRow).toBeTruthy();
    const [link] = topRow.findAll((e) => e.tagName === 'A' && e.getAttribute('href') === '/reports');
    expect(link?.textContent).toBe('Reports');
    v.unmount();
  });
});
