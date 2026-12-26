import { describe, expect, test } from 'bun:test';
import { renderToStaticMarkup } from 'react-dom/server';
import { Icon, type Shape } from '@/components/Icon';
import { categoryMark, letterMark, type Mark } from '@/components/category-icons';
import { TAB_ICONS } from '@/components/tab-icons';
import { indexTaxonomy, PLAID, PLAID_PRIMARIES, plaidText, seedTaxonomy, TEXT, type Category, type Taxonomy } from '@/lib/categories';
import { TABS } from '@/lib/dashboard-tab';

// What stands for a category on Activity's rows with no merchant logo
// (components/category-icons.ts, #398), and the tab bar's icons (#406).

let n = 0;
const seeded = seedTaxonomy([], () => `c${++n}`);
const named = (t: Taxonomy, name: string) => t.categories.find((c) => c.name === name)!;
const withCategory = (c: Partial<Category> & { name: string }): Taxonomy => ({
  ...seeded,
  categories: [...seeded.categories, { id: 'mine', group: seeded.groups[0].id, provider_keys: [{ provider: TEXT, key: c.name.toLowerCase() }], ...c }],
});
const changed = (name: string, over: Partial<Category>): Taxonomy => ({ ...seeded, categories: seeded.categories.map((c) => (c.name === name ? { ...c, ...over } : c)) });
/** The mark of a row filed in this category. */
const filedIn = (t: Taxonomy, id: string, over: { category?: string | null; category_name?: string | null } = {}): Mark => {
  const c = t.categories.find((x) => x.id === id);
  return categoryMark(indexTaxonomy(t), { category: null, category_id: id, category_name: c?.name ?? null, ...over });
};
const icon = (m: Mark): Shape => {
  if (!('icon' in m)) throw new Error(`no icon: ${m.text}`);
  return m.icon;
};
const unsaid = categoryMark(null, { category: null });

describe('a category’s mark', () => {
  test('each of Plaid’s categories has an icon of its own, the two transfers sharing one', () => {
    const drawn = Object.keys(PLAID_PRIMARIES).map((p) => JSON.stringify(icon(filedIn(seeded, named(seeded, plaidText(p)).id))));
    expect(drawn).toHaveLength(16);
    expect(new Set(drawn).size).toBe(15);
    expect(filedIn(seeded, named(seeded, 'transfer in').id)).toEqual(filedIn(seeded, named(seeded, 'transfer out').id));
    expect(drawn).not.toContain(JSON.stringify(icon(unsaid)));
  });

  test('it is of the category the row is filed in, not of what the bank said', () => {
    const t = withCategory({ name: 'Pets' });
    expect(filedIn(t, 'mine', { category: 'medical' })).toEqual({ text: 'P' });
    expect(filedIn(t, named(t, 'travel').id, { category: 'medical' })).toEqual(filedIn(t, named(t, 'travel').id));
  });

  test('one of Plaid’s, renamed, keeps its icon; its own emoji comes first', () => {
    const food = named(seeded, 'food and drink').id;
    expect(filedIn(changed('food and drink', { name: 'Eating out' }), food)).toEqual(filedIn(seeded, food));
    expect(filedIn(changed('food and drink', { icon: '🍕' }), food)).toEqual({ text: '🍕' });
  });

  test('a category the person made: its emoji, one of them, or its letter, words for an icon too', () => {
    const mark = (over: Partial<Category>) => filedIn(withCategory({ name: 'élan vital', ...over }), 'mine');
    expect(mark({})).toEqual({ text: 'É' });
    expect(mark({ icon: 'FUN' })).toEqual({ text: 'É' });
    for (const one of ['🐶', '❤️', '👩‍💻', '👍🏽', '🇺🇸']) expect(mark({ icon: one })).toEqual({ text: one });
    expect(mark({ icon: '🐶🐱' })).toEqual({ text: '🐶' });
  });

  test('one of Plaid’s merged into it doesn’t give it that one’s icon, and a row filed there follows the merge', () => {
    const shopping = named(seeded, 'general merchandise');
    const t: Taxonomy = {
      ...withCategory({ name: 'Pets', provider_keys: [{ provider: TEXT, key: 'pets' }, ...shopping.provider_keys] }),
      merged: { [shopping.id]: 'mine' },
    };
    t.categories = t.categories.filter((c) => c.id !== shopping.id);
    expect(filedIn(t, 'mine')).toEqual({ text: 'P' });
    expect(filedIn(t, shopping.id, { category_name: 'general merchandise' })).toEqual({ text: 'P' });
  });

  test('a row that says nothing, and one filed as uncategorized: the question mark', () => {
    expect('icon' in unsaid).toBe(true);
    expect(filedIn(seeded, seeded.uncategorized, { category_name: null })).toEqual(unsaid);
    expect(filedIn(seeded, seeded.uncategorized)).toEqual(unsaid);
  });

  test('without the person’s categories, or in one the page doesn’t know, it goes by the row’s words', () => {
    const travel = filedIn(seeded, named(seeded, 'travel').id);
    expect(categoryMark(null, { category: 'travel' })).toEqual(travel);
    expect(categoryMark(null, { category: 'pets' })).toEqual({ text: 'P' });
    expect(categoryMark(indexTaxonomy(seeded), { category: 'medical', category_id: 'gone', category_name: 'Travel' })).toEqual(travel);
    // Typed in, not filed yet: its words are a key.
    expect(categoryMark(indexTaxonomy(seeded), { category: 'Travel' })).toEqual(travel);
  });

  test('a letter is a whole character, and a name of nothing is no letter', () => {
    expect(letterMark(' 7-Eleven')).toEqual({ text: '7' });
    expect(letterMark('𝒜cme')).toEqual({ text: '𝒜' });
    expect(letterMark('')).toEqual({ text: '' });
  });

  test('a detailed key of Plaid’s, first in a category, has no icon: its letter', () => {
    const t = withCategory({ name: 'Coffee', provider_keys: [{ provider: PLAID, key: 'FOOD_AND_DRINK_COFFEE' }, { provider: TEXT, key: 'coffee' }] });
    expect(filedIn(t, 'mine')).toEqual({ text: 'C' });
  });
});

describe('Icon', () => {
  test('hidden from a screen reader, in the text’s color, with no id another copy could clash with', () => {
    for (const t of TABS) {
      const [line, solid] = [TAB_ICONS[t].line, TAB_ICONS[t].solid].map((shape) => renderToStaticMarkup(<Icon shape={shape} />));
      expect(line).not.toBe(solid);
      for (const html of [line, solid]) {
        expect(html).toContain('aria-hidden="true"');
        expect(html).toContain('currentColor');
        expect(html).not.toMatch(/ id=|url\(|#/);
      }
      expect(line).toContain('stroke-width');
      expect(solid).not.toContain('stroke-width');
    }
  });
});
