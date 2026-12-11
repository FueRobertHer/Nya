import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { connectionsRow, connectionsShown, dataRow, preferencesRow, transactionsRow } from '@/components/settings-rows';

// What the Settings list says under each title, and what Settings >
// Connections shows besides its cards (components/settings-rows.ts).

const PLAIN = 'Hidden-only connections and reconnected account history';

describe('the Connections row', () => {
  test('a badge for the connections with no card that need the person, at their worst warning’s own tone', () => {
    expect(connectionsRow({ known: true, needYou: 1, worst: 'critical', linkOffer: 0 }).badge).toEqual({ text: '1 needs you', tone: 'neg' });
    expect(connectionsRow({ known: true, needYou: 2, worst: 'caution', linkOffer: 0 }).badge).toEqual({ text: '2 need you', tone: 'warn' });
    // Ahead of a link to offer.
    expect(connectionsRow({ known: true, needYou: 3, worst: 'critical', linkOffer: 2 }).badge).toEqual({ text: '3 need you', tone: 'neg' });
  });

  test('a reconnected account to link is Information: a neutral badge', () => {
    expect(connectionsRow({ known: true, needYou: 0, worst: null, linkOffer: 1 }).badge).toEqual({ text: '1 reconnected account to link', tone: null });
    expect(connectionsRow({ known: true, needYou: 0, worst: null, linkOffer: 2 }).badge).toEqual({ text: '2 reconnected accounts to link', tone: null });
  });

  test('otherwise, or until the connections are known, the plain line', () => {
    expect(connectionsRow({ known: true, needYou: 0, worst: null, linkOffer: 0 })).toEqual({ sub: PLAIN });
    expect(connectionsRow({ known: false, needYou: 2, worst: 'critical', linkOffer: 1 })).toEqual({ sub: PLAIN });
    // A count with no warning to tone it is never a badge.
    expect(connectionsRow({ known: true, needYou: 1, worst: null, linkOffer: 0 })).toEqual({ sub: PLAIN });
  });
});

describe('the other rows', () => {
  test('Preferences names the theme', () => {
    for (const theme of ['System', 'Dark', 'Light']) expect(preferencesRow(theme)).toEqual({ sub: `${theme} theme, home currency and rates, weekly summary email` });
  });

  test('Transactions says when the review queue is on, with no badge', () => {
    expect(transactionsRow(false)).toEqual({ sub: 'Categories, tags, rules, merchant defaults, review queue' });
    expect(transactionsRow(true)).toEqual({ sub: 'Categories, tags, rules, merchant defaults, review queue on' });
  });

  test('Your data names the cards it holds, Download first and API tokens last', () => {
    const sub = (v: Parameters<typeof dataRow>[0]) => dataRow(v).sub;
    expect(sub({ demo: false, restore: false, restoreHeld: false, receipts: false })).toBe('Download, API tokens');
    expect(sub({ demo: false, restore: true, restoreHeld: false, receipts: true })).toBe('Download, bring back a download, receipts, API tokens');
    // A restore still held (unfinished, unreadable or waiting) keeps its card with the switch off.
    expect(sub({ demo: false, restore: false, restoreHeld: true, receipts: false })).toBe('Download, bring back a download, API tokens');
    // A demo account resets instead, and never brings a download back.
    expect(sub({ demo: true, restore: true, restoreHeld: true, receipts: false })).toBe('Download, demo data, API tokens');
    expect(sub({ demo: true, restore: false, restoreHeld: false, receipts: true })).toBe('Download, demo data, receipts, API tokens');
  });
});

describe('Settings > Connections besides its cards', () => {
  const shown = (v: Partial<Parameters<typeof connectionsShown>[0]>) => connectionsShown({ linked: false, cardless: 0, accountsTab: true, syncs: 'read', balancesRead: true, ...v });

  test('with a card to list: the line saying where the rest are, and nothing else', () => {
    expect(shown({ linked: true, cardless: 1 })).toEqual({ intro: true, empty: null });
    // A SimpleFIN connection with nothing chosen yet is a connection.
    expect(shown({ cardless: 1 })).toEqual({ intro: true, empty: null });
    // Whatever else is still to be read.
    expect(shown({ cardless: 1, syncs: 'loading', balancesRead: false })).toEqual({ intro: true, empty: null });
  });

  test('the line only where there is an Accounts tab to point to: with no account at all there is no tab bar', () => {
    expect(shown({ cardless: 1, accountsTab: false })).toEqual({ intro: false, empty: null });
    expect(shown({ accountsTab: false })).toEqual({ intro: false, empty: 'none' });
    // Manual accounts only: a tab, but no connection for the line to be about.
    expect(shown({})).toEqual({ intro: false, empty: 'none' });
  });

  test('every connection on the Accounts tab: says so once the sync connections are read, from the balances it has, a saved or failed load’s included', () => {
    expect(shown({ linked: true })).toEqual({ intro: true, empty: 'on-accounts' });
    expect(shown({ linked: true, balancesRead: false })).toEqual({ intro: true, empty: 'on-accounts' });
  });

  test('no connection: the empty state, only once the balances are read in full from this load too', () => {
    expect(shown({})).toEqual({ intro: false, empty: 'none' });
    // A failed or saved balances load has no institutions to go by: never
    // "no connection" from it.
    expect(shown({ balancesRead: false })).toEqual({ intro: false, empty: null });
  });

  test('neither until the sync connections are read, nor when they failed (their card says so)', () => {
    for (const syncs of ['loading', 'failed'] as const) {
      expect(shown({ linked: true, syncs })).toEqual({ intro: true, empty: null });
      expect(shown({ syncs })).toEqual({ intro: false, empty: null });
    }
  });

  test('imports nothing from components/, so it pulls in neither React nor a lazy part', () => {
    const source = readFileSync(join(import.meta.dir, '..', 'components', 'settings-rows.ts'), 'utf8');
    const imports = [...source.matchAll(/from '([^']+)'/g)].map((m) => m[1]);
    expect(imports).toEqual(['@/lib/accounts-status']);
  });
});
