import { afterAll, describe, expect, test } from 'bun:test';
import { installDom, trackRoots, click, type, FakeEvent, type FakeElement, fakeClock } from './mini-dom';
import { categoriesFor } from './category-fixture';

// The selection's sheet (components/BulkSheet.tsx; the bulk actions canvas,
// boards B1 to D3), used as a person would (react-dom/client over
// test/mini-dom.ts), on Activity's list as the dashboard wires it: Edit in
// the selection bar opens it; its levels say what they will move; once saved
// it is back on its first level with a done line, focused, and an Undo; rows
// it couldn't change are named; a request refused whole stays where it was
// made. The route (app/api/transactions/bulk) is a fake here that changes
// the list as the re-read would, and answers as the route does.

const dom = installDom();
afterAll(() => dom.uninstall());

const React = await import('react');
const { act } = React;
for (const k of Object.keys(require.cache)) if (/react-dom[\\/](?:client\.js|cjs[\\/]react-dom-client\.)/.test(k)) delete require.cache[k];
const { createRoot } = trackRoots(require('react-dom/client') as typeof import('react-dom/client'));
const { default: MonthBreakdown } = await import('@/components/MonthBreakdown');
const { localMonth } = await import('@/lib/local-date');
const { formatDay } = await import('@/lib/format');
type Txn = import('@/components/MonthBreakdown').Txn;
type BulkAsk = import('@/lib/bulk-edit').BulkAsk;
type BulkAnswer = import('@/components/transaction-edits').BulkAnswer;
type BulkUndoAnswer = import('@/components/transaction-edits').BulkUndoAnswer;
type ReviewControls = import('@/components/review-state').ReviewControls;
type ApprovalTicket = import('@/components/review-state').ApprovalTicket;
type Tag = import('@/lib/tags').Tag;

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const month = localMonth();
const { taxonomy } = categoriesFor({}, { words: ['restaurants', 'coffee shops', 'groceries'] });
const cat = (name: string) => taxonomy.categories.find((c) => c.name === name)!;
const filed = (name: string) => ({ category: name, category_name: name, category_id: cat(name).id });
const TAGS: Tag[] = [
  { id: 'g_work', name: 'Work', color: 'blue' } as Tag,
  { id: 'g_travel', name: 'Travel', color: 'green' } as Tag,
];

const row = (id: string, name: string, d: string, over: Partial<Txn> = {}): Txn =>
  ({
    transaction_id: id,
    date: `${month}-${d}`,
    name,
    amount: 6.45,
    pending: false,
    account_name: 'Freedom',
    institution_name: 'Chase',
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
    ...filed('restaurants'),
    ...over,
  }) as Txn;

const START: Txn[] = [
  row('s1', 'Starbucks', '06'),
  row('s2', 'Starbucks', '05', { tags: ['g_work'] }),
  row('s3', 'Starbucks', '04', filed('coffee shops')),
];

/** What the fake route was asked, and how it answers next (the default:
 *  every row saved or already as asked, the list changed as the re-read
 *  would show it). */
let asks: BulkAsk[] = [];
let undos: string[] = [];
let answerNext: ((ask: BulkAsk) => BulkAnswer | Promise<BulkAnswer>) | null = null;
let undoNext: ((t: string) => BulkUndoAnswer | Promise<BulkUndoAnswer>) | null = null;
let setList: (f: (t: Txn[]) => Txn[]) => void = () => {};
let list: Txn[] = START;

/** The list as the route would leave it after `ask`, and each row's result. */
function applied(rows: Txn[], ask: BulkAsk): { rows: Txn[]; results: BulkAnswer & { ok: true } } {
  const ids = new Set(ask.rows.map((r) => r.transaction_id));
  const results: { transaction_id: string; status: 'saved' | 'unchanged' }[] = [];
  const next = rows.map((t) => {
    if (!ids.has(t.transaction_id)) return t;
    let out = t;
    if (ask.action === 'category') {
      const c = taxonomy.categories.find((x) => x.id === ask.category_id)!;
      out = t.category_id === c.id ? t : { ...t, ...filed(c.name) };
    } else if (ask.action === 'add_tags') {
      const tags = [...new Set([...(t.tags ?? []), ...ask.tag_ids])];
      out = tags.length === (t.tags ?? []).length ? t : { ...t, tags };
    } else if (ask.action === 'remove_tags') {
      const tags = (t.tags ?? []).filter((g) => !ask.tag_ids.includes(g));
      out = tags.length === (t.tags ?? []).length ? t : { ...t, tags: tags.length ? tags : undefined };
    } else {
      const ex = ask.action === 'exclude';
      out = (t.excluded === true) === ex ? t : { ...t, excluded: ex ? true : undefined };
    }
    results.push({ transaction_id: t.transaction_id, status: out === t ? 'unchanged' : 'saved' });
    return out;
  });
  return { rows: next, results: { ok: true, results, undo: 'sealed-1' } };
}

