import { afterAll, describe, expect, test } from 'bun:test';
import { installDom, trackRoots, click, type FakeElement } from './mini-dom';
import { categoriesFor } from './category-fixture';

// Settings, Transactions, Defaults (components/VendorDefaultsCard.tsx): a
// card titled Defaults with a count badge, one line of helper and the rest
// behind Why, each merchant's default a row with Clear beside it (never
// inside it), and, when the defaults can't be read, a caution that keeps its
// words; when their bytes are damaged, Remove asks in a sheet first: Cancel
// (with focus) then the danger button, a refusal kept in the sheet's footer,
// and once done the list read again with focus on the card's title. Used as
// a person would (react-dom/client over test/mini-dom.ts).

const dom = installDom();
const realFetch = globalThis.fetch;
afterAll(() => {
  globalThis.fetch = realFetch;
  dom.uninstall();
});

const React = await import('react');
const { act } = React;
// React's client reads what the document supports once, when it loads.
for (const k of Object.keys(require.cache)) if (/react-dom[\\/](?:client\.js|cjs[\\/]react-dom-client\.)/.test(k)) delete require.cache[k];
const { createRoot } = trackRoots(require('react-dom/client') as typeof import('react-dom/client'));
const { default: VendorDefaultsCard } = await import('@/components/VendorDefaultsCard');
const { defaultListWords } = await import('@/components/review-text');
const { formatDay } = await import('@/lib/format');
const { localDate } = await import('@/lib/local-date');

const { taxonomy } = categoriesFor({}, { words: ['groceries', 'coffee'] });
const cat = (name: string) => taxonomy.categories.find((c) => c.name === name)!.id;
const today = localDate();

type Shown = { id: string; name: string; category_id: string; since: string; agree: number; set_at: string };
const COSTCO: Shown = { id: 'v1', name: 'Costco', category_id: cat('groceries'), since: today, agree: 3, set_at: `${today}T09:00:00.000Z` };
const BLUE: Shown = { id: 'v2', name: 'Blue Bottle', category_id: cat('coffee'), since: today, agree: 2, set_at: `${today}T09:00:00.000Z` };

const body = () => dom.document.body;
const classOf = (e: FakeElement) => (e.getAttribute('class') ?? '').split(' ');
const has = (cls: string) => (e: FakeElement) => classOf(e).includes(cls);
const dialog = (title: string) => body().findAll((e) => e.getAttribute('role') === 'dialog' && e.getAttribute('aria-label') === title)[0] ?? null;
const footerOf = (d: FakeElement | null) => d?.findAll(has('sheet-footer'))[0] ?? null;
const buttons = (within: FakeElement | null) => (within?.findAll((e) => e.tagName === 'BUTTON') ?? []).map((b) => [b.textContent, b.getAttribute('class')]);
const button = (within: FakeElement | null, words: string) => within?.findAll((e) => e.tagName === 'BUTTON' && e.textContent.trim() === words)[0] ?? null;
const focused = () => dom.document.activeElement;
/** The card itself: its sheet is drawn beside it. */
const cardOf = (host: FakeElement) => host.findAll((e) => e.getAttribute('class') === 'card stack')[0]!;
const settle = async () => {
  for (let i = 0; i < 3; i++) await act(async () => void (await new Promise((r) => setTimeout(r, 5))));
};
const press = async (el: FakeElement | null | undefined) => {
  if (!el) throw new Error('nothing to press');
  await act(async () => click(el));
  await settle();
};
/** Past the sheet's slide-out, when focus is handed back. */
const slideOut = () => act(async () => void (await new Promise((r) => setTimeout(r, 300))));

