// components/category-icons.ts
//
// What stands for a transaction's category in Activity's list, on a row with
// no merchant logo (#398): the category's own emoji, if it was given one, else
// the app's icon for one of Plaid's categories, else the first letter of its
// name. It follows the category a row is filed in, whoever filed it, never
// what the bank first said, so a vet filed under Pets shows Pets. The row's
// words name the category too: this only makes it quicker to find.

import { PLAID, PLAID_PRIMARIES, TEXT, categoryById, categoryForKey, displayName, plaidText, textKey, type Category, type CategoryIndex } from '@/lib/categories';
import type { Shape } from './Icon';

/** A drawing, an emoji, or a letter. */
export type Mark = { icon: Shape } | { emoji: string } | { text: string };

const TRANSFER: Shape = [{ d: 'M1 6.1A0.5 0.5 0 0 1 1.5 5.6L13.5 5.6A0.5 0.5 0 0 0 14 5.1L14 2.89A0.4 0.4 0 0 1 14.6 2.55L21.6 6.58A0.6 0.6 0 0 1 21.6 7.62L14.6 11.65A0.4 0.4 0 0 1 14 11.31L14 9.1A0.5 0.5 0 0 0 13.5 8.6L1.5 8.6A0.5 0.5 0 0 1 1 8.1ZM23 15.9A0.5 0.5 0 0 0 22.5 15.4L10.5 15.4A0.5 0.5 0 0 1 10 14.9L10 12.69A0.4 0.4 0 0 0 9.4 12.35L2.4 16.38A0.6 0.6 0 0 0 2.4 17.42L9.4 21.45A0.4 0.4 0 0 0 10 21.11L10 18.9A0.5 0.5 0 0 1 10.5 18.4L22.5 18.4A0.5 0.5 0 0 0 23 17.9Z' }];

