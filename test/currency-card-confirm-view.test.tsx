import { afterAll, beforeEach, describe, expect, test } from 'bun:test';
import { installDom, trackRoots, click, fakeClock, type FakeElement } from './mini-dom';

// The Currency card's three buttons that ask first (components/CurrencyCard.tsx):
// Stop converting, a rate's Remove and Remove the damaged settings, each in a
// sheet of its own (components/ConfirmSheet.tsx) rather than in the card.
// Cancel first and with focus, the action last (a primary for Stop
// converting, danger for the two that remove), the request each sends, a
// failure kept in the sheet's footer and never on the card behind it, and
// where focus lands: back on the button after Cancel; once done, with that
// button gone, on Choose a home currency or Add a rate. Used as a person
// would (react-dom/client over test/mini-dom.ts), against a fake server.

const dom = installDom();
type Sent = { url: string; method: string; body: unknown };
const sent: Sent[] = [];
const BTC = { currency: 'BTC', rate: '61000', quote: 'USD', from: null, set_at: '2026-09-01T10:00:00.000Z' };
const USD = { currency: 'USD', rate: '0.92', quote: 'EUR', from: '2026-09-01', set_at: '2026-09-01T10:00:00.000Z' };
const ECB = { date: '2026-09-14', rates: { USD: '1.1551', GBP: '0.85598' }, stale: false, fetch_ok: true };

/** What the fake server holds, and whether its next write fails. */
let server: { home: string | null; own: (typeof BTC | typeof USD)[]; problem: 'unreadable' | null } = { home: 'EUR', own: [], problem: null };
let refuse: string | null = null;
const view = () => ({ home: server.home, own: server.own, problem: server.problem, removable: server.problem === 'unreadable', ecb: ECB });
const answer = (body: unknown, status = 200) => ({ ok: status < 400, status, json: async () => body });

const realFetch = globalThis.fetch;
globalThis.fetch = (async (url: string, init?: { method?: string; body?: string }) => {
  const method = init?.method ?? 'GET';
  sent.push({ url, method, body: init?.body ? JSON.parse(init.body) : null });
  if (url === '/api/currency' && method === 'GET') return answer(view());
  if (method !== 'GET' && refuse) return answer({ error: refuse }, 500);
  if (url === '/api/currency' && method === 'PUT') {
    server.home = JSON.parse(init!.body!).home;
    return answer({ home: server.home });
  }
  if (url === '/api/currency' && method === 'DELETE') {
    server = { home: null, own: [], problem: null };
    return answer({ home: null, own: [], changes: [] });
  }
  if (url.startsWith('/api/currency/rates?') && method === 'DELETE') {
    const currency = new URL(url, 'https://nya.test').searchParams.get('currency');
    server.own = server.own.filter((o) => o.currency !== currency);
    return answer({ own: server.own });
  }
  return answer({}, 404);
}) as unknown as typeof fetch;
afterAll(() => {
  globalThis.fetch = realFetch;
  dom.uninstall();
});

const React = await import('react');
const { act } = React;
for (const k of Object.keys(require.cache)) if (/react-dom[\\/](?:client\.js|cjs[\\/]react-dom-client\.)/.test(k)) delete require.cache[k];
const { createRoot } = trackRoots(require('react-dom/client') as typeof import('react-dom/client'));
const { default: CurrencyCard } = await import('@/components/CurrencyCard');

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const pass = fakeClock();
beforeEach(() => {
  sent.length = 0;
  refuse = null;
});

const classOf = (e: FakeElement) => e.getAttribute('class') ?? '';

async function mount() {
  const host = dom.document.createElement('div');
  dom.document.body.appendChild(host);
  const root = createRoot(host as unknown as HTMLElement);
  act(() => root.render(<CurrencyCard currencies={['USD', 'EUR']} manual={[]} onChanged={() => {}} />));
  await pass(5);
  const body = dom.document.body as unknown as FakeElement;
  const cardEl = () => host.findAll((e) => e.tagName === 'SECTION' && classOf(e).includes('currency-card'))[0]!;
  /** A button on the card, by its words: the `n`th of them. */
  const onCard = (words: string, n = 0) => cardEl().findAll((e) => e.tagName === 'BUTTON' && e.textContent === words)[n] ?? null;
  const dialog = () => body.findAll((e) => e.getAttribute('role') === 'dialog' && e.getAttribute('data-open') === 'true')[0] ?? null;
  const footer = () => dialog()?.findAll((e) => classOf(e) === 'sheet-footer')[0] ?? null;
  const footerButtons = () => footer()!.findAll((e) => e.tagName === 'BUTTON').map((b) => [b.textContent, classOf(b)]);
  const inFooter = (words: string) => footer()!.findAll((e) => e.tagName === 'BUTTON' && e.textContent === words)[0]!;
  /** A press on a card's button, focused first as a tap or a click focuses it. */
  const press = async (b: FakeElement) => {
    b.focus();
    act(() => click(b));
    await pass(5);
  };
  return { cardEl, onCard, dialog, footer, footerButtons, inFooter, press, unmount: () => act(() => root.unmount()) };
}