async function onBulkEdit(ask: BulkAsk): Promise<BulkAnswer> {
  asks.push(ask);
  if (answerNext) {
    const a = answerNext;
    answerNext = null;
    return a(ask);
  }
  const { rows, results } = applied(list, ask);
  list = rows;
  setList(() => rows);
  return results;
}
async function onBulkUndo(ticket: string): Promise<BulkUndoAnswer> {
  undos.push(ticket);
  if (undoNext) {
    const a = undoNext;
    undoNext = null;
    return a(ticket);
  }
  // Back as before the last change: the list as it started.
  const back = list.filter((t) => START.some((s) => s.transaction_id === t.transaction_id && JSON.stringify(s) !== JSON.stringify(t))).map((t) => t.transaction_id);
  list = START;
  setList(() => START);
  return { ok: true, results: back.map((transaction_id) => ({ transaction_id, status: 'restored' as const })) };
}

/** The review queue, on, approving and undoing as components/review-state.ts
 *  does: its error cleared as each starts and set on a refusal (the page
 *  drawn again), the rows shown approved at once unless `untilSaved`. */
let approved: string[][] = [];
let approvedHow: unknown[] = [];
let reviewUndone = 0;
/** The queue's next refusal of an approve or its Undo, in its words. */
let refuseApprove: string | null = null;
let refuseUndo: string | null = null;
function reviewOf(): ReviewControls {
  let error: string | null = null;
  const refused = (said: string) => {
    error = said;
    setList((l) => l.slice());
  };
  const show = (rows: readonly Txn[]) =>
    setList((l) => l.map((t) => (rows.some((r) => r.transaction_id === t.transaction_id) ? { ...t, needs_review: undefined, reviewed_at: 'now' } : t)));
  return {
    view: { on: true, since: null, unread: false, unknown: 0 },
    get error() {
      return error;
    },
    approve: async (rows: readonly Txn[], how?: { untilSaved?: boolean }): Promise<ApprovalTicket | null> => {
      approved.push(rows.map((r) => r.transaction_id));
      approvedHow.push(how ?? null);
      error = null;
      if (!how?.untilSaved) show(rows);
      await Promise.resolve();
      if (refuseApprove) {
        refused(refuseApprove);
        refuseApprove = null;
        return null;
      }
      if (how?.untilSaved) show(rows);
      return { items: rows.map((r) => ({ transaction_id: r.transaction_id, approved_at: 'now', previous: null })) };
    },
    undo: async () => {
      reviewUndone++;
      error = null;
      await Promise.resolve();
      if (refuseUndo) {
        refused(refuseUndo);
        refuseUndo = null;
        return false;
      }
      setList((l) => l.map((t) => (t.reviewed_at === 'now' ? { ...t, needs_review: true, reviewed_at: undefined } : t)));
      return true;
    },
  } as unknown as ReviewControls;
}

const pass = fakeClock();
const settle = (ms = 30) => pass(ms);

function Activity({ review, start, rule = true }: { review?: ReviewControls; start: Txn[]; rule?: boolean }) {
  const [txns, setTxns] = React.useState(start);
  setList = (f) => setTxns((t) => f(t));
  return (
    <MonthBreakdown
      txns={txns}
      notes={[]}
      loading={false}
      taxonomy={taxonomy}
      tags={TAGS}
      onRecategorize={() => {}}
      onRename={() => {}}
      onBulkEdit={onBulkEdit}
      onBulkUndo={onBulkUndo}
      review={review}
      ruleLevel={
        rule
          ? (draft, level) => (
              <div>
                <p>A rule for {draft.conditions[0].value}</p>
                <button type="button" onClick={level.onBack}>
                  Cancel the rule
                </button>
                <button type="button" onClick={level.onDone}>
                  Save the rule
                </button>
              </div>
            )
          : undefined
      }
    />
  );
}

const classOf = (e: FakeElement) => (e.getAttribute('class') ?? '').split(' ');
const focused = (): FakeElement | null => dom.document.activeElement;

