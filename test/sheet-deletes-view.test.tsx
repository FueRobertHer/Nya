import { afterAll, describe, expect, test } from 'bun:test';
import { installDom, trackRoots, click, type, type FakeElement } from './mini-dom';
import { categoriesFor } from './category-fixture';

// Deleting from a sheet (docs/design/design-system.md, Destructive action
// row): a goal's, a rule's, the target allocation, a split, a category's, a
// group's and a tag's. Each is the sheet's last action row, never a button
// that acts at once; it opens a level of the same sheet that says what goes
// and that it can't be undone, with Cancel then Delete in the footer. The
// level's Cancel takes focus; Cancel goes back to the form as it was typed,
// focus on the row; a refused delete is said beside Delete; once deleted the
// sheet closes, or goes back to its list, which says so. Used as a person
// would (react-dom/client over test/mini-dom.ts).

const dom = installDom();
const realFetch = globalThis.fetch;
afterAll(() => {
  globalThis.fetch = realFetch;
  dom.uninstall();
});

const React = await import('react');
const { act, useState } = React;
// React's client reads what the document supports once, when it loads.
for (const k of Object.keys(require.cache)) if (/react-dom[\\/](?:client\.js|cjs[\\/]react-dom-client\.)/.test(k)) delete require.cache[k];
const { createRoot } = trackRoots(require('react-dom/client') as typeof import('react-dom/client'));
const { default: GoalSheet } = await import('@/components/GoalSheet');
const { default: RulesCard } = await import('@/components/RulesCard');
const { default: RuleSheet } = await import('@/components/RuleSheet');
const { useRules } = await import('@/components/rules-state');
const { default: AllocationCard } = await import('@/components/AllocationCard');
const { addRule, deleteRule, emptyRuleSet } = await import('@/lib/rules');
const { indexTaxonomy } = await import('@/lib/categories');
const { allocate, planMix } = await import('@/lib/allocation/allocation');
const { EMPTY_SETTINGS } = await import('@/lib/allocation/settings');
const { initialListState } = await import('@/lib/whole-list-store');
const { DEFAULT_PLAN } = await import('@/lib/fire/plan');
const { localDate } = await import('@/lib/local-date');
const { default: CategoryManager } = await import('@/components/CategoryManager');
const { default: TagsCard } = await import('@/components/TagsCard');
const { useTagList } = await import('@/components/tags-state');
const { addGroup, renameCategory, renameGroup } = await import('@/lib/categories');
type Taxonomy = import('@/lib/categories').Taxonomy;
type Tag = import('@/lib/tags').Tag;
type Goal = import('@/lib/goal-model').Goal;
type GoalAccount = import('@/lib/goal-view').GoalAccount;
type AllocationSettings = import('@/lib/allocation/settings').AllocationSettings;
type AllocInstitution = import('@/lib/allocation/allocation').AllocInstitution;

const body = () => dom.document.body;
const classOf = (e: FakeElement) => (e.getAttribute('class') ?? '').split(' ');
const dialog = (title: string) => body().findAll((e) => e.getAttribute('role') === 'dialog' && e.getAttribute('aria-label') === title)[0] ?? null;
const footerOf = (d: FakeElement | null) => d?.findAll((e) => classOf(e).includes('sheet-footer'))[0] ?? null;
const buttons = (within: FakeElement | null) => (within?.findAll((e) => e.tagName === 'BUTTON') ?? []).map((b) => [b.textContent, b.getAttribute('class')]);
const button = (within: FakeElement | null, words: string) => within?.findAll((e) => e.tagName === 'BUTTON' && e.textContent.trim() === words)[0] ?? null;
/** An action row, by its title. */
const row = (within: FakeElement | null, title: string) =>
  within?.findAll((e) => e.tagName === 'BUTTON' && classOf(e).includes('list-row') && e.findAll((t) => classOf(t).includes('list-row-title'))[0]?.textContent === title)[0] ?? null;
