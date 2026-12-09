import { afterAll, beforeEach, describe, expect, test } from 'bun:test';
import { installDom, trackRoots, click, type, fakeClock, type FakeElement } from './mini-dom';
import { categoriesFor } from './category-fixture';

// Add a transaction for someone with no manual account to add to: no manual
// account at all, or hidden ones only (which aren't offered). Activity always
// offers it (the Transactions card's ⋯, the empty card's button), Import a
// file only where there is an account to import into. Opened, the sheet
// starts on adding a manual account, a level of the same sheet
// (components/ManualAccountSheet.tsx AddManualAccountLevel), then goes on to
// the transaction on it: the screen behind doesn't show the account, so the
// form says it was added, focus on the line, with an Undo that deletes it and
// brings the account's form back as typed (docs/design/guidelines.md#after-save).
// With a visible manual account it opens on the transaction, as before. Used
// as a person would (react-dom/client over test/mini-dom.ts).

const dom = installDom();
type Sent = { url: string; method: string; body: Record<string, unknown> };
const sent: Sent[] = [];
/** The server's answer to each write, as each test sets it. */
let answer: (s: Sent) => Promise<unknown> = async () => ({ ok: true, status: 200, json: async () => ({}) });
const realFetch = globalThis.fetch;
globalThis.fetch = (async (url: string, init?: { method?: string; body?: string }) => {
  const s = { url, method: init?.method ?? 'GET', body: init?.body ? JSON.parse(init.body) : {} };
  sent.push(s);
  return answer(s);
}) as unknown as typeof fetch;
afterAll(() => {
  globalThis.fetch = realFetch;
  dom.uninstall();
});

const React = await import('react');
const { act } = React;
for (const k of Object.keys(require.cache)) if (/react-dom[\\/](?:client\.js|cjs[\\/]react-dom-client\.)/.test(k)) delete require.cache[k];
const { createRoot } = trackRoots(require('react-dom/client') as typeof import('react-dom/client'));
const { default: ManualTxnSheet } = await import('@/components/ManualTxnSheet');
const { default: MonthBreakdown } = await import('@/components/MonthBreakdown');
const { Sheet } = await import('@/components/Sheet');
type ManualTxnTarget = import('@/components/ManualTxnSheet').ManualTxnTarget;
type SheetInstitution = import('@/components/ManualTxnSheet').SheetInstitution;
type Txn = import('@/components/MonthBreakdown').Txn;

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const pass = fakeClock();
const { taxonomy } = categoriesFor({}, { words: ['groceries'] });

/** A bank Plaid reaches, and one SimpleFIN feeds (manual, but its rows are the bank's). */
const CHASE: SheetInstitution = { institution_name: 'Chase', accounts: [{ account_id: 'plaid_1', name: 'Checking', type: 'depository', balance: 900, currency: 'USD' }] };
const FED: SheetInstitution = {
  institution_name: 'Credit Union',
  manual: true,
  connector: 'simplefin',
  accounts: [{ account_id: 'manual_sfin', name: 'Share savings', type: 'depository', balance: 50, currency: 'USD' }],
};
const HIDDEN: SheetInstitution = {
  institution_name: 'Home',
  manual: true,
  accounts: [{ account_id: 'manual_old', name: 'Old wallet', type: 'depository', balance: 5, currency: 'USD', hidden: true }],
};
const VISIBLE: SheetInstitution = { institution_name: 'Cash', manual: true, accounts: [{ account_id: 'manual_wallet', name: 'Wallet', type: 'depository', balance: 100, currency: 'USD' }] };

