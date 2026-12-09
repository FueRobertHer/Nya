import { afterAll, describe, expect, test } from 'bun:test';
import { installDom, trackRoots, click, type, FakeEvent, type FakeElement, fakeClock } from './mini-dom';
import { categoriesFor } from './category-fixture';
import { cardOf } from './shared-expenses-fixture';

// A transaction's Split, Group with others (a group's Edit group), Share the
// cost and a rule from it (Create a rule from this, the offer's Make a rule)
// are levels of its sheet, not sheets of their own (docs/design/guidelines.md,
// Sheets, menus and forms): the same dialog throughout, titled as the form is,
// with a back arrow. The back arrow, Cancel and Escape each come back to the
// transaction, focus on what opened the level; while a save is out they wait,
// as the close button and the backdrop do. Saved, it ends as it always did:
// the sheet closes, focus back on the list's row. The close button or the
// backdrop close the whole sheet from the level. Each form as the app wires
// it: Split and Group by the sheet itself, the rule's form as the dashboard
// draws it, and Share the cost's form as its lazily loaded part draws it
// (ShareCostLevel), here without that part: loading it would leave it loaded
// for test/lazy-parts.test.tsx in the same process, which needs it not yet
// asked for. Used as a person would (react-dom/client over test/mini-dom.ts).

const dom = installDom();
const sent: { url: string; method: string; body: unknown }[] = [];
/** While set, a write waits for it (a save that is out). */
let hold: Promise<void> | null = null;
const realFetch = globalThis.fetch;
globalThis.fetch = (async (url: string, init?: { method?: string; body?: string }) => {
  const method = init?.method ?? 'GET';
  sent.push({ url, method, body: init?.body ? JSON.parse(init.body) : null });
  if (hold && method !== 'GET' && url !== '/api/rules/preview') await hold;
  if (url === '/api/rules') return { ok: true, json: async () => ({ rules: emptyRuleSet(), problems: {} }) };
  if (url === '/api/rules/preview') return { ok: true, json: async () => ({ matches: 1, keep_category: 0, keep_name: 0, samples: [] }) };
  return { ok: true, json: async () => ({}) };
}) as unknown as typeof fetch;
afterAll(() => {
  globalThis.fetch = realFetch;
  dom.uninstall();
});

const React = await import('react');
const { act } = React;
// React's client reads what the document supports once, when it loads.
for (const k of Object.keys(require.cache)) if (/react-dom[\\/](?:client\.js|cjs[\\/]react-dom-client\.)/.test(k)) delete require.cache[k];
const { createRoot } = trackRoots(require('react-dom/client') as typeof import('react-dom/client'));
const { default: MonthBreakdown } = await import('@/components/MonthBreakdown');
const { default: RuleSheet } = await import('@/components/RuleSheet');
const { useRules } = await import('@/components/rules-state');
const { default: ShareCostSheet } = await import('@/components/ShareCostSheet');
const { expandSplitsAndGroups } = await import('@/lib/split-rows');
const { indexTaxonomy } = await import('@/lib/categories');
const { emptyRuleSet } = await import('@/lib/rules');
const { localDate } = await import('@/lib/local-date');
type Txn = import('@/components/MonthBreakdown').Txn;
type SharedExpenses = import('@/components/shared-expenses-state').SharedExpenses;
type SharedRowHooks = import('@/components/SharedRows').SharedRowHooks;

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const { taxonomy } = categoriesFor({}, { words: ['groceries', 'household', 'restaurants'] });
const ix = indexTaxonomy(taxonomy);
const cat = (name: string) => taxonomy.categories.find((c) => c.name === name)!.id;
const today = localDate();
const STAMP = '2026-10-01T00:00:00.000Z';