const rowTitles = (within: FakeElement | null) => (within?.findAll((e) => classOf(e).includes('list-row-title')) ?? []).map((t) => t.textContent);
const field = (within: FakeElement | null, label: string) =>
  within?.findAll((e) => e.tagName === 'LABEL' && e.textContent.startsWith(label))[0]?.findAll((e) => e.tagName === 'INPUT')[0] ?? null;
const valueOf = (el: FakeElement | null) => (el as unknown as { value: string } | null)?.value;
const focused = () => dom.document.activeElement;
const backOf = (d: FakeElement | null) => d?.findAll((e) => e.tagName === 'BUTTON' && e.getAttribute('aria-label') === 'Back')[0] ?? null;
/** The done notice a sheet ends on. */
const doneIn = (d: FakeElement | null) => d?.findAll((e) => classOf(e).includes('notice') && classOf(e).includes('done'))[0] ?? null;
const notesIn = (d: FakeElement | null) => footerOf(d)?.findAll((e) => classOf(e).includes('sheet-footer-note')).length ?? 0;
const settle = async () => {
  for (let i = 0; i < 3; i++) await act(async () => void (await new Promise((r) => setTimeout(r, 5))));
};
const press = async (el: FakeElement | null | undefined) => {
  if (!el) throw new Error('nothing to press');
  await act(async () => click(el));
  await settle();
};

async function mount(node: React.ReactNode) {
  const host = dom.document.createElement('div');
  dom.document.body.appendChild(host);
  const root = createRoot(host as unknown as HTMLElement);
  await act(async () => root.render(node));
  await settle();
  return { host, unmount: () => act(async () => root.unmount()) };
}

/** The level that asks, as every one of these draws it: its question, then
 *  Cancel (with focus) and Delete in the footer. */
function expectAsking(title: string, question: string) {
  const ask = dialog(title);
  expect(ask?.getAttribute('data-open')).toBe('true');
  expect(ask!.textContent).toContain(question);
  // A back arrow to the form.
  expect(ask!.findAll((e) => e.tagName === 'BUTTON' && e.getAttribute('aria-label') === 'Back').length).toBe(1);
  const footer = footerOf(ask)!;
  expect(buttons(footer).filter(([words]) => words !== '')).toEqual([
    ['Cancel', 'btn secondary'],
    ['Delete', 'btn danger'],
  ]);
  expect(focused() === button(footer, 'Cancel')).toBe(true);
  return footer;
}

/** A refused delete: still asking, its reason a footer note Delete is
 *  described by. */
function expectRefused(title: string, reason: string) {
  const footer = footerOf(dialog(title))!;
  const note = footer.findAll((e) => classOf(e).includes('sheet-footer-note'))[0]!;
  expect(note.textContent).toContain(reason);
  expect(button(footer, 'Delete')!.getAttribute('aria-describedby')).toBe(note.getAttribute('id'));
}