/** The account the server makes from what was typed, each time with a new id. */
const MADE = { account_id: 'manual_new', name: 'Wallet', institution_name: 'Cash', type: 'depository', subtype: 'cash', balance: 60, currency: 'USD' };
let minted = 0;
const answers = {
  accountAdded: async (s: Sent) =>
    s.url === '/api/manual-accounts' && s.method === 'POST'
      ? { ok: true, status: 200, json: async () => ({ account: { ...MADE, account_id: minted++ === 0 ? 'manual_new' : `manual_new${minted}` } }) }
      : s.url === '/api/manual-transactions'
        ? {
            ok: true,
            status: 200,
            json: async () => ({ transaction: { transaction_id: s.body.id, account_id: s.body.account_id, name: s.body.name, amount: s.body.amount, date: s.body.date }, added: true }),
          }
        : { ok: true, status: 200, json: async () => ({ success: true }) },
};

beforeEach(() => {
  sent.length = 0;
  minted = 0;
  answer = answers.accountAdded;
});

/** What the dashboard's read says once it lists the account added here. */
const LISTED = (id = 'manual_new'): SheetInstitution => ({
  institution_name: 'Cash',
  manual: true,
  accounts: [{ account_id: id, name: 'Wallet', type: 'depository', balance: 60, currency: 'USD' }],
});

async function mount(institutions: SheetInstitution[], start: ManualTxnTarget = { mode: 'add', account_id: null }) {
  const host = dom.document.createElement('div');
  dom.document.body.appendChild(host);
  const root = createRoot(host as unknown as HTMLElement);
  let closed = 0;
  let changed = 0;
  let setInstitutions: (i: SheetInstitution[]) => void = () => {};
  let open: (t: ManualTxnTarget) => void = () => {};
  function Harness() {
    const [target, setTarget] = React.useState<ManualTxnTarget | null>(start);
    const [list, setList] = React.useState(institutions);
    setInstitutions = setList;
    open = setTarget;
    return (
      <ManualTxnSheet
        target={target}
        institutions={list}
        txns={[]}
        onClose={() => {
          closed++;
          setTarget(null);
        }}
        onSaved={() => {}}
        onBalanceStale={() => {}}
        newAccount={{ currency: 'USD', currencies: ['USD'], onChanged: () => void changed++ }}
      />
    );
  }
  act(() => root.render(<Harness />));
  // The frame it takes to slide in.
  await pass(5);
  const body = dom.document.body as unknown as FakeElement;
  const dialog = () => body.findAll((e) => e.getAttribute('role') === 'dialog' && e.getAttribute('data-open') === 'true')[0] ?? null;
  const button = (label: string) => dialog()?.findAll((e) => e.tagName === 'BUTTON' && e.textContent === label)[0] ?? null;
  const labelled = (label: string) => dialog()!.findAll((e) => e.tagName === 'LABEL' && (e.textContent ?? '').startsWith(label))[0]!;
  const field = (label: string) => labelled(label).findAll((e) => e.tagName === 'INPUT' || e.tagName === 'SELECT')[0]!;
  /** What a field holds: a select's, the option it has chosen (React marks it). */
  const value = (label: string) => {
    const f = field(label);
    const chosen = f.tagName === 'SELECT' ? f.findAll((e) => e.tagName === 'OPTION' && (e as unknown as { selected: boolean }).selected)[0] : undefined;
    return ((chosen ?? f) as unknown as { value: string }).value;
  };
  const footer = () => dialog()?.findAll((e) => (e.getAttribute('class') ?? '') === 'sheet-footer')[0] ?? null;
  const footButtons = () => footer()?.findAll((e) => e.tagName === 'BUTTON').map((e) => e.textContent) ?? [];
  const footNote = () => footer()?.findAll((e) => (e.getAttribute('class') ?? '') === 'sheet-footer-note')[0] ?? null;
  const doneLine = () => dialog()?.findAll((e) => (e.getAttribute('class') ?? '') === 'notice done')[0] ?? null;
  const text = () => dialog()?.textContent ?? '';
  /** The accounts the transaction's form offers, by id. */
  const offered = () => field('Account').findAll((e) => e.tagName === 'OPTION').map((o) => (o as unknown as { value: string }).value);
  return {
    offered,
    /** Add a transaction from Activity again, once the sheet has closed. */
    reopen: async () => {
      await pass(300);
      act(() => open({ mode: 'add', account_id: null }));
      await pass(5);
    },
    dialog,
    button,
    field,
    value,
    footButtons,
    footNote,
    doneLine,
    text,
    closed: () => closed,
    changed: () => changed,
    reload: async (next: SheetInstitution[]) => {
      act(() => setInstitutions(next));
      await pass(5);
    },
    unmount: () => act(() => root.unmount()),
  };
}
type View = Awaited<ReturnType<typeof mount>>;

