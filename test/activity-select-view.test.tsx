import { afterAll, describe, expect, test } from 'bun:test';
import { installDom, trackRoots, click, type, FakeElement, FakeEvent } from './mini-dom';
import { categoriesFor } from './category-fixture';

// Selecting transactions on Activity's Transactions, for a change to many at
// once (the bulk actions canvas, boards A1 to A4 and D3; components/txn-select.ts),
// used as a person would (react-dom/client over test/mini-dom.ts): a box on
// each row that can take one and Select all over them, the bar while any is
// selected, Shift+click for a range, and what clears it and where focus goes.

const dom = installDom();
afterAll(() => dom.uninstall());

const React = await import('react');
const { act } = React;
for (const k of Object.keys(require.cache)) if (/react-dom[\\/](?:client\.js|cjs[\\/]react-dom-client\.)/.test(k)) delete require.cache[k];
const { createRoot } = trackRoots(require('react-dom/client') as typeof import('react-dom/client'));
const { default: MonthBreakdown } = await import('@/components/MonthBreakdown');
const { localMonth } = await import('@/lib/local-date');
const { formatDay } = await import('@/lib/format');
const { setHideAmounts } = await import('@/components/hide-amounts');
const { MANUAL_TXN_PREFIX } = await import('@/lib/manual-txn-input');
type Txn = import('@/components/MonthBreakdown').Txn;

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const month = localMonth();
const earlier = (() => {
  const [y, m] = month.split('-').map(Number);
  return m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, '0')}`;
})();
const { taxonomy } = categoriesFor({ groceries: 700 }, { words: ['groceries', 'income'], groups: { groceries: 'Food' } });

let n = 0;
const row = (name: string, amount: number, over: Partial<Txn> = {}): Txn =>
  ({
    transaction_id: `t${++n}`,
    date: `${month}-05`,
    name,
    amount,
    pending: false,
    account_name: 'Checking',
    institution_name: 'Chase',
    category: 'groceries',
    iso_currency_code: 'USD',
    vendor_key: name.toLowerCase(),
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
    ...over,
  }) as Txn;

const ROWS: Txn[] = [
  row('Whole Foods', 41.3),
  row('Blue Bottle', 4.5),
  row('Hardware store', 120),
  row('Last month', 9, { date: `${earlier}-10` }),
];

type Props = Partial<React.ComponentProps<typeof MonthBreakdown>>;
function mount(props: Props = {}) {
  const host = dom.document.createElement('div');
  dom.document.body.appendChild(host);
  const root = createRoot(host as unknown as HTMLElement);
  let last: Props = props;
  const render = (p: Props = last) => {
    last = p;
    act(() =>
      root.render(<MonthBreakdown txns={ROWS} notes={[]} loading={false} taxonomy={taxonomy} onRecategorize={() => {}} onRename={() => {}} {...p} />)
    );
  };
  render(props);
  const all = (t: (e: FakeElement) => boolean) => host.findAll(t);
  const boxes = () => all((e) => e.tagName === 'INPUT' && e.getAttribute('type') === 'checkbox' && (e.getAttribute('aria-label') ?? '').startsWith('Select ') && !(e.getAttribute('aria-label') ?? '').startsWith('Select all'));
  const box = (name: string) => boxes().find((e) => e.getAttribute('aria-label')!.startsWith(`Select ${name},`)) ?? null;
  const selectAll = () => all((e) => e.tagName === 'INPUT' && (e.getAttribute('aria-label') ?? '').startsWith('Select all'))[0] ?? null;
  const bar = () => all((e) => e.getAttribute('role') === 'region' && e.getAttribute('aria-label') === 'Selected transactions')[0] ?? null;
  const list = () => all((e) => e.tagName === 'UL' && (e.getAttribute('class') ?? '').includes('txn-list'))[0] ?? null;
  const rowOf = (name: string) => box(name)?.parentNode?.parentNode as FakeElement | undefined;
  const status = () => all((e) => e.getAttribute('role') === 'status' && e.getAttribute('class') === 'visually-hidden' && e.tagName === 'P')[0]?.textContent ?? null;
  const toggle = (el: FakeElement, shift = false) =>
    act(() => {
      el.checked = !el.checked;
      el.dispatchEvent(Object.assign(new FakeEvent('click'), { shiftKey: shift }));
    });
  const button = (label: string) => all((e) => e.tagName === 'BUTTON' && (e.getAttribute('aria-label') === label || e.textContent === label))[0] ?? null;
  return { host, render, all, boxes, box, selectAll, bar, list, rowOf, status, toggle, button, unmount: () => act(() => root.unmount()) };
}

/** Lets a frame pass (focus moves in one). */
const frame = () => act(async () => void (await new Promise((r) => setTimeout(r, 5))));

describe('where it starts (A1)', () => {
  test('a box on each row and Select all over them, named for the row; no bar; the logo shows', () => {
    const v = mount();
    expect(v.selectAll()!.getAttribute('aria-label')).toBe('Select all 3 listed');
    expect(v.boxes().map((e) => e.getAttribute('aria-label'))).toEqual([
      `Select Whole Foods, ${formatDay(`${month}-05`)}, −$41.30`,
      `Select Blue Bottle, ${formatDay(`${month}-05`)}, −$4.50`,
      `Select Hardware store, ${formatDay(`${month}-05`)}, −$120.00`,
    ]);
    expect(v.bar()).toBeNull();
    expect(v.list()!.getAttribute('class')).toBe('list-rows txn-list');
    // The box is beside the row's button, never inside it, and the button still opens the sheet.
    const li = v.rowOf('Whole Foods')!;
    expect(li.tagName).toBe('LI');
    expect((li.childNodes as FakeElement[]).map((c) => c.tagName)).toEqual(['LABEL', 'BUTTON']);
    expect(li.findAll((e) => e.tagName === 'BUTTON')[0].findAll((e) => e.tagName === 'INPUT').length).toBe(0);
    v.unmount();
  });

  test('with amounts hidden a box says which row, never an amount or its mask', () => {
    act(() => void setHideAmounts(true, null));
    try {
      const v = mount();
      expect(v.boxes().map((e) => e.getAttribute('aria-label'))).toEqual(['Whole Foods', 'Blue Bottle', 'Hardware store'].map((m) => `Select ${m}, ${formatDay(`${month}-05`)}`));
      v.unmount();
    } finally {
      act(() => void setHideAmounts(false, null));
    }
  });
});

describe('selected (A2, A3)', () => {
  test('a row selected: its row marked, every box shown, Select all says some, the bar counts it', () => {
    const v = mount();
    v.toggle(v.box('Blue Bottle')!);
    expect(v.rowOf('Blue Bottle')!.getAttribute('class')).toBe('txn-select-row on');
    expect(v.rowOf('Whole Foods')!.getAttribute('class')).toBe('txn-select-row');
    expect(v.list()!.getAttribute('class')).toBe('list-rows txn-list selecting');
    expect(v.selectAll()!.getAttribute('aria-label')).toBe('Select all 3 listed, 1 selected');
    expect((v.selectAll() as unknown as { indeterminate?: boolean }).indeterminate).toBe(true);
    const bar = v.bar()!;
    expect(bar.textContent).toBe('1 selected');
    expect(bar.findAll((e) => e.tagName === 'BUTTON').map((e) => e.getAttribute('aria-label'))).toEqual(['Clear selection']);
    // Taking it off again: no bar.
    v.toggle(v.box('Blue Bottle')!);
    expect(v.bar()).toBeNull();
    v.unmount();
  });

  test('Select all takes every row that can be, and with all of them, none', () => {
    const v = mount();
    v.toggle(v.selectAll()!);
    expect(v.bar()!.textContent).toBe('3 selected');
    expect(v.selectAll()!.getAttribute('aria-label')).toBe('Select all 3 listed, 3 selected');
    expect(v.selectAll()!.checked).toBe(true);
    v.toggle(v.selectAll()!);
    expect(v.bar()).toBeNull();
    v.unmount();
  });

  test('Shift+click takes the range from the last one clicked, from the label as a pointer does', () => {
    const v = mount();
    v.toggle(v.box('Whole Foods')!);
    const label = v.box('Hardware store')!.parentNode as FakeElement;
    act(() => void label.dispatchEvent(Object.assign(new FakeEvent('mousedown'), { shiftKey: true })));
    v.toggle(v.box('Hardware store')!);
    expect(v.bar()!.textContent).toBe('3 selected');
    // And off again, the same way.
    v.toggle(v.box('Whole Foods')!, true);
    expect(v.bar()).toBeNull();
    v.unmount();
  });

  test('a Shift held on a press that never clicked is forgotten at the next key; Shift+Space takes a range', () => {
    const v = mount();
    v.toggle(v.box('Whole Foods')!);
    const label = v.box('Hardware store')!.parentNode as FakeElement;
    act(() => void label.dispatchEvent(Object.assign(new FakeEvent('mousedown'), { shiftKey: true })));
    // Space on another box, no Shift: just that one.
    const key = (el: FakeElement, shiftKey: boolean) => act(() => void el.dispatchEvent(Object.assign(new FakeEvent('keydown'), { key: ' ', shiftKey })));
    key(v.box('Hardware store')!, false);
    v.toggle(v.box('Hardware store')!);
    expect(v.bar()!.textContent).toBe('2 selected');
    expect(v.box('Blue Bottle')!.checked).toBe(false);
    // Shift+Space from Hardware store back to Whole Foods: off, the three of them.
    key(v.box('Whole Foods')!, true);
    v.toggle(v.box('Whole Foods')!);
    expect(v.bar()).toBeNull();
    v.unmount();
  });

  test('the last one clicked in another month is no start for a range', () => {
    const v = mount();
    v.toggle(v.box('Whole Foods')!);
    act(() => click(v.button('Earlier month')!));
    act(() => click(v.button('Later month')!));
    v.toggle(v.box('Hardware store')!, true);
    expect(v.bar()!.textContent).toBe('1 selected');
    v.unmount();
  });
});

describe('what can be selected (A4)', () => {
  test('a pending row, an IOU’s row and a group’s row have no box; a row typed in and an excluded one do', () => {
    const rows = [
      row('Coffee', 5),
      row('Trader Joe’s', 30, { pending: true }),
      row('Farmers market', 12, { transaction_id: `${MANUAL_TXN_PREFIX}0123456789abcdef`, source: 'manual' } as Partial<Txn>),
      row('Airbnb', 300, { excluded: true }),
      row('Dinner with Sam', -20, { transaction_id: 'iou:i1', shared_iou: { item: {} } as never }),
      row('Trip to Lisbon', 150, { transaction_id: 'group:g1', group_members: [row('TAP Air Portugal', 100), row('Hotel Lisboa', 50)] }),
    ];
    const v = mount({ txns: rows });
    expect(v.boxes().map((e) => e.getAttribute('aria-label')!.split(',')[0])).toEqual(['Select Coffee', 'Select Farmers market', 'Select Airbnb']);
    expect(v.selectAll()!.getAttribute('aria-label')).toBe('Select all 3 that can be');
    // A row with no box keeps its logo in its button, the whole row its target.
    const title = (name: string) => v.all((e) => e.getAttribute('class') === 'list-row-title' && e.textContent.startsWith(name))[0];
    for (const name of ['Trader Joe’s', 'Dinner with Sam', 'Trip to Lisbon']) {
      const li = title(name).parentNode!.parentNode!.parentNode as FakeElement;
      expect([name, li.tagName, li.getAttribute('class')]).toEqual([name, 'LI', null]);
      expect([name, (li.childNodes as FakeElement[]).length]).toEqual([name, 1]);
      expect(li.findAll((e) => (e.getAttribute('class') ?? '').startsWith('txn-logo')).length).toBe(1);
    }
    v.unmount();
  });

  test('nothing to select: no Select all, its place held so the title doesn’t move', () => {
    const v = mount({ txns: [row('Trader Joe’s', 30, { pending: true })] });
    expect(v.selectAll()).toBeNull();
    const header = v.all((e) => e.getAttribute('class') === 'card-header txn-list-header')[0];
    const first = header.childNodes[0] as FakeElement;
    expect([first.tagName, first.getAttribute('class'), first.getAttribute('aria-hidden')]).toEqual(['SPAN', 'txn-select-all', 'true']);
    v.unmount();
  });
});

describe('leaving (D3) and what clears it', () => {
  test('×: the selection goes, a screen reader hears so, and focus goes to Select all', async () => {
    const v = mount();
    v.toggle(v.box('Whole Foods')!);
    v.toggle(v.box('Blue Bottle')!);
    act(() => click(v.button('Clear selection')!));
    await frame();
    expect(v.bar()).toBeNull();
    expect(v.boxes().every((e) => !e.checked)).toBe(true);
    expect(v.status()).toBe('Selection cleared.');
    expect(dom.document.activeElement).toBe(v.selectAll());
    // Selecting again says how many, as each change does, the first too.
    v.toggle(v.box('Whole Foods')!);
    expect(v.status()).toBe('1 selected');
    v.toggle(v.box('Blue Bottle')!);
    expect(v.status()).toBe('2 selected');
    v.unmount();
  });

  test('Escape in the list clears it and leaves focus on the box; Escape in the bar moves focus to Select all', async () => {
    const v = mount();
    const escape = (el: FakeElement) => act(() => void el.dispatchEvent(Object.assign(new FakeEvent('keydown'), { key: 'Escape' })));
    v.toggle(v.box('Whole Foods')!);
    act(() => v.box('Whole Foods')!.focus());
    escape(v.box('Whole Foods')!);
    await frame();
    expect(v.bar()).toBeNull();
    expect(v.status()).toBe('Selection cleared.');
    expect(dom.document.activeElement).toBe(v.box('Whole Foods')!);

    v.toggle(v.box('Blue Bottle')!);
    escape(v.button('Clear selection')!);
    await frame();
    expect(v.bar()).toBeNull();
    expect(v.status()).toBe('Selection cleared.');
    v.unmount();
  });

  test('a search that takes a row out of the list takes it out of the selection, for good', () => {
    const v = mount();
    v.toggle(v.selectAll()!);
    const search = v.all((e) => e.tagName === 'INPUT' && e.getAttribute('type') === 'search')[0];
    act(() => type(search, 'whole'));
    expect(v.bar()!.textContent).toBe('1 selected');
    act(() => type(search, ''));
    expect(v.bar()!.textContent).toBe('1 selected');
    expect(v.box('Whole Foods')!.checked).toBe(true);
    expect(v.box('Blue Bottle')!.checked).toBe(false);
    v.unmount();
  });

  test('another month or segment clears it; the list read again keeps it', () => {
    const v = mount();
    v.toggle(v.box('Whole Foods')!);
    // Read again (a skeleton while it loads): nothing is taken out.
    v.render({ loading: true });
    v.render({ loading: false });
    expect(v.bar()!.textContent).toBe('1 selected');

    act(() => click(v.button('Spending')!));
    act(() => click(v.button('Transactions')!));
    expect(v.bar()).toBeNull();
    expect(v.box('Whole Foods')!.checked).toBe(false);

    v.toggle(v.box('Whole Foods')!);
    act(() => click(v.button('Earlier month')!));
    expect(v.bar()).toBeNull();
    expect(v.boxes().map((e) => e.getAttribute('aria-label')!.split(',')[0])).toEqual(['Select Last month']);
    v.unmount();
  });

  test('focus that has left the bar stays where it went when the bar goes, though the bar never heard it leave', async () => {
    const v = mount();
    v.toggle(v.box('Blue Bottle')!);
    const clear = v.button('Clear selection')!;
    act(() => {
      clear.focus();
      clear.dispatchEvent(new FakeEvent('focusin'));
    });
    // A press on the page's blank: focus leaves with no relatedTarget.
    act(() => void clear.dispatchEvent(new FakeEvent('focusout')));
    const search = v.all((e) => e.tagName === 'INPUT' && e.getAttribute('type') === 'search')[0];
    act(() => search.focus());
    act(() => type(search, 'whole'));
    await frame();
    expect(v.bar()).toBeNull();
    expect(dom.document.activeElement).toBe(search);
    v.unmount();
  });

  test('the bar gone while focus is in it (its last row filtered out): focus to Select all, not to nothing', async () => {
    const v = mount();
    v.toggle(v.box('Blue Bottle')!);
    const clear = v.button('Clear selection')!;
    act(() => {
      clear.focus();
      clear.dispatchEvent(new FakeEvent('focusin'));
      clear.dispatchEvent(new FakeEvent('focus', false));
    });
    const search = v.all((e) => e.tagName === 'INPUT' && e.getAttribute('type') === 'search')[0];
    act(() => type(search, 'whole'));
    await frame();
    expect(v.bar()).toBeNull();
    expect(dom.document.activeElement).toBe(v.selectAll());
    v.unmount();
  });
});