describe('a goal', () => {
  const ACCOUNTS: GoalAccount[] = [{ account_id: 'sav', name: 'Savings', institution: 'Chase', balance: 10_000, currency: 'USD', type: 'depository' }];
  const trip: Goal = { id: 'trip', name: 'Trip', target: 80_000, account_id: 'sav' };
  const bike: Goal = { id: 'bike', name: 'Bike', target: 900, account_id: 'sav' };

  test('Archive goal then Delete goal, as rows; Delete asks in a level, Cancel keeps what was typed, a refusal is said, then it goes', async () => {
    const saves: Goal[][] = [];
    let refuse = true;
    function Harness() {
      const [open, setOpen] = useState(true);
      const [error, setError] = useState<string | null>(null);
      return (
        <GoalSheet
          open={open}
          goal={trip}
          goals={[trip, bike]}
          accounts={ACCOUNTS}
          flows={null}
          today={localDate()}
          saveError={error}
          onClose={() => setOpen(false)}
          onSave={async (next) => {
            saves.push(next);
            if (!refuse) return true;
            setError('It couldn’t be saved.');
            return false;
          }}
        />
      );
    }
    const v = await mount(<Harness />);
    const edit = dialog('Edit goal')!;
    // No danger-outline button: the actions are rows, Delete last and in --neg.
    expect(edit.findAll((e) => classOf(e).includes('danger-outline')).length).toBe(0);
    expect(rowTitles(edit)).toEqual(['Archive goal', 'Delete goal']);
    expect(row(edit, 'Delete goal')!.getAttribute('class')).toBe('list-row neg');
    expect(row(edit, 'Archive goal')!.getAttribute('class')).toBe('list-row');
    // Archive saves what is typed too: with a name it can't save, its row
    // waits, the note beside the rows saying why.
    await act(async () => type(field(edit, 'Name')!, ' '));
    expect(row(edit, 'Archive goal')!.hasAttribute('disabled')).toBe(true);
    expect(edit.textContent).toContain('Archiving saves your changes too, so it waits until they can be saved.');
    await act(async () => type(field(edit, 'Name')!, 'Trip to Japan'));
    expect(row(edit, 'Archive goal')!.hasAttribute('disabled')).toBe(false);

    await press(row(edit, 'Delete goal'));
    expect(saves).toEqual([]);
    expectAsking('Delete goal', 'Delete Trip for good? It can\'t be undone. Archiving keeps it instead, with its history.');

    // Cancel: back to the form, as typed, focus on the row.
    await press(button(footerOf(dialog('Delete goal')), 'Cancel'));
    const back = dialog('Edit goal')!;
    expect(valueOf(field(back, 'Name'))).toBe('Trip to Japan');
    expect(focused() === row(back, 'Delete goal')).toBe(true);

    // Refused: still asking, saying why beside Delete.
    await press(row(back, 'Delete goal'));
    await press(button(footerOf(dialog('Delete goal')), 'Delete'));
    expect(saves).toEqual([[bike]]);
    expectRefused('Delete goal', 'It couldn’t be saved.');

    // Back to the form, what the delete said stays with the delete.
    await press(button(footerOf(dialog('Delete goal')), 'Cancel'));
    expect(footerOf(dialog('Edit goal'))!.findAll((e) => classOf(e).includes('sheet-footer-note')).length).toBe(0);
    await press(row(dialog('Edit goal'), 'Delete goal'));
    expect(footerOf(dialog('Delete goal'))!.findAll((e) => classOf(e).includes('sheet-footer-note')).length).toBe(0);

    refuse = false;
    await press(button(footerOf(dialog('Delete goal')), 'Delete'));
    expect(saves.at(-1)).toEqual([bike]);
    expect(dialog('Delete goal')?.getAttribute('data-open') ?? 'false').toBe('false');
    await v.unmount();
  });
});

