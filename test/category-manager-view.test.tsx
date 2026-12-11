import { afterAll, describe, expect, test } from 'bun:test';
import { installDom, trackRoots, click, type, type FakeElement } from './mini-dom';
import { categoriesFor } from './category-fixture';

// The Categories and Tags drawers' levels (components/CategoryManager.tsx,
// components/TagsCard.tsx), as a person uses them: a category's, a group's
// and a tag's actions are rows; Rename, Set icon, Move to group, Merge and
// Change color each open a level with one field and the action in the
// footer, one request each; what was chosen there survives Back; a save says
// so in the drawer, focus on the line; Merge can't be undone and says so,
// its .btn.danger confirming; Archive acts in place and ends on a done
// notice whose Undo puts it back. Deleting is in test/sheet-deletes-view.
// react-dom/client over test/mini-dom.ts.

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
const { default: CategoryManager } = await import('@/components/CategoryManager');
const { default: CategoriesCard } = await import('@/components/CategoriesCard');
const { default: TagsCard } = await import('@/components/TagsCard');
const { useTagList } = await import('@/components/tags-state');
const { addCategory, mergeCategories, moveCategory, orderGroups, renameCategory, setArchived, sortedGroups } = await import('@/lib/categories');
type Taxonomy = import('@/lib/categories').Taxonomy;
type Tag = import('@/lib/tags').Tag;

const body = () => dom.document.body;
const classOf = (e: FakeElement) => (e.getAttribute('class') ?? '').split(' ');
const dialog = (title: string) => body().findAll((e) => e.getAttribute('role') === 'dialog' && e.getAttribute('aria-label') === title)[0] ?? null;
const footerOf = (d: FakeElement | null) => d?.findAll((e) => classOf(e).includes('sheet-footer'))[0] ?? null;
/** A footer's buttons: words, class, whether it waits, what describes it. */
const buttons = (within: FakeElement | null) =>
  (within?.findAll((e) => e.tagName === 'BUTTON') ?? []).map((b) => [b.textContent, b.getAttribute('class'), b.hasAttribute('disabled'), b.getAttribute('aria-describedby')]);
const button = (within: FakeElement | null, words: string) => within?.findAll((e) => e.tagName === 'BUTTON' && e.textContent.trim() === words)[0] ?? null;
const row = (within: FakeElement | null, title: string) =>
  within?.findAll((e) => e.tagName === 'BUTTON' && classOf(e).includes('list-row') && e.findAll((t) => classOf(t).includes('list-row-title'))[0]?.textContent === title)[0] ?? null;
const rowTitles = (within: FakeElement | null) => (within?.findAll((e) => classOf(e).includes('list-row-title')) ?? []).map((t) => t.textContent);
const field = (within: FakeElement | null, label: string, tag = 'INPUT') =>
  within?.findAll((e) => e.tagName === 'LABEL' && e.textContent.startsWith(label))[0]?.findAll((e) => e.tagName === tag)[0] ?? null;
const valueOf = (el: FakeElement | null) => (el as unknown as { value: string } | null)?.value;
/** The option a select shows as chosen, as React marks it. */
const chosenIn = (el: FakeElement | null) => el?.findAll((e) => e.tagName === 'OPTION' && (e as unknown as { selected: boolean }).selected)[0]?.getAttribute('value') ?? null;
const backOf = (d: FakeElement | null) => d?.findAll((e) => e.tagName === 'BUTTON' && e.getAttribute('aria-label') === 'Back')[0] ?? null;
const doneIn = (d: FakeElement | null) => d?.findAll((e) => classOf(e).includes('notice') && classOf(e).includes('done'))[0] ?? null;
const focused = () => dom.document.activeElement;
const settle = async () => {
  for (let i = 0; i < 3; i++) await act(async () => void (await new Promise((r) => setTimeout(r, 5))));
};
const press = async (el: FakeElement | null | undefined) => {
  if (!el) throw new Error('nothing to press');
  await act(async () => click(el));
  await settle();
};
const choose = async (el: FakeElement | null | undefined, value: string) => {
  if (!el) throw new Error('nothing to choose in');
  await act(async () => type(el, value));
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

/** The categories route (app/api/categories), as it answers: the set after
 *  each change, or `refuse` while it is set. */
function categoriesRoute(start: Taxonomy) {
  const route = { set: start, sent: [] as Record<string, unknown>[], refuse: null as string | null };
  globalThis.fetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
    const asked = JSON.parse(String(init!.body)) as Record<string, any>;
    route.sent.push(asked);
    if (route.refuse) return Response.json({ error: route.refuse }, { status: 409 });
    const t = route.set;
    if (asked.action === 'rename-category') route.set = renameCategory(t, asked.id, asked.name);
    else if (asked.action === 'archive') route.set = setArchived(t, asked.id, asked.archived);
    else if (asked.action === 'merge') route.set = mergeCategories(t, asked.id, asked.into);
    else if (asked.action === 'move-category') route.set = moveCategory(t, asked.id, asked.group);
    else if (asked.action === 'order-groups') route.set = orderGroups(t, asked.ids);
    else if (asked.action === 'add-category') route.set = addCategory(t, { name: asked.name, group: asked.group, icon: asked.icon }, () => 'new1').taxonomy;
    return Response.json({ categories: route.set });
  }) as typeof fetch;
  return route;
}