function mount({ review, start = START, rule = true }: { review?: ReviewControls; start?: Txn[]; rule?: boolean } = {}) {
  asks = [];
  undos = [];
  approved = [];
  approvedHow = [];
  reviewUndone = 0;
  refuseApprove = null;
  refuseUndo = null;
  answerNext = null;
  undoNext = null;
  list = start;
  const host = dom.document.createElement('div');
  dom.document.body.appendChild(host);
  const root = createRoot(host as unknown as HTMLElement);
  act(() => root.render(<Activity review={review} start={start} rule={rule} />));
  const all = (t: (e: FakeElement) => boolean) => host.findAll(t);
  const dialog = () => all((e) => e.getAttribute('role') === 'dialog' && e.getAttribute('data-open') === 'true')[0] ?? null;
  const within = (el: FakeElement | null, t: (e: FakeElement) => boolean) => el?.findAll(t)[0] ?? null;
  const button = (label: string, el: FakeElement | null = dialog()) =>
    within(el, (e) => e.tagName === 'BUTTON' && (e.textContent.trim() === label || e.getAttribute('aria-label') === label));
  const action = (title: string) =>
    within(dialog(), (e) => e.tagName === 'BUTTON' && classOf(e).includes('list-row') && e.findAll((t) => classOf(t).includes('list-row-title'))[0]?.textContent === title);
  const actions = () =>
    (dialog()?.findAll((e) => e.tagName === 'BUTTON' && classOf(e).includes('list-row')) ?? []).map((b) => {
      const title = b.findAll((t) => classOf(t).includes('list-row-title'))[0]?.textContent;
      const sub = b.findAll((t) => classOf(t).includes('list-row-sub'))[0]?.textContent;
      return sub ? `${title} | ${sub}${b.getAttribute('disabled') !== null ? ' (off)' : ''}` : `${title}${b.getAttribute('disabled') !== null ? ' (off)' : ''}`;
    });
  const doneLine = () => within(dialog(), (e) => classOf(e).includes('notice') && classOf(e).includes('done'));
  const critical = () => (dialog()?.findAll((e) => classOf(e).includes('notice') && classOf(e).includes('critical')) ?? []).map((e) => e.textContent);
  const footer = () => within(dialog(), (e) => classOf(e).includes('sheet-footer'));
  const press = async (el: FakeElement | null | undefined) => {
    if (!el) throw new Error('nothing to press');
    el.focus();
    act(() => click(el));
    await settle();
  };
  const selectAll = () => all((e) => e.tagName === 'INPUT' && (e.getAttribute('aria-label') ?? '').startsWith('Select all'))[0] ?? null;
  const box = (name: string, day: string) => all((e) => e.tagName === 'INPUT' && e.getAttribute('aria-label')?.startsWith(`Select ${name}, ${formatDay(`${month}-${day}`)}`) === true)[0] ?? null;
  const toggle = (el: FakeElement | null) =>
    act(() => {
      el!.checked = !el!.checked;
      el!.dispatchEvent(new FakeEvent('click'));
    });
  const bar = () => all((e) => e.getAttribute('role') === 'region' && e.getAttribute('aria-label') === 'Selected transactions')[0] ?? null;
  const status = () => all((e) => e.getAttribute('role') === 'status' && e.getAttribute('class') === 'visually-hidden' && e.tagName === 'P')[0]?.textContent ?? null;
  /** Selects every row and opens Edit. */
  const edit = async () => {
    if (!bar()) toggle(selectAll());
    await press(button('Edit', bar()));
  };
  const key = async (k: string, at: FakeElement = focused() as FakeElement) => {
    const e = new FakeEvent('keydown');
    e.key = k;
    act(() => void at.dispatchEvent(e));
    await settle();
  };
  return { host, all, dialog, button, action, actions, doneLine, critical, footer, press, selectAll, box, toggle, bar, status, edit, key, unmount: () => act(() => root.unmount()) };
}

const day = (d: string) => formatDay(`${month}-${d}`);

describe('Edit opens the selection’s sheet (B1)', () => {
  test('Edit in the bar, named for the count; the sheet titled by it, with who and when, and its actions', async () => {
    const v = mount();
    v.toggle(v.selectAll());
    const edit = v.button('Edit', v.bar())!;
    expect(edit.getAttribute('aria-label')).toBe('Edit the 3 selected');
    expect(edit.getAttribute('aria-haspopup')).toBe('dialog');
    await v.press(edit);
    expect(v.dialog()!.getAttribute('aria-label')).toBe('3 transactions');
    expect(v.dialog()!.textContent).toContain(`All named Starbucks · ${day('04')} to ${day('06')}`);
    expect(v.dialog()!.findAll((e) => e.tagName === 'UL')[0].getAttribute('aria-label')).toBe('Actions for the 3 selected');
    expect(v.actions()).toEqual([
      'Change category | Now: Restaurants (2), Coffee shops (1)',
      'Add a tag',
      'Remove a tag | Work is on 1',
      'Exclude from budgets and reports | For one-offs: they stay in this list, out of totals, budgets, insights, bills and the Plan.',
    ]);
    v.unmount();
  });

  test('Approve while the queue is on and any selected needs review; none to review, no Approve', async () => {
    const v = mount({ review: reviewOf(), start: [START[0], { ...START[1], needs_review: true }, START[2]] });
    await v.edit();
    expect(v.actions().at(-1)).toBe('Approve | The 1 that needs review leaves To review.');
    v.unmount();
    const w = mount({ review: reviewOf() });
    await w.edit();
    expect(w.actions().some((a) => a.startsWith('Approve'))).toBe(false);
    w.unmount();
  });

  test('while the sheet is open, the list’s status line keeps what it said, so it never speaks over the sheet', async () => {
    const v = mount();
    v.toggle(v.selectAll());
    expect(v.status()).toBe('3 selected');
    await v.press(v.button('Edit', v.bar()));
    v.toggle(v.box('Starbucks', '06'));
    expect(v.status()).toBe('3 selected');
    await v.press(v.button('Close'));
    expect(v.status()).toBe('2 selected');
    v.unmount();
  });

  test('past 500, the actions wait for a narrower list and say so', async () => {
    const many = Array.from({ length: 501 }, (_, i) => row(`m${i}`, 'Starbucks', '06'));
    const v = mount({ start: many });
    await v.edit();
    expect(v.dialog()!.textContent).toContain('501 are selected, and one change takes 500 at most. Narrow the list to 500 or fewer.');
    expect(v.actions().every((a) => a.endsWith('(off)'))).toBe(true);
    v.unmount();
  });
});