describe('a rule', () => {
  const { taxonomy } = categoriesFor({}, { words: ['shopping'] });
  const ctx = { ix: indexTaxonomy(taxonomy), tags: { version: 1 as const, tags: [] } };
  const made = addRule(emptyRuleSet(), { conditions: [{ field: 'name', op: 'contains', value: 'amzn' }], actions: { hide: true } }, ctx, () => 'r1');

  test('Delete rule is the drawer’s last row; it asks in a level, says a refusal, and once gone focus goes to New rule', async () => {
    let rules = made.set;
    let refuse = true;
    const sent: unknown[] = [];
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const path = new URL(String(input), 'http://nya.test').pathname;
      if (path === '/api/rules' && (init?.method ?? 'GET') === 'GET') return Response.json({ rules });
      if (path === '/api/rules') {
        const asked = JSON.parse(String(init!.body));
        sent.push(asked);
        if (refuse) return Response.json({ error: 'It couldn’t be deleted.' }, { status: 500 });
        rules = deleteRule(rules, asked.id);
        return Response.json({ rules });
      }
      return Response.json({ error: 'Not here.' }, { status: 404 });
    }) as typeof fetch;
    function Harness() {
      const state = useRules();
      return (
        <>
          <RulesCard rules={state} taxonomy={taxonomy} tags={[]} accounts={[]} onChanged={() => {}} />
          <RuleSheet rules={state} taxonomy={taxonomy} tags={[]} accounts={[]} onChanged={() => {}} />
        </>
      );
    }
    const v = await mount(<Harness />);
    const edit = v.host.findAll((e) => e.tagName === 'BUTTON' && e.getAttribute('aria-label') === 'Edit rule 1')[0]!;
    await act(async () => edit.focus());
    await press(edit);
    const drawer = dialog('Edit rule')!;
    expect(drawer.findAll((e) => classOf(e).includes('danger-outline')).length).toBe(0);
    expect(row(drawer, 'Delete rule')!.getAttribute('class')).toBe('list-row neg');

    await press(row(drawer, 'Delete rule'));
    expect(sent).toEqual([]);
    expectAsking('Delete rule', 'Delete this rule? It can\'t be undone.');

    await press(button(footerOf(dialog('Delete rule')), 'Cancel'));
    expect(focused() === row(dialog('Edit rule'), 'Delete rule')).toBe(true);

    await press(row(dialog('Edit rule'), 'Delete rule'));
    await press(button(footerOf(dialog('Delete rule')), 'Delete'));
    expect(sent).toEqual([{ action: 'delete', id: 'r1' }]);
    expectRefused('Delete rule', 'It couldn’t be deleted.');

    refuse = false;
    await press(button(footerOf(dialog('Delete rule')), 'Delete'));
    await act(async () => void (await new Promise((r) => setTimeout(r, 300))));
    expect(dialog('Delete rule')).toBeNull();
    // Its row, Edit with it, is gone: focus is on New rule.
    expect(v.host.findAll((e) => e.getAttribute('aria-label') === 'Edit rule 1').length).toBe(0);
    expect(focused() === button(v.host, 'New rule')).toBe(true);
    await v.unmount();
    globalThis.fetch = realFetch;
  });
});

describe('the target allocation', () => {
  const institutions: AllocInstitution[] = [
    { name: 'Vanguard', error: false, staleAsOf: null, missing: 0, accounts: [{ account_id: 'brk', name: 'Brokerage', type: 'investment', subtype: 'brokerage', balance: 100_000, currency: 'USD' }] },
  ];
  const target = { 'us-stocks': 60, bonds: 40 };

  test('Delete the target asks in a level, Cancel keeps what was typed, a refusal is said, then it goes and focus is back on the card', async () => {
    let refuse = true;
    const saves: AllocationSettings[] = [];
    globalThis.fetch = (async () => Response.json({ error: 'Not here.' }, { status: 404 })) as unknown as typeof fetch;
    function Harness() {
      const [value, setValue] = useState<AllocationSettings | null>({ ...EMPTY_SETTINGS, target });
      const alloc = allocate({ institutions, holdings: [], settings: value, currency: 'USD' });
      return (
        <AllocationCard
          allocation={{
            settings: { ...initialListState<AllocationSettings | null>(null), status: 'ready', value },
            load: async () => {},
            // As the store saves: what is sent is taken at once, and put
            // back if the server refuses it (lib/whole-list-store.ts).
            save: async (next) => {
              saves.push(next);
              const before = value;
              setValue(next);
              await new Promise((r) => setTimeout(r, 1));
              if (refuse) setValue(before);
              return !refuse;
            },
            withSettings: true,
            alloc,
            mix: planMix(alloc),
          }}
          plan={DEFAULT_PLAN}
          onUseMix={() => {}}
          institutions={institutions}
          balancesAsOf={null}
        />
      );
    }
    const v = await mount(<Harness />);
    const change = button(v.host, 'Change target')!;
    await act(async () => change.focus());
    await press(change);
    const form = dialog('Target allocation')!;
    expect(form.findAll((e) => classOf(e).includes('danger-outline')).length).toBe(0);
    expect(row(form, 'Delete the target')!.getAttribute('class')).toBe('list-row neg');
    await act(async () => type(field(form, 'Bonds')!, '35'));

    await press(row(form, 'Delete the target'));
    expect(saves).toEqual([]);
    expectAsking('Delete the target', 'Delete your target allocation? It can’t be undone.');

    await press(button(footerOf(dialog('Delete the target')), 'Cancel'));
    const back = dialog('Target allocation')!;
    expect(valueOf(field(back, 'Bonds'))).toBe('35');
    expect(focused() === row(back, 'Delete the target')).toBe(true);

    await press(row(back, 'Delete the target'));
    await press(button(footerOf(dialog('Delete the target')), 'Delete'));
    expect(saves).toEqual([{ ...EMPTY_SETTINGS, target: null }]);
    expectRefused('Delete the target', 'It was not deleted. Try again in a moment.');

    // The back arrow (as Escape) goes back without what the delete said.
    await press(dialog('Delete the target')!.findAll((e) => e.tagName === 'BUTTON' && e.getAttribute('aria-label') === 'Back')[0]);
    const again = dialog('Target allocation')!;
    expect(footerOf(again)!.findAll((e) => classOf(e).includes('sheet-footer-note')).length).toBe(0);
    expect(valueOf(field(again, 'Bonds'))).toBe('35');

    refuse = false;
    await press(row(again, 'Delete the target'));
    expectAsking('Delete the target', 'Delete your target allocation? It can’t be undone.');
    await press(button(footerOf(dialog('Delete the target')), 'Delete'));
    await act(async () => void (await new Promise((r) => setTimeout(r, 300))));
    expect(dialog('Delete the target')).toBeNull();
    // The card's button, now Set a target, has focus back.
    expect(focused() === change).toBe(true);
    expect(change.textContent).toBe('Set a target');
    await v.unmount();
    globalThis.fetch = realFetch;
  });
});