const LEAD = 'Transactions you type in go on a manual account: the cash in your wallet, or a bank Plaid can’t reach. Add one first, and the transaction comes next.';
const UNHIDE = 'Your hidden manual accounts aren’t offered. To add to one, unhide it from the Hidden card on the Accounts tab.';

/** Types the new account as a person would: a wallet's cash. */
function typeAccount(v: View) {
  act(() => {
    type(v.field('Account name'), 'Wallet');
    type(v.field('Institution'), 'Cash');
    type(v.field('Type'), 'cash');
    type(v.field('Current balance'), '60');
  });
}

/** Adds the account, and the sheet goes on to the transaction. */
async function addAccount(v: View) {
  typeAccount(v);
  act(() => click(v.button('Add account')!));
  await pass(5);
}

describe('Activity offers Add a transaction with no manual account', () => {
  const row = {
    transaction_id: 'r1',
    date: '2026-12-01',
    name: 'Coffee',
    amount: 4,
    pending: false,
    account_name: 'Checking',
    institution_name: 'Chase',
    category: 'groceries',
    iso_currency_code: 'USD',
  } as unknown as Txn;
  function render(txns: Txn[], calls: string[]) {
    const host = dom.document.createElement('div');
    dom.document.body.appendChild(host);
    const root = createRoot(host as unknown as HTMLElement);
    // As components/Dashboard.tsx wires it with no manual account: Import a file left out.
    act(() =>
      root.render(
        <MonthBreakdown
          txns={txns}
          notes={[]}
          loading={false}
          taxonomy={taxonomy}
          onRecategorize={() => {}}
          onRename={() => {}}
          onAddTransaction={() => calls.push('add')}
          addMakesAccount
        />
      )
    );
    return { host, unmount: () => act(() => root.unmount()) };
  }

  test('the Transactions card’s ⋯ holds Add a transaction alone', () => {
    const calls: string[] = [];
    const v = render([row], calls);
    const trigger = v.host.findAll((e) => e.getAttribute('aria-label') === 'Options for transactions')[0]!;
    act(() => click(trigger));
    const items = v.host.findAll((e) => e.getAttribute('role') === 'menuitem');
    expect(items.map((i) => i.textContent)).toEqual(['Add a transaction']);
    act(() => click(items[0]));
    expect(calls).toEqual(['add']);
    v.unmount();
  });

  test('with nothing to list, the empty card’s button, saying the account comes first', () => {
    const calls: string[] = [];
    const v = render([], calls);
    const buttons = v.host.findAll((e) => e.tagName === 'BUTTON' && (e.textContent === 'Add a transaction' || e.textContent === 'Import a file'));
    expect(buttons.map((b) => b.textContent)).toEqual(['Add a transaction']);
    expect(v.host.textContent).toContain('a transaction you type in goes on a manual account, which you add first.');
    expect(v.host.textContent).not.toContain('On one of your manual accounts');
    act(() => click(buttons[0]));
    expect(calls).toEqual(['add']);
    v.unmount();
  });

  test('its button drawn anew while the sheet is open (Import a file joins it): closed, focus comes back to the new one', async () => {
    const host = dom.document.createElement('div');
    dom.document.body.appendChild(host);
    const root = createRoot(host as unknown as HTMLElement);
    let ctl = { importable: (_on: boolean) => {}, close: () => {} };
    function Empty() {
      const [open, setOpen] = React.useState(false);
      const [importable, setImportable] = React.useState(false);
      ctl = { importable: setImportable, close: () => setOpen(false) };
      return (
        <>
          <MonthBreakdown
            txns={[]}
            notes={[]}
            loading={false}
            taxonomy={taxonomy}
            onRecategorize={() => {}}
            onRename={() => {}}
            onAddTransaction={() => setOpen(true)}
            addMakesAccount={!importable}
            onImport={importable ? () => {} : undefined}
          />
          <Sheet open={open} title="Add a manual account" onClose={() => setOpen(false)}>
            <p>The form</p>
          </Sheet>
        </>
      );
    }
    act(() => root.render(<Empty />));
    const add = () => host.findAll((e) => e.tagName === 'BUTTON' && e.textContent === 'Add a transaction')[0]!;
    const first = add();
    act(() => {
      first.focus();
      click(first);
    });
    await pass(5);
    // The account added: the read now lists it, and Import a file joins the button.
    act(() => ctl.importable(true));
    const again = add();
    expect(again === first).toBe(false);
    expect(host.findAll((e) => e.tagName === 'BUTTON' && e.textContent === 'Import a file')).toHaveLength(1);
    act(() => ctl.close());
    await pass(300);
    expect(dom.document.activeElement === again).toBe(true);
    act(() => root.unmount());
  });
});