const PRIMARY_ICONS: Readonly<Record<string, Shape>> = {
  INCOME: [{ d: 'M1 3A0.5 0.5 0 0 1 1.5 2.5L22.5 2.5A0.5 0.5 0 0 1 23 3L23 11A0.5 0.5 0 0 1 22.5 11.5L14 11.5A0.5 0.5 0 0 0 13.5 12L13.5 14A0.5 0.5 0 0 1 13 14.5L1.5 14.5A0.5 0.5 0 0 1 1 14ZM9.3 7.4a2.7 2.7 0 1 0 5.4 0a2.7 2.7 0 1 0 -5.4 0ZM4 6.4L6.2 6.4L6.2 8.6L4 8.6ZM17.8 6.4L20 6.4L20 8.6L17.8 8.6ZM17.95 14A0.5 0.5 0 0 1 18.45 13.5L19.95 13.5A0.5 0.5 0 0 1 20.45 14L20.45 15.75A0.5 0.5 0 0 0 20.95 16.25L22.7 16.25A0.5 0.5 0 0 1 23.2 16.75L23.2 18.25A0.5 0.5 0 0 1 22.7 18.75L20.95 18.75A0.5 0.5 0 0 0 20.45 19.25L20.45 21A0.5 0.5 0 0 1 19.95 21.5L18.45 21.5A0.5 0.5 0 0 1 17.95 21L17.95 19.25A0.5 0.5 0 0 0 17.45 18.75L15.7 18.75A0.5 0.5 0 0 1 15.2 18.25L15.2 16.75A0.5 0.5 0 0 1 15.7 16.25L17.45 16.25A0.5 0.5 0 0 0 17.95 15.75Z' }],
  FOOD_AND_DRINK: [{ d: 'M3 2.5A0.5 0.5 0 0 1 3.5 2L4.5 2A0.5 0.5 0 0 1 5 2.5L5 8L6.25 8L6.25 2.5A0.5 0.5 0 0 1 6.75 2L7.75 2A0.5 0.5 0 0 1 8.25 2.5L8.25 8L9.5 8L9.5 2.5A0.5 0.5 0 0 1 10 2L11 2A0.5 0.5 0 0 1 11.5 2.5L11.5 10.5A2.5 2.5 0 0 1 9 13L8.75 13L8.75 21.5A0.5 0.5 0 0 1 8.25 22L6.25 22A0.5 0.5 0 0 1 5.75 21.5L5.75 13L5.5 13A2.5 2.5 0 0 1 3 10.5ZM14.5 2.5A0.5 0.5 0 0 1 15 2L14.5 2A6 6 0 0 1 20.5 8L20.5 14.5A0.5 0.5 0 0 1 20 15L17.5 15L17.5 21.5A0.5 0.5 0 0 1 17 22L15 22A0.5 0.5 0 0 1 14.5 21.5Z' }],
  GENERAL_MERCHANDISE: [{ d: 'M3.87 2.29A0.5 0.5 0 0 1 4.32 2L19.68 2A0.5 0.5 0 0 1 20.13 2.29L22.67 7.69A0.5 0.5 0 0 1 22.21 8.4L1.79 8.4A0.5 0.5 0 0 1 1.33 7.69ZM1 9.6H6V10.6A2.5 2.5 0 0 1 1 10.6ZM6.67 9.6H11.67V10.6A2.5 2.5 0 0 1 6.67 10.6ZM12.33 9.6H17.33V10.6A2.5 2.5 0 0 1 12.33 10.6ZM18 9.6H23V10.6A2.5 2.5 0 0 1 18 10.6ZM3 15L21 15L21 21.5A0.5 0.5 0 0 1 20.5 22L16.5 22L16.5 16.8L12.5 16.8L12.5 22L3.5 22A0.5 0.5 0 0 1 3 21.5Z' }],
  RENT_AND_UTILITIES: [{ d: 'M11.67 1.89A0.5 0.5 0 0 1 12.33 1.89L21.83 10.25A0.5 0.5 0 0 1 22 10.63L22 21.5A0.5 0.5 0 0 1 21.5 22L2.5 22A0.5 0.5 0 0 1 2 21.5L2 10.63A0.5 0.5 0 0 1 2.17 10.25ZM13.2 8.5L7.6 15.2L11.2 15.2L10.6 20L16.2 13.2L12.6 13.2Z' }],
  HOME_IMPROVEMENT: [{ d: 'M1 2.5A0.5 0.5 0 0 1 1.5 2L17.5 2A0.5 0.5 0 0 1 18 2.5L18 8.5A0.5 0.5 0 0 1 17.5 9L1.5 9A0.5 0.5 0 0 1 1 8.5Z' }, { d: 'M18 5.5H21.7V11.8H11.5V15', line: 2.6 }, { d: 'M9 15A0.5 0.5 0 0 1 9.5 14.5L13.5 14.5A0.5 0.5 0 0 1 14 15L14 22A0.5 0.5 0 0 1 13.5 22.5L9.5 22.5A0.5 0.5 0 0 1 9 22Z' }],
  TRANSPORTATION: [{ d: 'M5.64 3.97A1.5 1.5 0 0 1 7.04 3L16.96 3A1.5 1.5 0 0 1 18.36 3.97L20.4 9.4L21.85 10.85A0.5 0.5 0 0 1 22 11.21L22 18A0.5 0.5 0 0 1 21.5 18.5L20.5 18.5L20.5 21A0.5 0.5 0 0 1 20 21.5L17 21.5A0.5 0.5 0 0 1 16.5 21L16.5 18.5L7.5 18.5L7.5 21A0.5 0.5 0 0 1 7 21.5L4 21.5A0.5 0.5 0 0 1 3.5 21L3.5 18.5L2.5 18.5A0.5 0.5 0 0 1 2 18L2 11.21A0.5 0.5 0 0 1 2.15 10.85L3.6 9.4ZM7.48 5.53A0.5 0.5 0 0 1 7.95 5.2L16.05 5.2A0.5 0.5 0 0 1 16.52 5.53L17.57 8.53A0.5 0.5 0 0 1 17.1 9.2L6.9 9.2A0.5 0.5 0 0 1 6.43 8.53ZM4.5 13A0.5 0.5 0 0 1 5 12.5L7.5 12.5A0.5 0.5 0 0 1 8 13L8 14.6A0.5 0.5 0 0 1 7.5 15.1L5 15.1A0.5 0.5 0 0 1 4.5 14.6ZM16 13A0.5 0.5 0 0 1 16.5 12.5L19 12.5A0.5 0.5 0 0 1 19.5 13L19.5 14.6A0.5 0.5 0 0 1 19 15.1L16.5 15.1A0.5 0.5 0 0 1 16 14.6Z' }],
  TRAVEL: [{ d: 'M10 4.4c0 -0.22 0.1 -0.55 0.22 -0.73l1.56 -2.33c0.12 -0.18 0.32 -0.18 0.44 0l1.56 2.33c0.12 0.18 0.22 0.51 0.22 0.73v4.2c0 0.22 0.15 0.49 0.34 0.6l7.81 4.59c0.19 0.11 0.34 0.38 0.34 0.6v2.2c0 0.22 -0.17 0.35 -0.38 0.29l-7.73 -2.27c-0.21 -0.06 -0.38 0.07 -0.38 0.29v3.2c0 0.22 0.15 0.5 0.33 0.62l2.33 1.56c0.18 0.12 0.33 0.4 0.33 0.62v1.2c0 0.22 -0.18 0.36 -0.39 0.32l-4.22 -0.84c-0.22 -0.04 -0.57 -0.04 -0.78 0l-4.22 0.84c-0.22 0.04 -0.39 -0.1 -0.39 -0.32v-1.2c0 -0.22 0.15 -0.5 0.33 -0.62l2.33 -1.56c0.18 -0.12 0.33 -0.4 0.33 -0.62v-3.2c0 -0.22 -0.17 -0.35 -0.38 -0.29l-7.73 2.27c-0.21 0.06 -0.38 -0.07 -0.38 -0.29v-2.2c0 -0.22 0.15 -0.49 0.34 -0.6l7.81 -4.59c0.19 -0.11 0.34 -0.38 0.34 -0.6z' }],
  ENTERTAINMENT: [{ d: 'M1.5 4H22.5A.5 .5 0 0 1 23 4.5V9.2A2.8 2.8 0 0 0 23 14.8V19.5A.5 .5 0 0 1 22.5 20H1.5A.5 .5 0 0 1 1 19.5V14.8A2.8 2.8 0 0 0 1 9.2V4.5A.5 .5 0 0 1 1.5 4ZM9.5 8.42A0.5 0.5 0 0 1 10.27 8L15.85 11.58A0.5 0.5 0 0 1 15.85 12.42L10.27 16A0.5 0.5 0 0 1 9.5 15.58Z' }],
  MEDICAL: [{ d: 'M7 8L7 4.5A2.5 2.5 0 0 1 9.5 2L14.5 2A2.5 2.5 0 0 1 17 4.5L17 8L15 8L15 4.5A0.5 0.5 0 0 0 14.5 4L9.5 4A0.5 0.5 0 0 0 9 4.5L9 8ZM2 8.5A0.5 0.5 0 0 1 2.5 8L21.5 8A0.5 0.5 0 0 1 22 8.5L22 21.5A0.5 0.5 0 0 1 21.5 22L2.5 22A0.5 0.5 0 0 1 2 21.5ZM10.6 10.8L13.4 10.8L13.4 13.6L16.2 13.6L16.2 16.4L13.4 16.4L13.4 19.2L10.6 19.2L10.6 16.4L7.8 16.4L7.8 13.6L10.6 13.6Z' }],
  PERSONAL_CARE: [{ d: 'M6 2.5A0.5 0.5 0 0 1 6.5 2L14.5 2A0.5 0.5 0 0 1 15 2.5L15 5L13.5 5L13.5 7.5A0.5 0.5 0 0 1 13 8L11 8A0.5 0.5 0 0 1 10.5 7.5L10.5 5L6.5 5A0.5 0.5 0 0 1 6 4.5ZM5 14A4 4 0 0 1 9 10L15 10A4 4 0 0 1 19 14L19 21.5A0.5 0.5 0 0 1 18.5 22L5.5 22A0.5 0.5 0 0 1 5 21.5ZM12 12.6C13.6 14.7 14.6 15.9 14.6 17.2A2.6 2.6 0 0 1 9.4 17.2C9.4 15.9 10.4 14.7 12 12.6Z' }],
  GENERAL_SERVICES: [{ d: 'M12.35 3.87c1.65 -1.65 4.08 -2.03 6.1 -1.15l-3.27 3.27l2.83 2.83l3.27 -3.27c0.88 2.01 0.5 4.45 -1.15 6.1c-1.51 1.51 -3.68 1.96 -5.59 1.34l-8.2 8.2c-0.2 0.2 -0.51 0.2 -0.71 0l-2.83 -2.83c-0.2 -0.2 -0.2 -0.51 0 -0.71l8.2 -8.2c-0.62 -1.9 -0.17 -4.08 1.34 -5.59z' }],
  GOVERNMENT_AND_NON_PROFIT: [{ d: 'M3.5 9.8A0.5 0.5 0 0 1 3 9.3L3 7.5A0.5 0.5 0 0 1 3.5 7L6 7L6 7A5.5 5.5 0 0 1 11.5 1.5L12.5 1.5A5.5 5.5 0 0 1 18 7L18 7L20.5 7A0.5 0.5 0 0 1 21 7.5L21 9.3A0.5 0.5 0 0 1 20.5 9.8ZM4 12A0.5 0.5 0 0 1 4.5 11.5L7 11.5A0.5 0.5 0 0 1 7.5 12L7.5 16.5A0.5 0.5 0 0 1 7 17L4.5 17A0.5 0.5 0 0 1 4 16.5ZM10.25 12A0.5 0.5 0 0 1 10.75 11.5L13.25 11.5A0.5 0.5 0 0 1 13.75 12L13.75 16.5A0.5 0.5 0 0 1 13.25 17L10.75 17A0.5 0.5 0 0 1 10.25 16.5ZM16.5 12A0.5 0.5 0 0 1 17 11.5L19.5 11.5A0.5 0.5 0 0 1 20 12L20 16.5A0.5 0.5 0 0 1 19.5 17L17 17A0.5 0.5 0 0 1 16.5 16.5ZM2 19.5A0.5 0.5 0 0 1 2.5 19L21.5 19A0.5 0.5 0 0 1 22 19.5L22 21.5A0.5 0.5 0 0 1 21.5 22L2.5 22A0.5 0.5 0 0 1 2 21.5Z' }],
  BANK_FEES: [{ d: 'M1 3A0.5 0.5 0 0 1 1.5 2.5L22.5 2.5A0.5 0.5 0 0 1 23 3L23 11A0.5 0.5 0 0 1 22.5 11.5L14 11.5A0.5 0.5 0 0 0 13.5 12L13.5 14A0.5 0.5 0 0 1 13 14.5L1.5 14.5A0.5 0.5 0 0 1 1 14ZM9.3 7.4a2.7 2.7 0 1 0 5.4 0a2.7 2.7 0 1 0 -5.4 0ZM4 6.4L6.2 6.4L6.2 8.6L4 8.6ZM17.8 6.4L20 6.4L20 8.6L17.8 8.6ZM15.2 14.5A0.5 0.5 0 0 1 15.7 14L22.7 14A0.5 0.5 0 0 1 23.2 14.5L23.2 16.5A0.5 0.5 0 0 1 22.7 17L15.7 17A0.5 0.5 0 0 1 15.2 16.5Z' }],
  // One for both ways: the words say which.
  TRANSFER_IN: TRANSFER,
  TRANSFER_OUT: TRANSFER,
  LOAN_PAYMENTS: [{ d: 'M2 4.5A0.5 0.5 0 0 1 2.5 4L5.5 4L5.5 2.5A0.5 0.5 0 0 1 6 2L8 2A0.5 0.5 0 0 1 8.5 2.5L8.5 4L15.5 4L15.5 2.5A0.5 0.5 0 0 1 16 2L18 2A0.5 0.5 0 0 1 18.5 2.5L18.5 4L21.5 4A0.5 0.5 0 0 1 22 4.5L22 8A0.5 0.5 0 0 1 21.5 8.5L2.5 8.5A0.5 0.5 0 0 1 2 8ZM2 11A0.5 0.5 0 0 1 2.5 10.5L21.5 10.5A0.5 0.5 0 0 1 22 11L22 21.5A0.5 0.5 0 0 1 21.5 22L2.5 22A0.5 0.5 0 0 1 2 21.5ZM7 15.6L8.5 14.1L11 16.6L15.7 11.9L17.2 13.4L11 19.6Z' }],
};