/** The categories route (app/api/categories), as it answers: the set after
 *  each change, or `refuse` while it is set. */
function categoriesRoute(start: Taxonomy) {
  const route = { set: start, sent: [] as Record<string, unknown>[], refuse: null as string | null };
  globalThis.fetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
    const asked = JSON.parse(String(init!.body)) as Record<string, string>;
    route.sent.push(asked);
    if (route.refuse) return Response.json({ error: route.refuse }, { status: 409 });
    const t = route.set;
    if (asked.action === 'delete-category') route.set = { ...t, categories: t.categories.filter((c) => c.id !== asked.id) };
    else if (asked.action === 'delete-group') route.set = { ...t, groups: t.groups.filter((g) => g.id !== asked.id) };
    else if (asked.action === 'rename-category') route.set = renameCategory(t, asked.id, asked.name);
    else if (asked.action === 'rename-group') route.set = renameGroup(t, asked.id, asked.name);
    return Response.json({ categories: route.set });
  }) as typeof fetch;
  return route;
}

/** The Categories sheet, holding the set it is given back. */
function Categories({ start }: { start: Taxonomy }) {
  const [set, setSet] = useState(start);
  return <CategoryManager open taxonomy={set} onClose={() => {}} onTaxonomy={(t) => setSet(t as Taxonomy)} />;
}