describe('no manual account: the account first, then the transaction on it', () => {
  test('opens on adding a manual account: why, its fields, Cancel and Add account in the footer, no back arrow', async () => {
    // Plaid's accounts and SimpleFIN's aren't for typing transactions on.
    const v = await mount([CHASE, FED]);
    expect(v.dialog()!.getAttribute('aria-label')).toBe('Add a manual account');
    expect(v.text()).toContain(LEAD);
    expect(v.text()).not.toContain(UNHIDE);
    expect(v.button('Back')).toBeNull();
    expect(v.dialog()!.findAll((e) => e.getAttribute('aria-label') === 'Back')).toHaveLength(0);
    expect(v.footButtons()).toEqual(['Cancel', 'Add account']);
    expect(v.button('Add account')!.getAttribute('disabled')).not.toBeNull();
    typeAccount(v);
    expect(v.button('Add account')!.getAttribute('disabled')).toBeNull();
    v.unmount();
  });

  test('added, it goes on to the transaction on the new account, says so with focus on the line, and the transaction is added there', async () => {
    const v = await mount([CHASE]);
    await addAccount(v);
    expect(sent).toEqual([
      { url: '/api/manual-accounts', method: 'POST', body: { name: 'Wallet', institution_name: 'Cash', type: 'depository', subtype: 'cash', balance: 60, currency: 'USD' } },
    ]);
    // The same sheet, on the transaction.
    expect(v.dialog()!.getAttribute('aria-label')).toBe('Add a transaction');
    const line = v.doneLine()!;
    expect(line.getAttribute('role')).toBe('status');
    expect(line.textContent).toContain('Added Wallet to your accounts.');
    expect(dom.document.activeElement).toBe(line);
    expect(v.button('Undo')!.getAttribute('class')).toBe('btn ghost');
    // Offered before the dashboard's read brings it.
    expect(v.value('Account')).toBe('manual_new');
    expect(v.changed()).toBe(1);
    expect(v.footButtons()).toEqual(['Cancel', 'Add']);
    act(() => {
      type(v.field('Amount'), '12.50');
      type(v.field('Paid to'), 'Corner Store');
    });
    // Its balance as the server made it.
    expect(v.text()).toContain('from $60.00 to $47.50');
    act(() => click(v.button('Add $12.50')!));
    await pass(5);
    const add = sent.at(-1)!;
    expect(add.url).toBe('/api/manual-transactions');
    expect(add.method).toBe('POST');
    expect(add.body.account_id).toBe('manual_new');
    expect(add.body.amount).toBe(12.5);
    // From Activity: it closes on the list, which shows it.
    expect(v.closed()).toBe(1);
    v.unmount();
  });

  test('Undo deletes the account and brings its form back as typed, said with focus on the line', async () => {
    const v = await mount([CHASE]);
    await addAccount(v);
    act(() => click(v.button('Undo')!));
    await pass(5);
    expect(sent.at(-1)).toEqual({ url: '/api/manual-accounts', method: 'DELETE', body: { account_id: 'manual_new' } });
    expect(v.dialog()!.getAttribute('aria-label')).toBe('Add a manual account');
    const line = v.doneLine()!;
    expect(line.textContent).toContain('Undone: Wallet is no longer in your accounts.');
    expect(dom.document.activeElement).toBe(line);
    expect([v.value('Account name'), v.value('Institution'), v.value('Type'), v.value('Current balance')]).toEqual(['Wallet', 'Cash', 'cash', '60']);
    expect(v.changed()).toBe(2);
    // Added again, it goes on as before, the new account offered alone.
    act(() => click(v.button('Add account')!));
    await pass(5);
    expect(v.doneLine()!.textContent).toContain('Added Wallet to your accounts.');
    expect(v.value('Account')).toBe('manual_new2');
    expect(v.offered()).toEqual(['manual_new2']);
    v.unmount();
  });

  test('while Undo is out, it says Undoing… and the footer’s Add waits, saying nothing of a save', async () => {
    const v = await mount([CHASE]);
    await addAccount(v);
    let release: () => void = () => {};
    answer = (s) =>
      s.method === 'DELETE' ? new Promise((resolve) => (release = () => resolve({ ok: true, status: 200, json: async () => ({ success: true }) }))) : answers.accountAdded(s);
    act(() => click(v.button('Undo')!));
    await pass(1);
    expect(v.button('Undoing…')).not.toBeNull();
    expect(v.footButtons()).toEqual(['Cancel', 'Add']);
    act(() => release());
    await pass(5);
    expect(v.dialog()!.getAttribute('aria-label')).toBe('Add a manual account');
    v.unmount();
  });

  test('a refused Undo keeps the account, said under Undo, which points at the words', async () => {
    const v = await mount([CHASE]);
    await addAccount(v);
    answer = async () => ({ ok: false, status: 500, json: async () => ({ error: 'Failed to delete manual account' }) });
    act(() => click(v.button('Undo')!));
    await pass(5);
    expect(v.dialog()!.getAttribute('aria-label')).toBe('Add a transaction');
    const alert = v.dialog()!.findAll((e) => e.getAttribute('role') === 'alert')[0]!;
    expect(alert.textContent).toContain('Failed to delete manual account');
    expect(v.button('Undo')!.getAttribute('aria-describedby')).toBe((alert.parentNode as FakeElement).getAttribute('id'));
    expect(v.value('Account')).toBe('manual_new');
    v.unmount();
  });

  test('a refused account stays on its form, said beside its buttons, and Add account points at it', async () => {
    answer = async () => ({ ok: false, status: 400, json: async () => ({ error: 'At most 50 manual accounts' }) });
    const v = await mount([CHASE]);
    typeAccount(v);
    act(() => click(v.button('Add account')!));
    await pass(5);
    expect(v.dialog()!.getAttribute('aria-label')).toBe('Add a manual account');
    expect(v.footNote()!.textContent).toContain('At most 50 manual accounts');
    expect(v.button('Add account')!.getAttribute('aria-describedby')).toBe(v.footNote()!.getAttribute('id'));
    expect(v.changed()).toBe(0);
    v.unmount();
  });

  test('Cancel closes the sheet, nothing sent', async () => {
    const v = await mount([CHASE]);
    typeAccount(v);
    act(() => click(v.button('Cancel')!));
    await pass(5);
    expect(v.closed()).toBe(1);
    expect(sent).toEqual([]);
    v.unmount();
  });

  test('a read of the balances while it is open never moves it from the account to the transaction', async () => {
    const v = await mount([CHASE]);
    act(() => type(v.field('Account name'), 'Wal'));
    await v.reload([CHASE, VISIBLE]);
    expect(v.dialog()!.getAttribute('aria-label')).toBe('Add a manual account');
    expect(v.value('Account name')).toBe('Wal');
    v.unmount();
  });
});