describe('Change category (B2, C1)', () => {
  test('its level says what will move before it acts; saved, the done line is focused with Undo, the rule offer under it', async () => {
    const v = mount();
    await v.edit();
    await v.press(v.action('Change category'));
    expect(v.dialog()!.getAttribute('aria-label')).toBe('Change category');
    expect(v.dialog()!.textContent).toContain('3 transactions, all named Starbucks. Now: Restaurants (2), Coffee shops (1).');
    const select = v.dialog()!.findAll((e) => e.tagName === 'SELECT')[0];
    // Focus starts in the field (B2).
    expect(focused()).toBe(select);
    expect(v.footer()!.textContent).toContain('Choose where they go.');
    expect(v.button('Change 0')!.getAttribute('disabled')).not.toBeNull();
    act(() => type(select, cat('coffee shops').id));
    expect(v.footer()!.textContent).toContain('Changes 2 from Restaurants (1 already is Coffee shops). Undo puts each back as it was.');
    await v.press(v.button('Change 2'));
    // Sent with what the page showed of each, never a vote for the merchant.
    expect(asks).toEqual([
      {
        action: 'category',
        category_id: cat('coffee shops').id,
        // Only the rows that move: the one already in it is left as it is.
        rows: [
          { transaction_id: 's1', expect: 'restaurants' },
          { transaction_id: 's2', expect: 'restaurants' },
        ],
      },
    ]);
    expect(v.dialog()!.getAttribute('aria-label')).toBe('3 transactions');
    expect(v.doneLine()!.textContent).toBe('Done: Changed 2 to Coffee shops. 1 already was.');
    expect(focused()).toBe(v.doneLine());
    expect(v.button('Undo')).not.toBeNull();
    expect(v.dialog()!.textContent).toContain('Do the same for every transaction named “Starbucks”, past and future?');
    // The rows now as saved.
    expect(v.actions()[0]).toBe('Change category | Now: Coffee shops (3)');
    // The selection stays.
    expect(v.bar()!.textContent).toContain('3 selected');
    v.unmount();
  });

  test('Undo puts each back and says so, focus on the line; the offer goes with it', async () => {
    const v = mount();
    await v.edit();
    await v.press(v.action('Change category'));
    act(() => type(v.dialog()!.findAll((e) => e.tagName === 'SELECT')[0], cat('coffee shops').id));
    await v.press(v.button('Change 2'));
    await v.press(v.button('Undo'));
    expect(undos).toEqual(['sealed-1']);
    expect(v.doneLine()!.textContent).toBe('Done: Undone: the 2 are back in Restaurants, as before.');
    expect(focused()).toBe(v.doneLine());
    expect(v.button('Undo')).toBeNull();
    expect(v.dialog()!.textContent).not.toContain('Do the same');
    expect(v.actions()[0]).toBe('Change category | Now: Restaurants (2), Coffee shops (1)');
    v.unmount();
  });

  test('Undo not reached: said under it, Undo kept and focused, to press again', async () => {
    const v = mount();
    await v.edit();
    await v.press(v.action('Change category'));
    act(() => type(v.dialog()!.findAll((e) => e.tagName === 'SELECT')[0], cat('coffee shops').id));
    await v.press(v.button('Change 2'));
    undoNext = () => ({ ok: false, error: null });
    await v.press(v.button('Undo'));
    expect(v.critical()).toEqual(['Critical: Couldn’t undo: Nya could not be reached. Check your connection and press Undo again.']);
    expect(focused()).toBe(v.button('Undo'));
    expect(v.button('Undo')!.getAttribute('aria-describedby')).not.toBeNull();
    // Still says what was done.
    expect(v.doneLine()!.textContent).toBe('Done: Changed 2 to Coffee shops. 1 already was.');
    v.unmount();
  });

  test('a rule made from the done line: its level, then Undo goes and the line says why (C1, rule saved)', async () => {
    const v = mount();
    await v.edit();
    await v.press(v.action('Change category'));
    act(() => type(v.dialog()!.findAll((e) => e.tagName === 'SELECT')[0], cat('coffee shops').id));
    await v.press(v.button('Change 2'));
    await v.press(v.button('Make a rule'));
    expect(v.dialog()!.textContent).toContain('A rule for Starbucks');
    // Back from it: the offer again, focus on Make a rule.
    await v.press(v.button('Cancel the rule'));
    expect(focused()).toBe(v.button('Make a rule'));
    await v.press(v.button('Make a rule'));
    await v.press(v.button('Save the rule'));
    expect(v.doneLine()!.textContent).toBe('Done: Rule saved.');
    expect(focused()).toBe(v.doneLine());
    expect(v.button('Undo')).toBeNull();
    expect(v.dialog()!.textContent).toContain('The 2 you changed keep the category you gave them, so a later change to the rule won’t move them. Undo has gone');
    v.unmount();
  });

  test('No thanks takes the offer away, focus on Change category', async () => {
    const v = mount();
    await v.edit();
    await v.press(v.action('Change category'));
    act(() => type(v.dialog()!.findAll((e) => e.tagName === 'SELECT')[0], cat('coffee shops').id));
    await v.press(v.button('Change 2'));
    await v.press(v.button('No thanks'));
    expect(v.dialog()!.textContent).not.toContain('Do the same');
    expect(focused()).toBe(v.action('Change category'));
    v.unmount();
  });

  test('no offer when the rows changed have different names', async () => {
    const v = mount({ start: [START[0], row('k1', 'Peet’s', '03')] });
    await v.edit();
    await v.press(v.action('Change category'));
    act(() => type(v.dialog()!.findAll((e) => e.tagName === 'SELECT')[0], cat('coffee shops').id));
    await v.press(v.button('Change 2'));
    expect(v.doneLine()!.textContent).toBe('Done: Changed 2 to Coffee shops.');
    expect(v.button('Make a rule')).toBeNull();
    v.unmount();
  });
});