describe('a category', () => {
  const { taxonomy } = categoriesFor({}, { words: ['coffee'], groups: { coffee: 'Food' } });
  const coffee = taxonomy.categories.find((c) => c.name === 'coffee')!.id;

  test('Delete category is its last row; it asks in a level, Cancel keeps what was typed, a refusal says what to do instead, then the list says it went', async () => {
    const route = categoriesRoute(taxonomy);
    const v = await mount(<Categories start={taxonomy} />);
    await press(row(dialog('Categories'), 'Coffee'));
    const level = dialog('Coffee')!;
    expect(level.findAll((e) => classOf(e).includes('danger-outline')).length).toBe(0);
    expect(rowTitles(level)).toEqual(['Rename', 'Set icon', 'Move to group', 'Merge into another', 'Archive', 'Delete category']);
    expect(row(level, 'Delete category')!.getAttribute('class')).toBe('list-row neg');
    expect(row(level, 'Archive')!.getAttribute('class')).toBe('list-row');

    // Rename's level: what is typed there survives Back, focus on its row.
    await press(row(level, 'Rename'));
    await act(async () => type(field(dialog('Rename category'), 'Name')!, 'Coffee shops'));
    await press(backOf(dialog('Rename category')));
    expect(focused() === row(dialog('Coffee'), 'Rename')).toBe(true);

    await press(row(dialog('Coffee'), 'Delete category'));
    expect(route.sent).toEqual([]);
    expectAsking('Delete category', "Delete Coffee? It can’t be undone. Only a category nothing uses can be deleted.");

    // Cancel: back to the category, focus on the row, Rename's words kept.
    await press(button(footerOf(dialog('Delete category')), 'Cancel'));
    expect(focused() === row(dialog('Coffee'), 'Delete category')).toBe(true);
    await press(row(dialog('Coffee'), 'Rename'));
    expect(valueOf(field(dialog('Rename category'), 'Name'))).toBe('Coffee shops');
    await press(button(footerOf(dialog('Rename category')), 'Cancel'));
    expect(focused() === row(dialog('Coffee'), 'Rename')).toBe(true);
    expect(route.sent).toEqual([]);

    // Refused: still asking, why beside Delete, and what to do instead.
    route.refuse = 'coffee is used by 3 transactions, so it can’t be deleted. Merge it into another category, or archive it to hide it.';
    await press(row(dialog('Coffee'), 'Delete category'));
    await press(button(footerOf(dialog('Delete category')), 'Delete'));
    expect(route.sent).toEqual([{ action: 'delete-category', id: coffee }]);
    expectRefused('Delete category', route.refuse);
    expect(dialog('Delete category')!.textContent).toContain('Merge it into another category to keep its transactions together, or archive it to hide it from the lists.');

    // Out and in again: what the delete said stays with that try.
    await press(button(footerOf(dialog('Delete category')), 'Cancel'));
    expect(notesIn(dialog('Coffee'))).toBe(0);
    await press(row(dialog('Coffee'), 'Delete category'));
    expect(notesIn(dialog('Delete category'))).toBe(0);
    expect(dialog('Delete category')!.textContent).not.toContain('to keep its transactions together');

    // Deleted: back on the list, which says so, focus on the line.
    route.refuse = null;
    await press(button(footerOf(dialog('Delete category')), 'Delete'));
    expect(route.sent).toEqual([
      { action: 'delete-category', id: coffee },
      { action: 'delete-category', id: coffee },
    ]);
    const list = dialog('Categories')!;
    expect(list.getAttribute('data-open')).toBe('true');
    expect(row(list, 'Coffee')).toBeNull();
    expect(doneIn(list)!.textContent).toContain('Deleted Coffee.');
    expect(focused() === doneIn(list)).toBe(true);
    await v.unmount();
    globalThis.fetch = realFetch;
  });

  test('the uncategorized one has no Merge, Archive or Delete, and says why', async () => {
    categoriesRoute(taxonomy);
    const v = await mount(<Categories start={taxonomy} />);
    await press(row(dialog('Categories'), 'Other'));
    const level = dialog('Other')!;
    expect(rowTitles(level)).toEqual(['Rename', 'Set icon', 'Move to group']);
    expect(level.textContent).toContain(
      'Transactions that say nothing about their category are filed here. It can be renamed and moved to another spending group, but not archived, merged away or deleted.'
    );
    await v.unmount();
    globalThis.fetch = realFetch;
  });
});