/** The server, as each test sets it: what GET answers, and each change in turn. */
let answer: () => Response | Promise<Response> = () => Response.json({ defaults: [] });
let changes: Response[] = [];
const sent: [string, unknown][] = [];
function serve() {
  sent.length = 0;
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const path = new URL(String(input), 'http://nya.test').pathname;
    if (path !== '/api/vendor-defaults') return Response.json({ error: 'Not here.' }, { status: 404 });
    const method = init?.method ?? 'GET';
    if (method === 'GET') return answer();
    sent.push([method, JSON.parse(String(init!.body))]);
    return changes.shift() ?? Response.json({ error: 'Nothing more.' }, { status: 500 });
  }) as typeof fetch;
}

let changed = 0;
async function mount() {
  changed = 0;
  const host = dom.document.createElement('div');
  body().appendChild(host);
  const root = createRoot(host as unknown as HTMLElement);
  await act(async () => root.render(<VendorDefaultsCard taxonomy={taxonomy} onChanged={() => changed++} />));
  await settle();
  return { host, unmount: () => act(async () => root.unmount()) };
}

const heading = (host: FakeElement) => host.findAll((e) => e.tagName === 'H2')[0]!;
const badges = (host: FakeElement) => cardOf(host).findAll(has('badge')).map((b) => [b.textContent, b.getAttribute('class')]);
/** Each row as it reads: its title, its line under it, and its Clear's name. */
const rows = (host: FakeElement) =>
  (host.findAll(has('vendor-defaults'))[0]?.childNodes ?? []).map((n) => {
    const li = n as FakeElement;
    const row = li.findAll(has('list-row'))[0];
    const clear = li.childNodes.find((c) => (c as FakeElement).tagName === 'BUTTON') as FakeElement | undefined;
    return [row?.findAll(has('list-row-title'))[0]?.textContent, row?.findAll(has('list-row-sub'))[0]?.textContent, clear?.getAttribute('aria-label'), clear?.getAttribute('class')];
  });
const words = (d: Shown) => defaultListWords(d, (iso) => formatDay(iso, { sentence: true }));