describe('Add and Remove a tag (B3, B4)', () => {
  test('Add: pick a tag or type one; the footer says to how many; saved, the done line', async () => {
    const v = mount();
    await v.edit();
    await v.press(v.action('Add a tag'));
    expect(v.dialog()!.getAttribute('aria-label')).toBe('Add a tag');
    expect(v.button('Add to 0')!.getAttribute('disabled')).not.toBeNull();
    await v.press(v.button('Work'));
    expect(v.button('Work')!.getAttribute('aria-pressed')).toBe('true');
    expect(v.footer()!.textContent).toContain('Adds Work to 2 (1 already has it). Undo takes it off again.');
    // A new one typed goes in as a pressed chip, made on save.
    act(() => type(v.dialog()!.findAll((e) => e.getAttribute('aria-label') === 'New tag')[0], 'Trip'));
    await v.press(v.button('Add'));
    expect(v.button('Trip')!.getAttribute('aria-pressed')).toBe('true');
    expect(v.footer()!.textContent).toContain('Adds Work and Trip to all 3. Undo takes them off again.');
    await v.press(v.button('Trip'));
    await v.press(v.button('Add to 2'));
    // Only the rows missing it.
    expect(asks).toEqual([{ action: 'add_tags', tag_ids: ['g_work'], rows: [{ transaction_id: 's1' }, { transaction_id: 's3' }] }]);
    expect(v.doneLine()!.textContent).toBe('Done: Added Work to 2. 1 already had it.');
    expect(focused()).toBe(v.doneLine());
    v.unmount();
  });

  test('Add, not reached: the level stays, says so in its footer, focus on the action (D2)', async () => {
    const v = mount();
    await v.edit();
    await v.press(v.action('Add a tag'));
    await v.press(v.button('Travel'));
    answerNext = () => ({ ok: false, error: null });
    await v.press(v.button('Add to 3'));
    expect(v.dialog()!.getAttribute('aria-label')).toBe('Add a tag');
    expect(v.critical()).toEqual(['Critical: Couldn’t add Travel: Nya could not be reached. Check your connection and try again.']);
    expect(focused()).toBe(v.button('Add to 3'));
    expect(v.button('Add to 3')!.getAttribute('aria-describedby')).toBe(v.footer()!.findAll((e) => classOf(e).includes('sheet-footer-note'))[0].getAttribute('id'));
    // Refused by Nya in its words: nothing was written.
    answerNext = () => ({ ok: false, error: 'That tag no longer exists. Reload to see your tags as they are.' });
    await v.press(v.button('Add to 3'));
    expect(v.critical()).toEqual(['Critical: Couldn’t add Travel. That tag no longer exists. Reload to see your tags as they are. No transaction was changed.']);
    v.unmount();
  });

  test('Remove: the tags on them with their counts; sends only the rows that have it', async () => {
    const v = mount();
    await v.edit();
    await v.press(v.action('Remove a tag'));
    expect(v.dialog()!.textContent).toContain('The tags on these 3. Pick any to take off.');
    await v.press(v.button('Work (1)'));
    expect(v.footer()!.textContent).toContain('Takes Work off the 1 that has it. Undo puts it back.');
    await v.press(v.button('Remove from 1'));
    expect(asks).toEqual([{ action: 'remove_tags', tag_ids: ['g_work'], rows: [{ transaction_id: 's2' }] }]);
    expect(v.doneLine()!.textContent).toBe('Done: Took Work off 1.');
    // Back on the first level, none has a tag now.
    expect(v.actions()[2]).toBe('Remove a tag | None of these has a tag (off)');
    v.unmount();
  });

  test('Cancel, the back arrow and Escape go back, focus on the row that opened the level; the selection stays', async () => {
    const v = mount();
    await v.edit();
    await v.press(v.action('Add a tag'));
    await v.press(v.button('Cancel'));
    expect(v.dialog()!.getAttribute('aria-label')).toBe('3 transactions');
    expect(focused()).toBe(v.action('Add a tag'));
    await v.press(v.action('Remove a tag'));
    await v.press(v.button('Back'));
    expect(focused()).toBe(v.action('Remove a tag'));
    await v.press(v.action('Add a tag'));
    await v.key('Escape', v.button('Work')!);
    expect(v.dialog()!.getAttribute('aria-label')).toBe('3 transactions');
    expect(v.bar()!.textContent).toContain('3 selected');
    // Escape on the first level closes the sheet, and keeps the selection.
    await v.key('Escape', v.action('Add a tag')!);
    expect(v.dialog()).toBeNull();
    expect(v.bar()!.textContent).toContain('3 selected');
    v.unmount();
  });
});

