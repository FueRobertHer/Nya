import { describe, expect, test } from 'bun:test';
import { renderToStaticMarkup } from 'react-dom/server';
import { Icon, type Shape } from '@/components/Icon';
import { categoryMark, letterMark, type Mark } from '@/components/category-icons';
import { TAB_ICONS } from '@/components/tab-icons';
import { indexTaxonomy, PLAID, PLAID_PRIMARIES, plaidText, seedTaxonomy, TEXT, type Category, type Taxonomy } from '@/lib/categories';
import { TABS } from '@/lib/dashboard-tab';
import MonthBreakdown, { type Txn } from '@/components/MonthBreakdown';
import TabBar from '@/components/TabBar';
import { localMonth } from '@/lib/local-date';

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
  if (!('icon' in m)) throw new Error(`no icon: ${JSON.stringify(m)}`);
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
    expect(filedIn(changed('food and drink', { icon: '🍕' }), food)).toEqual({ emoji: '🍕' });
  });

  test('a category the person made: its emoji, one of them, or its letter, words for an icon too', () => {
    const mark = (over: Partial<Category>) => filedIn(withCategory({ name: 'élan vital', ...over }), 'mine');
    expect(mark({})).toEqual({ text: 'É' });
    expect(mark({ icon: 'FUN' })).toEqual({ text: 'É' });
    for (const one of ['🐶', '❤️', '👩‍💻', '👍🏽', '🇺🇸', '🏴󠁧󠁢󠁥󠁮󠁧󠁿', '1️⃣']) expect(mark({ icon: one })).toEqual({ emoji: one });
    expect(mark({ icon: '🐶🐱' })).toEqual({ emoji: '🐶' });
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

describe('on the screens', () => {
  const ROW = { date: `${localMonth()}-01`, amount: 10, pending: false, account_name: 'Checking', institution_name: 'Bank', iso_currency_code: 'USD', logo_url: null, category_icon_url: null };
  const taxonomy = changed('travel', { name: 'Trips' });
  taxonomy.categories = taxonomy.categories.map((c) => (c.name === 'medical' ? { ...c, icon: '🩺' } : c));
  const row = (name: string, was: string, over: object = {}) => {
    const c = seeded.categories.find((x) => x.name === was)!;
    const now = taxonomy.categories.find((x) => x.id === c.id)!;
    return { ...ROW, transaction_id: name, name, vendor_key: name, category: was, category_id: c.id, category_name: now.name, ...over } as unknown as Txn;
  };
  /** The tile of the one row listed. */
  const tile = (t: Txn) => {
    const html = renderToStaticMarkup(<MonthBreakdown txns={[t]} notes={[]} loading={false} taxonomy={taxonomy} onRecategorize={() => {}} onRename={() => {}} />);
    const at = html.indexOf('<span class="txn-logo');
    expect(at).toBeGreaterThan(-1);
    return html.slice(at, html.indexOf('list-row-text', at));
  };
  const drawn = (m: Mark) => renderToStaticMarkup(<Icon shape={icon(m)} />);

  test('Activity: a row with no logo shows the category it is filed in, and asks Plaid for no picture', () => {
    const plaids = { category_icon_url: 'https://plaid-category-icons.plaid.com/PFC_MEDICAL.png' };
    const trip = tile(row('Hotel', 'travel', plaids));
    expect(trip).toContain(drawn(filedIn(seeded, named(seeded, 'travel').id)));
    expect(trip).not.toContain('<img');
    expect(tile(row('Clinic', 'medical', plaids))).toStartWith('<span class="txn-logo txn-logo-fallback emoji" aria-hidden="true">🩺</span>');
  });

  test('Activity: a merchant’s logo stays, over its category’s icon while it loads', () => {
    const html = tile(row('Airline', 'travel', { logo_url: 'https://plaid-merchant-logos.plaid.com/a.png' }));
    expect(html).toContain('src="https://plaid-merchant-logos.plaid.com/a.png"');
    expect(html).toContain(drawn(filedIn(seeded, named(seeded, 'travel').id)));
  });

  test('Activity: a split one, in no category of its own, shows its merchant’s letter', () => {
    const part = (i: number) => row('Warehouse', 'travel', { transaction_id: `Warehouse:${i}`, amount: 5, split_of: 'Warehouse', split_index: i, split_count: 2, split_parent: { amount: 10, category: 'travel', note: null } });
    expect(tile({ ...row('Warehouse', 'travel'), split_parts: [part(0), part(1)] })).toStartWith('<span class="txn-logo txn-logo-fallback" aria-hidden="true">W</span>');
  });

  test('the tab bar: the current tab’s icon is solid and the others’ in line; in Settings none is', () => {
    const drawnTabs = (current: (typeof TABS)[number] | null) => renderToStaticMarkup(<TabBar current={current} onPick={() => {}} />).match(/<button.*?<\/button>/g)!;
    for (const current of [...TABS, null]) {
      const buttons = drawnTabs(current);
      expect(buttons).toHaveLength(TABS.length);
      TABS.forEach((t, i) => {
        expect(buttons[i]).toContain(renderToStaticMarkup(<Icon shape={TAB_ICONS[t][t === current ? 'solid' : 'line']} />));
        expect(buttons[i].includes('aria-current="page"')).toBe(t === current);
      });
    }
  });
});
