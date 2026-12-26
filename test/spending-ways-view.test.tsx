import { afterAll, afterEach, describe, expect, test } from 'bun:test';
import { installDom, trackRoots, click, FakeElement } from './mini-dom';

// The rows under Top spending (components/SpendingWays.tsx, #400), used as a
// person would: each says its answer closed, tag and place open to their bars,
// one of a kind is only a line, and nothing to say is no row.

const dom = installDom();
afterAll(() => dom.uninstall());

const React = await import('react');
const { act } = React;
for (const k of Object.keys(require.cache)) if (/react-dom[\\/](?:client\.js|cjs[\\/]react-dom-client\.)/.test(k)) delete require.cache[k];
const { createRoot } = trackRoots(require('react-dom/client') as typeof import('react-dom/client'));
const { default: SpendingWays, TAGS_SHOWN } = await import('@/components/SpendingWays');
const { setAmountsHidden } = await import('@/lib/format');

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
afterEach(() => setAmountsHidden(false));

type Props = React.ComponentProps<typeof SpendingWays>;
const NAMES = ['Trip', 'Work', 'Gifts', 'Home', 'Pets', 'Car', 'Garden'];
const TAGS = NAMES.map((name) => ({ id: name.toLowerCase(), name, color: 'blue' as const, created_at: '2026-01-01T00:00:00.000Z' }));
/** One transaction for each of the first n tags, $100 for the last up to n x $100 for Trip. */
const tagged = (n: number) => TAGS.slice(0, n).map((t, i) => ({ transaction_id: t.id, date: '2026-10-05', amount: (n - i) * 100, category: 'shopping', transaction_code: null, iso_currency_code: 'USD', tags: [t.id] }));

function mount(props: Partial<Props>) {
  const host = dom.document.createElement('div');
  dom.document.body.appendChild(host);
  const root = createRoot(host as unknown as HTMLElement);
  act(() => root.render(<SpendingWays txns={[]} tags={TAGS} places={[]} online={0} inStore={0} currency="USD" {...props} />));
  const byClass = (c: string) => host.findAll((e) => (e.getAttribute('class') ?? '').split(' ').includes(c));
  return {
    text: () => host.textContent,
    buttons: () => host.findAll((e) => e.tagName === 'BUTTON'),
    names: () => byClass('cat-name').map((e) => e.textContent),
    widths: () => byClass('cat-bar').map((e) => (e.style as unknown as { width: string }).width),
    press: (b: FakeElement) => act(() => click(b)),
    unmount: () => act(() => root.unmount()),
  };
}

const PLACES = [['Austin, TX', 80], ['Rancho Santa Margarita, CA', 20]] as const;

describe('the rows under Top spending', () => {
  test('closed, each says its answer; tag and place open to their bars, one apart from the other', () => {
    const v = mount({ txns: tagged(2), places: PLACES, online: 30, inStore: 70 });
    expect(v.text()).toBe('By tagMost: Trip $200.00By placeMost: Austin, TX $80.00Online or in storeOnline $30.00 · In store $70.00');
    // Online or in store has nothing to open.
    const [tag, place, ...rest] = v.buttons();
    expect(rest).toHaveLength(0);
    expect(tag.getAttribute('aria-expanded')).toBe('false');
    v.press(place);
    expect(place.getAttribute('aria-expanded')).toBe('true');
    expect(tag.getAttribute('aria-expanded')).toBe('false');
    expect(v.names()).toEqual(['Austin, TX', 'Rancho Santa Margarita, CA']);
    expect(v.widths()).toEqual(['100%', '25%']);
    v.press(place);
    expect(v.names()).toEqual([]);
    v.unmount();
  });

  test('one tag or one place is a line, not a chart; none, or a tag since deleted, is no row', () => {
    const one = mount({ txns: tagged(1), places: PLACES.slice(0, 1) });
    expect(one.text()).toBe('By tagTrip $100.00By placeAustin, TX $80.00');
    expect(one.buttons()).toHaveLength(0);
    one.unmount();
    const gone = mount({ txns: tagged(1), tags: [], online: 5 });
    expect(gone.text()).toBe('Online or in storeOnline $5.00 · In store $0.00');
    gone.unmount();
    const none = mount({});
    expect(none.text()).toBe('');
    none.unmount();
  });

  test('five tags, then Show all; exactly five need no button', () => {
    const v = mount({ txns: tagged(7) });
    v.press(v.buttons()[0]);
    expect(v.names()).toEqual(NAMES.slice(0, TAGS_SHOWN));
    const more = v.buttons()[1];
    expect(more.textContent).toBe('Show all 7');
    v.press(more);
    expect(v.names()).toEqual(NAMES);
    expect(more.textContent).toBe('Show the top 5');
    v.press(more);
    expect(v.names()).toHaveLength(TAGS_SHOWN);
    v.unmount();
    const five = mount({ txns: tagged(5) });
    five.press(five.buttons()[0]);
    expect(five.names()).toHaveLength(5);
    expect(five.buttons()).toHaveLength(1);
    five.unmount();
  });

  test('a transaction with two tags counts under each, and the open row says so for any period', () => {
    const txns = [{ ...tagged(1)[0], tags: ['trip', 'work'] }];
    const v = mount({ txns });
    v.press(v.buttons()[0]);
    expect(v.text()).toContain('A transaction with more than one tag counts under each, so these can add up to more than you spent.');
    v.unmount();
    const plain = mount({ txns: tagged(2) });
    plain.press(plain.buttons()[0]);
    expect(plain.text()).not.toContain('more than one tag');
    plain.unmount();
  });

  test('hidden amounts are masked in every row, open or closed', () => {
    setAmountsHidden(true);
    const v = mount({ txns: tagged(2), places: PLACES, online: 30, inStore: 70 });
    for (const b of v.buttons()) v.press(b);
    expect(v.text()).toContain('$••••');
    expect(v.text()).not.toMatch(/\$\d|\d\.\d\d/);
    v.unmount();
  });
});