function Categories({ start }: { start: Taxonomy }) {
  const [set, setSet] = useState(start);
  return <CategoryManager open taxonomy={set} onClose={() => {}} onTaxonomy={(t) => setSet(t as Taxonomy)} />;
}

const { taxonomy } = categoriesFor({}, { words: ['coffee', 'groceries', 'travel'], groups: { coffee: 'Food', groceries: 'Food' } });
const idOf = (name: string) => taxonomy.categories.find((c) => c.name === name)!.id;
const groupId = (name: string) => taxonomy.groups.find((g) => g.name === name)!.id;

describe('the Categories sheet', () => {
  test('its list: a starter set row, the groups with their categories as rows, Add a group then Add a category in the footer', async () => {
    const route = categoriesRoute(taxonomy);
    const v = await mount(<Categories start={taxonomy} />);
    const list = dialog('Categories')!;
    expect(row(list, 'Start from a starter set')!.getAttribute('aria-haspopup')).toBe('dialog');
    expect(row(list, 'Coffee')!.getAttribute('aria-haspopup')).toBe('dialog');
    // A group's header opens it, drawn apart from the rows under it.
    const food = list.findAll((e) => e.tagName === 'BUTTON' && e.getAttribute('aria-label') === 'Food, Spending: edit the group')[0]!;
    expect(classOf(food)).toEqual(['cat-manage-group']);
    expect(food.findAll((e) => e.tagName === 'svg').length).toBe(1);
    expect(buttons(footerOf(list))).toEqual([
      ['Add a group', 'btn secondary', false, null],
      ['Add a category', 'btn', false, null],
    ]);

    await press(button(footerOf(list), 'Add a category'));
    const add = dialog('Add a category')!;
    expect(buttons(footerOf(add))).toEqual([
      ['Cancel', 'btn secondary', false, null],
      ['Add category', 'btn', true, null],
    ]);
    await act(async () => type(field(add, 'Name')!, 'Tea'));
    await press(button(footerOf(dialog('Add a category')), 'Add category'));
    expect(route.sent).toEqual([{ action: 'add-category', name: 'Tea', group: taxonomy.categories.find((c) => c.id === taxonomy.uncategorized)!.group, icon: '' }]);
    expect(doneIn(dialog('Categories'))!.textContent).toContain('Added Tea.');
    expect(focused() === doneIn(dialog('Categories'))).toBe(true);
    expect(row(dialog('Categories'), 'Tea')).not.toBeNull();
    await v.unmount();
    globalThis.fetch = realFetch;
  });

  test('Rename: one field, Save in the footer; refused, the words stay and why is said beside Save; saved, the category says so, focus on the line', async () => {
    const route = categoriesRoute(taxonomy);
    const v = await mount(<Categories start={taxonomy} />);
    await press(row(dialog('Categories'), 'Coffee'));
    await press(row(dialog('Coffee'), 'Rename'));
    const level = dialog('Rename category')!;
    expect(valueOf(field(level, 'Name'))).toBe('coffee');
    // Unchanged, Save waits.
    expect(buttons(footerOf(level))).toEqual([
      ['Cancel', 'btn secondary', false, null],
      ['Save', 'btn', true, null],
    ]);
    await act(async () => type(field(level, 'Name')!, 'Coffee shops'));

    route.refuse = 'A category is already called Coffee shops.';
    await press(button(footerOf(dialog('Rename category')), 'Save'));
    const refused = footerOf(dialog('Rename category'))!;
    const note = refused.findAll((e) => classOf(e).includes('sheet-footer-note'))[0]!;
    expect(note.textContent).toContain('A category is already called Coffee shops.');
    expect(button(refused, 'Save')!.getAttribute('aria-describedby')).toBe(note.getAttribute('id'));
    expect(valueOf(field(dialog('Rename category'), 'Name'))).toBe('Coffee shops');

    route.refuse = null;
    await press(button(footerOf(dialog('Rename category')), 'Save'));
    expect(route.sent).toEqual([
      { action: 'rename-category', id: idOf('coffee'), name: 'Coffee shops' },
      { action: 'rename-category', id: idOf('coffee'), name: 'Coffee shops' },
    ]);
    const after = dialog('Coffee shops')!;
    expect(doneIn(after)!.textContent).toContain('Renamed to Coffee shops.');
    expect(focused() === doneIn(after)).toBe(true);
    // No Undo: Rename takes it back where it was made.
    expect(button(after, 'Undo')).toBeNull();
    await v.unmount();
    globalThis.fetch = realFetch;
  });

  test('Move to group says beside Save how its transactions will count, which Save is described by', async () => {
    const route = categoriesRoute(taxonomy);
    const v = await mount(<Categories start={taxonomy} />);
    await press(row(dialog('Categories'), 'Coffee'));
    expect(row(dialog('Coffee'), 'Move to group')!.textContent).toContain('In Food (spending)');
    await press(row(dialog('Coffee'), 'Move to group'));
    await choose(field(dialog('Move to group'), 'Group', 'SELECT'), groupId('Income'));
    const footer = footerOf(dialog('Move to group'))!;
    const note = footer.findAll((e) => classOf(e).includes('sheet-footer-note'))[0]!;
    expect(classOf(note)).toEqual(['helper', 'sheet-footer-note']);
    expect(note.textContent).toBe('Its transactions will count as income instead of spending, in every total and budget.');
    expect(button(footer, 'Save')!.getAttribute('aria-describedby')).toBe(note.getAttribute('id'));
    await press(button(footer, 'Save'));
    expect(route.sent).toEqual([{ action: 'move-category', id: idOf('coffee'), group: groupId('Income') }]);
    expect(doneIn(dialog('Coffee'))!.textContent).toContain('Moved to Income.');
    await v.unmount();
    globalThis.fetch = realFetch;
  });

  test('Merge asks in a level of its own: it says it can’t be undone, its danger button waits for a choice that survives Back, one request, then the list says so', async () => {
    const route = categoriesRoute(taxonomy);
    const v = await mount(<Categories start={taxonomy} />);
    await press(row(dialog('Categories'), 'Coffee'));
    await press(row(dialog('Coffee'), 'Merge into another'));
    const level = dialog('Merge into another')!;
    expect(level.textContent).toContain('Every transaction filed under Coffee will be filed under the category you choose, its budget is added to that one’s, and Coffee goes. This can’t be undone.');
    expect(buttons(footerOf(level))).toEqual([
      ['Cancel', 'btn secondary', false, null],
      ['Merge', 'btn danger', true, null],
    ]);

    // Into another group: what it does to both groups is said too.
    await choose(field(level, 'Merge Coffee into', 'SELECT'), idOf('travel'));
    expect(dialog('Merge into another')!.textContent).toContain(
      'Every transaction filed under Coffee will be filed under Travel, its budget is added to Travel’s, and Coffee goes. Its spending moves from Food to Travel and entertainment, which can change both groups’ limits. This can’t be undone.'
    );
    await choose(field(dialog('Merge into another'), 'Merge Coffee into', 'SELECT'), idOf('groceries'));
    expect(dialog('Merge into another')!.textContent).toContain(
      'Every transaction filed under Coffee will be filed under Groceries, its budget is added to Groceries’s, and Coffee goes. This can’t be undone.'
    );
    // Back and in again: the choice is kept, and nothing was sent.
    await press(backOf(dialog('Merge into another')));
    expect(focused() === row(dialog('Coffee'), 'Merge into another')).toBe(true);
    await press(row(dialog('Coffee'), 'Merge into another'));
    expect(chosenIn(field(dialog('Merge into another'), 'Merge Coffee into', 'SELECT'))).toBe(idOf('groceries'));
    expect(route.sent).toEqual([]);

    route.refuse = 'It couldn’t be merged. Try again.';
    await press(button(footerOf(dialog('Merge into another')), 'Merge'));
    const refused = footerOf(dialog('Merge into another'))!;
    const note = refused.findAll((e) => classOf(e).includes('sheet-footer-note'))[0]!;
    expect(note.textContent).toContain('It couldn’t be merged. Try again.');
    expect(buttons(refused)[1]).toEqual(['Merge', 'btn danger', false, note.getAttribute('id')]);

    route.refuse = null;
    await press(button(footerOf(dialog('Merge into another')), 'Merge'));
    expect(route.sent).toEqual([
      { action: 'merge', id: idOf('coffee'), into: idOf('groceries') },
      { action: 'merge', id: idOf('coffee'), into: idOf('groceries') },
    ]);
    const list = dialog('Categories')!;
    expect(row(list, 'Coffee')).toBeNull();
    expect(doneIn(list)!.textContent).toContain('Merged Coffee into Groceries.');
    expect(focused() === doneIn(list)).toBe(true);
    await v.unmount();
    globalThis.fetch = realFetch;
  });

  test('Archive acts in place and ends on a done notice, focus on it, whose Undo unarchives; a refused Undo is said beside it, which stays', async () => {
    const route = categoriesRoute(taxonomy);
    const v = await mount(<Categories start={taxonomy} />);
    await press(row(dialog('Categories'), 'Coffee'));
    // Refused: said in the sheet, focus back on the row.
    route.refuse = 'It couldn’t be archived. Try again.';
    await press(row(dialog('Coffee'), 'Archive'));
    const refusedArchive = dialog('Coffee')!;
    expect(refusedArchive.findAll((e) => classOf(e).includes('notice') && classOf(e).includes('critical'))[0]!.textContent).toContain('It couldn’t be archived. Try again.');
    expect(doneIn(refusedArchive)).toBeNull();
    expect(focused() === row(refusedArchive, 'Archive')).toBe(true);
    route.refuse = null;
    route.sent.length = 0;

    await press(row(dialog('Coffee'), 'Archive'));
    expect(route.sent).toEqual([{ action: 'archive', id: idOf('coffee'), archived: true }]);
    const level = dialog('Coffee')!;
    expect(level.findAll((e) => classOf(e).includes('notice') && classOf(e).includes('critical')).length).toBe(0);
    expect(doneIn(level)!.textContent).toContain('Coffee is archived: hidden from the lists to choose from, still shown on every transaction in it.');
    expect(focused() === doneIn(level)).toBe(true);
    expect(rowTitles(level)).toContain('Unarchive');
    const undo = button(level, 'Undo')!;
    expect(undo.getAttribute('class')).toBe('btn ghost');

    route.refuse = 'Nya could not be reached. Check your connection and try again.';
    await press(undo);
    const refused = dialog('Coffee')!;
    const why = refused.findAll((e) => e.getAttribute('id') === button(refused, 'Undo')!.getAttribute('aria-describedby'))[0]!;
    expect(why.textContent).toContain('Nya could not be reached. Check your connection and try again.');
    expect(doneIn(refused)!.textContent).toContain('Coffee is archived');
    expect(focused() === button(refused, 'Undo')).toBe(true);

    route.refuse = null;
    await press(button(dialog('Coffee'), 'Undo'));
    expect(route.sent.slice(1)).toEqual([
      { action: 'archive', id: idOf('coffee'), archived: false },
      { action: 'archive', id: idOf('coffee'), archived: false },
    ]);
    const after = dialog('Coffee')!;
    expect(doneIn(after)!.textContent).toContain('Coffee is back in the lists to choose from.');
    expect(focused() === doneIn(after)).toBe(true);
    expect(button(after, 'Undo')).toBeNull();
    expect(rowTitles(after)).toContain('Archive');
    expect(route.set.categories.find((c) => c.id === idOf('coffee'))!.archived).toBeFalsy();
    await v.unmount();
    globalThis.fetch = realFetch;
  });

  test('a group’s Move up acts in place and says so, focus on the line; at the top it waits', async () => {
    const route = categoriesRoute(taxonomy);
    const v = await mount(<Categories start={taxonomy} />);
    const order = sortedGroups(taxonomy).map((g) => g.id);
    const second = taxonomy.groups.find((g) => g.id === order[1])!;
    await press(dialog('Categories')!.findAll((e) => e.tagName === 'BUTTON' && (e.getAttribute('aria-label') ?? '').startsWith(`${second.name}, `))[0]);
    expect(row(dialog(second.name), 'Move up')!.hasAttribute('disabled')).toBe(false);
    await press(row(dialog(second.name), 'Move up'));
    expect(route.sent).toEqual([{ action: 'order-groups', ids: [order[1], order[0], ...order.slice(2)] }]);
    const level = dialog(second.name)!;
    expect(doneIn(level)!.textContent).toContain('Moved up.');
    expect(focused() === doneIn(level)).toBe(true);
    expect(row(level, 'Move up')!.hasAttribute('disabled')).toBe(true);
    await v.unmount();
    globalThis.fetch = realFetch;
  });
});