describe('a group', () => {
  const { taxonomy: seeded } = categoriesFor({}, { words: ['coffee'], groups: { coffee: 'Food' } });
  const { taxonomy } = addGroup(seeded, { name: 'Kids', kind: 'expense' }, () => 'kids');
  const header = (name: string) => dialog('Categories')!.findAll((e) => e.tagName === 'BUTTON' && (e.getAttribute('aria-label') ?? '').startsWith(`${name}, `))[0] ?? null;

  test('with categories in it Delete group waits, saying why; empty, it asks in a level, Cancel keeps what was typed, a refusal is said, then the list says it went', async () => {
    const route = categoriesRoute(taxonomy);
    const v = await mount(<Categories start={taxonomy} />);
    // Food holds categories: its Delete waits, the line beside the rows says why.
    await press(header('Food'));
    const food = dialog('Food')!;
    expect(rowTitles(food)).toEqual(['Rename', 'Move up', 'Move down', 'Add a category to it', 'Delete group']);
    expect(row(food, 'Delete group')!.hasAttribute('disabled')).toBe(true);
    const inFood = taxonomy.categories.filter((c) => c.group === taxonomy.groups.find((g) => g.name === 'Food')!.id).length;
    expect(inFood).toBeGreaterThan(1);
    expect(food.textContent).toContain(`Move or merge its ${inFood} categories into other groups to delete it.`);
    await press(backOf(food));

    // Kids is empty: the list says so, and its Delete asks.
    expect(dialog('Categories')!.textContent).toContain('KidsSpendingNo categories in it.');
    await press(header('Kids'));
    const kids = dialog('Kids')!;
    expect(kids.textContent).toContain('Its categories count as spending.');
    expect(row(kids, 'Delete group')!.getAttribute('class')).toBe('list-row neg');
    expect(row(kids, 'Delete group')!.hasAttribute('disabled')).toBe(false);

    await press(row(kids, 'Rename'));
    await act(async () => type(field(dialog('Rename group'), 'Name')!, 'Children'));
    await press(backOf(dialog('Rename group')));
    expect(focused() === row(dialog('Kids'), 'Rename')).toBe(true);

    await press(row(dialog('Kids'), 'Delete group'));
    expectAsking('Delete group', "Delete Kids? It can’t be undone.");
    await press(button(footerOf(dialog('Delete group')), 'Cancel'));
    expect(focused() === row(dialog('Kids'), 'Delete group')).toBe(true);
    await press(row(dialog('Kids'), 'Rename'));
    expect(valueOf(field(dialog('Rename group'), 'Name'))).toBe('Children');
    await press(button(footerOf(dialog('Rename group')), 'Cancel'));
    expect(route.sent).toEqual([]);

    route.refuse = 'Kids has a budget of its own, so it can’t be deleted.';
    await press(row(dialog('Kids'), 'Delete group'));
    await press(button(footerOf(dialog('Delete group')), 'Delete'));
    expect(route.sent).toEqual([{ action: 'delete-group', id: 'kids' }]);
    expectRefused('Delete group', route.refuse);
    await press(backOf(dialog('Delete group')));
    expect(notesIn(dialog('Kids'))).toBe(0);

    route.refuse = null;
    await press(row(dialog('Kids'), 'Delete group'));
    await press(button(footerOf(dialog('Delete group')), 'Delete'));
    const list = dialog('Categories')!;
    expect(header('Kids')).toBeNull();
    expect(doneIn(list)!.textContent).toContain('Deleted Kids.');
    expect(focused() === doneIn(list)).toBe(true);
    await v.unmount();
    globalThis.fetch = realFetch;
  });
});