/** A row that says nothing of its category, or is in the category those are
 *  filed in (Other, unless renamed): a question mark. */
const UNSAID: Shape = [{ d: 'M2 2.5c0 -0.28 0.22 -0.5 0.5 -0.5h19c0.28 0 0.5 0.22 0.5 0.5v19c0 0.28 -0.22 0.5 -0.5 0.5h-19c-0.28 0 -0.5 -0.22 -0.5 -0.5zM9 9.5v-1.5h6v3h-4v4h2v-2h4v-7h-10v3.5zM13 16.5h-2v2h2z' }];

/** The words each of Plaid's categories is written as, for a row or a
 *  category that carries only words. */
const PRIMARY_BY_WORDS = new Map(Object.keys(PLAID_PRIMARIES).map((p) => [plaidText(p), p]));

// An icon may be a few characters (lib/categories.ts ICON_MAX); a tile holds
// one emoji, so any other is left to the name's letter.
const EMOJI = /^(?:\p{RI}{2}|[0-9#*]\uFE0F?\u20E3|\p{ExtPict}(?:\uFE0F|\p{EMod}|[\u{E0020}-\u{E007F}]|\u200D\p{ExtPict})*)/u;

/** The mark of a name with nothing drawn for it: its first letter. */
export function letterMark(name: string): Mark {
  return { text: [...name.trim()][0]?.toUpperCase() ?? '' };
}

/** The app's icon for a category: by the key it began with, which a rename or
 *  a move keeps and a merge adds others after, so one of Plaid's merged into
 *  Pets doesn't give Pets its icon. */
function drawnFor(c: Category): Shape | undefined {
  const own = c.provider_keys[0];
  if (own?.provider === PLAID) return PRIMARY_ICONS[own.key];
  return own?.provider === TEXT ? PRIMARY_ICONS[PRIMARY_BY_WORDS.get(own.key) ?? ''] : undefined;
}

/** The mark of the category a row is filed in; without the person's
 *  categories (`ix` null, or a row filed in one the page doesn't know), of
 *  the words it carries. */
export function categoryMark(ix: CategoryIndex | null, t: { category: string | null; category_id?: string; category_name?: string | null }): Mark {
  const name = t.category_name !== undefined ? t.category_name : t.category;
  if (!name) return { icon: UNSAID };
  const words = t.category ? textKey(t.category) : '';
  const c = ix && (t.category_id ? categoryById(ix, t.category_id) : categoryForKey(ix, TEXT, words));
  if (c) {
    const emoji = c.icon?.match(EMOJI)?.[0];
    if (emoji) return { emoji };
    const icon = c.id === ix.taxonomy.uncategorized ? UNSAID : drawnFor(c);
    return icon ? { icon } : letterMark(displayName(c.name));
  }
  const icon = PRIMARY_ICONS[PRIMARY_BY_WORDS.get(textKey(name)) ?? ''];
  return icon ? { icon } : letterMark(name);
}