describe('Exclude, Include and Approve act at once (C2, C3)', () => {
  test('Exclude: the done line focused with Undo; the row now offers Include', async () => {
    const v = mount();
    await v.edit();
    await v.press(v.action('Exclude from budgets and reports'));
    expect(asks).toEqual([{ action: 'exclude', rows: [{ transaction_id: 's1' }, { transaction_id: 's2' }, { transaction_id: 's3' }] }]);
    expect(v.doneLine()!.textContent).toBe('Done: Excluded 3: they stay in this list, out of totals, budgets, insights, bills and the Plan.');
    expect(focused()).toBe(v.doneLine());
    expect(v.actions().at(-1)).toBe('Include in budgets and reports | Puts them back in totals, budgets, insights, bills and the Plan.');
    await v.press(v.button('Undo'));
    expect(v.doneLine()!.textContent).toBe('Done: Undone: the 3 count in totals, budgets, insights, bills and the Plan, as before.');
    v.unmount();
  });

  test('a mixed selection offers each way with its count', async () => {
    const v = mount({ start: [START[0], { ...START[1], excluded: true }, START[2]] });
    await v.edit();
    expect(v.actions().slice(3)).toEqual([
      'Exclude the 2 included | For one-offs: they stay in this list, out of totals, budgets, insights, bills and the Plan.',
      'Include the 1 excluded | Puts it back in totals, budgets, insights, bills and the Plan.',
    ]);
    await v.press(v.action('Include the 1 excluded'));
    expect(asks).toEqual([{ action: 'include', rows: [{ transaction_id: 's2' }] }]);
    v.unmount();
  });

  test('Approve: the queue’s own, in its words, with its Undo', async () => {
    const v = mount({ review: reviewOf(), start: [START[0], { ...START[1], needs_review: true }, START[2]] });
    await v.edit();
    await v.press(v.action('Approve'));
    expect(approved).toEqual([['s2']]);
    // Shown approved once saved, so a refusal leaves the rows as they were.
    expect(approvedHow).toEqual([{ untilSaved: true }]);
    expect(v.doneLine()!.textContent).toBe('Done: Approved 1 transaction.');
    expect(focused()).toBe(v.doneLine());
    expect(v.action('Approve')).toBeNull();
    await v.press(v.button('Undo'));
    expect(reviewUndone).toBe(1);
    expect(v.doneLine()!.textContent).toBe('Done: Undone: it’s back in To review.');
    v.unmount();
  });

  test('Approve refused: the queue’s words at the top, focus back on Approve, the last action’s Undo kept', async () => {
    const v = mount({ review: reviewOf(), start: [{ ...START[0], needs_review: true }, START[1]] });
    await v.edit();
    await v.press(v.action('Exclude from budgets and reports'));
    refuseApprove = 'Could not approve them. Please try again.';
    await v.press(v.action('Approve'));
    expect(v.critical()).toEqual(['Critical: Could not approve them. Please try again.']);
    expect(focused()).toBe(v.action('Approve'));
    expect(v.bar()!.textContent).toContain('2 selected');
    // Nothing went through, so what the exclusion said, and its Undo, stand.
    expect(v.doneLine()!.textContent).toBe('Done: Excluded 2: they stay in this list, out of totals, budgets, insights, bills and the Plan.');
    expect(v.button('Undo')).not.toBeNull();
    // The next action clears it.
    await v.press(v.button('Undo'));
    expect(v.critical()).toEqual([]);
    v.unmount();
  });

  test('an approval’s Undo refused: the queue’s words under Undo, focus on it', async () => {
    const v = mount({ review: reviewOf(), start: [{ ...START[0], needs_review: true }] });
    await v.edit();
    await v.press(v.action('Approve'));
    refuseUndo = 'Could not undo that. Please try again.';
    await v.press(v.button('Undo'));
    expect(v.critical()).toEqual(['Critical: Could not undo that. Please try again.']);
    expect(focused()).toBe(v.button('Undo'));
    v.unmount();
  });
});