describe('while the dashboard’s read of the balances is still out, or failed', () => {
  test('an account added, then Cancel: opened again, it is on the transaction on that account, not asking for another', async () => {
    const v = await mount([CHASE]);
    await addAccount(v);
    act(() => click(v.button('Cancel')!));
    await v.reopen();
    expect(v.dialog()!.getAttribute('aria-label')).toBe('Add a transaction');
    expect(v.offered()).toEqual(['manual_new']);
    expect(v.doneLine()).toBeNull();
    v.unmount();
  });

  test('listed by the read, undone, then added again: only the new one is offered', async () => {
    const v = await mount([CHASE]);
    await addAccount(v);
    await v.reload([CHASE, LISTED()]);
    act(() => click(v.button('Undo')!));
    await pass(5);
    act(() => click(v.button('Add account')!));
    await pass(5);
    expect(v.offered()).toEqual(['manual_new2']);
    v.unmount();
  });

  test('listed, undone, then Cancel: opened again before the next read, it asks for an account, the deleted one never offered', async () => {
    const v = await mount([CHASE]);
    await addAccount(v);
    await v.reload([CHASE, LISTED()]);
    act(() => click(v.button('Undo')!));
    await pass(5);
    act(() => click(v.button('Cancel')!));
    await v.reopen();
    expect(v.dialog()!.getAttribute('aria-label')).toBe('Add a manual account');
    v.unmount();
  });

  test('once the read lists it, the read decides: deleted from the Accounts tab, it is asked for again', async () => {
    const v = await mount([CHASE]);
    await addAccount(v);
    await v.reload([CHASE, LISTED()]);
    act(() => click(v.button('Cancel')!));
    await v.reload([CHASE]);
    await v.reopen();
    expect(v.dialog()!.getAttribute('aria-label')).toBe('Add a manual account');
    v.unmount();
  });
});