describe('the Categories card', () => {
  test('Edit categories opens the sheet; closed after a refused delete, focus is back on it, and it opens again on the list saying nothing of that try', async () => {
    const route = categoriesRoute(taxonomy);
    function Card() {
      const [set, setSet] = useState(taxonomy);
      return <CategoriesCard categories={{ taxonomy: set, error: null, accept: (t) => setSet(t as Taxonomy), reload: async () => {} }} onChanged={() => {}} />;
    }
    const v = await mount(<Card />);
    const edit = button(v.host, 'Edit categories')!;
    await act(async () => edit.focus());
    await press(edit);
    await press(row(dialog('Categories'), 'Coffee'));
    route.refuse = 'coffee is used by 3 transactions, so it can’t be deleted.';
    await press(row(dialog('Coffee'), 'Delete category'));
    await press(button(footerOf(dialog('Delete category')), 'Delete'));
    expect(footerOf(dialog('Delete category'))!.textContent).toContain('coffee is used by 3 transactions');

    await press(dialog('Delete category')!.findAll((e) => e.tagName === 'BUTTON' && e.getAttribute('aria-label') === 'Close')[0]);
    await act(async () => void (await new Promise((r) => setTimeout(r, 300))));
    expect(body().findAll((e) => e.getAttribute('role') === 'dialog').length).toBe(0);
    expect(focused() === edit).toBe(true);

    await press(edit);
    const list = dialog('Categories')!;
    expect(list.getAttribute('data-open')).toBe('true');
    expect(list.findAll((e) => classOf(e).includes('notice')).length).toBe(0);
    expect(row(list, 'Coffee')).not.toBeNull();
    await v.unmount();
    globalThis.fetch = realFetch;
  });
});