describe('when it goes partly or not at all (D1, C4)', () => {
  test('rows not changed are named with why; the rest are said done, with Undo', async () => {
    const v = mount();
    await v.edit();
    await v.press(v.action('Change category'));
    act(() => type(v.dialog()!.findAll((e) => e.tagName === 'SELECT')[0], cat('groceries').id));
    answerNext = () => ({
      ok: true,
      undo: 'sealed-2',
      incomplete: true,
      results: [
        { transaction_id: 's1', status: 'saved' },
        { transaction_id: 's2', status: 'refused', reason: 'changed', message: 'x', now: 'coffee shops' },
        { transaction_id: 's3', status: 'not_reached' },
      ],
    });
    await v.press(v.button('Change 3'));
    expect(v.doneLine()!.textContent).toBe('Done: Changed 1 to Groceries.');
    expect(v.critical()).toEqual([
      `Critical: Not changed: Starbucks, ${day('05')}. It was moved to Coffee shops on another device since this list loaded, so Nya left it there. Change category again to set it too.` +
        `Not changed: Starbucks, ${day('04')}. Nya stopped part way through and left it as it was. Try again to change it too.`,
    ]);
    expect(v.button('Undo')).not.toBeNull();
    expect(focused()).toBe(v.doneLine());
    v.unmount();
  });

  test('none saved: no done line; the refusal is focused', async () => {
    const v = mount();
    await v.edit();
    answerNext = () => ({ ok: true, undo: null, results: START.map((t) => ({ transaction_id: t.transaction_id, status: 'refused' as const, reason: 'gone' as const, message: 'x' })) });
    await v.press(v.action('Exclude from budgets and reports'));
    expect(v.doneLine()).toBeNull();
    expect(v.critical()[0]).toBe(`Critical: Not changed: Starbucks, ${day('06')}; Starbucks, ${day('05')}; Starbucks, ${day('04')}. They were deleted or moved since this list loaded.`);
    expect(focused()!.getAttribute('class')).toBe('notice critical');
    expect(v.button('Undo')).toBeNull();
    v.unmount();
  });

  test('saved with no Undo kept: said so', async () => {
    const v = mount();
    await v.edit();
    answerNext = (ask) => ({ ...applied(list, ask).results, undo: null, undo_unavailable: true });
    await v.press(v.action('Exclude from budgets and reports'));
    expect(v.button('Undo')).toBeNull();
    expect(v.dialog()!.textContent).toContain('This change can’t be undone from here: Nya couldn’t keep what Undo needs.');
    v.unmount();
  });

  test('rows a change takes out of the list leave the selection; with none left, the sheet keeps its done line and Undo, which brings them back to both (C4)', async () => {
    const v = mount();
    // The list searched to "Starbucks" but shown only for Restaurants: the
    // two that move to Coffee shops leave it.
    const search = v.all((e) => e.getAttribute('placeholder') === 'Search transactions')[0];
    act(() => type(search, 'restaurants'));
    await settle();
    v.toggle(v.selectAll());
    expect(v.bar()!.textContent).toContain('2 selected');
    await v.press(v.button('Edit', v.bar()));
    await v.press(v.action('Change category'));
    act(() => type(v.dialog()!.findAll((e) => e.tagName === 'SELECT')[0], cat('coffee shops').id));
    await v.press(v.button('Change 2'));
    expect(v.bar()).toBeNull();
    expect(v.dialog()!.getAttribute('aria-label')).toBe('Change category');
    expect(v.doneLine()!.textContent).toBe('Done: Changed 2 to Coffee shops.');
    expect(v.dialog()!.textContent).toContain('They’ve left the list, which no longer matches them, and the selection with them. Undo brings them back to both.');
    expect(v.actions()).toEqual([]);
    await v.press(v.button('Undo'));
    expect(v.bar()!.textContent).toContain('2 selected');
    expect(v.dialog()!.getAttribute('aria-label')).toBe('2 transactions');
    v.unmount();
  });

  test('closed with none left, focus goes to Select all (D3)', async () => {
    const v = mount();
    const search = v.all((e) => e.getAttribute('placeholder') === 'Search transactions')[0];
    act(() => type(search, 'restaurants'));
    await settle();
    v.toggle(v.selectAll());
    await v.press(v.button('Edit', v.bar()));
    await v.press(v.action('Change category'));
    act(() => type(v.dialog()!.findAll((e) => e.tagName === 'SELECT')[0], cat('coffee shops').id));
    await v.press(v.button('Change 2'));
    await v.press(v.button('Close'));
    await settle(300);
    expect(v.dialog()).toBeNull();
    expect(focused()).toBe(v.selectAll() ?? v.all((e) => e.tagName === 'H2' && e.textContent === 'Transactions')[0]);
    v.unmount();
  });
});