describe('the Currency card asks first, in a sheet', () => {
  test('Stop converting: Cancel first with focus, a primary that acts; Cancel goes back to the button, done goes to Choose a home currency', async () => {
    server = { home: 'EUR', own: [BTC], problem: null };
    const v = await mount();
    const opener = v.onCard('Stop converting')!;
    await v.press(opener);
    expect(v.dialog()!.getAttribute('aria-label')).toBe('Stop converting');
    expect(v.dialog()!.textContent).toContain('Stop converting your net worth into EUR?');
    expect(v.dialog()!.textContent).toContain('Every figure goes back to its own currency, as before you chose one. Your own rates are kept.');
    expect(v.footerButtons()).toEqual([
      ['Cancel', 'btn secondary'],
      ['Stop converting', 'btn'],
    ]);
    expect(dom.document.activeElement).toBe(v.inFooter('Cancel'));
    // Cancel: nothing sent, and focus back on the button that asked.
    act(() => click(v.inFooter('Cancel')));
    await pass(400);
    expect(v.dialog()).toBeNull();
    expect(sent.filter((s) => s.method !== 'GET')).toEqual([]);
    expect(dom.document.activeElement).toBe(opener);
    // Asked again and confirmed: home currency off, own rates kept.
    await v.press(opener);
    act(() => click(v.inFooter('Stop converting')));
    await pass(400);
    expect(sent.filter((s) => s.method !== 'GET')).toEqual([{ url: '/api/currency', method: 'PUT', body: { home: null } }]);
    expect(v.dialog()).toBeNull();
    expect(v.onCard('Stop converting')).toBeNull();
    expect(dom.document.activeElement).toBe(v.onCard('Choose a home currency'));
    expect(v.cardEl().textContent).toContain('Not converting');
    expect(v.cardEl().textContent).toContain('1 BTC = 61,000 USD');
    v.unmount();
  });

  test('a rate’s Remove: in danger, sends that rate’s removal, and focus goes to Add a rate', async () => {
    server = { home: 'EUR', own: [BTC, USD], problem: null };
    const v = await mount();
    // The second rate's Remove (BTC is first).
    const opener = v.onCard('Remove…', 1)!;
    await v.press(opener);
    expect(v.dialog()!.getAttribute('aria-label')).toBe('Remove your rate for USD');
    expect(v.dialog()!.textContent).toContain('Remove your rate for USD (1 USD = 0.92 EUR, from Sep 1)?');
    expect(v.footerButtons()).toEqual([
      ['Cancel', 'btn secondary'],
      ['Remove', 'btn danger'],
    ]);
    expect(dom.document.activeElement).toBe(v.inFooter('Cancel'));
    act(() => click(v.inFooter('Remove')));
    await pass(400);
    expect(sent.filter((s) => s.method !== 'GET')).toEqual([{ url: '/api/currency/rates?currency=USD', method: 'DELETE', body: null }]);
    expect(v.dialog()).toBeNull();
    expect(v.cardEl().textContent).not.toContain('1 USD = 0.92 EUR');
    expect(v.cardEl().textContent).toContain('1 BTC = 61,000 USD');
    expect(dom.document.activeElement).toBe(v.onCard('Add a rate'));
    v.unmount();
  });

  test('Remove the damaged settings: in danger, sends the removal, and focus goes to Choose a home currency', async () => {
    server = { home: null, own: [], problem: 'unreadable' };
    const v = await mount();
    const opener = v.onCard('Remove the damaged settings…')!;
    await v.press(opener);
    expect(v.dialog()!.getAttribute('aria-label')).toBe('Remove the damaged settings');
    expect(v.dialog()!.textContent).toContain('This can’t be undone.');
    expect(v.footerButtons()).toEqual([
      ['Cancel', 'btn secondary'],
      ['Remove them', 'btn danger'],
    ]);
    expect(dom.document.activeElement).toBe(v.inFooter('Cancel'));
    act(() => click(v.inFooter('Remove them')));
    await pass(400);
    expect(sent.filter((s) => s.method !== 'GET')).toEqual([{ url: '/api/currency', method: 'DELETE', body: null }]);
    expect(v.dialog()).toBeNull();
    expect(dom.document.activeElement).toBe(v.onCard('Choose a home currency'));
    v.unmount();
  });

  test('a failed try stays in the sheet’s footer, critical, named by the action; never on the card; Cancel clears it', async () => {
    server = { home: 'EUR', own: [BTC], problem: null };
    refuse = 'Failed to save the currency';
    const v = await mount();
    const opener = v.onCard('Stop converting')!;
    await v.press(opener);
    act(() => click(v.inFooter('Stop converting')));
    await pass(5);
    expect(v.dialog()).not.toBeNull();
    const note = v.footer()!.findAll((e) => classOf(e) === 'sheet-footer-note')[0]!;
    expect(v.footer()!.childNodes[0]).toBe(note);
    const alert = note.findAll((e) => e.getAttribute('role') === 'alert')[0]!;
    expect(classOf(alert)).toBe('notice critical');
    expect(alert.textContent).toContain('Failed to save the currency');
    expect(v.inFooter('Stop converting').getAttribute('aria-describedby')).toBe(note.getAttribute('id'));
    expect(v.cardEl().textContent).not.toContain('Failed to save the currency');
    // The home currency is as it was.
    expect(v.onCard('Stop converting')).toBe(opener);
    act(() => click(v.inFooter('Cancel')));
    await pass(400);
    expect(v.dialog()).toBeNull();
    expect(v.cardEl().textContent).not.toContain('Failed to save the currency');
    expect(dom.document.activeElement).toBe(opener);
    v.unmount();
  });
});