describe('a tag', () => {
  const at = '2026-10-01T00:00:00.000Z';

  test('Delete tag is its last row; it asks in a level, Cancel keeps what was typed, a refusal is said, then the list says it went', async () => {
    let tags: Tag[] = [
      { id: 'gift', name: 'Gift', color: 'pink', created_at: at },
      { id: 'trip', name: 'Trip', color: 'blue', created_at: at },
    ];
    let refuse: string | null = 'It couldn’t be deleted.';
    const sent: unknown[] = [];
    globalThis.fetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
      if ((init?.method ?? 'GET') !== 'GET') {
        const asked = JSON.parse(String(init!.body)) as { action: string; id: string };
        sent.push(asked);
        if (refuse) return Response.json({ error: refuse }, { status: 500 });
        if (asked.action === 'delete') tags = tags.filter((t) => t.id !== asked.id);
      }
      return Response.json({ tags: { version: 1, tags }, counts: { gift: 2 } });
    }) as typeof fetch;
    function Harness() {
      const list = useTagList();
      return <TagsCard tags={list.tags} ruleUses={{ gift: 1 }} onChanged={list.accept} />;
    }
    const v = await mount(<Harness />);
    await press(button(v.host, 'Add tags'));
    const list = dialog('Tags')!;
    expect(rowTitles(list)).toEqual(['Gift', 'Trip']);
    expect(list.textContent).toContain('Gift2 by hand, 1 rule');
    await press(row(list, 'Gift'));
    const level = dialog('Gift')!;
    expect(level.findAll((e) => classOf(e).includes('danger-outline')).length).toBe(0);
    expect(rowTitles(level)).toEqual(['Rename', 'Change color', 'Delete tag']);
    expect(row(level, 'Delete tag')!.getAttribute('class')).toBe('list-row neg');

    await press(row(level, 'Rename'));
    await act(async () => type(field(dialog('Rename tag'), 'Name')!, 'Gifts'));
    await press(backOf(dialog('Rename tag')));
    expect(focused() === row(dialog('Gift'), 'Rename')).toBe(true);

    await press(row(dialog('Gift'), 'Delete tag'));
    expect(sent).toEqual([]);
    expectAsking('Delete tag', "Gift comes off every transaction it is on (2 put on by hand) and out of the 1 rule that add it. This can’t be undone.");
    await press(button(footerOf(dialog('Delete tag')), 'Cancel'));
    expect(focused() === row(dialog('Gift'), 'Delete tag')).toBe(true);
    await press(row(dialog('Gift'), 'Rename'));
    expect(valueOf(field(dialog('Rename tag'), 'Name'))).toBe('Gifts');
    await press(button(footerOf(dialog('Rename tag')), 'Cancel'));

    await press(row(dialog('Gift'), 'Delete tag'));
    await press(button(footerOf(dialog('Delete tag')), 'Delete'));
    expect(sent).toEqual([{ action: 'delete', id: 'gift' }]);
    expectRefused('Delete tag', 'It couldn’t be deleted.');
    await press(button(footerOf(dialog('Delete tag')), 'Cancel'));
    expect(notesIn(dialog('Gift'))).toBe(0);

    refuse = null;
    await press(row(dialog('Gift'), 'Delete tag'));
    await press(button(footerOf(dialog('Delete tag')), 'Delete'));
    const after = dialog('Tags')!;
    expect(rowTitles(after)).toEqual(['Trip']);
    expect(doneIn(after)!.textContent).toContain('Deleted Gift.');
    expect(focused() === doneIn(after)).toBe(true);
    await v.unmount();
    globalThis.fetch = realFetch;
  });

  test('while a tag’s delete is on its way the sheet stays open, so its answer is said there, never on the next visit', async () => {
    let tags: Tag[] = [{ id: 'gift', name: 'Gift', color: 'pink', created_at: at }];
    let release = () => {};
    globalThis.fetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
      if ((init?.method ?? 'GET') !== 'GET') {
        await new Promise<void>((r) => (release = r));
        tags = [];
      }
      return Response.json({ tags: { version: 1, tags }, counts: {} });
    }) as typeof fetch;
    function Harness() {
      const list = useTagList();
      return <TagsCard tags={list.tags} onChanged={list.accept} />;
    }
    const v = await mount(<Harness />);
    await press(button(v.host, 'Add tags'));
    await press(row(dialog('Tags'), 'Gift'));
    await press(row(dialog('Gift'), 'Delete tag'));
    await press(button(footerOf(dialog('Delete tag')), 'Delete'));
    // Close, and a tap on the backdrop, wait for the answer.
    const asking = dialog('Delete tag')!;
    await press(asking.findAll((e) => e.tagName === 'BUTTON' && e.getAttribute('aria-label') === 'Close')[0]);
    await press(body().findAll((e) => classOf(e).includes('sheet-backdrop'))[0]);
    expect(dialog('Delete tag')!.getAttribute('data-open')).toBe('true');
    await act(async () => release());
    await settle();
    const after = dialog('Tags')!;
    expect(doneIn(after)!.textContent).toContain('Deleted Gift.');
    // Closed now, it opens again saying nothing of the last visit.
    await press(after.findAll((e) => e.tagName === 'BUTTON' && e.getAttribute('aria-label') === 'Close')[0]);
    await act(async () => void (await new Promise((r) => setTimeout(r, 300))));
    await press(button(v.host, 'Add tags'));
    expect(doneIn(dialog('Tags'))).toBeNull();
    await v.unmount();
    globalThis.fetch = realFetch;
  });
});