describe('the Defaults card', () => {
  test('while it loads: the title, no count, and the skeleton in words', async () => {
    let release: (r: Response) => void = () => {};
    answer = () => new Promise<Response>((r) => (release = r));
    serve();
    const v = await mount();
    expect(heading(v.host).textContent).toBe('Defaults');
    expect(badges(v.host)).toEqual([]);
    expect(cardOf(v.host).findAll((e) => e.getAttribute('aria-busy') === 'true')).toHaveLength(1);
    expect(cardOf(v.host).textContent).toContain('Loading defaults');
    await act(async () => release(Response.json({ defaults: [COSTCO] })));
    await settle();
    expect(cardOf(v.host).findAll((e) => e.getAttribute('aria-busy') === 'true')).toHaveLength(0);
    await v.unmount();
  });

  test('each merchant’s default a row, Clear beside it, a count badge, one line of helper and the rest behind Why', async () => {
    answer = () => Response.json({ defaults: [COSTCO, BLUE] });
    serve();
    const v = await mount();
    const card = cardOf(v.host);
    const header = card.childNodes[0] as FakeElement;
    expect(header.getAttribute('class')).toBe('card-header');
    expect(header.childNodes.map((c) => [(c as FakeElement).tagName, c.textContent])).toEqual([
      ['H2', 'Defaults'],
      ['SPAN', '2'],
    ]);
    expect(badges(v.host)).toEqual([['2', 'badge']]);
    const helper = card.childNodes[1] as FakeElement;
    expect([helper.tagName, helper.getAttribute('class'), helper.textContent]).toEqual(['P', 'helper', 'Each files a merchant’s new transactions that a rule or you haven’t given a category.']);
    const why = card.childNodes[2] as FakeElement;
    expect(why.getAttribute('class')).toBe('why');
    expect(why.textContent).toBe(
      'How defaults workIt changes when two of your last three categorizations agree on another, from that day on: what it filed before stays. Clearing one puts what it filed back where your rules and the bank file it.'
    );
    const list = card.childNodes[3] as FakeElement;
    expect([list.tagName, list.getAttribute('class')]).toEqual(['UL', 'list-rows vendor-defaults']);
    expect(rows(v.host)).toEqual([
      ['Costco → Groceries', words(COSTCO), 'Clear the default for Costco', 'btn secondary'],
      ['Blue Bottle → Coffee', words(BLUE), 'Clear the default for Blue Bottle', 'btn secondary'],
    ]);
    // A row holds words only: no control inside it.
    for (const row of list.findAll(has('list-row'))) expect(row.findAll((e) => e.tagName === 'BUTTON' || e.tagName === 'INPUT')).toHaveLength(0);
    expect(card.findAll((e) => e.hasAttribute('style'))).toHaveLength(0);
    await v.unmount();
  });

  test('Clear sends that merchant, reads the list again and says so to the page; a refusal is said on the card', async () => {
    let shown = [COSTCO, BLUE];
    answer = () => Response.json({ defaults: shown });
    changes = [Response.json({ error: 'That default couldn’t be cleared just now.' }, { status: 500 })];
    serve();
    const v = await mount();
    await press(button(v.host, 'Clear'));
    expect(sent).toEqual([['DELETE', { id: 'v1' }]]);
    const alert = cardOf(v.host).findAll((e) => e.getAttribute('role') === 'alert')[0]!;
    expect(classOf(alert)).toEqual(['notice', 'critical']);
    expect(alert.textContent).toContain('That default couldn’t be cleared just now.');
    expect(rows(v.host).map(([title]) => title)).toEqual(['Costco → Groceries', 'Blue Bottle → Coffee']);

    shown = [BLUE];
    changes = [Response.json({ cleared: true })];
    await press(button(v.host, 'Clear'));
    expect(sent.at(-1)).toEqual(['DELETE', { id: 'v1' }]);
    expect(rows(v.host).map(([title]) => title)).toEqual(['Blue Bottle → Coffee']);
    expect(badges(v.host)).toEqual([['1', 'badge']]);
    expect(cardOf(v.host).findAll((e) => e.getAttribute('role') === 'alert')).toHaveLength(0);
    expect(changed).toBe(2);
    await v.unmount();
  });

  test('none yet: what sets one, with no count and no list', async () => {
    answer = () => Response.json({ defaults: [] });
    serve();
    const v = await mount();
    expect(badges(v.host)).toEqual([]);
    expect(v.host.findAll(has('vendor-defaults'))).toHaveLength(0);
    const empty = cardOf(v.host).findAll(has('empty-note'))[0]!;
    expect(empty.textContent).toBe(
      'No defaults yet. When two of your last three categorizations of a merchant agree, Nya files its new transactions under that category, unless a rule or you give one another.'
    );
    await v.unmount();
  });

  test('a load that failed is a caution with a way to try again', async () => {
    let fail = true;
    answer = () => (fail ? Response.json({ error: 'Could not load your defaults.' }, { status: 500 }) : Response.json({ defaults: [COSTCO] }));
    serve();
    const v = await mount();
    const caution = cardOf(v.host).findAll(has('notice'))[0]!;
    expect(classOf(caution)).toEqual(['notice', 'caution']);
    expect(caution.textContent).toContain('Could not load your defaults.');
    expect(button(v.host, 'Try again')!.getAttribute('class')).toBe('btn secondary');
    fail = false;
    await press(button(v.host, 'Try again'));
    expect(rows(v.host).map(([title]) => title)).toEqual(['Costco → Groceries']);
    await v.unmount();
  });

  test('defaults that can’t be read, and aren’t damaged: a caution that keeps its words, and nothing to remove', async () => {
    answer = () => Response.json({ error: 'Your merchants’ default categories were saved by a newer version of Nya.' }, { status: 409 });
    serve();
    const v = await mount();
    const caution = cardOf(v.host).findAll(has('notice'))[0]!;
    expect(classOf(caution)).toEqual(['notice', 'caution']);
    expect(caution.textContent).toContain('Your merchants’ default categories were saved by a newer version of Nya. None files a transaction until they can be.');
    expect(cardOf(v.host).findAll((e) => e.tagName === 'BUTTON')).toHaveLength(0);
    await v.unmount();
  });

  test('damaged defaults: Remove asks in a sheet, Cancel goes back, a refusal stays in the sheet, then the list is read again with focus on the title', async () => {
    let damaged = true;
    answer = () =>
      damaged ? Response.json({ error: 'Your merchants’ default categories could not be read.', repairable: true }, { status: 409 }) : Response.json({ defaults: [] });
    changes = [Response.json({ error: 'They couldn’t be removed just now.' }, { status: 500 })];
    serve();
    const v = await mount();
    const caution = cardOf(v.host).findAll(has('notice'))[0]!;
    expect(classOf(caution)).toEqual(['notice', 'caution']);
    expect(caution.textContent).toContain('Your merchants’ default categories could not be read. None files a transaction until they can be.');
    const opener = button(v.host, 'Remove the damaged defaults…')!;
    expect(opener.getAttribute('class')).toBe('btn secondary');
    await act(async () => opener.focus());
    await press(opener);

    // The sheet: what it does, then Cancel (with focus) and Remove them, in danger.
    const ask = dialog('Remove the damaged defaults')!;
    expect(ask.getAttribute('data-open')).toBe('true');
    expect(ask.textContent).toContain(
      'Remove your merchants’ default categories that can’t be read? It can’t be undone. Nya sets new ones as you categorize, when two of your last three categorizations of a merchant agree.'
    );
    expect(buttons(footerOf(ask))).toEqual([
      ['Cancel', 'btn secondary'],
      ['Remove them', 'btn danger'],
    ]);
    expect(focused() === button(footerOf(ask), 'Cancel')).toBe(true);

    // Cancel: nothing sent, focus back on Remove.
    await press(button(footerOf(ask), 'Cancel'));
    await slideOut();
    expect(sent).toEqual([]);
    expect(dialog('Remove the damaged defaults')).toBeNull();
    expect(focused() === button(v.host, 'Remove the damaged defaults…')).toBe(true);

    // Refused: said in the footer, the sheet still asking, the card unchanged.
    await press(button(v.host, 'Remove the damaged defaults…'));
    await press(button(footerOf(dialog('Remove the damaged defaults')), 'Remove them'));
    expect(sent).toEqual([['POST', { action: 'repair', confirm: true }]]);
    const footer = footerOf(dialog('Remove the damaged defaults'))!;
    const note = footer.findAll(has('sheet-footer-note'))[0]!;
    expect(note.textContent).toContain('They couldn’t be removed just now.');
    expect(classOf(note.findAll(has('notice'))[0])).toEqual(['notice', 'critical']);
    expect(button(footer, 'Remove them')!.getAttribute('aria-describedby')).toBe(note.getAttribute('id'));
    expect(cardOf(v.host).textContent).not.toContain('They couldn’t be removed just now.');
    expect(changed).toBe(0);

    // Done: the list is read again, the sheet closes onto it, and focus,
    // its button gone with the damage, is on the card's title.
    damaged = false;
    changes = [Response.json({ removed: true })];
    await press(button(footer, 'Remove them'));
    await slideOut();
    expect(sent).toEqual([
      ['POST', { action: 'repair', confirm: true }],
      ['POST', { action: 'repair', confirm: true }],
    ]);
    expect(dialog('Remove the damaged defaults')).toBeNull();
    expect(button(v.host, 'Remove the damaged defaults…')).toBeNull();
    expect(cardOf(v.host).findAll(has('empty-note'))).toHaveLength(1);
    expect(focused() === heading(v.host)).toBe(true);
    expect(heading(v.host).getAttribute('tabindex')).toBe('-1');
    expect(changed).toBe(1);
    await v.unmount();
  });
});