describe('what stays true after a refusal or an Undo', () => {
  /** Selects the rows filed under Restaurants (two of the three), and
   *  moves them to Coffee shops: they leave the list, and the selection. */
  async function moveOut(v: ReturnType<typeof mount>) {
    const search = v.all((e) => e.getAttribute('placeholder') === 'Search transactions')[0];
    act(() => type(search, 'restaurants'));
    await settle();
    v.toggle(v.selectAll());
    await v.press(v.button('Edit', v.bar()));
    await v.press(v.action('Change category'));
    act(() => type(v.dialog()!.findAll((e) => e.tagName === 'SELECT')[0], cat('coffee shops').id));
    await v.press(v.button('Change 2'));
  }

  test('an action refused whole leaves the last one’s done line and Undo as they were', async () => {
    const v = mount();
    await v.edit();
    await v.press(v.action('Change category'));
    act(() => type(v.dialog()!.findAll((e) => e.tagName === 'SELECT')[0], cat('coffee shops').id));
    await v.press(v.button('Change 2'));
    await v.press(v.action('Add a tag'));
    await v.press(v.button('Travel'));
    answerNext = () => ({ ok: false, error: 'That tag no longer exists.' });
    await v.press(v.button('Add to 3'));
    await v.press(v.button('Cancel'));
    expect(v.doneLine()!.textContent).toBe('Done: Changed 2 to Coffee shops. 1 already was.');
    expect(v.button('Undo')).not.toBeNull();
    v.unmount();
  });

  test('an answer that can’t be read, after it all saved: the action has nothing left to do, so focus goes to what was said', async () => {
    const v = mount();
    await v.edit();
    await v.press(v.action('Change category'));
    act(() => type(v.dialog()!.findAll((e) => e.tagName === 'SELECT')[0], cat('coffee shops').id));
    answerNext = (ask) => {
      const { rows } = applied(list, ask);
      list = rows;
      setList(() => rows);
      return { ok: false, error: null, unread: true };
    };
    await v.press(v.button('Change 2'));
    expect(v.button('Change 0')!.getAttribute('disabled')).not.toBeNull();
    expect(v.critical()).toEqual(['Critical: Couldn’t change the category: Nya’s answer couldn’t be read, so some may have saved. Try again for the rest.']);
    expect(focused()!.textContent).toContain('Nya’s answer couldn’t be read');
    v.unmount();
  });

  test('what Undo couldn’t put back is named, though it left the list', async () => {
    const v = mount();
    await moveOut(v);
    undoNext = () => ({
      ok: true,
      results: [
        { transaction_id: 's1', status: 'restored' },
        { transaction_id: 's2', status: 'refused', reason: 'changed', message: 'x' },
      ],
    });
    await v.press(v.button('Undo'));
    expect(v.critical()).toEqual([`Critical: Not undone: Starbucks, ${day('05')}. It was changed again since, on another device or in another tab, so Nya left it as it is.`]);
    v.unmount();
  });

  test('No thanks with none left to change: focus on the done line', async () => {
    const v = mount();
    await moveOut(v);
    await v.press(v.button('No thanks'));
    expect(focused()).toBe(v.doneLine());
    v.unmount();
  });

  test('a rule saved after an Undo that failed: the Undo’s refusal goes with it', async () => {
    const v = mount();
    await v.edit();
    await v.press(v.action('Change category'));
    act(() => type(v.dialog()!.findAll((e) => e.tagName === 'SELECT')[0], cat('coffee shops').id));
    await v.press(v.button('Change 2'));
    undoNext = () => ({ ok: false, error: null });
    await v.press(v.button('Undo'));
    expect(v.critical()).toHaveLength(1);
    await v.press(v.button('Make a rule'));
    await v.press(v.button('Save the rule'));
    expect(v.doneLine()!.textContent).toBe('Done: Rule saved.');
    expect(v.critical()).toEqual([]);
    v.unmount();
  });
});