const txn = (id: string, over: Partial<Txn> = {}): Txn =>
  ({
    transaction_id: id,
    date: today,
    name: id,
    amount: 10,
    pending: false,
    account_name: 'Card',
    institution_name: 'Chase',
    category: 'groceries',
    category_id: cat('groceries'),
    category_name: 'groceries',
    category_kind: 'expense',
    iso_currency_code: 'USD',
    vendor_key: `v:${id}`,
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

/** Two rows on their own, and a dinner grouped with what a friend paid
 *  back, as the server sends them. */
function served(): Txn[] {
  const rows = [
    txn('Whole Foods', { amount: 41.3 }),
    txn('Cash market', { amount: 12 }),
    txn('Bistro', { amount: 120 }),
    txn('Venmo from Sam', { amount: -40, category: 'transfer in', category_id: cat('transfer in'), category_name: 'transfer in', category_kind: 'transfer' }),
  ];
  return expandSplitsAndGroups(rows as never, {
    splits: new Map(),
    splitsUnknown: new Set(),
    groups: new Map([
      [
        'g1',
        { version: 1, name: 'Dinner', category_id: cat('restaurants'), members: ['Bistro', 'Venmo from Sam'], date: today, currency: 'USD', created_at: STAMP, updated_at: STAMP },
      ],
    ]),
    groupsUnknown: 0,
    ix,
  }).rows as unknown as Txn[];
}

/** The time a sheet takes to slide in (one frame) and to come off the page. */
const pass = fakeClock();
const settle = (ms = 5) => pass(ms);

/** What the shared expenses' part was asked to save. */
const shareSends: { path: string; method: string; body: unknown }[] = [];
const sharedState: SharedExpenses = {
  card: cardOf(),
  failed: null,
  open: null,
  setOpen: () => {},
  send: async (path, method, body) => {
    shareSends.push({ path, method, body });
    if (hold) await hold;
    return { error: null, body: null };
  },
  reload: () => {},
};
const hooks: SharedRowHooks = {
  names: new Map([
    ['alex', 'Alex Smith'],
    ['sam', 'Sam Lee'],
  ]),
  shareLevel: (t, level) => <ShareCostSheet t={t} shared={sharedState} onClose={level.onDone} level={level} />,
  onPaidBack: () => {},
  onIou: () => {},
  owes: false,
};

let splitsChanged = 0;
let rulesChanged = 0;
/** Ends the list's read again with its skeleton, for `spinner`. */
let readAgain = () => {};
/** Activity's list, wired as components/Dashboard.tsx wires it; with
 *  `spinner`, a rule saved reads the list again behind its skeleton, as the
 *  dashboard's loadTransactions does. */
function Activity({ spinner = false }: { spinner?: boolean }) {
  const rules = useRules();
  const [txns] = React.useState(served);
  const [loading, setLoading] = React.useState(false);
  readAgain = () => setLoading(false);
  return (
    <MonthBreakdown
      txns={txns}
      notes={[]}
      loading={loading}
      taxonomy={taxonomy}
      tags={[]}
      onRecategorize={() => {}}
      onRename={() => {}}
      onSplitsChanged={() => void splitsChanged++}
      shared={hooks}
      ruleLevel={(draft, level) => (
        <RuleSheet
          rules={rules}
          taxonomy={taxonomy}
          tags={[]}
          accounts={[]}
          onChanged={() => {
            rulesChanged++;
            if (spinner) setLoading(true);
          }}
          level={{ ...level, draft }}
        />
      )}
    />
  );
}

const classOf = (e: FakeElement) => (e.getAttribute('class') ?? '').split(' ');
function mount({ spinner = false } = {}) {
  const host = dom.document.createElement('div');
  dom.document.body.appendChild(host);
  const root = createRoot(host as unknown as HTMLElement);
  act(() => root.render(<Activity spinner={spinner} />));
  const all = (test: (e: FakeElement) => boolean) => host.findAll(test);
  /** Every sheet on the page, open or sliding out. */
  const dialogs = () => all((e) => e.getAttribute('role') === 'dialog');
  /** The sheet open on the page. */
  const dialog = () => dialogs().find((e) => e.getAttribute('data-open') === 'true') ?? null;
  const button = (label: string, within: FakeElement | null = dialog()) =>
    within?.findAll((e) => e.tagName === 'BUTTON' && (e.textContent.trim() === label || e.getAttribute('aria-label') === label))[0] ?? null;
  /** An action row of the open sheet, by its title. */
  const action = (title: string) =>
    dialog()?.findAll((e) => e.tagName === 'BUTTON' && classOf(e).includes('list-row') && e.findAll((t) => classOf(t).includes('list-row-title'))[0]?.textContent === title)[0] ?? null;
  /** A row of the list, by the start of its words. */
  const row = (name: string) =>
    all((e) => e.tagName === 'BUTTON' && classOf(e).includes('txn-row') && e.findAll((x) => x.getAttribute('class') === 'list-row-title')[0]?.textContent.startsWith(name) === true)[0] ?? null;
  const footer = () => dialog()?.findAll((e) => classOf(e).includes('sheet-footer'))[0] ?? null;
  const press = async (el: FakeElement | null | undefined) => {
    if (!el) throw new Error('nothing to press');
    act(() => click(el));
    await settle();
  };
  const open = async (name: string) => {
    const r = row(name)!;
    r.focus();
    await press(r);
  };
  const escape = async () => {
    const e = new FakeEvent('keydown');
    e.key = 'Escape';
    act(() => void dom.document.body.dispatchEvent(e));
    await settle();
  };
  return { host, all, dialogs, dialog, button, action, row, footer, press, open, escape, unmount: () => act(() => root.unmount()) };
}
type View = ReturnType<typeof mount>;

const focused = () => dom.document.activeElement;

/** On the level: the sheet it opened from, alone on the page, titled as the
 *  form is, a back arrow before the title, the form's Cancel in its footer. */
function expectLevel(v: View, sheet: FakeElement | null, title: string) {
  expect(v.dialog()).toBe(sheet);
  expect(v.dialogs()).toHaveLength(1);
  expect(v.dialog()!.getAttribute('aria-label')).toBe(title);
  expect(v.button('Back')).not.toBeNull();
  expect(v.button('Cancel', v.footer())).not.toBeNull();
}

/** Back on the transaction: the same sheet, alone, focus on what opened the level. */
function expectBack(v: View, sheet: FakeElement | null, name: string, opener: () => FakeElement | null) {
  expect(v.dialog()).toBe(sheet);
  expect(v.dialogs()).toHaveLength(1);
  expect(v.dialog()!.getAttribute('aria-label')).toBe(name);
  expect(v.button('Back')).toBeNull();
  expect(opener()).not.toBeNull();
  expect(focused()).toBe(opener()!);
}

/** The whole sheet gone, focus on the list's row it opened from. */
async function expectClosed(v: View, name: string) {
  await settle(400);
  expect(v.dialogs()).toHaveLength(0);
  expect(focused()).toBe(v.row(name)!);
}

// Each flow: the transaction it is on, the action row that opens it, and the
// title its form gives the sheet.
const FLOWS = [
  { flow: 'Split', on: 'Whole Foods', row: 'Split', title: 'Split transaction' },
  { flow: 'Group with others', on: 'Whole Foods', row: 'Group with others', title: 'Group transactions' },
  { flow: 'a group’s Edit group', on: 'Dinner', row: 'Edit group', title: 'Edit group' },
  { flow: 'Share the cost', on: 'Whole Foods', row: 'Share the cost', title: 'Share the cost' },
  { flow: 'Create a rule from this', on: 'Whole Foods', row: 'Create a rule from this', title: 'New rule' },
];

describe('a transaction’s sheet, its forms as levels of it', () => {
  for (const f of FLOWS) {
    test(`${f.flow}: the back arrow, Cancel and Escape each come back to the transaction, focus on its row`, async () => {
      const v = mount();
      await v.open(f.on);
      const sheet = v.dialog();
      for (const leave of [() => v.press(v.button('Back')), () => v.press(v.button('Cancel', v.footer())), () => v.escape()]) {
        await v.press(v.action(f.row));
        expectLevel(v, sheet, f.title);
        await leave();
        expectBack(v, sheet, f.on, () => v.action(f.row));
      }
      v.unmount();
    });

    test(`${f.flow}: the close button and the backdrop close the whole sheet, focus on the list’s row`, async () => {
      const v = mount();
      for (const close of [() => v.press(v.button('Close')), () => v.press(v.host.findAll((e) => classOf(e).includes('sheet-backdrop'))[0])]) {
        await v.open(f.on);
        await v.press(v.action(f.row));
        expectLevel(v, v.dialog(), f.title);
        await close();
        await expectClosed(v, f.on);
      }
      v.unmount();
    });
  }

  test('Make a rule, from the offer after a category is chosen: the rule’s form on that category; back, focus on Make a rule, the offer still there', async () => {
    const v = mount();
    await v.open('Whole Foods');
    const sheet = v.dialog();
    const category = v.dialog()!.findAll((e) => e.tagName === 'LABEL' && e.textContent.startsWith('Category'))[0].findAll((e) => e.tagName === 'SELECT')[0];
    act(() => type(category, cat('household')));
    await v.press(v.button('Make a rule'));
    expectLevel(v, sheet, 'New rule');
    const fileUnder = v.dialog()!.findAll((e) => e.tagName === 'LABEL' && e.textContent.startsWith('File it under'))[0].findAll((e) => e.tagName === 'SELECT')[0];
    expect(fileUnder.options.find((o) => o.selected)?.value).toBe(cat('household'));
    await v.press(v.button('Back'));
    expectBack(v, sheet, 'Whole Foods', () => v.button('Make a rule'));
    expect(v.dialog()!.textContent).toContain('Do the same for every transaction named “Whole Foods”');
    v.unmount();
  });
});

describe('saved, a level ends as its sheet of its own did: the sheet closes', () => {
  test('Split: Save split sends the parts, the list is read again, and the sheet closes', async () => {
    sent.length = 0;
    splitsChanged = 0;
    const v = mount();
    await v.open('Whole Foods');
    await v.press(v.action('Split'));
    const amount = (n: number) => v.dialog()!.findAll((e) => e.getAttribute('aria-label') === `Part ${n} amount`)[0];
    act(() => type(amount(1), '30'));
    act(() => type(amount(2), '11.30'));
    await settle();
    await v.press(v.button('Save split', v.footer()));
    expect(sent.filter((s) => s.method !== 'GET').map((s) => [s.url, s.method, (s.body as { transaction_id: string }).transaction_id])).toEqual([
      ['/api/transaction-splits', 'PUT', 'Whole Foods'],
    ]);
    expect(splitsChanged).toBe(1);
    await expectClosed(v, 'Whole Foods');
    v.unmount();
  });

  test('Group with others: Group them sends the group, the list is read again, and the sheet closes', async () => {
    sent.length = 0;
    splitsChanged = 0;
    const v = mount();
    await v.open('Whole Foods');
    await v.press(v.action('Group with others'));
    const toAdd = v.dialog()!.findAll((e) => e.getAttribute('aria-label') === 'Transactions to add')[0];
    const cash = toAdd.findAll((e) => e.tagName === 'LABEL' && e.textContent.includes('Cash market'))[0].findAll((e) => e.tagName === 'INPUT')[0];
    await v.press(cash);
    await v.press(v.button('Group them', v.footer()));
    const writes = sent.filter((s) => s.method !== 'GET');
    expect(writes.map((s) => [s.url, s.method])).toEqual([['/api/transaction-groups', 'POST']]);
    expect((writes[0].body as { members: string[] }).members).toEqual(['Whole Foods', 'Cash market']);
    expect(splitsChanged).toBe(1);
    await expectClosed(v, 'Whole Foods');
    v.unmount();
  });

  test('Share the cost: Save sends the share, and the sheet closes', async () => {
    shareSends.length = 0;
    const v = mount();
    await v.open('Whole Foods');
    await v.press(v.action('Share the cost'));
    const alex = v.dialog()!.findAll((e) => e.tagName === 'LABEL' && e.textContent.includes('Alex Smith'))[0].findAll((e) => e.tagName === 'INPUT')[0];
    await v.press(alex);
    await v.press(v.button('Save', v.footer()));
    expect(shareSends.map((s) => [s.path, s.method, (s.body as { transaction_id: string }).transaction_id])).toEqual([['/api/shared-expenses/shares', 'PUT', 'Whole Foods']]);
    await expectClosed(v, 'Whole Foods');
    v.unmount();
  });

  test('Create a rule from this: Make rule sends the rule, the list is read again, and the sheet closes', async () => {
    sent.length = 0;
    rulesChanged = 0;
    const v = mount();
    await v.open('Whole Foods');
    await v.press(v.action('Create a rule from this'));
    // Previewed once the form rests.
    await settle(500);
    expect(v.dialog()!.textContent).toContain('Matches 1 of your stored transaction');
    await v.press(v.button('Make rule', v.footer()));
    const writes = sent.filter((s) => s.url === '/api/rules' && s.method === 'POST');
    expect(writes).toHaveLength(1);
    const body = writes[0].body as { action: string; rule: { conditions: unknown[]; actions: unknown } };
    expect(body.action).toBe('add');
    expect(body.rule.conditions).toEqual([{ field: 'name', op: 'equals', value: 'Whole Foods' }]);
    expect(body.rule.actions).toEqual({ set_category: cat('groceries') });
    expect(rulesChanged).toBe(1);
    await expectClosed(v, 'Whole Foods');
    v.unmount();
  });

  test('a rule saved as the dashboard saves it, the list read again behind its skeleton: the sheet goes with the list, and doesn’t come back', async () => {
    const v = mount({ spinner: true });
    await v.open('Whole Foods');
    await v.press(v.action('Create a rule from this'));
    await settle(500);
    await v.press(v.button('Make rule', v.footer()));
    expect(v.dialogs()).toHaveLength(0);
    expect(v.row('Whole Foods')).toBeNull();
    act(() => readAgain());
    await settle(400);
    expect(v.row('Whole Foods')).not.toBeNull();
    expect(v.dialogs()).toHaveLength(0);
    v.unmount();
  });
});

describe('while a level’s save is out', () => {
  test('the back arrow, Escape, the close button and the backdrop wait; then it closes once saved', async () => {
    sent.length = 0;
    let release = () => {};
    hold = new Promise<void>((r) => (release = r));
    const v = mount();
    await v.open('Whole Foods');
    const sheet = v.dialog();
    await v.press(v.action('Split'));
    const amount = (n: number) => v.dialog()!.findAll((e) => e.getAttribute('aria-label') === `Part ${n} amount`)[0];
    act(() => type(amount(1), '30'));
    act(() => type(amount(2), '11.30'));
    await settle();
    await v.press(v.button('Save split', v.footer()));
    expect(v.button('Saving…', v.footer())).not.toBeNull();
    await v.press(v.button('Back'));
    await v.escape();
    await v.press(v.button('Close'));
    await v.press(v.host.findAll((e) => classOf(e).includes('sheet-backdrop'))[0]);
    await settle(400);
    expectLevel(v, sheet, 'Split transaction');
    hold = null;
    release();
    await settle();
    await expectClosed(v, 'Whole Foods');
    v.unmount();
  });
});