describe('hidden manual accounts only', () => {
  test('the account first, saying hidden ones aren’t offered and where to unhide one; the hidden one never offered', async () => {
    const v = await mount([CHASE, HIDDEN]);
    expect(v.dialog()!.getAttribute('aria-label')).toBe('Add a manual account');
    expect(v.text()).toContain(LEAD);
    expect(v.text()).toContain(UNHIDE);
    await addAccount(v);
    expect(v.dialog()!.getAttribute('aria-label')).toBe('Add a transaction');
    const options = (v.field('Account') as FakeElement).findAll((e) => e.tagName === 'OPTION');
    expect(options.map((o) => o.textContent)).toEqual(['Cash · Wallet']);
    v.unmount();
  });
});

describe('a visible manual account', () => {
  test('opens on the transaction, on that account, as before: no account step and nothing said of one', async () => {
    const v = await mount([CHASE, HIDDEN, VISIBLE]);
    expect(v.dialog()!.getAttribute('aria-label')).toBe('Add a transaction');
    expect(v.text()).not.toContain(LEAD);
    expect(v.text()).not.toContain(UNHIDE);
    expect(v.doneLine()).toBeNull();
    expect(v.button('Undo')).toBeNull();
    expect(v.value('Account')).toBe('manual_wallet');
    const options = (v.field('Account') as FakeElement).findAll((e) => e.tagName === 'OPTION');
    expect(options.map((o) => o.textContent)).toEqual(['Cash · Wallet']);
    v.unmount();
  });
});