describe('the Tags sheet', () => {
  const at = '2026-10-01T00:00:00.000Z';

  test('a tag’s Rename and Change color each a level, Save in the footer; saved, the tag says so, focus on the line', async () => {
    let tags: Tag[] = [{ id: 'gift', name: 'Gift', color: 'pink', created_at: at }];
    const sent: unknown[] = [];
    globalThis.fetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
      if ((init?.method ?? 'GET') !== 'GET') {
        const asked = JSON.parse(String(init!.body)) as { action: string; id: string; name?: string; color?: string };
        sent.push(asked);
        tags = tags.map((t) => (t.id !== asked.id ? t : asked.action === 'rename' ? { ...t, name: asked.name! } : { ...t, color: asked.color! }));
      }
      return Response.json({ tags: { version: 1, tags }, counts: {} });
    }) as typeof fetch;
    function Harness() {
      const list = useTagList();
      return <TagsCard tags={list.tags} onChanged={list.accept} />;
    }
    const v = await mount(<Harness />);
    await press(button(v.host, 'Add tags'));
    expect(buttons(footerOf(dialog('Tags')))).toEqual([['Add a tag', 'btn', false, null]]);
    await press(row(dialog('Tags'), 'Gift'));

    await press(row(dialog('Gift'), 'Rename'));
    expect(buttons(footerOf(dialog('Rename tag')))).toEqual([
      ['Cancel', 'btn secondary', false, null],
      ['Save', 'btn', true, null],
    ]);
    await act(async () => type(field(dialog('Rename tag'), 'Name')!, 'Gifts'));
    await press(button(footerOf(dialog('Rename tag')), 'Save'));
    expect(sent).toEqual([{ action: 'rename', id: 'gift', name: 'Gifts' }]);
    expect(doneIn(dialog('Gifts'))!.textContent).toContain('Renamed to Gifts.');
    expect(focused() === doneIn(dialog('Gifts'))).toBe(true);

    await press(row(dialog('Gifts'), 'Change color'));
    const color = dialog('Change color')!;
    expect(color.findAll((e) => e.getAttribute('role') === 'radiogroup' && e.getAttribute('aria-label') === 'Color').length).toBe(1);
    await press(color.findAll((e) => e.getAttribute('data-color') === 'red')[0]);
    await press(button(footerOf(dialog('Change color')), 'Save'));
    expect(sent.at(-1)).toEqual({ action: 'recolor', id: 'gift', color: 'red' });
    expect(doneIn(dialog('Gifts'))!.textContent).toContain('Color changed to red.');
    expect(focused() === doneIn(dialog('Gifts'))).toBe(true);
    await v.unmount();
    globalThis.fetch = realFetch;
  });
});
